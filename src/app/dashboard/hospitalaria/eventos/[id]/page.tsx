import { auth } from '@/lib/auth';
import { isEventChargeRole } from '@/lib/event-charge-access';
import { loadEventChannel } from '@/lib/event-pix-server';
import { loadEventDetail } from '@/lib/lodge-event-server';
import { canSeeEventFinance } from '@/lib/lodge-event';
import { withTenant } from '@/lib/prisma';
import { canLodgeAccessFor, requireLodgeAccessAny } from '@/lib/rbac';
import { getReportSignatories } from '@/lib/report-signatories';
import EventoClient from './EventoClient';

// Server Component: um evento — adesões dos irmãos, cobranças Pix das cotas, gastos, outras receitas,
// prestação de contas (imprimível) e encerramento com repasse da sobra ao Tronco.
export default async function EventoPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  const role = session?.user?.role ?? null;
  if (!lodgeId) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Sessão expirada.</p></main>;

  const read = await requireLodgeAccessAny(lodgeId, role, ['campaigns', 'accounts'], 'read');
  if (!read.ok) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Acesso negado.</p></main>;
  const who = { lodgeId, role, memberId: session?.user?.memberId ?? null };
  const canMoney = await canLodgeAccessFor(who, 'accounts', 'write');
  // Cobranças das cotas: Tesouraria e também Administrador e Venerável (lib/event-charge-access).
  const canCharge = canMoney || isEventChargeRole(role);
  const canOrganize = canMoney || (await canLodgeAccessFor(who, 'campaigns', 'write'));
  const finance = canSeeEventFinance(role);

  const data = await withTenant(lodgeId, async (db) => {
    const detail = await loadEventDetail(db, lodgeId, id, { finance });
    if (!detail) return null;
    const participantIds = detail.participants.map((p) => p.memberId);
    const [members, lodge, charts, bankAccounts, counterparties, signatures] = await Promise.all([
      db.member.findMany({
        where: { lodgeId, OR: [{ status: 'active' }, { id: { in: participantIds } }] },
        select: { id: true, name: true, status: true },
        orderBy: { name: 'asc' },
      }),
      db.lodge.findUnique({ where: { id: lodgeId }, select: { name: true, crestUrl: true } }),
      db.chartAccount.findMany({
        where: { lodgeId, active: true, isSolidarity: false, fundPurpose: null, isDues: false },
        select: { id: true, code: true, name: true, type: true },
        orderBy: { code: 'asc' },
      }),
      canMoney
        ? db.financialAccount.findMany({ where: { lodgeId, active: true }, select: { id: true, name: true, isDefault: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] })
        : Promise.resolve([]),
      canMoney
        ? db.counterparty.findMany({ where: { lodgeId, active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
        : Promise.resolve([]),
      getReportSignatories(db, lodgeId, { at: new Date(detail.date) }),
    ]);
    return { detail, members, lodge, charts, bankAccounts, counterparties, signatures };
  });
  const channel = await loadEventChannel(lodgeId);
  if (!data) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Evento não encontrado.</p></main>;

  return (
    <EventoClient
      event={data.detail}
      members={data.members}
      charts={data.charts}
      bankAccounts={data.bankAccounts}
      counterparties={data.counterparties}
      lodgeName={data.lodge?.name ?? 'Loja'}
      crestUrl={data.lodge?.crestUrl ?? null}
      signatures={data.signatures}
      channel={channel}
      issuedBy={session?.user?.name ?? null}
      canOrganize={canOrganize}
      canMoney={canMoney}
      canCharge={canCharge}
      finance={finance}
    />
  );
}
