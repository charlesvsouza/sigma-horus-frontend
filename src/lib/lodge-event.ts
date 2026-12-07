import { remainingAmount, round2, sumMoney } from '@/lib/money';

// Eventos da loja (Hospitalaria → Eventos). Regras puras, sem banco: tipos, rótulos e a conta da
// prestação de contas. O dinheiro do evento são lançamentos comuns (Account.eventId):
//  - cota de irmão que aderiu  → conta a receber ligada a uma adesão (LodgeEventParticipant);
//  - outra receita do evento   → conta a receber vinculada, sem adesão (ex.: convite de visitante);
//  - gasto do evento           → conta a pagar vinculada;
//  - repasse da sobra ao Tronco → par de lançamentos do encerramento (fica fora do custo).

export const EVENT_KINDS = [
  { value: 'agape', label: 'Ágape' },
  { value: 'banquet', label: 'Banquete ritualístico' },
  { value: 'order_feast', label: 'Festa da Ordem' },
  { value: 'fellowship', label: 'Confraternização' },
  { value: 'anniversary', label: 'Aniversário da loja' },
  { value: 'charity', label: 'Evento beneficente' },
  { value: 'other', label: 'Outro' },
] as const;

export type EventKind = (typeof EVENT_KINDS)[number]['value'];
export const EVENT_KIND_VALUES: readonly string[] = EVENT_KINDS.map((k) => k.value);

export function eventKindLabel(kind: string, kindOther?: string | null): string {
  if (kind === 'other') return kindOther?.trim() || 'Outro';
  return EVENT_KINDS.find((k) => k.value === kind)?.label ?? kind;
}

export const EVENT_STATUS_LABEL: Record<string, string> = { open: 'Em andamento', closed: 'Encerrado', canceled: 'Cancelado' };

/** Categorias padrão do plano de contas canônico (lib/masonic-reference). */
export const EVENT_REVENUE_CHART_CODE = '1.5.05';
export const EVENT_EXPENSE_CHART_CODE = '2.1.11';

/** Quem vê a parte financeira por irmão (quem pagou a cota) e os lançamentos: a Tesouraria e a gestão. */
export function canSeeEventFinance(role?: string | null): boolean {
  const r = (role ?? '').toLowerCase().trim();
  return r === 'admin' || r === 'venerable' || r === 'treasurer';
}

export interface EventAccountInput {
  id: string;
  type: string; // RECEIVABLE | PAYABLE
  amount: number;
  status: string;
  approvalStatus?: string | null;
  /** Soma do que já foi pago/recebido nesta conta. */
  paid: number;
  /** A conta é a cota de uma adesão. */
  isQuota: boolean;
}

export interface EventSummary {
  /** Soma das cotas combinadas com quem aderiu. */
  quotaAgreed: number;
  /** Cotas já recebidas (dinheiro que entrou). */
  quotaReceived: number;
  /** Cotas com cobrança gerada ainda em aberto. */
  quotaOpen: number;
  /** Adesões ainda sem cobrança gerada (valor). */
  quotaNotCharged: number;
  /** Outras receitas do evento já recebidas (sem adesão). */
  otherReceived: number;
  otherOpen: number;
  /** Total arrecadado (cotas + outras receitas recebidas). */
  totalReceived: number;
  /** Custo total lançado (gastos do evento, pagos ou a pagar; despesa recusada fica fora). */
  costTotal: number;
  costPaid: number;
  costOpen: number;
  /** Custo pago − arrecadado, quando positivo: o que a loja bancou. */
  lodgeShare: number;
  /** Arrecadado − custo pago, quando positivo: a sobra (vai para o Tronco no encerramento). */
  surplus: number;
}

/**
 * Prestação de contas pelo realizado: o que de fato entrou e saiu do caixa. O que está em aberto
 * aparece à parte (a receber / a pagar), para ninguém confundir previsão com dinheiro.
 * `excludeIds` = lançamentos do repasse da sobra ao Tronco (não são custo nem receita do evento).
 */
export function summarizeEvent(
  participants: { quotaAmount: number; accountId: string | null }[],
  accounts: EventAccountInput[],
  excludeIds: (string | null | undefined)[] = [],
): EventSummary {
  const skip = new Set(excludeIds.filter(Boolean) as string[]);
  const list = accounts.filter((a) => !skip.has(a.id) && a.status !== 'canceled');
  const open = (a: EventAccountInput) => remainingAmount(Number(a.amount), Number(a.paid));
  const paid = (a: EventAccountInput) => Math.min(round2(Number(a.paid)), round2(Number(a.amount)));

  const quotas = list.filter((a) => a.type === 'RECEIVABLE' && a.isQuota);
  const others = list.filter((a) => a.type === 'RECEIVABLE' && !a.isQuota);
  const costs = list.filter((a) => a.type === 'PAYABLE' && a.approvalStatus !== 'rejected');

  const quotaReceived = sumMoney(quotas.map(paid));
  const otherReceived = sumMoney(others.map(paid));
  const totalReceived = sumMoney([quotaReceived, otherReceived]);
  const costPaid = sumMoney(costs.map(paid));
  const balance = round2(totalReceived - costPaid);

  return {
    quotaAgreed: sumMoney(participants.map((p) => Number(p.quotaAmount))),
    quotaReceived,
    quotaOpen: sumMoney(quotas.map(open)),
    quotaNotCharged: sumMoney(participants.filter((p) => !p.accountId).map((p) => Number(p.quotaAmount))),
    otherReceived,
    otherOpen: sumMoney(others.map(open)),
    totalReceived,
    costTotal: sumMoney(costs.map((a) => Number(a.amount))),
    costPaid,
    costOpen: sumMoney(costs.map(open)),
    lodgeShare: balance < 0 ? round2(-balance) : 0,
    surplus: balance > 0 ? balance : 0,
  };
}

/** Situação da cota de um irmão para a lista de adesões. */
export type QuotaState = 'not_charged' | 'open' | 'partial' | 'paid';

export function quotaState(account: { amount: number; paid: number } | null): QuotaState {
  if (!account) return 'not_charged';
  const left = remainingAmount(Number(account.amount), Number(account.paid));
  if (left <= 0) return 'paid';
  return Number(account.paid) > 0 ? 'partial' : 'open';
}

export const QUOTA_STATE_LABEL: Record<QuotaState, string> = {
  not_charged: 'Sem cobrança',
  open: 'Em aberto',
  partial: 'Pago em parte',
  paid: 'Pago',
};
