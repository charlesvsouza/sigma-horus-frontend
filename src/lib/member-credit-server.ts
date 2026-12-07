import type { Prisma } from '@/generated/prisma/client';
import { agreementDebtAccountIds } from '@/lib/agreement-items';
import { findOpenAsaasCharges } from '@/lib/asaas-manual';
import { logAudit } from '@/lib/audit';
import { brl } from '@/lib/currency';
import { formatDateOnly, todayBR } from '@/lib/date-only';
import { checkLedgerOpen } from '@/lib/ledger-lock-server';
import { buildLodgeChannels, LODGE_MESSAGING_SELECT } from '@/lib/lodge-channels';
import { lockKey } from '@/lib/locks';
import { dispatch } from '@/lib/messaging';
import { coversAmount, isValidMoney, remainingAmount, round2 } from '@/lib/money';
import { syncMemberBlock } from '@/lib/member-block-sync';
import { portalPayUrl } from '@/lib/collection';
import { withTenant } from '@/lib/prisma';
import { MEMBER_CREDIT } from '@/lib/settlement-type';
import { findClosedTermForDate } from '@/lib/term-lock';
import {
  checkCreditRequest, creditAccountTitle, creditBalance, isExpired, MEMBER_CREDIT_CHART, requestExpiry,
  type CreditBalance, type CreditOrigin, type CreditRequestStatus, type OpenCaptation,
} from '@/lib/member-credit';

type Db = Prisma.TransactionClient;
export type Result<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string };

// Crédito do irmão: entrada (conta de crédito + pagamento de caixa), pedido de uso pela Tesouraria e
// aceite do irmão no portal. Regras puras em lib/member-credit.ts.

/** Categoria da entrada do crédito: a da loja, ou criada agora (código 1.2.07; se o código estiver ocupado, 1.2.97). */
export async function ensureCreditChart(db: Db, lodgeId: string): Promise<string> {
  const byName = await db.chartAccount.findFirst({ where: { lodgeId, name: MEMBER_CREDIT_CHART.name, type: 'REVENUE' }, select: { id: true } });
  if (byName) return byName.id;
  const taken = await db.chartAccount.findFirst({ where: { lodgeId, code: MEMBER_CREDIT_CHART.code }, select: { id: true } });
  const created = await db.chartAccount.create({
    data: { lodgeId, ...MEMBER_CREDIT_CHART, code: taken ? '1.2.97' : MEMBER_CREDIT_CHART.code },
    select: { id: true },
  });
  return created.id;
}

/**
 * Lança a ENTRADA do crédito (o dinheiro que o irmão pagou e ainda não quitou nada): conta a receber
 * marcada como crédito, já paga, com o pagamento na conta bancária/caixa onde o dinheiro caiu.
 * Chamada dentro da transação de quem registra (Tesouraria, baixa com excedente, conciliação).
 */
export async function createCreditEntry(db: Db, input: {
  lodgeId: string; memberId: string; amount: number; paidAt: Date; bankAccountId: string;
  origin: CreditOrigin; note: string; method: string; settlementType: string; userId: string;
}): Promise<{ accountId: string; paymentId: string }> {
  const chartAccountId = await ensureCreditChart(db, input.lodgeId);
  const account = await db.account.create({
    data: {
      lodgeId: input.lodgeId, memberId: input.memberId, type: 'RECEIVABLE', isMemberCredit: true,
      title: creditAccountTitle(input.origin), amount: input.amount, dueDate: input.paidAt, status: 'paid',
      chartAccountId, bankAccountId: input.bankAccountId, description: input.note || null,
    },
    select: { id: true },
  });
  const payment = await db.payment.create({
    data: {
      lodgeId: input.lodgeId, accountId: account.id, memberId: input.memberId, bankAccountId: input.bankAccountId,
      amount: input.amount, paidAt: input.paidAt, method: input.method, settlementType: input.settlementType,
      note: input.note ? `Crédito do irmão: ${input.note}` : 'Crédito do irmão',
    },
    select: { id: true },
  });
  await logAudit(db, {
    lodgeId: input.lodgeId, userId: input.userId, action: 'CREATE', entity: 'member-credit', entityId: account.id,
    metadata: { memberId: input.memberId, amount: input.amount, origin: input.origin, paymentId: payment.id },
  });
  return { accountId: account.id, paymentId: payment.id };
}

/** Grava como expirados os pedidos pendentes cujo prazo passou (o crédito reservado volta a ficar livre). */
async function expirePending(db: Db, lodgeId: string, now: Date, memberId?: string) {
  await db.memberCreditRequest.updateMany({
    where: { lodgeId, status: 'pending', expiresAt: { lte: now }, ...(memberId ? { memberId } : {}) },
    data: { status: 'expired', decidedAt: now },
  });
}

async function balanceOf(db: Db, lodgeId: string, memberId: string, excludeRequestId?: string): Promise<CreditBalance> {
  const [received, used, reserved] = await Promise.all([
    db.payment.findMany({ where: { lodgeId, account: { isMemberCredit: true, memberId } }, select: { amount: true } }),
    db.payment.findMany({ where: { lodgeId, memberId, settlementType: MEMBER_CREDIT }, select: { amount: true } }),
    db.memberCreditRequest.findMany({ where: { lodgeId, memberId, status: 'pending', ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}) }, select: { total: true } }),
  ]);
  return creditBalance({ received: received.map((p) => Number(p.amount)), used: used.map((p) => Number(p.amount)), reserved: reserved.map((r) => Number(r.total)) });
}

export interface CreditMemberRow { memberId: string; memberName: string; balance: CreditBalance; pending: number }

/** Irmãos com crédito na loja (para a Tesouraria avaliar). */
export async function listCreditMembers(lodgeId: string, now = new Date()): Promise<CreditMemberRow[]> {
  return withTenant(lodgeId, async (db) => {
    await expirePending(db, lodgeId, now);
    const credits = await db.account.findMany({ where: { lodgeId, isMemberCredit: true, memberId: { not: null } }, select: { memberId: true } });
    const ids = [...new Set(credits.map((c) => c.memberId!))];
    if (ids.length === 0) return [];
    const members = await db.member.findMany({ where: { id: { in: ids }, lodgeId }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const rows: CreditMemberRow[] = [];
    for (const m of members) {
      const balance = await balanceOf(db, lodgeId, m.id);
      const pending = await db.memberCreditRequest.count({ where: { lodgeId, memberId: m.id, status: 'pending' } });
      rows.push({ memberId: m.id, memberName: m.name, balance, pending });
    }
    return rows;
  });
}

export interface CreditEntryView { accountId: string; title: string; amount: number; paidAt: string | null; note: string | null; bankName: string | null }
export interface CreditRequestView {
  id: string; status: CreditRequestStatus; total: number; note: string | null; requestedByName: string | null;
  createdAt: string; expiresAt: string; decidedAt: string | null; declineReason: string | null;
  items: { accountId: string; title: string; dueDate: string; amount: number }[];
}
export interface CaptationView { accountId: string; title: string; dueDate: string; open: number; overdue: boolean; blockedReason: string | null }

export interface MemberCreditDetail {
  member: { id: string; name: string; email: string | null };
  balance: CreditBalance;
  entries: CreditEntryView[];
  requests: CreditRequestView[];
  /** Captações em aberto (para o pedido). Só para a Tesouraria. */
  captations: CaptationView[];
}

async function openCaptations(db: Db, lodgeId: string, memberId: string): Promise<{ map: Map<string, OpenCaptation>; views: CaptationView[] }> {
  const today = todayBR();
  const [accounts, pendingItems, inAgreement] = await Promise.all([
    db.account.findMany({
      where: { lodgeId, memberId, type: 'RECEIVABLE', isMemberCredit: false, status: { not: 'paid' }, approvalStatus: 'approved' },
      select: {
        id: true, title: true, dueDate: true, amount: true, memberId: true, type: true, isMemberCredit: true,
        payments: { select: { amount: true } },
        invoices: { where: { status: { in: ['billed', 'overdue'] } }, select: { asaasPaymentId: true, chargeExternalId: true } },
      },
      orderBy: { dueDate: 'asc' },
    }),
    db.memberCreditRequestItem.findMany({ where: { lodgeId, request: { memberId, status: 'pending' } }, select: { accountId: true } }),
    agreementDebtAccountIds(db, lodgeId, memberId),
  ]);
  const pending = new Set(pendingItems.map((i) => i.accountId));
  const map = new Map<string, OpenCaptation>();
  const views: CaptationView[] = [];
  for (const a of accounts) {
    const open = remainingAmount(Number(a.amount), a.payments.reduce((s, p) => s + Number(p.amount), 0));
    if (open <= 0) continue;
    // Cobrança emitida no Asaas ou no banco ainda aberta: o irmão poderia pagar por lá também.
    const emitted = a.invoices.some((i) => i.asaasPaymentId || i.chargeExternalId);
    const agreement = inAgreement.has(a.id);
    map.set(a.id, { accountId: a.id, memberId: a.memberId, type: a.type, isMemberCredit: a.isMemberCredit, open, pendingRequest: pending.has(a.id), inAgreement: agreement });
    views.push({
      accountId: a.id, title: a.title, dueDate: a.dueDate.toISOString(), open, overdue: a.dueDate.getTime() < today.getTime(),
      blockedReason: agreement ? 'Em acordo' : pending.has(a.id) ? 'Já em pedido' : emitted ? 'Cobrança emitida no Asaas/banco: cancele antes' : null,
    });
  }
  return { map, views };
}

async function requestViews(db: Db, lodgeId: string, memberId: string, onlyPending = false): Promise<CreditRequestView[]> {
  const rows = await db.memberCreditRequest.findMany({
    where: { lodgeId, memberId, ...(onlyPending ? { status: 'pending' } : {}) },
    include: { items: { include: { account: { select: { title: true, dueDate: true } } } } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map((r) => ({
    id: r.id, status: r.status as CreditRequestStatus, total: Number(r.total), note: r.note, requestedByName: r.requestedByName,
    createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null, declineReason: r.declineReason,
    items: r.items.map((i) => ({ accountId: i.accountId, title: i.account.title, dueDate: i.account.dueDate.toISOString(), amount: Number(i.amount) })),
  }));
}

export async function loadMemberCredit(lodgeId: string, memberId: string, opts: { forTreasury: boolean }, now = new Date()): Promise<MemberCreditDetail | null> {
  return withTenant(lodgeId, async (db) => {
    const member = await db.member.findFirst({ where: { id: memberId, lodgeId }, select: { id: true, name: true, email: true } });
    if (!member) return null;
    await expirePending(db, lodgeId, now, memberId);
    const entries = await db.account.findMany({
      where: { lodgeId, memberId, isMemberCredit: true },
      select: { id: true, title: true, amount: true, description: true, payments: { select: { paidAt: true, bankAccount: { select: { name: true } } }, take: 1 } },
      orderBy: { dueDate: 'desc' },
    });
    return {
      member,
      balance: await balanceOf(db, lodgeId, memberId),
      entries: entries.map((e) => ({
        accountId: e.id, title: e.title, amount: Number(e.amount), note: e.description,
        paidAt: e.payments[0]?.paidAt.toISOString() ?? null, bankName: e.payments[0]?.bankAccount?.name ?? null,
      })),
      requests: await requestViews(db, lodgeId, memberId, !opts.forTreasury),
      captations: opts.forTreasury ? (await openCaptations(db, lodgeId, memberId)).views : [],
    };
  });
}

/** Registro manual do crédito pela Tesouraria (o dinheiro já está na conta da loja). */
export async function registerCredit(lodgeId: string, userId: string, input: {
  memberId: string; amount: number; paidAt: Date; bankAccountId: string; origin: CreditOrigin; note: string; method: string;
}): Promise<Result<{ accountId: string }>> {
  if (!isValidMoney(input.amount)) return { ok: false, status: 400, error: 'Informe um valor maior que zero, com até 2 casas decimais.' };
  if (input.paidAt.getTime() > todayBR().getTime()) return { ok: false, status: 400, error: 'Informe a data em que o dinheiro entrou (não pode ser futura).' };
  if (input.note.trim().length < 5) return { ok: false, status: 400, error: 'Descreva o crédito (ex.: "Pix de 12 captações de 2027, pago em 05/12").' };
  return withTenant(lodgeId, async (db): Promise<Result<{ accountId: string }>> => {
    const member = await db.member.findFirst({ where: { id: input.memberId, lodgeId }, select: { id: true } });
    if (!member) return { ok: false, status: 404, error: 'Irmão não encontrado nesta loja.' };
    const bank = await db.financialAccount.findFirst({ where: { id: input.bankAccountId, lodgeId, active: true }, select: { id: true } });
    if (!bank) return { ok: false, status: 400, error: 'Escolha a conta bancária/caixa onde o dinheiro entrou.' };
    const locked = await findClosedTermForDate(db, lodgeId, input.paidAt);
    if (locked) return { ok: false, status: 409, error: `Período encerrado (${locked.title}): a data cai num veneralato já fechado.` };
    const ledger = await checkLedgerOpen(db, lodgeId, [input.paidAt], { userId, what: 'member-credit.register' });
    if (!ledger.ok) return { ok: false, status: 409, error: ledger.error };
    const r = await createCreditEntry(db, {
      lodgeId, memberId: input.memberId, amount: round2(input.amount), paidAt: input.paidAt, bankAccountId: bank.id,
      origin: input.origin, note: input.note.trim(), method: input.method || 'pix', settlementType: 'manual_other', userId,
    });
    return { ok: true, accountId: r.accountId };
  });
}

/** Desfaz um crédito lançado por engano — só se o que sobra cobre o que já foi usado e reservado. */
export async function cancelCredit(lodgeId: string, userId: string, accountId: string): Promise<Result> {
  return withTenant(lodgeId, async (db): Promise<Result> => {
    const acc = await db.account.findFirst({ where: { id: accountId, lodgeId, isMemberCredit: true }, include: { payments: true } });
    if (!acc || !acc.memberId) return { ok: false, status: 404, error: 'Crédito não encontrado.' };
    await lockKey(db, `member-credit:${acc.memberId}`);
    const bal = await balanceOf(db, lodgeId, acc.memberId);
    const amount = round2(acc.payments.reduce((s, p) => s + Number(p.amount), 0));
    if (bal.available + 0.005 < amount) {
      return { ok: false, status: 409, error: 'Parte deste crédito já foi usada ou está reservada num pedido. Cancele o pedido (ou estorne a baixa feita com ele) antes.' };
    }
    for (const p of acc.payments) {
      const locked = await findClosedTermForDate(db, lodgeId, p.paidAt);
      if (locked) return { ok: false, status: 409, error: `Período encerrado (${locked.title}): não dá para desfazer este crédito.` };
      const ledger = await checkLedgerOpen(db, lodgeId, [p.paidAt], { userId, what: 'member-credit.cancel' });
      if (!ledger.ok) return { ok: false, status: 409, error: ledger.error };
    }
    await db.payment.deleteMany({ where: { accountId: acc.id, lodgeId } });
    await db.account.delete({ where: { id: acc.id } });
    await logAudit(db, { lodgeId, userId, action: 'DELETE', entity: 'member-credit', entityId: acc.id, metadata: { memberId: acc.memberId, amount } });
    return { ok: true };
  });
}

/** Pedido da Tesouraria: quitar captações com o crédito. Fica aguardando o aceite do irmão (15 dias). */
export async function createCreditRequest(lodgeId: string, user: { id: string; name: string | null }, input: {
  memberId: string; items: { accountId: string; amount: number }[]; note: string;
}, now = new Date()): Promise<Result<{ requestId: string }>> {
  const r = await withTenant(lodgeId, async (db): Promise<Result<{ requestId: string; total: number }>> => {
    await lockKey(db, `member-credit:${input.memberId}`);
    await expirePending(db, lodgeId, now, input.memberId);
    const member = await db.member.findFirst({ where: { id: input.memberId, lodgeId }, select: { id: true } });
    if (!member) return { ok: false, status: 404, error: 'Irmão não encontrado nesta loja.' };
    const bal = await balanceOf(db, lodgeId, input.memberId);
    const { map } = await openCaptations(db, lodgeId, input.memberId);
    const check = checkCreditRequest(input.memberId, input.items, map, bal.available);
    if (!check.ok) return { ok: false, status: 400, error: check.error };
    for (const it of check.items) {
      const asaas = await findOpenAsaasCharges(db, { accountId: it.accountId, memberId: input.memberId });
      const bank = await db.invoice.count({ where: { lodgeId, accountId: it.accountId, chargeExternalId: { not: null }, status: { in: ['billed', 'overdue'] } } });
      if (asaas.length > 0 || bank > 0) {
        return { ok: false, status: 409, error: 'Uma das captações tem cobrança emitida no Asaas ou no banco ainda aberta: cancele a cobrança emitida antes, para o irmão não pagar duas vezes.' };
      }
    }
    const req = await db.memberCreditRequest.create({
      data: {
        lodgeId, memberId: input.memberId, total: check.total, note: input.note.trim() || null,
        requestedById: user.id, requestedByName: user.name, expiresAt: requestExpiry(now),
        items: { create: check.items.map((i) => ({ lodgeId, accountId: i.accountId, amount: i.amount })) },
      },
      select: { id: true },
    });
    await logAudit(db, { lodgeId, userId: user.id, action: 'CREATE', entity: 'member-credit-request', entityId: req.id, metadata: { memberId: input.memberId, total: check.total, items: check.items } });
    return { ok: true, requestId: req.id, total: check.total };
  });
  if (r.ok) await notifyMember(lodgeId, input.memberId, r.total).catch(() => null);
  return r.ok ? { ok: true, requestId: r.requestId } : r;
}

/** E-mail ao irmão avisando que há um pedido para ele aceitar no portal (melhor esforço). */
async function notifyMember(lodgeId: string, memberId: string, total: number) {
  const data = await withTenant(lodgeId, async (db) => ({
    lodge: await db.lodge.findUnique({ where: { id: lodgeId }, select: { ...LODGE_MESSAGING_SELECT, name: true } }),
    member: await db.member.findFirst({ where: { id: memberId, lodgeId }, select: { name: true, email: true } }),
  }));
  const email = data.member?.email?.trim();
  if (!email || !data.lodge) return;
  const subject = `${data.lodge.name}: pedido para usar o seu crédito`;
  const text = `Prezado Ir∴ ${data.member!.name},\n\nA Tesouraria pediu para usar ${brl(total)} do seu crédito na loja para quitar captações em aberto. A baixa só é feita depois do seu aceite.\n\nVeja o pedido e responda no seu portal: ${portalPayUrl()}\nO pedido vale por 15 dias.\n\nFraternalmente,\nTesouraria — ${data.lodge.name}`;
  await dispatch('email', email, subject, text, buildLodgeChannels(data.lodge));
}

export async function cancelCreditRequest(lodgeId: string, userId: string, requestId: string): Promise<Result> {
  return withTenant(lodgeId, async (db): Promise<Result> => {
    const req = await db.memberCreditRequest.findFirst({ where: { id: requestId, lodgeId } });
    if (!req) return { ok: false, status: 404, error: 'Pedido não encontrado.' };
    if (req.status !== 'pending') return { ok: false, status: 409, error: 'Só pedido aguardando o aceite pode ser cancelado.' };
    await db.memberCreditRequest.update({ where: { id: req.id }, data: { status: 'canceled', canceledById: userId, decidedAt: new Date() } });
    await logAudit(db, { lodgeId, userId, action: 'UPDATE', entity: 'member-credit-request', entityId: req.id, metadata: { status: 'canceled' } });
    return { ok: true };
  });
}

/**
 * Resposta do PRÓPRIO irmão (portal). Aceite = baixa de cada captação com "Quitado com crédito do irmão",
 * na data de hoje, sem conta bancária (o dinheiro já entrou quando o crédito foi lançado).
 */
export async function decideCreditRequest(lodgeId: string, actor: { userId: string; memberId: string; ip: string | null }, input: {
  requestId: string; decision: 'accept' | 'decline'; reason: string;
}, now = new Date()): Promise<Result> {
  return withTenant(lodgeId, async (db): Promise<Result> => {
    const req = await db.memberCreditRequest.findFirst({ where: { id: input.requestId, lodgeId, memberId: actor.memberId }, include: { items: true } });
    if (!req) return { ok: false, status: 404, error: 'Pedido não encontrado.' };
    await lockKey(db, `member-credit:${req.memberId}`);
    if (isExpired(req, now)) {
      await db.memberCreditRequest.update({ where: { id: req.id }, data: { status: 'expired', decidedAt: now } });
      return { ok: false, status: 409, error: 'Este pedido expirou (15 dias sem resposta). Peça à Tesouraria um novo, se for o caso.' };
    }
    if (req.status !== 'pending') return { ok: false, status: 409, error: 'Este pedido já foi respondido ou cancelado.' };

    if (input.decision === 'decline') {
      await db.memberCreditRequest.update({
        where: { id: req.id },
        data: { status: 'declined', decidedAt: now, decidedByUserId: actor.userId, decisionIp: actor.ip, declineReason: input.reason.trim() || null },
      });
      await logAudit(db, { lodgeId, userId: actor.userId, action: 'UPDATE', entity: 'member-credit-request', entityId: req.id, metadata: { status: 'declined' } });
      return { ok: true };
    }

    const paidAt = todayBR();
    const locked = await findClosedTermForDate(db, lodgeId, paidAt);
    if (locked) return { ok: false, status: 409, error: 'O período está encerrado. Fale com a Tesouraria.' };
    const ledger = await checkLedgerOpen(db, lodgeId, [paidAt], { userId: actor.userId, what: 'member-credit.accept' });
    if (!ledger.ok) return { ok: false, status: 409, error: 'O livro caixa de hoje está conferido e travado. Fale com a Tesouraria.' };

    const bal = await balanceOf(db, lodgeId, req.memberId, req.id);
    if (Number(req.total) > bal.available + 0.005) return { ok: false, status: 409, error: 'O seu crédito mudou desde o pedido e não cobre mais o valor. Fale com a Tesouraria.' };

    for (const it of req.items) {
      await lockKey(db, `account:${it.accountId}`);
      const acc = await db.account.findFirst({ where: { id: it.accountId, lodgeId, memberId: req.memberId }, include: { payments: { select: { amount: true } } } });
      if (!acc) return { ok: false, status: 409, error: 'Uma das captações do pedido não existe mais. Peça à Tesouraria um novo pedido.' };
      const open = remainingAmount(Number(acc.amount), acc.payments.reduce((s, p) => s + Number(p.amount), 0));
      if (Number(it.amount) > open + 0.005) return { ok: false, status: 409, error: `A captação "${acc.title}" já foi paga, no todo ou em parte. Peça à Tesouraria um novo pedido.` };
      const payment = await db.payment.create({
        data: {
          lodgeId, accountId: acc.id, memberId: req.memberId, bankAccountId: null, amount: Number(it.amount), paidAt,
          method: 'credit', settlementType: MEMBER_CREDIT, note: `Quitado com crédito do irmão, com o aceite dele no portal (pedido de ${formatDateOnly(req.createdAt)}).`,
        },
        select: { id: true },
      });
      await db.memberCreditRequestItem.update({ where: { id: it.id }, data: { paymentId: payment.id } });
      const total = acc.payments.reduce((s, p) => s + Number(p.amount), 0) + Number(it.amount);
      const paid = coversAmount(total, Number(acc.amount));
      await db.account.update({ where: { id: acc.id }, data: { status: paid ? 'paid' : 'pending' } });
      if (paid) await db.invoice.updateMany({ where: { accountId: acc.id, status: { not: 'paid' } }, data: { status: 'paid' } });
    }
    await syncMemberBlock(db, lodgeId, req.memberId);
    await db.memberCreditRequest.update({ where: { id: req.id }, data: { status: 'accepted', decidedAt: now, decidedByUserId: actor.userId, decisionIp: actor.ip } });
    await logAudit(db, { lodgeId, userId: actor.userId, action: 'UPDATE', entity: 'member-credit-request', entityId: req.id, metadata: { status: 'accepted', total: Number(req.total) } });
    return { ok: true };
  });
}
