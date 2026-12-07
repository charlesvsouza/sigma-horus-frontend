import { logAudit } from '@/lib/audit';
import { eventGuard, type EventGuard } from '../../shared';
import { withTenant } from '@/lib/prisma';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ id: string }> };

/**
 * Vincula ao evento um lançamento que já existe em Contas (gasto pago antes de o evento ser criado,
 * convite vendido a visitante…) ou desfaz o vínculo. O lançamento continua igual no caixa: só passa
 * (ou deixa de) contar na prestação de contas do evento.
 *  GET              → lançamentos sem evento, dos 120 dias em torno da data do evento, para escolher.
 *  POST { accountId }   → vincula.   DELETE { accountId } → desvincula.
 */
export async function GET(_request: Request, { params }: Ctx) {
  const g = await eventGuard('money');
  if (!g.ok) return g.res;
  const { id } = await params;
  const items = await withTenant(g.lodgeId, async (db) => {
    const e = await db.lodgeEvent.findFirst({ where: { id, lodgeId: g.lodgeId }, select: { date: true } });
    if (!e) return null;
    const day = 24 * 3600 * 1000;
    const rows = await db.account.findMany({
      where: {
        lodgeId: g.lodgeId, eventId: null, eventParticipant: null,
        dueDate: { gte: new Date(e.date.getTime() - 90 * day), lte: new Date(e.date.getTime() + 30 * day) },
        approvalStatus: { not: 'rejected' },
        chartAccount: { isSolidarity: false, fundPurpose: null, isDues: false },
      },
      select: { id: true, type: true, title: true, amount: true, dueDate: true, status: true, counterpartyName: true, member: { select: { name: true } }, chartAccount: { select: { code: true } } },
      orderBy: { dueDate: 'desc' },
      take: 200,
    });
    return rows.map((a) => ({
      id: a.id, type: a.type, title: a.title, amount: Number(a.amount), dueDate: a.dueDate.toISOString(), status: a.status,
      who: a.counterpartyName ?? a.member?.name ?? null, code: a.chartAccount?.code ?? null,
    }));
  });
  if (!items) return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
  return NextResponse.json({ items });
}

async function setLink(request: Request, { params }: Ctx, link: boolean, g: Extract<EventGuard, { ok: true }>) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const accountId = typeof body?.accountId === 'string' ? body.accountId : '';
  if (!accountId) return NextResponse.json({ error: 'Escolha o lançamento.' }, { status: 400 });

  const result = await withTenant(g.lodgeId, async (db) => {
    const e = await db.lodgeEvent.findFirst({ where: { id, lodgeId: g.lodgeId }, select: { status: true, surplusOutAccountId: true, surplusTroncoAccountId: true } });
    if (!e) return { status: 404, error: 'Evento não encontrado.' } as const;
    if (e.status !== 'open') return { status: 409, error: 'O evento não está em andamento: reabra para mexer nos lançamentos.' } as const;
    const a = await db.account.findFirst({ where: { id: accountId, lodgeId: g.lodgeId }, select: { id: true, eventId: true, title: true, eventParticipant: { select: { id: true } } } });
    if (!a) return { status: 404, error: 'Lançamento não encontrado.' } as const;
    if (link) {
      if (a.eventId) return { status: 409, error: a.eventId === id ? 'Este lançamento já está no evento.' : 'Este lançamento já está vinculado a outro evento.' } as const;
      await db.account.update({ where: { id: a.id }, data: { eventId: id } });
    } else {
      if (a.eventId !== id) return { status: 409, error: 'Este lançamento não é deste evento.' } as const;
      if (a.eventParticipant) return { status: 409, error: 'É a cota de um irmão que aderiu: para tirar, cancele a cobrança em Cobranças.' } as const;
      await db.account.update({ where: { id: a.id }, data: { eventId: null } });
    }
    await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'UPDATE', entity: 'lodge-event', entityId: id, metadata: { [link ? 'linked' : 'unlinked']: a.id, title: a.title } });
    return { ok: true } as const;
  });
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true });
}

export async function POST(request: Request, ctx: Ctx) {
  const g = await eventGuard('money');
  if (!g.ok) return g.res;
  return setLink(request, ctx, true, g);
}

export async function DELETE(request: Request, ctx: Ctx) {
  const g = await eventGuard('money');
  if (!g.ok) return g.res;
  return setLink(request, ctx, false, g);
}
