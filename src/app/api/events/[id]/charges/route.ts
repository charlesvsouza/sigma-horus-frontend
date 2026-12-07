import { logAudit } from '@/lib/audit';
import { eventGuard } from '../../shared';
import { generateEventCharges } from '@/lib/lodge-event-server';
import { withTenant } from '@/lib/prisma';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ id: string }> };

/** Gera a cobrança da cota (com Pix) para cada irmão marcado que ainda não tem. Tesouraria, Administrador e Venerável. */
export async function POST(_request: Request, { params }: Ctx) {
  const g = await eventGuard('charges');
  if (!g.ok) return g.res;
  const { id } = await params;
  const result = await withTenant(g.lodgeId, async (db) => {
    const r = await generateEventCharges(db, g.lodgeId, id);
    if (r.ok && r.created > 0) await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'CREATE', entity: 'lodge-event', entityId: id, metadata: { charges: r.created, skipped: r.skipped.length } });
    return r;
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
