import { round2, sumMoney, isValidMoney } from '@/lib/money';

// Crédito do irmão na loja (decisões do dono, 07/12/2026):
//  - nasce de adiantamento (ex.: pagou um ano de captações por Pix), pagamento a maior ou outro motivo;
//    o Tesoureiro registra à mão, ou o excedente de uma baixa vira crédito;
//  - o dinheiro entra no caixa UMA vez, numa conta a receber marcada como crédito (categoria
//    "Créditos de Irmãos (adiantamentos)");
//  - para usar, o Tesoureiro pede a baixa de uma ou mais captações (vigentes ou em atraso) com o crédito;
//    a baixa só acontece quando o irmão dá o aceite no portal. Sem resposta em 15 dias, o pedido expira;
//  - captação em atraso é quitada pelo valor original (sem multa e juros: o dinheiro já estava com a loja).
// Regras puras (sem banco de dados), para testar.

export const CREDIT_REQUEST_DAYS = 15;

/** Categoria onde a entrada do crédito é lançada (criada na primeira vez, se a loja não tiver). */
export const MEMBER_CREDIT_CHART = {
  code: '1.2.07',
  name: 'Créditos de Irmãos (adiantamentos)',
  type: 'REVENUE' as const,
  category: 'Outras Receitas',
};

export type CreditOrigin = 'advance' | 'overpayment' | 'other';
export const CREDIT_ORIGIN_LABEL: Record<CreditOrigin, string> = {
  advance: 'Adiantamento',
  overpayment: 'Pagamento a maior',
  other: 'Outro',
};
export const isCreditOrigin = (v: unknown): v is CreditOrigin => typeof v === 'string' && v in CREDIT_ORIGIN_LABEL;

export type CreditRequestStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'canceled';
export const CREDIT_REQUEST_STATUS_LABEL: Record<CreditRequestStatus, string> = {
  pending: 'Aguardando o aceite do irmão',
  accepted: 'Aceito — baixa feita',
  declined: 'Recusado pelo irmão',
  expired: 'Expirado (sem resposta em 15 dias)',
  canceled: 'Cancelado pela Tesouraria',
};

/** Título da conta de crédito (o motivo aparece no extrato do irmão e nos relatórios). */
export function creditAccountTitle(origin: CreditOrigin): string {
  return `Crédito do irmão — ${CREDIT_ORIGIN_LABEL[origin].toLowerCase()}`;
}

export interface CreditBalance {
  /** Tudo o que entrou como crédito (pagamentos nas contas de crédito). */
  received: number;
  /** Já usado para quitar captações (baixas "Quitado com crédito do irmão"). */
  used: number;
  /** Reservado em pedidos aguardando o aceite. */
  reserved: number;
  /** Livre para um pedido novo. */
  available: number;
}

export function creditBalance(input: { received: number[]; used: number[]; reserved: number[] }): CreditBalance {
  const received = round2(sumMoney(input.received));
  const used = round2(sumMoney(input.used));
  const reserved = round2(sumMoney(input.reserved));
  return { received, used, reserved, available: round2(received - used - reserved) };
}

/** Pedido pendente com o prazo vencido conta como expirado (a expiração é gravada na próxima leitura). */
export function isExpired(req: { status: string; expiresAt: Date }, now: Date): boolean {
  return req.status === 'pending' && req.expiresAt.getTime() <= now.getTime();
}

export function requestExpiry(now: Date): Date {
  return new Date(now.getTime() + CREDIT_REQUEST_DAYS * 86_400_000);
}

export interface OpenCaptation {
  accountId: string;
  memberId: string | null;
  type: string;
  isMemberCredit: boolean;
  /** Saldo em aberto (valor − pagamentos), sem multa e juros. */
  open: number;
  /** Já está num pedido pendente. */
  pendingRequest: boolean;
  inAgreement: boolean;
}

export type RequestCheck =
  | { ok: true; items: { accountId: string; amount: number }[]; total: number }
  | { ok: false; error: string };

/**
 * Confere um pedido de uso do crédito: captações do próprio irmão, em aberto, fora de acordo e de
 * outro pedido pendente; valor de cada uma até o saldo em aberto; total até o crédito livre.
 */
export function checkCreditRequest(
  memberId: string,
  wanted: { accountId: string; amount: number }[],
  captations: Map<string, OpenCaptation>,
  available: number,
): RequestCheck {
  if (wanted.length === 0) return { ok: false, error: 'Escolha pelo menos uma captação para quitar com o crédito.' };
  const seen = new Set<string>();
  const items: { accountId: string; amount: number }[] = [];
  for (const w of wanted) {
    if (seen.has(w.accountId)) return { ok: false, error: 'A mesma captação aparece duas vezes no pedido.' };
    seen.add(w.accountId);
    const c = captations.get(w.accountId);
    if (!c || c.memberId !== memberId || c.type !== 'RECEIVABLE' || c.isMemberCredit) {
      return { ok: false, error: 'Uma das captações não é deste irmão ou não pode ser quitada com crédito.' };
    }
    if (c.inAgreement) return { ok: false, error: 'Captação que faz parte de acordo de regularização é paga pelas parcelas do acordo, não com crédito.' };
    if (c.pendingRequest) return { ok: false, error: 'Uma das captações já está em outro pedido aguardando o aceite do irmão.' };
    if (c.open <= 0) return { ok: false, error: 'Uma das captações já está quitada.' };
    if (!isValidMoney(w.amount)) return { ok: false, error: 'Informe valores maiores que zero, com até 2 casas decimais.' };
    const amount = round2(w.amount);
    if (amount > c.open + 0.005) return { ok: false, error: 'O valor de uma captação passa do saldo em aberto dela.' };
    items.push({ accountId: w.accountId, amount });
  }
  const total = round2(sumMoney(items.map((i) => i.amount)));
  if (total > available + 0.005) return { ok: false, error: `O pedido (${total.toFixed(2).replace('.', ',')}) passa do crédito livre do irmão (${available.toFixed(2).replace('.', ',')}).` };
  return { ok: true, items, total };
}

/** Parte de um recebimento que passa do saldo em aberto (vira crédito do irmão). 0 quando não passa. */
export function excessOver(amount: number, open: number): number {
  const e = round2(amount - Math.max(0, open));
  return e > 0.005 ? e : 0;
}
