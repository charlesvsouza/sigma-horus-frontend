import { PAYMENT_PROOF_ENTITY } from '@/lib/payment-proof';
import { currentExpenseReceipt, EXPENSE_RECEIPT_ENTITY, EXPENSE_RECEIPT_REMOVED_ENTITY } from '@/lib/expense-receipt';
import { auth } from '@/lib/auth';
import { isAsaasMode, isBankMode } from '@/lib/collection';
import { canRegisterPreOpening, settlementTypeOf } from '@/lib/settlement-type';
import { todayBR } from '@/lib/date-only';
import { matchNoticesToBank } from '@/lib/notice-bank-match';
import { openBalance, PAYMENT_NOTICE_CHECK_ENTITY, PAYMENT_NOTICE_ENTITY, PAYMENT_NOTICE_REJECT_ENTITY, withoutRejected } from '@/lib/portal-dues';
import type { ReceiptCheck } from '@/lib/receipt-check';
import { withTenant } from '@/lib/prisma';
import { round2 } from '@/lib/money';
import { ASAAS_CASH_CONFIRMED_ENTITY, ASAAS_CASH_METHOD } from '@/lib/asaas-cash';
import HistoryWindowNote from '@/components/history-window-note';
import { historyCutoff, wantsFullHistory } from '@/lib/list-window';
import CashPendingCard from './CashPendingCard';
import PagamentosClient from './PagamentosClient';

// Server Component: carrega contas + membros + pagamentos no servidor.
// `?conta=<id>` (link do e-mail "Já paguei") abre o formulário já preenchido para a baixa.
export default async function PagamentosPage({ searchParams }: { searchParams: Promise<{ conta?: string; historico?: string }> }) {
  const { conta, historico } = await searchParams;
  const fullHistory = wantsFullHistory(historico);
  const cutoff = historyCutoff();
  const session = await auth();
  const lodgeId = session?.user?.lodgeId;
  const data = lodgeId
    ? await withTenant(String(lodgeId), async (db) => ({
        // Só contas com saldo em aberto: baixar conta quitada é recusado pela API mesmo.
        accounts: await db.account.findMany({
          where: { lodgeId: String(lodgeId), status: { not: 'paid' } },
          select: {
            id: true, title: true, type: true, amount: true, status: true, dueDate: true, bankAccountId: true, memberId: true, counterpartyName: true,
            member: { select: { name: true } },
            chartAccount: { select: { code: true, name: true } },
            payments: { select: { amount: true } },
            _count: { select: { invoices: true } },
          },
          orderBy: { dueDate: 'asc' },
        }),
        members: await db.member.findMany({
          where: { lodgeId: String(lodgeId) },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        }),
        // Pagamentos dos últimos 12 meses; o resto fica em "Ver todo o histórico" (e no Histórico de pagamentos).
        hiddenOld: fullHistory ? 0 : await db.payment.count({ where: { lodgeId: String(lodgeId), paidAt: { lt: cutoff } } }),
        payments: await db.payment.findMany({
          where: { lodgeId: String(lodgeId), ...(fullHistory ? {} : { paidAt: { gte: cutoff } }) },
          include: {
            account: { select: { id: true, title: true, type: true } },
            member: { select: { id: true, name: true } },
            bankAccount: { select: { id: true, name: true, kind: true } },
            bankTransactions: { select: { id: true }, take: 1 },
          },
          orderBy: { paidAt: 'desc' },
        }),
        // Comprovante por baixa de despesa.
        // Despesas que já têm comprovante anexado em Contas (o mais recente vale; remoção posterior encerra).
        expenseReceiptRows: await db.auditLog.findMany({ where: { lodgeId: String(lodgeId), entity: { in: [EXPENSE_RECEIPT_ENTITY, EXPENSE_RECEIPT_REMOVED_ENTITY] } }, select: { entity: true, entityId: true, createdAt: true, after: true } }),
        proofRows: await db.auditLog.findMany({ where: { lodgeId: String(lodgeId), entity: PAYMENT_PROOF_ENTITY }, select: { entityId: true } }),
        lodgeMode: await db.lodge.findUnique({ where: { id: String(lodgeId) }, select: { collectionMode: true } }),
        revenueCharts: await db.chartAccount.findMany({ where: { lodgeId: String(lodgeId), type: 'REVENUE' }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }),
        financialAccounts: await db.financialAccount.findMany({
          where: { lodgeId: String(lodgeId), active: true },
          select: { id: true, name: true, kind: true, isDefault: true, isInvestment: true },
          orderBy: { name: 'asc' },
        }),
        // Conferências de comprovante feitas depois do aviso (botão "Conferir comprovante").
        receiptChecks: await db.auditLog.findMany({
          where: { lodgeId: String(lodgeId), entity: PAYMENT_NOTICE_CHECK_ENTITY },
          select: { entityId: true, createdAt: true, after: true },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        notices: await db.auditLog.findMany({
          where: { lodgeId: String(lodgeId), entity: PAYMENT_NOTICE_ENTITY },
          select: { entityId: true, createdAt: true, after: true },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        // Avisos recusados pela Tesouraria (comprovante errado): saem do quadro.
        noticeRejections: await db.auditLog.findMany({
          where: { lodgeId: String(lodgeId), entity: PAYMENT_NOTICE_REJECT_ENTITY },
          select: { entityId: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
        // Recebidos em dinheiro no painel do Asaas (baixados no Caixa) e as confirmações já feitas pela Tesouraria.
        cashPayments: await db.payment.findMany({
          where: { lodgeId: String(lodgeId), method: ASAAS_CASH_METHOD },
          select: { id: true, amount: true, paidAt: true, bankAccountId: true, account: { select: { title: true } }, member: { select: { name: true } } },
          orderBy: { paidAt: 'desc' },
          take: 100,
        }),
        cashConfirmed: await db.auditLog.findMany({ where: { lodgeId: String(lodgeId), entity: ASAAS_CASH_CONFIRMED_ENTITY }, select: { entityId: true }, take: 500 }),
        // Créditos do extrato importado ainda não conciliados (últimos 45 dias): casam com os avisos.
        bankLines: await db.bankTransaction.findMany({
          where: { lodgeId: String(lodgeId), status: 'unmatched', amount: { gt: 0 }, date: { gte: new Date(todayBR().getTime() - 45 * 86_400_000) } },
          select: { id: true, date: true, amount: true, description: true },
        }),
      }))
    : { accounts: [], members: [], payments: [], revenueCharts: [], financialAccounts: [], notices: [], noticeRejections: [], bankLines: [], proofRows: [], expenseReceiptRows: [], receiptChecks: [], cashPayments: [], cashConfirmed: [], hiddenOld: 0, lodgeMode: null };

  const withExpenseReceipt = new Set<string>();
  for (const id of new Set(data.expenseReceiptRows.map((r) => r.entityId))) {
    const mine = data.expenseReceiptRows.filter((r) => r.entityId === id);
    if (currentExpenseReceipt(mine.filter((r) => r.entity === EXPENSE_RECEIPT_ENTITY), mine.filter((r) => r.entity === EXPENSE_RECEIPT_REMOVED_ENTITY))) withExpenseReceipt.add(id);
  }
  const accounts = data.accounts
    .map((a) => {
      // Conta COMPARTILHADA (cobrança em massa antiga: sem membro, uma Invoice por irmão): os
      // pagamentos de todos os irmãos caem nela, então "valor − pagos" não é saldo de ninguém —
      // filtrar por ele esconderia a conta dos irmãos que ainda devem. Mostra o valor cheio.
      const shared = !a.memberId && a._count.invoices > 0;
      return {
      id: a.id,
      title: a.title,
      type: a.type,
      amount: Number(a.amount),
      balance: shared ? Number(a.amount) : openBalance({ amount: Number(a.amount), status: a.status }, a.payments),
      dueDate: a.dueDate.toISOString(),
      bankAccountId: a.bankAccountId ?? null,
      memberId: a.memberId ?? null,
      who: a.member?.name ?? a.counterpartyName ?? (shared ? 'vários irmãos' : null),
      // Comprovante já anexado à despesa e ainda sem baixa: serve para a primeira baixa, sem enviar de novo.
      hasReceipt: withExpenseReceipt.has(a.id) && a.payments.length === 0,
      category: a.chartAccount ? `${a.chartAccount.code} ${a.chartAccount.name}` : null,
      };
    })
    .filter((a) => a.balance > 0);

  // "Já paguei" do portal (Modo Loja) ainda sem baixa: o último aviso de cada conta em aberto.
  const openById = new Map(accounts.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const rawNotices = withoutRejected(data.notices, data.noticeRejections).flatMap((n) => {
    const account = openById.get(n.entityId);
    if (!account || seen.has(n.entityId)) return [];
    seen.add(n.entityId);
    let note: string | null = null;
    let hasReceipt = false;
    let group: { accountIds: string[]; total: number } | null = null;
    let receiptPdf = false;
    let receiptCheck: ReceiptCheck | null = null;
    // Registrado pela Tesouraria (comprovante recebido fora do portal) e a data do Pix informada.
    let registeredBy: { userId: string; name: string } | null = null;
    let paidAtInformed: string | null = null;
    try {
      const meta = JSON.parse(n.after ?? '{}') as { note?: string | null; receiptKey?: string; receiptType?: string; receiptCheck?: ReceiptCheck; groupAccountIds?: string[]; groupTotal?: number; registeredBy?: { userId?: string; name?: string }; paidAtInformed?: string };
      note = meta.note ?? null;
      if (meta.registeredBy?.userId) registeredBy = { userId: meta.registeredBy.userId, name: meta.registeredBy.name ?? 'Tesouraria' };
      paidAtInformed = meta.paidAtInformed ?? null;
      hasReceipt = Boolean(meta.receiptKey);
      receiptPdf = meta.receiptType === 'application/pdf';
      receiptCheck = meta.receiptCheck ?? null;
      if (Array.isArray(meta.groupAccountIds) && meta.groupAccountIds.length > 1 && typeof meta.groupTotal === 'number') {
        group = { accountIds: meta.groupAccountIds, total: meta.groupTotal };
      }
    } catch { note = null; }
    // Conferência posterior ao aviso vale mais que a do envio (a mais recente).
    const later = data.receiptChecks.find((c) => c.entityId === account.id && c.createdAt > n.createdAt);
    if (later) {
      try { receiptCheck = (JSON.parse(later.after ?? '{}') as { receiptCheck?: ReceiptCheck }).receiptCheck ?? receiptCheck; } catch { /* mantém */ }
    }
    // Número de controle já usado numa baixa (de outra conta, fora do mesmo Pix agrupado): trava o clique.
    const e2e = receiptCheck?.e2e ?? null;
    const e2eUsed = Boolean(e2e && data.payments.some((p) => (p.note ?? '').includes(e2e) && !(group?.accountIds ?? []).includes(p.accountId)));
    // Conta onde o Pix caiu: a prevista da conta, a padrão da loja ou a única conta corrente.
    const banks = data.financialAccounts.filter((f) => f.kind === 'bank' && !f.isInvestment);
    const suggestedBankId = account.bankAccountId ?? data.financialAccounts.find((f) => f.isDefault)?.id ?? (banks.length === 1 ? banks[0].id : null);
    // Pago acima do saldo com valor aceito pela conferência = multa e juros (loja cobra no Pix).
    // No Pix agrupado, o acréscimo inteiro vai na baixa da 1ª conta do grupo.
    const expected = group?.total ?? account.balance;
    const isLeader = !group || group.accountIds[0] === account.id;
    const extra = receiptCheck?.status === 'conferido' && receiptCheck.amountPaid != null ? round2(receiptCheck.amountPaid - expected) : 0;
    const lateCharge = isLeader && extra > 0 ? extra : 0;
    return [{ accountId: account.id, noticeAt: n.createdAt.toISOString(), noticeDay: todayBR(n.createdAt).toISOString().slice(0, 10), note, hasReceipt, receiptPdf, receiptCheck, e2eUsed, suggestedBankId, balance: account.balance, group, registeredBy, paidAtInformed, lateCharge }];
  });
  // Pix agrupado (Modo Loja): o crédito no banco é o TOTAL do grupo e o txid é o da 1ª conta dele —
  // casa o grupo inteiro pela 1ª conta e repete o resultado nas demais.
  const leader = (n: (typeof rawNotices)[number]) => n.group?.accountIds[0] ?? n.accountId;
  const bankMatches = matchNoticesToBank(
    rawNotices
      .filter((n) => leader(n) === n.accountId)
      .map((n) => ({ accountId: n.accountId, balance: round2((n.group?.total ?? n.balance) + n.lateCharge), noticeAt: new Date(n.noticeAt) })),
    data.bankLines.map((l) => ({ id: l.id, date: l.date, amount: Number(l.amount), description: l.description })),
  );
  const notices = rawNotices.map((n) => ({ ...n, bankMatch: bankMatches.get(leader(n)) ?? null }));

  const proofPaymentIds = new Set(data.proofRows.map((r) => r.entityId));
  const payments = data.payments.map((p) => ({
    hasProof: proofPaymentIds.has(p.id),
    id: p.id,
    amount: Number(p.amount),
    paidAt: p.paidAt.toISOString(),
    method: p.method,
    settlementType: settlementTypeOf({ settlementType: p.settlementType, method: p.method, note: p.note, bankMatched: p.bankTransactions.length > 0 }),
    note: p.note ?? null,
    account: p.account ? { id: p.account.id, title: p.account.title, type: p.account.type } : null,
    member: p.member ? { id: p.member.id, name: p.member.name } : null,
    bankAccount: p.bankAccount ? { id: p.bankAccount.id, name: p.bankAccount.name, kind: p.bankAccount.kind } : null,
  }));

  const confirmedCash = new Set(data.cashConfirmed.map((c) => c.entityId));
  const cashPending = data.cashPayments
    .filter((p) => !confirmedCash.has(p.id))
    .map((p) => ({ id: p.id, amount: Number(p.amount), paidAt: p.paidAt.toISOString(), accountTitle: p.account?.title ?? 'Cobrança', memberName: p.member?.name ?? null, bankAccountId: p.bankAccountId ?? null }));

  return (
    <>
    <PagamentosClient
      topSlot={
        <>
          <CashPendingCard items={cashPending} banks={data.financialAccounts.map((b) => ({ id: b.id, name: b.name, kind: b.kind }))} />
          <HistoryWindowNote inline full={fullHistory} hidden={data.hiddenOld} noun="pagamentos" basePath="/dashboard/pagamentos" />
        </>
      }
      accounts={accounts}
      members={data.members}
      payments={payments}
      financialAccounts={data.financialAccounts}
      revenueCharts={data.revenueCharts}
      notices={notices}
      currentUserId={session?.user?.id ?? null}
      autoSettleBy={isAsaasMode(data.lodgeMode) ? 'Asaas' : isBankMode(data.lodgeMode) ? 'banco' : null}
      canPreOpening={canRegisterPreOpening(session?.user?.role)}
      initialAccountId={conta && openById.has(conta) ? conta : null}
    />
    </>
  );
}
