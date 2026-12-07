import { auth } from '@/lib/auth';
import { listEvents, defaultEventCharts } from '@/lib/lodge-event-server';
import { withTenant } from '@/lib/prisma';
import { canLodgeAccessFor, requireLodgeAccessAny } from '@/lib/rbac';
import EventosClient from './EventosClient';

// Server Component: eventos da loja (ágape, banquete, festa da Ordem…) com o resumo da prestação de contas.
export default async function EventosPage() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  const role = session?.user?.role ?? null;
  if (!lodgeId) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Sessão expirada.</p></main>;

  const read = await requireLodgeAccessAny(lodgeId, role, ['campaigns', 'accounts'], 'read');
  if (!read.ok) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Acesso negado.</p></main>;
  const who = { lodgeId, role, memberId: session?.user?.memberId ?? null };
  const canOrganize = (await canLodgeAccessFor(who, 'campaigns', 'write')) || (await canLodgeAccessFor(who, 'accounts', 'write'));

  const data = await withTenant(lodgeId, async (db) => {
    const [items, charts, defaults] = await Promise.all([
      listEvents(db, lodgeId),
      db.chartAccount.findMany({
        where: { lodgeId, active: true, isSolidarity: false, fundPurpose: null, isDues: false },
        select: { id: true, code: true, name: true, type: true },
        orderBy: { code: 'asc' },
      }),
      defaultEventCharts(db, lodgeId),
    ]);
    return { items, charts, defaults };
  });

  return <EventosClient items={data.items} charts={data.charts} defaults={data.defaults} canOrganize={canOrganize} />;
}
