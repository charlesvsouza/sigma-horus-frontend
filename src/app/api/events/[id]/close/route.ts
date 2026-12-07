import { logAudit } from '@/lib/audit';
import { parseDateInput, todayBR } from '@/lib/date-only';
import { eventGuard } from '../../shared';
import { closeEvent, reopenEvent } from '@/lib/lodge-event-server';
import { withTenant } from '@/lib/prisma';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ id: string }> };

/**
 * { action: 'close', bankAccountId?, date? } → encerra (com sobra: repasse ao Tronco na data e no banco/caixa informados).
 * { action: 'reopen' }                      → reabre e desfaz o repasse.
 */
export async function POST(request: Request, { params }: Ctx) {
  const g = await eventGuard('money');
  if (!g.ok) return g.res;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));

  if (body?.action === 'reopen') {
    const r = await withTenant(g.lodgeId, async (db) => {
      const res = await reopenEvent(db, g.lodgeId, id, g.userId);
      if (res.ok) await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'UPDATE', entity: 'lodge-event', entityId: id, metadata: { status: 'open', reopened: true } });
      return res;
    });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ success: true });
  }

  const date = body?.date ? parseDateInput(body.date) : todayBR();
  if (!date) return NextResponse.json({ error: 'Data do repasse inválida.' }, { status: 400 });
  const bankAccountId = typeof body?.bankAccountId === 'string' && body.bankAccountId ? body.bankAccountId : null;
  const r = await withTenant(g.lodgeId, async (db) => {
    const res = await closeEvent(db, g.lodgeId, id, { userId: g.userId, bankAccountId, date });
    if (res.ok) await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'UPDATE', entity: 'lodge-event', entityId: id, metadata: { status: 'closed', surplus: res.surplus, lodgeShare: res.lodgeShare } });
    return res;
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r);
}
