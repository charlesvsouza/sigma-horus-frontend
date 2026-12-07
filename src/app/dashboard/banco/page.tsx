import { auth } from '@/lib/auth';
import { withTenant } from '@/lib/prisma';
import { requireLodgeAccess } from '@/lib/rbac';
import { bancoIntegradoDe } from '@/lib/billing-provider-registry';
import { bancoPorId } from '@/lib/bank-catalog';
import { certificateHealth } from '@/lib/bank-certificate';
import { bankHealth, bankSituation, summarizeBankRows } from '@/lib/bank-panel';
import { isBankMode } from '@/lib/collection';
import { todayBR } from '@/lib/date-only';
import BankPanelClient from './BankPanelClient';

const DAY_MS = 86_400_000;
const isYmd = (s?: string) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '');

// Server Component: painel das cobranças emitidas pela API do banco da loja (Modo Banco) — aguardando,
// vencidas, pagas e baixadas — e a saúde da integração (certificado, última consulta, conta de destino).
export default async function BankPanelPage(props: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  const sp = await props.searchParams;
  if (!lodgeId) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Sessão expirada.</p></main>;
  const access = await requireLodgeAccess(lodgeId, session?.user?.role, 'accounts', 'read');
  if (!access.ok) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Acesso negado.</p></main>;

  // Período pelo vencimento: 90 dias para trás e 60 para a frente, a menos que o usuário escolha.
  const today = todayBR();
  const fromStr = isYmd(sp.from) ? sp.from! : new Date(today.getTime() - 90 * DAY_MS).toISOString().slice(0, 10);
  const toStr = isYmd(sp.to) ? sp.to! : new Date(today.getTime() + 60 * DAY_MS).toISOString().slice(0, 10);
  const from = new Date(`${fromStr}T00:00:00Z`);
  const to = new Date(`${toStr}T00:00:00Z`);

  const data = await withTenant(lodgeId, async (db) => {
    const [lodge, invoices] = await Promise.all([
      db.lodge.findUnique({
        where: { id: lodgeId },
        select: {
          collectionMode: true,
          bankIntegrations: {
            select: {
              provider: true, env: true, status: true, pixKey: true, settlementAccountId: true,
              certNotAfter: true, lastCheckAt: true, lastError: true, lastPixPollAt: true,
            },
          },
        },
      }),
      db.invoice.findMany({
        where: { lodgeId, chargeExternalId: { not: null }, chargeProvider: { not: 'asaas' }, dueDate: { gte: from, lte: to } },
        select: {
          id: true, number: true, amount: true, dueDate: true, status: true, accountId: true, chargeProvider: true,
          pixCopiaECola: true, asaasInvoiceUrl: true, member: { select: { name: true } },
        },
        orderBy: { dueDate: 'desc' },
        take: 1000,
      }),
    ]);
    // Data da baixa e se ela veio da consulta automática (settlementType 'bank_auto') ou da Tesouraria.
    const paidAccountIds = [...new Set(invoices.filter((i) => i.status === 'paid').map((i) => i.accountId))];
    const payments = paidAccountIds.length
      ? await db.payment.findMany({ where: { lodgeId, accountId: { in: paidAccountIds } }, select: { accountId: true, paidAt: true, settlementType: true }, orderBy: { paidAt: 'desc' } })
      : [];
    const bank = bancoIntegradoDe(lodge);
    const settlement = bank?.settlementAccountId
      ? await db.financialAccount.findUnique({ where: { id: bank.settlementAccountId }, select: { name: true } })
      : null;
    return { lodge, invoices, payments, bank, settlement };
  });

  const lastPayment = new Map<string, { paidAt: Date; auto: boolean }>();
  for (const p of data.payments) {
    if (!lastPayment.has(p.accountId)) lastPayment.set(p.accountId, { paidAt: p.paidAt, auto: p.settlementType === 'bank_auto' });
  }

  const rows = data.invoices.map((i) => {
    const situation = bankSituation(i.status, i.dueDate, today);
    const pay = situation === 'settled' ? lastPayment.get(i.accountId) ?? null : null;
    return {
      id: i.id,
      number: i.number,
      memberName: i.member?.name ?? null,
      amount: Number(i.amount),
      dueDate: i.dueDate.toISOString(),
      situation,
      bankLabel: bancoPorId(i.chargeProvider)?.label ?? i.chargeProvider ?? '—',
      hasPix: Boolean(i.pixCopiaECola),
      url: i.asaasInvoiceUrl ?? null,
      paidAt: pay?.paidAt.toISOString() ?? null,
      manual: situation === 'settled' && !pay?.auto,
    };
  });

  const bank = data.bank;
  const spec = bancoPorId(bank?.provider);
  const cert = bank?.certNotAfter ? certificateHealth(bank.certNotAfter) : null;
  const health = bank
    ? bankHealth({
        status: bank.status,
        hasSettlementAccount: Boolean(bank.settlementAccountId),
        certStatus: cert?.status ?? null,
        certDaysLeft: cert?.daysLeft ?? null,
        lastError: bank.lastError,
        lastPollAt: bank.lastPixPollAt,
        now: new Date(),
      })
    : [];

  return (
    <BankPanelClient
      bankMode={isBankMode(data.lodge)}
      bank={bank
        ? {
            label: spec?.label ?? bank.provider,
            env: bank.env,
            status: bank.status,
            pixKey: bank.pixKey,
            certNotAfter: bank.certNotAfter?.toISOString() ?? null,
            certStatus: cert?.status ?? null,
            lastCheckAt: bank.lastCheckAt?.toISOString() ?? null,
            lastPollAt: bank.lastPixPollAt?.toISOString() ?? null,
          }
        : null}
      health={health}
      settlementName={data.settlement?.name ?? null}
      from={fromStr}
      to={toStr}
      summary={summarizeBankRows(rows)}
      rows={rows}
    />
  );
}
