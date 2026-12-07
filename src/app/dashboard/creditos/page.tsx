import { auth } from '@/lib/auth';
import { withTenant } from '@/lib/prisma';
import { canLodgeAccessFor, requireLodgeAccess } from '@/lib/rbac';
import { listCreditMembers } from '@/lib/member-credit-server';
import CreditosClient from './CreditosClient';

// Server Component: créditos dos irmãos na loja (adiantamentos, pagamentos a maior). A Tesouraria avalia,
// registra e pede o uso do crédito para quitar captações; a baixa só sai com o aceite do irmão no portal.
export default async function CreditosPage() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Sessão expirada.</p></main>;
  const access = await requireLodgeAccess(lodgeId, session?.user?.role, 'accounts', 'read');
  if (!access.ok) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Acesso negado.</p></main>;
  const canWrite = await canLodgeAccessFor({ lodgeId, role: session?.user?.role, memberId: null }, 'accounts', 'write');

  const [rows, data] = await Promise.all([
    listCreditMembers(lodgeId),
    withTenant(lodgeId, async (db) => ({
      members: await db.member.findMany({ where: { lodgeId, status: { not: 'inactive' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      banks: await db.financialAccount.findMany({ where: { lodgeId, active: true, isInvestment: false, purpose: 'general' }, select: { id: true, name: true, isDefault: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }),
    })),
  ]);

  return <CreditosClient rows={rows} members={data.members} banks={data.banks} canWrite={canWrite} />;
}
