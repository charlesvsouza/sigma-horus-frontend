import { round2 } from '@/lib/money';

// Modo de recebimento das cobranças — escolha da PRÓPRIA loja (não do sistema):
//  - "lodge": a loja recebe direto na sua conta (chave Pix / TED), baixa manual ou por extrato;
//  - "asaas": recebe pelo Asaas, que repassa (manualmente) para a conta corrente da loja;
//  - "bank": o banco da loja emite a cobrança pela API (Itaú ou outro banco do catálogo, Pix padrão
//    Bacen). O dinheiro cai direto na conta da loja e a baixa é automática (consulta ao banco).
// O dinheiro é sempre lançado na conta corrente da loja — nunca numa "conta" do Asaas.

export type CollectionMode = 'lodge' | 'asaas' | 'bank';
export const COLLECTION_MODES: CollectionMode[] = ['lodge', 'asaas', 'bank'];

export function normalizeCollectionMode(v: unknown): CollectionMode {
  return v === 'asaas' || v === 'bank' ? v : 'lodge';
}

type ModeHolder = { collectionMode?: string | null } | null | undefined;

/** Só o Asaas (tarifa, repasse manual, webhook, cartão de taxa de grau). */
export function isAsaasMode(lodge: ModeHolder): boolean {
  return normalizeCollectionMode(lodge?.collectionMode) === 'asaas';
}

/** Cobrança emitida pela API do banco da loja. */
export function isBankMode(lodge: ModeHolder): boolean {
  return normalizeCollectionMode(lodge?.collectionMode) === 'bank';
}

/**
 * Há um provedor que emite a cobrança e dá a baixa sozinho (Asaas ou banco). É o que decide
 * "não precisa de comprovante", "o irmão paga pelo portal", "WhatsApp com chave da loja só no Modo Loja".
 */
export function isProviderMode(lodge: ModeHolder): boolean {
  return normalizeCollectionMode(lodge?.collectionMode) !== 'lodge';
}

export const COLLECTION_MODE_LABEL: Record<CollectionMode, string> = {
  lodge: 'Modo Loja',
  asaas: 'Modo Asaas',
  bank: 'Modo Banco',
};

// Cartão fica FORA do Modo Asaas: a API do Asaas não permite excluir o cartão por cobrança
// ("UNDEFINED" deixa o pagador escolher qualquer método habilitado na conta), então a
// emissão é sempre explícita, em Pix ou boleto. O cartão só cairia 32 dias depois.
export type AsaasBillingChoice = 'PIX' | 'BOLETO';
export const ASAAS_BILLING_CHOICES: AsaasBillingChoice[] = ['PIX', 'BOLETO'];

export function normalizeBillingChoice(v: unknown, fallback: AsaasBillingChoice = 'PIX'): AsaasBillingChoice {
  return v === 'PIX' || v === 'BOLETO' ? v : fallback;
}

/** Métodos que a política da loja não prevê (ex.: cartão) — a baixa ainda é feita, mas aparece sinalizada no relatório. */
export function isOutOfPolicyMethod(billingType: string | null | undefined): boolean {
  return !!billingType && billingType !== 'PIX' && billingType !== 'BOLETO';
}

/**
 * Tarifa real do Asaas = valor cobrado − valor líquido informado por ele. Null quando o
 * líquido não veio (não inventa tarifa). Nunca negativa nem maior que o valor.
 */
export function feeFromNet(value: number, netValue: number | null | undefined): number | null {
  if (netValue == null || !Number.isFinite(netValue) || !Number.isFinite(value)) return null;
  const fee = round2(value - netValue);
  if (fee <= 0) return 0;
  return Math.min(fee, round2(value));
}

/** Categoria de despesa onde a tarifa real do Asaas é lançada. */
export const ASAAS_FEE_CHART = {
  code: '2.1.16',
  name: 'Tarifas de Cobrança (Asaas)',
  type: 'EXPENSE' as const,
  category: 'Despesas Administrativas',
};

/** Portal do irmão, onde ele vê as pendências e paga (Pix do Asaas ou Pix na chave da loja). */
export function portalPayUrl(appUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL): string {
  return `${(appUrl || 'https://sigmahorus.com.br').replace(/\/+$/, '')}/dashboard/portal`;
}

/**
 * Frase "como pagar" para lembretes de cobrança: no Modo Asaas/Banco, o link da cobrança emitida; no Modo Loja,
 * a chave Pix/dados bancários da loja. Em ambos, o portal — onde o irmão paga qualquer pendência (no Modo
 * Loja, só se houver chave Pix para gerar o QR). Vazia quando não há nada a informar.
 */
export function payHint(
  lodge: { collectionMode?: string | null; pixKey?: string | null; bankName?: string | null; bankAgency?: string | null; bankAccount?: string | null } | null | undefined,
  invoice: { asaasInvoiceUrl?: string | null },
  appUrl?: string,
): string {
  const portal = portalPayUrl(appUrl);
  if (invoice.asaasInvoiceUrl) return ` Pague pelo link: ${invoice.asaasInvoiceUrl} ou pelo seu portal: ${portal}.`;
  if (isProviderMode(lodge)) return ` Pague pelo seu portal: ${portal}.`;
  const ins = paymentInstructions(lodge);
  const viaPortal = lodge?.pixKey?.trim() ? ` Ou pague pelo seu portal: ${portal}.` : '';
  return ins ? ` Como pagar — ${ins.replace(/\n/g, ' | ')}.${viaPortal}` : '';
}

/** Texto de "como pagar" para o Modo Loja (chave Pix e/ou dados bancários da loja). Null se nada cadastrado. */
export function paymentInstructions(lodge: {
  pixKey?: string | null;
  bankName?: string | null;
  bankAgency?: string | null;
  bankAccount?: string | null;
} | null | undefined): string | null {
  if (!lodge) return null;
  const lines: string[] = [];
  if (lodge.pixKey) lines.push(`Pix (chave): ${lodge.pixKey}`);
  const bank = [lodge.bankName, lodge.bankAgency ? `Ag. ${lodge.bankAgency}` : null, lodge.bankAccount ? `Conta ${lodge.bankAccount}` : null].filter(Boolean);
  if (bank.length > 0) lines.push(`Depósito/TED: ${bank.join(' · ')}`);
  return lines.length > 0 ? lines.join('\n') : null;
}
