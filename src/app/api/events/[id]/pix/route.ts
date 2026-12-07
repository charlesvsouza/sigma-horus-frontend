import { singleReminderLogTitle } from '@/lib/charge-reminder';
import { loadReminderContext, sendReminder } from '@/lib/charge-reminder-server';
import { eventKindLabel } from '@/lib/lodge-event';
import { prepareEventQuotaPix } from '@/lib/event-pix-server';
import { withTenant } from '@/lib/prisma';
import { WHATSAPP_MANUAL_CHANNEL, whatsAppLogTitle } from '@/lib/whatsapp-link';
import { NextResponse } from 'next/server';
import { eventGuard } from '../../shared';

// Pix (QR code) das cotas do evento, sempre pelo modo de recebimento da loja (lib/event-pix-server).
// Tesouraria, Administrador e Venerável (eventGuard('charges')).
//  POST { invoiceId, action: 'prepare' } → QR + copia e cola + mensagem pronta (no modo com provedor, emite em Pix se preciso).
//  POST { invoiceId, action: 'email' }   → prepara e envia por e-mail, com o Pix copia e cola no corpo.
//  POST ?invoiceId=… { text }            → registra que a mensagem foi aberta no WhatsApp (janela de envio).
//  PATCH ?invoiceId=… { logId, sent }    → confirmação do envio pelo WhatsApp.

const MAX_TEXT = 4000;
type Ctx = { params: Promise<{ id: string }> };

async function eventLabel(lodgeId: string, eventId: string) {
  const e = await withTenant(lodgeId, (db) => db.lodgeEvent.findFirst({ where: { id: eventId, lodgeId }, select: { title: true, kind: true, kindOther: true } }));
  return e ? `${eventKindLabel(e.kind, e.kindOther)}: ${e.title}` : null;
}

export async function POST(request: Request, { params }: Ctx) {
  const g = await eventGuard('charges');
  if (!g.ok) return g.res;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const queryInvoice = new URL(request.url).searchParams.get('invoiceId');
  const invoiceId = typeof body?.invoiceId === 'string' && body.invoiceId ? body.invoiceId : queryInvoice;
  if (!invoiceId) return NextResponse.json({ error: 'Informe a cobrança.' }, { status: 400 });
  const label = await eventLabel(g.lodgeId, id);
  if (!label) return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });

  const prepared = await prepareEventQuotaPix(g.lodgeId, id, invoiceId, g.userId, label);
  if (!prepared.ok) return NextResponse.json({ error: prepared.error }, { status: prepared.status });
  const pix = prepared.pix;

  // Registro do WhatsApp (vem da janela de envio, com o texto que o usuário abriu no wa.me).
  if (!body?.action && typeof body?.text === 'string') {
    const log = await withTenant(g.lodgeId, (db) => db.messageLog.create({
      select: { id: true },
      data: { lodgeId: g.lodgeId, memberId: pix.memberId, channel: WHATSAPP_MANUAL_CHANNEL, title: whatsAppLogTitle(pix.number), content: body.text.slice(0, MAX_TEXT), status: 'handed-off' },
    }));
    return NextResponse.json({ success: true, logId: log.id });
  }

  if (body?.action === 'email') {
    if (!pix.email) return NextResponse.json({ error: `${pix.memberName} não tem e-mail cadastrado.` }, { status: 400 });
    const ctx = await loadReminderContext(g.lodgeId, { scope: 'all', invoiceId });
    const group = ctx?.groups[0];
    if (!ctx || !group) return NextResponse.json({ error: 'Esta cota não tem saldo em aberto.' }, { status: 409 });
    // O e-mail leva o Pix do evento (mesmo código do QR), em qualquer modo — não o link de pagamento.
    const eventGroup = { ...group, items: group.items.map((it) => (it.invoiceId === invoiceId ? { ...it, pixCopyPaste: pix.pixCopyPaste, payUrl: null } : it)) };
    const sent = await sendReminder(g.lodgeId, ctx, eventGroup, singleReminderLogTitle(pix.number));
    if (sent.status === 'failed') return NextResponse.json({ error: sent.detail ?? 'Falha ao enviar o e-mail.' }, { status: 502 });
    return NextResponse.json({ success: true, channelLabel: pix.channelLabel });
  }

  return NextResponse.json({ pix });
}

export async function PATCH(request: Request, { params }: Ctx) {
  const g = await eventGuard('charges');
  if (!g.ok) return g.res;
  const { id } = await params;
  const invoiceId = new URL(request.url).searchParams.get('invoiceId') ?? '';
  const body = await request.json().catch(() => ({}));
  const logId = typeof body?.logId === 'string' ? body.logId : '';
  if (!invoiceId || !logId || typeof body?.sent !== 'boolean') return NextResponse.json({ error: 'Informe o registro e se a mensagem foi enviada.' }, { status: 400 });

  const result = await withTenant(g.lodgeId, async (db) => {
    const invoice = await db.invoice.findFirst({ where: { id: invoiceId, lodgeId: g.lodgeId, account: { eventId: id } }, select: { number: true } });
    if (!invoice) return 'not-found' as const;
    const log = await db.messageLog.findFirst({
      where: { id: logId, lodgeId: g.lodgeId, channel: WHATSAPP_MANUAL_CHANNEL, title: whatsAppLogTitle(invoice.number), status: 'handed-off' },
      select: { id: true },
    });
    if (!log) return 'not-found' as const;
    if (body.sent) await db.messageLog.update({ where: { id: log.id }, data: { status: 'sent' } });
    else await db.messageLog.delete({ where: { id: log.id } });
    return 'ok' as const;
  });
  if (result === 'not-found') return NextResponse.json({ error: 'Registro de envio não encontrado.' }, { status: 404 });
  return NextResponse.json({ success: true });
}
