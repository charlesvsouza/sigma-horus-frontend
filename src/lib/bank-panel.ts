import { asaasSituation, ASAAS_SITUATION_LABEL, type AsaasSituation } from '@/lib/asaas-panel';
import { round2, sumMoney } from '@/lib/money';

// Painel do banco (Modo Banco): situação de cada cobrança emitida pela API do banco e o resumo do
// período. Regras puras (sem Prisma) — a página só carrega os dados e chama estas funções.
// A situação segue a mesma regra do painel do Asaas (aguardando / vencida / paga e baixada / cancelada).

export type BankSituation = AsaasSituation;
export const BANK_SITUATION_LABEL: Record<BankSituation, string> = ASAAS_SITUATION_LABEL;

/** Situação da cobrança emitida no banco. `today` é a data-só-dia (00:00 UTC) de hoje em Brasília. */
export function bankSituation(status: string, dueDate: Date, today: Date): BankSituation {
  return asaasSituation(status, dueDate, today);
}

export interface BankPanelRow {
  situation: BankSituation;
  amount: number;
  /** Paga, mas a baixa não veio da consulta automática ao banco (Tesouraria deu a baixa à mão). */
  manual?: boolean;
}

export interface BankPanelSummary {
  count: number;
  waiting: { count: number; total: number };
  overdue: { count: number; total: number };
  settled: { count: number; total: number; manual: number };
  cancelled: { count: number };
}

export function summarizeBankRows(rows: BankPanelRow[]): BankPanelSummary {
  const by = (s: BankSituation) => rows.filter((r) => r.situation === s);
  const total = (list: BankPanelRow[]) => round2(sumMoney(list.map((r) => r.amount)));
  const settled = by('settled');
  return {
    count: rows.length,
    waiting: { count: by('waiting').length, total: total(by('waiting')) },
    overdue: { count: by('overdue').length, total: total(by('overdue')) },
    settled: { count: settled.length, total: total(settled), manual: settled.filter((r) => r.manual).length },
    cancelled: { count: by('cancelled').length },
  };
}

export type BankHealthLevel = 'ok' | 'warn' | 'danger';

/**
 * Saúde da integração para o topo do painel: o que impede (ou vai impedir) a emissão e a baixa
 * automática, em linguagem de gente. Primeiro o mais grave.
 */
export function bankHealth(input: {
  status: string;
  hasSettlementAccount: boolean;
  certStatus: 'ok' | 'renew' | 'expired' | null;
  certDaysLeft: number | null;
  lastError: string | null;
  lastPollAt: Date | null;
  now: Date;
}): { level: BankHealthLevel; message: string }[] {
  const out: { level: BankHealthLevel; message: string }[] = [];
  if (input.status === 'pending') out.push({ level: 'danger', message: 'A integração aguarda credenciais (client_id, client_secret e certificado). Sem elas o banco não emite.' });
  else if (input.status === 'error') out.push({ level: 'danger', message: `A última validação com o banco falhou${input.lastError ? `: ${input.lastError}` : ''}. Revise as credenciais em Integrações.` });
  else if (input.status === 'disabled') out.push({ level: 'danger', message: 'A integração com o banco está desligada. Nada é emitido nem baixado automaticamente.' });
  if (input.certStatus === 'expired') out.push({ level: 'danger', message: 'O certificado do banco venceu. É preciso gerar um novo e salvar em Integrações.' });
  else if (input.certStatus === 'renew') out.push({ level: 'warn', message: `O certificado do banco vence em ${input.certDaysLeft ?? 0} dia(s). Renove antes do vencimento.` });
  if (!input.hasSettlementAccount) out.push({ level: 'danger', message: 'Falta escolher a conta corrente onde caem os Pix (Configurações da loja → Recebimento das cobranças).' });
  if (input.status === 'active') {
    const hours = input.lastPollAt ? (input.now.getTime() - input.lastPollAt.getTime()) / 3_600_000 : null;
    if (hours == null) out.push({ level: 'warn', message: 'A consulta automática ao banco ainda não rodou. As baixas aparecem depois da primeira consulta.' });
    // O cron roda de hora em hora: mais de 6 horas parado já é sinal de problema.
    else if (hours > 6) out.push({ level: 'warn', message: `A consulta automática ao banco não roda há ${Math.floor(hours)} hora(s). Pagamentos podem estar sem baixa.` });
  }
  return out;
}
