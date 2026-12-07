import type { Prisma } from '@/generated/prisma/client';
import { createChargesWithAccounts } from '@/lib/charges';
import { todayBR } from '@/lib/date-only';
import { findFundChart } from '@/lib/funds';
import { checkLedgerOpen } from '@/lib/ledger-lock-server';
import { lockKey } from '@/lib/locks';
import {
  EVENT_EXPENSE_CHART_CODE,
  EVENT_REVENUE_CHART_CODE,
  eventKindLabel,
  quotaState,
  summarizeEvent,
  type EventSummary,
  type QuotaState,
} from '@/lib/lodge-event';
import { BLOCKED_STATUS } from '@/lib/member-block';
import { round2, sumMoney } from '@/lib/money';
import { findClosedTermForDate } from '@/lib/term-lock';

type Db = Prisma.TransactionClient;

// Servidor dos eventos da loja (regras puras em lib/lodge-event.ts). O evento não guarda dinheiro:
// soma os lançamentos vinculados (Account.eventId). Ver o comentário do modelo LodgeEvent no schema.

const ACCOUNT_SELECT = {
  id: true, type: true, title: true, amount: true, status: true, approvalStatus: true, dueDate: true,
  description: true, counterpartyName: true, memberId: true,
  chartAccount: { select: { code: true, name: true } },
  payments: { select: { amount: true, paidAt: true } },
  invoices: { select: { id: true, number: true, status: true, asaasPaymentId: true, chargeProvider: true }, orderBy: { createdAt: 'desc' as const }, take: 1 },
} satisfies Prisma.AccountSelect;

export interface EventListItem {
  id: string;
  title: string;
  kindLabel: string;
  date: string;
  status: string;
  isPublic: boolean;
  participants: number;
  summary: EventSummary;
}

export interface EventParticipantView {
  id: string;
  memberId: string;
  memberName: string;
  quotaAmount: number;
  /** Só para quem vê a parte financeira (Tesouraria e gestão). */
  state: QuotaState | null;
  paid: number | null;
  accountId: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  emittedAtProvider: boolean;
}

export interface EventEntryView {
  id: string;
  type: 'RECEIVABLE' | 'PAYABLE';
  title: string;
  category: string | null;
  counterpartyName: string | null;
  description: string | null;
  amount: number;
  paid: number;
  dueDate: string;
  lastPaidAt: string | null;
  approvalStatus: string;
  status: string;
}

export interface EventDetail {
  id: string;
  title: string;
  kind: string;
  kindOther: string | null;
  kindLabel: string;
  date: string;
  description: string | null;
  quotaAmount: number;
  quotaDueDate: string | null;
  revenueChartId: string | null;
  expenseChartId: string | null;
  status: string;
  isPublic: boolean;
  closedAt: string | null;
  surplusAmount: number | null;
  participants: EventParticipantView[];
  /** Gastos do evento (contas a pagar), sem o repasse da sobra. */
  costs: EventEntryView[];
  /** Outras receitas (contas a receber vinculadas que não são cota de irmão). Só para a Tesouraria/gestão. */
  otherRevenues: EventEntryView[];
  summary: EventSummary;
}

type EventRow = Prisma.LodgeEventGetPayload<{
  include: {
    participants: { include: { member: { select: { name: true } } } };
    accounts: { select: typeof ACCOUNT_SELECT };
  };
}>;

const paidOf = (a: { payments: { amount: number }[] }) => sumMoney(a.payments.map((p) => Number(p.amount)));

function summaryOf(e: EventRow): EventSummary {
  const quotaIds = new Set(e.participants.map((p) => p.accountId).filter(Boolean) as string[]);
  return summarizeEvent(
    e.participants.map((p) => ({ quotaAmount: Number(p.quotaAmount), accountId: p.accountId })),
    e.accounts.map((a) => ({
      id: a.id, type: a.type, amount: Number(a.amount), status: a.status, approvalStatus: a.approvalStatus,
      paid: paidOf(a), isQuota: quotaIds.has(a.id),
    })),
    [e.surplusOutAccountId, e.surplusTroncoAccountId],
  );
}

const EVENT_INCLUDE = {
  participants: { include: { member: { select: { name: true } } }, orderBy: { member: { name: 'asc' as const } } },
  accounts: { select: ACCOUNT_SELECT, orderBy: { dueDate: 'asc' as const } },
} satisfies Prisma.LodgeEventInclude;

export async function listEvents(db: Db, lodgeId: string, opts: { publicOnly?: boolean } = {}): Promise<EventListItem[]> {
  const rows = await db.lodgeEvent.findMany({
    where: { lodgeId, ...(opts.publicOnly ? { isPublic: true, status: { not: 'canceled' } } : {}) },
    include: EVENT_INCLUDE,
    orderBy: { date: 'desc' },
  });
  return rows.map((e) => ({
    id: e.id,
    title: e.title,
    kindLabel: eventKindLabel(e.kind, e.kindOther),
    date: e.date.toISOString(),
    status: e.status,
    isPublic: e.isPublic,
    participants: e.participants.length,
    summary: summaryOf(e),
  }));
}

function entryView(a: EventRow['accounts'][number]): EventEntryView {
  const lastPaid = a.payments.reduce<Date | null>((m, p) => (!m || p.paidAt > m ? p.paidAt : m), null);
  return {
    id: a.id,
    type: a.type === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE',
    title: a.title,
    category: a.chartAccount ? `${a.chartAccount.code} ${a.chartAccount.name}` : null,
    counterpartyName: a.counterpartyName ?? null,
    description: a.description ?? null,
    amount: Number(a.amount),
    paid: paidOf(a),
    dueDate: a.dueDate.toISOString(),
    lastPaidAt: lastPaid ? lastPaid.toISOString() : null,
    approvalStatus: a.approvalStatus,
    status: a.status,
  };
}

/**
 * Detalhe do evento. `finance` = quem vê a parte financeira por irmão (Tesouraria e gestão).
 * Sem ele (Hospitaleiro e o portal), a lista de adesões não diz quem pagou, e as outras receitas
 * (que podem ter nome de pessoa) ficam de fora; os totais aparecem para todos.
 */
export async function loadEventDetail(db: Db, lodgeId: string, eventId: string, opts: { finance: boolean; withParticipants?: boolean }): Promise<EventDetail | null> {
  const e = await db.lodgeEvent.findFirst({ where: { id: eventId, lodgeId }, include: EVENT_INCLUDE });
  if (!e) return null;
  const excluded = new Set([e.surplusOutAccountId, e.surplusTroncoAccountId].filter(Boolean) as string[]);
  const quotaIds = new Set(e.participants.map((p) => p.accountId).filter(Boolean) as string[]);
  const byId = new Map(e.accounts.map((a) => [a.id, a]));
  const visible = e.accounts.filter((a) => !excluded.has(a.id) && a.status !== 'canceled');

  const participants: EventParticipantView[] = opts.withParticipants === false ? [] : e.participants.map((p) => {
    const acc = p.accountId ? byId.get(p.accountId) ?? null : null;
    const paid = acc ? paidOf(acc) : 0;
    const inv = acc?.invoices[0] ?? null;
    return {
      id: p.id,
      memberId: p.memberId,
      memberName: p.member.name,
      quotaAmount: Number(p.quotaAmount),
      state: opts.finance ? quotaState(acc ? { amount: Number(acc.amount), paid } : null) : null,
      paid: opts.finance ? paid : null,
      accountId: opts.finance ? p.accountId : null,
      invoiceId: opts.finance ? inv?.id ?? null : null,
      invoiceNumber: opts.finance ? inv?.number ?? null : null,
      emittedAtProvider: opts.finance ? Boolean(inv?.asaasPaymentId || inv?.chargeProvider) : false,
    };
  });

  return {
    id: e.id,
    title: e.title,
    kind: e.kind,
    kindOther: e.kindOther ?? null,
    kindLabel: eventKindLabel(e.kind, e.kindOther),
    date: e.date.toISOString(),
    description: e.description ?? null,
    quotaAmount: Number(e.quotaAmount),
    quotaDueDate: e.quotaDueDate ? e.quotaDueDate.toISOString() : null,
    revenueChartId: e.revenueChartId,
    expenseChartId: e.expenseChartId,
    status: e.status,
    isPublic: e.isPublic,
    closedAt: e.closedAt ? e.closedAt.toISOString() : null,
    surplusAmount: e.surplusAmount != null ? Number(e.surplusAmount) : null,
    participants,
    costs: visible.filter((a) => a.type === 'PAYABLE' && a.approvalStatus !== 'rejected').map(entryView),
    otherRevenues: opts.finance ? visible.filter((a) => a.type === 'RECEIVABLE' && !quotaIds.has(a.id)).map(entryView) : [],
    summary: summaryOf(e),
  };
}

/** Categorias padrão do evento (1.5.05 / 2.1.11 do plano canônico), quando a loja as tem ativas. */
export async function defaultEventCharts(db: Db, lodgeId: string): Promise<{ revenueChartId: string | null; expenseChartId: string | null }> {
  const charts = await db.chartAccount.findMany({
    where: { lodgeId, active: true, code: { in: [EVENT_REVENUE_CHART_CODE, EVENT_EXPENSE_CHART_CODE] } },
    select: { id: true, code: true, type: true },
  });
  return {
    revenueChartId: charts.find((c) => c.code === EVENT_REVENUE_CHART_CODE && c.type === 'REVENUE')?.id ?? null,
    expenseChartId: charts.find((c) => c.code === EVENT_EXPENSE_CHART_CODE && c.type === 'EXPENSE')?.id ?? null,
  };
}

/** Confere que a categoria é da loja, ativa e do tipo pedido; devolve o id ou null. */
export async function validChart(db: Db, lodgeId: string, id: unknown, type: 'REVENUE' | 'EXPENSE'): Promise<string | null> {
  if (typeof id !== 'string' || !id) return null;
  const c = await db.chartAccount.findFirst({ where: { id, lodgeId, type, active: true, isSolidarity: false, fundPurpose: null }, select: { id: true } });
  return c?.id ?? null;
}

export type ChargeEventResult =
  | { ok: true; created: number; skipped: { name: string; reason: string }[] }
  | { ok: false; status: number; error: string };

/**
 * Gera a cobrança da cota para cada irmão marcado que ainda não tem: conta a receber vinculada ao
 * evento + cobrança (mesmo desenho das demais cobranças). Daí em diante a cobrança segue o caminho de
 * sempre: Pix da loja (Modo Loja) ou do provedor, envio por WhatsApp/e-mail, portal, "Já paguei", baixa.
 * Irmão bloqueado (comunicado à Potência) fica de fora e é avisado.
 */
export async function generateEventCharges(db: Db, lodgeId: string, eventId: string): Promise<ChargeEventResult> {
  await lockKey(db, `lodge-event:${eventId}`);
  const e = await db.lodgeEvent.findFirst({
    where: { id: eventId, lodgeId },
    include: { participants: { where: { accountId: null }, include: { member: { select: { name: true, status: true } } } } },
  });
  if (!e) return { ok: false, status: 404, error: 'Evento não encontrado.' };
  if (e.status !== 'open') return { ok: false, status: 409, error: 'O evento não está em andamento: não se geram cobranças novas.' };
  if (!e.revenueChartId) return { ok: false, status: 400, error: 'Escolha a categoria das cotas no evento (ex.: 1.5.05 Receitas de Eventos) antes de gerar as cobranças.' };
  if (e.participants.length === 0) return { ok: true, created: 0, skipped: [] };

  const skipped: { name: string; reason: string }[] = [];
  const ready = e.participants.filter((p) => {
    if (p.member.status === BLOCKED_STATUS) { skipped.push({ name: p.member.name, reason: 'bloqueado (comunicado à Potência)' }); return false; }
    if (!(Number(p.quotaAmount) > 0)) { skipped.push({ name: p.member.name, reason: 'cota sem valor' }); return false; }
    return true;
  });

  const today = todayBR();
  const due = e.quotaDueDate && e.quotaDueDate >= today ? e.quotaDueDate : (e.date >= today ? e.date : today);
  const description = `${eventKindLabel(e.kind, e.kindOther)}: ${e.title}`;

  // Uma chamada por valor de cota (createChargesWithAccounts cobra o mesmo valor de todos da lista).
  const byAmount = new Map<number, typeof ready>();
  for (const p of ready) {
    const k = round2(Number(p.quotaAmount));
    byAmount.set(k, [...(byAmount.get(k) ?? []), p]);
  }
  let created = 0;
  for (const [amount, group] of byAmount) {
    const r = await createChargesWithAccounts(db, {
      lodgeId,
      chartAccountId: e.revenueChartId,
      memberIds: group.map((p) => p.memberId),
      amount,
      dueDate: due,
      description,
      eventId: e.id,
    });
    if (!r.ok) return r;
    for (const a of r.accounts) {
      const p = group.find((g) => g.memberId === a.memberId);
      if (p) await db.lodgeEventParticipant.update({ where: { id: p.id }, data: { accountId: a.id } });
    }
    created += r.accounts.length;
  }
  return { ok: true, created, skipped };
}

export type CloseEventResult =
  | { ok: true; surplus: number; lodgeShare: number }
  | { ok: false; status: number; error: string };

/**
 * Encerra o evento. Gasto ainda a pagar impede (a conta não fecharia). Com sobra, lança o repasse ao
 * Tronco como um par de lançamentos no mesmo banco/caixa (saída do evento + entrada no Tronco): o saldo
 * do banco não muda, só a categoria do dinheiro. Com déficit, nada é lançado: a loja já pagou do caixa.
 */
export async function closeEvent(
  db: Db,
  lodgeId: string,
  eventId: string,
  input: { userId: string; bankAccountId: string | null; date: Date },
): Promise<CloseEventResult> {
  await lockKey(db, `lodge-event:${eventId}`);
  const detail = await loadEventDetail(db, lodgeId, eventId, { finance: true });
  if (!detail) return { ok: false, status: 404, error: 'Evento não encontrado.' };
  if (detail.status !== 'open') return { ok: false, status: 409, error: 'O evento já está encerrado ou cancelado.' };
  const s = detail.summary;
  if (s.costOpen > 0) return { ok: false, status: 409, error: 'Há gasto do evento ainda a pagar. Dê baixa (ou exclua) antes de encerrar, para a prestação de contas fechar.' };

  let outId: string | null = null;
  let inId: string | null = null;
  if (s.surplus > 0) {
    if (!input.bankAccountId) return { ok: false, status: 400, error: 'Escolha a conta bancária/caixa onde está a sobra, para lançar o repasse ao Tronco.' };
    const bank = await db.financialAccount.findFirst({ where: { id: input.bankAccountId, lodgeId, active: true }, select: { id: true } });
    if (!bank) return { ok: false, status: 400, error: 'Conta bancária/caixa inválida ou inativa.' };
    const tronco = await findFundChart(db, lodgeId, 'tronco', 'REVENUE');
    if (!tronco) return { ok: false, status: 409, error: 'A categoria do Tronco não está configurada. Em Cadastros financeiros, use "Atualizar plano de contas".' };
    const expenseChartId = detail.expenseChartId ?? (await defaultEventCharts(db, lodgeId)).expenseChartId;
    if (!expenseChartId) return { ok: false, status: 400, error: 'Escolha a categoria dos gastos do evento antes de encerrar.' };

    const locked = await findClosedTermForDate(db, lodgeId, input.date);
    if (locked) return { ok: false, status: 409, error: `Período encerrado (${locked.title}). Escolha uma data de repasse fora de veneralato fechado.` };
    const ledger = await checkLedgerOpen(db, lodgeId, [input.date], { userId: input.userId, what: 'lodge-event.close' });
    if (!ledger.ok) return { ok: false, status: 409, error: ledger.error };

    const label = `${detail.kindLabel}: ${detail.title}`;
    const note = `Repasse da sobra do evento ao Tronco (lançamento interno, sem movimento no banco) — ${label}`;
    const out = await db.account.create({
      data: {
        lodgeId, type: 'PAYABLE', title: 'Repasse da sobra do evento ao Tronco', amount: s.surplus, dueDate: input.date, status: 'paid',
        description: label, chartAccountId: expenseChartId, bankAccountId: bank.id, eventId, approvalStatus: 'approved',
      },
      select: { id: true },
    });
    const inc = await db.account.create({
      data: {
        lodgeId, type: 'RECEIVABLE', title: 'Sobra de evento repassada ao Tronco', amount: s.surplus, dueDate: input.date, status: 'paid',
        description: label, chartAccountId: tronco.id, bankAccountId: bank.id, eventId,
      },
      select: { id: true },
    });
    await db.payment.createMany({
      data: [
        { lodgeId, accountId: out.id, bankAccountId: bank.id, amount: s.surplus, paidAt: input.date, method: 'manual', settlementType: 'manual_other', note },
        { lodgeId, accountId: inc.id, bankAccountId: bank.id, amount: s.surplus, paidAt: input.date, method: 'manual', settlementType: 'manual_other', note },
      ],
    });
    outId = out.id;
    inId = inc.id;
  }

  await db.lodgeEvent.update({
    where: { id: eventId },
    data: {
      status: 'closed', closedAt: new Date(), closedById: input.userId,
      surplusAmount: s.surplus > 0 ? s.surplus : null, surplusOutAccountId: outId, surplusTroncoAccountId: inId,
    },
  });
  return { ok: true, surplus: s.surplus, lodgeShare: s.lodgeShare };
}

/** Reabre um evento encerrado: desfaz o repasse da sobra ao Tronco (se o período ainda estiver aberto). */
export async function reopenEvent(db: Db, lodgeId: string, eventId: string, userId: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  await lockKey(db, `lodge-event:${eventId}`);
  const e = await db.lodgeEvent.findFirst({ where: { id: eventId, lodgeId } });
  if (!e) return { ok: false, status: 404, error: 'Evento não encontrado.' };
  if (e.status !== 'closed') return { ok: false, status: 409, error: 'Só um evento encerrado pode ser reaberto.' };
  const ids = [e.surplusOutAccountId, e.surplusTroncoAccountId].filter(Boolean) as string[];
  if (ids.length > 0) {
    const pays = await db.payment.findMany({ where: { lodgeId, accountId: { in: ids } }, select: { paidAt: true } });
    const dates = pays.map((p) => p.paidAt);
    for (const d of dates) {
      const locked = await findClosedTermForDate(db, lodgeId, d);
      if (locked) return { ok: false, status: 409, error: `O repasse ao Tronco está em período encerrado (${locked.title}): não dá para reabrir.` };
    }
    const ledger = await checkLedgerOpen(db, lodgeId, dates, { userId, what: 'lodge-event.reopen' });
    if (!ledger.ok) return { ok: false, status: 409, error: ledger.error };
    await db.account.deleteMany({ where: { lodgeId, id: { in: ids } } });
  }
  await db.lodgeEvent.update({
    where: { id: eventId },
    data: { status: 'open', closedAt: null, closedById: null, surplusAmount: null, surplusOutAccountId: null, surplusTroncoAccountId: null },
  });
  return { ok: true };
}
