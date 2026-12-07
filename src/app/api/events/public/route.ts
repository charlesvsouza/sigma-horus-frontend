import { auth } from '@/lib/auth';
import { listEvents, loadEventDetail } from '@/lib/lodge-event-server';
import { withTenant } from '@/lib/prisma';
import { requireLodgeAccess } from '@/lib/rbac';
import { NextResponse } from 'next/server';

// Prestação de contas dos eventos para todos os irmãos (Meu portal → Hospitalaria). Decisão do dono
// (07/12/2026): totais e gastos, sem dizer quem pagou ou deixou de pagar — nenhum nome de irmão sai daqui.
export async function GET() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId) return NextResponse.json({ items: [] });
  const access = await requireLodgeAccess(lodgeId, session?.user?.role, 'portal', 'read');
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const items = await withTenant(lodgeId, async (db) => {
    const list = await listEvents(db, lodgeId, { publicOnly: true });
    const details = await Promise.all(list.slice(0, 20).map((e) => loadEventDetail(db, lodgeId, e.id, { finance: false, withParticipants: false })));
    return details.filter((d) => d !== null).map((d) => ({
      id: d.id,
      title: d.title,
      kindLabel: d.kindLabel,
      date: d.date,
      status: d.status,
      participants: list.find((e) => e.id === d.id)?.participants ?? 0,
      summary: d.summary,
      costs: d.costs.map((c) => ({ id: c.id, title: c.title, counterpartyName: c.counterpartyName, amount: c.amount, paid: c.paid })),
    }));
  });
  return NextResponse.json({ items });
}
