import { resolveBillingProvider } from '@/lib/billing-provider-registry';
import { isBankMode, isProviderMode } from '@/lib/collection';

// De onde sai o Pix das cotas de evento: sempre o modo de recebimento que a LOJA escolheu
// (decisão do dono, 07/12/2026). Sem banco de dados, para dar para testar (lib/event-pix-server usa).

export type EventPixChannel = 'lodge' | 'provider';

export interface EventChannelInfo {
  channel: EventPixChannel;
  /** "Modo Loja", "Asaas", "Itaú"… */
  label: string;
  /** Explicação curta para a tela (de onde sai o Pix e como é a baixa). */
  hint: string;
  /** Problema que impede gerar o Pix hoje (sem chave Pix, provedor não conectado…). */
  problem: string | null;
}

export type LodgeBilling = {
  pixKey: string | null; collectionMode: string | null; asaasSettlementAccountId: string | null;
  bankIntegrations?: Array<NonNullable<NonNullable<Parameters<typeof resolveBillingProvider>[0]>['bankIntegrations']>[number] & { settlementAccountId?: string | null }> | null;
} & Parameters<typeof resolveBillingProvider>[0];

/** De onde sai o Pix das cotas, conforme o modo de recebimento da loja. */
export function eventChannelOf(lodge: LodgeBilling | null): EventChannelInfo {
  if (!isProviderMode(lodge)) {
    return {
      channel: 'lodge',
      label: 'Modo Loja',
      hint: 'O Pix sai na chave Pix da loja, com o valor da cota. O dinheiro cai direto na conta da loja e a baixa é feita pela Tesouraria (extrato ou aviso “Já paguei”).',
      problem: lodge?.pixKey?.trim() ? null : 'A loja não tem chave Pix cadastrada. Cadastre em Configurações da loja → Recebimento para enviar o QR Pix.',
    };
  }
  const bankMode = isBankMode(lodge);
  const provider = resolveBillingProvider(lodge);
  if (!provider) {
    return bankMode
      ? { channel: 'provider', label: 'Banco', hint: '', problem: 'A loja está no Modo Banco, mas o banco não está conectado (ou aguarda credenciais). Confira em Integrações → Cobrança pelo banco.' }
      : { channel: 'provider', label: 'Asaas', hint: '', problem: 'A loja está no Modo Asaas, mas o Asaas não está conectado. Configure em Integrações.' };
  }
  const settlementMissing = bankMode
    ? !lodge?.bankIntegrations?.some((b) => b.status === 'active' && b.settlementAccountId)
    : !lodge?.asaasSettlementAccountId;
  return {
    channel: 'provider',
    label: provider.label,
    hint: bankMode
      ? `O Pix é emitido pelo ${provider.label} (QR code com o valor da cota), cai direto na conta da loja e a baixa é automática.`
      : `O Pix é emitido no ${provider.label} (QR code com o valor da cota) e a baixa é automática quando o irmão paga.`,
    problem: settlementMissing
      ? bankMode
        ? 'Escolha a conta corrente onde caem os Pix do banco em Configurações da loja → Recebimento das cobranças.'
        : 'Escolha a conta corrente que recebe o repasse do Asaas em Configurações da loja → Recebimento das cobranças.'
      : null,
  };
}

