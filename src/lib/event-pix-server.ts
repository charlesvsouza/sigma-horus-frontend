import QRCode from 'qrcode';
import { AGREEMENT_ITEM_MESSAGE, agreementDebtAccountIds } from '@/lib/agreement-items';
import { emitInvoiceCharge } from '@/lib/asaas-charge';
import { BANK_INTEGRATION_SELECT, resolveBillingProvider } from '@/lib/billing-provider-registry';
import { chargeUrgency, invoiceOpenBalance, whatsAppChargeMessage } from '@/lib/charge-notice';
import { lateChargeConfig, lateChargeSentence, pixAmount } from '@/lib/late-charge';
import { brl } from '@/lib/currency';
import { buildPixPayload } from '@/lib/pix';
import { CLOSED_INVOICE_STATUSES } from '@/lib/portal-invoice';
import { withTenant } from '@/lib/prisma';
import { normalizeWhatsAppPhone } from '@/lib/whatsapp-link';
import { eventChannelOf, type EventChannelInfo, type EventPixChannel } from '@/lib/event-pix-channel';

export type { EventChannelInfo, EventPixChannel };

// Pix das cotas de evento (decisão do dono, 07/12/2026): evento se paga por Pix com QR code, e sempre
// pelo modo de recebimento que a LOJA escolheu — nunca um modo imposto pelo evento:
//  - Modo Loja → Pix na chave da própria loja (QR estático com o valor e o número da cobrança no txid);
//    a baixa é da Tesouraria (extrato ou "Já paguei").
//  - Modo Asaas → cobrança emitida no Asaas SEMPRE em Pix (nunca boleto, mesmo que o padrão da loja seja
//    boleto); baixa automática pelo webhook.
//  - Modo Banco → Pix emitido pela API do banco da loja (Itaú ou outro do catálogo); baixa automática
//    pela consulta ao banco (cron bank-settle).

const LODGE_BILLING_SELECT = {
  name: true, tradeName: true, city: true, pixKey: true, collectionMode: true,
  asaasApiKeyEnc: true, asaasEnv: true, asaasSettlementAccountId: true,
  chargeLateFeesOnPix: true, lateFeePercent: true, lateInterestPercentMonth: true,
  bankIntegrations: { select: { ...BANK_INTEGRATION_SELECT, settlementAccountId: true } },
} as const;

export async function loadEventChannel(lodgeId: string): Promise<EventChannelInfo> {
  const lodge = await withTenant(lodgeId, (db) => db.lodge.findUnique({ where: { id: lodgeId }, select: LODGE_BILLING_SELECT }));
  return eventChannelOf(lodge);
}

export interface QuotaPix {
  invoiceId: string;
  number: string;
  memberId: string;
  memberName: string;
  phone: string | null;
  rawPhone: string | null;
  email: string | null;
  amount: number;
  overdue: boolean;
  channel: EventPixChannel;
  channelLabel: string;
  pixCopyPaste: string;
  qrImage: string;
  /** Mensagem pronta (WhatsApp/e-mail) com o Pix copia e cola. */
  text: string;
}

export type QuotaPixResult = { ok: true; pix: QuotaPix } | { ok: false; status: number; error: string };

const toDataUrl = (payload: string) => QRCode.toDataURL(payload, { margin: 1, width: 280, errorCorrectionLevel: 'M' });

/**
 * Prepara o Pix (QR + copia e cola) da cota de um irmão no evento, pelo modo da loja. No modo com
 * provedor, emite a cobrança em Pix se ainda não foi emitida (ou se o saldo mudou por pagamento parcial).
 */
export async function prepareEventQuotaPix(lodgeId: string, eventId: string, invoiceId: string, actorId: string, eventLabel: string): Promise<QuotaPixResult> {
  const ctx = await withTenant(lodgeId, async (db) => {
    const invoice = await db.invoice.findFirst({
      where: { id: invoiceId, lodgeId },
      select: {
        id: true, number: true, amount: true, dueDate: true, status: true, accountId: true, asaasPaymentId: true, chargeProvider: true, chargeExternalId: true, pixCopiaECola: true,
        member: { select: { id: true, name: true, phone: true, email: true } },
        account: { select: { eventId: true, amount: true, status: true, payments: { select: { amount: true } }, eventParticipant: { select: { id: true } } } },
      },
    });
    const lodge = await db.lodge.findUnique({ where: { id: lodgeId }, select: LODGE_BILLING_SELECT });
    const inAgreement = invoice ? (await agreementDebtAccountIds(db, lodgeId)).has(invoice.accountId) : false;
    return { invoice, lodge, inAgreement };
  });
  const { invoice, lodge } = ctx;
  if (!invoice || !lodge) return { ok: false, status: 404, error: 'Cobrança não encontrada.' };
  if (invoice.account?.eventId !== eventId || !invoice.account.eventParticipant) return { ok: false, status: 409, error: 'Esta cobrança não é cota deste evento.' };
  if (ctx.inAgreement) return { ok: false, status: 409, error: AGREEMENT_ITEM_MESSAGE };
  if (CLOSED_INVOICE_STATUSES.includes(invoice.status)) return { ok: false, status: 409, error: 'Esta cobrança já está paga ou cancelada.' };
  if (!invoice.member) return { ok: false, status: 400, error: 'A cobrança não está ligada a um irmão.' };
  const balance = invoiceOpenBalance(Number(invoice.amount), invoice.account);
  if (balance <= 0) return { ok: false, status: 409, error: 'Esta cota não tem saldo em aberto.' };

  const info = eventChannelOf(lodge);
  if (info.problem) return { ok: false, status: 409, error: info.problem };
  const overdue = chargeUrgency(invoice.dueDate, invoice.status) === 'overdue';
  let payload: string;
  let qrImage: string;
  let amount = balance;
  let lateLine: string | null = null;

  if (info.channel === 'lodge') {
    // Multa e juros no Pix, se a loja cobra (mesma regra do WhatsApp e do lembrete por e-mail).
    const pix = pixAmount(balance, invoice.dueDate, lateChargeConfig(lodge));
    amount = pix.total;
    lateLine = lateChargeSentence(pix, brl);
    payload = buildPixPayload({ key: lodge.pixKey!.trim(), name: lodge.tradeName || lodge.name || 'Loja', city: lodge.city, amount: pix.total, txid: invoice.number });
    qrImage = await toDataUrl(payload);
  } else {
    const provider = resolveBillingProvider(lodge)!;
    const partial = invoice.account.payments.length > 0;
    let existing = null;
    // Já emitida e sem pagamento parcial no meio: mostra o mesmo Pix (reemitir trocaria um código que o irmão talvez já tenha).
    if (invoice.status === 'billed' && !partial) {
      if (provider.id === 'asaas' && invoice.asaasPaymentId) {
        existing = await provider.fetchPixQr(invoice.asaasPaymentId).catch(() => null);
      } else if (invoice.chargeProvider === provider.id && invoice.chargeExternalId) {
        // Banco: o "copia e cola" já está guardado; sem ele, busca o QR da mesma cobrança (mesmo txid).
        existing = invoice.pixCopiaECola
          ? { payload: invoice.pixCopiaECola, encodedImage: '' }
          : await provider.fetchPixQr(invoice.chargeExternalId).catch(() => null);
      }
    }
    let qr = existing;
    if (!qr?.payload) {
      const emitted = await emitInvoiceCharge({ lodgeId, invoiceId, actorId, billingType: 'PIX', value: balance });
      if (!emitted.ok) {
        const error = emitted.code === 'invalid_billingType'
          ? `A conta do ${provider.label} da loja ainda não tem o Pix liberado. Evento é pago por Pix: libere o Pix no ${provider.label} e tente de novo.`
          : emitted.error;
        return { ok: false, status: emitted.status, error };
      }
      qr = emitted.pix;
    }
    if (!qr?.payload) return { ok: false, status: 502, error: `O ${provider.label} não devolveu o QR do Pix desta cobrança. Tente de novo em instantes.` };
    payload = qr.payload;
    qrImage = qr.encodedImage ? `data:image/png;base64,${qr.encodedImage}` : await toDataUrl(payload);
  }

  const notice = whatsAppChargeMessage({
    memberName: invoice.member.name, number: invoice.number, amount: lateLine ? balance : amount, dueDate: invoice.dueDate, overdue,
    pixCopyPaste: payload, lateChargeSentence: lateLine,
  });
  return {
    ok: true,
    pix: {
      invoiceId: invoice.id,
      number: invoice.number,
      memberId: invoice.member.id,
      memberName: invoice.member.name,
      phone: normalizeWhatsAppPhone(invoice.member.phone),
      rawPhone: invoice.member.phone ?? null,
      email: invoice.member.email?.trim() || null,
      amount,
      overdue,
      channel: info.channel,
      channelLabel: info.label,
      pixCopyPaste: payload,
      qrImage,
      text: `Cota do evento ${eventLabel}.\n\n${notice}`,
    },
  };
}
