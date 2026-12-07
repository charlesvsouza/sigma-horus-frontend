import { auth } from '@/lib/auth';
import { loadMemberCredit } from '@/lib/member-credit-server';
import { requireLodgeAccess } from '@/lib/rbac';
import { NextResponse } from 'next/server';

// Crédito de um irmão para a Tesouraria: saldo, entradas, pedidos e captações em aberto.
export async function GET(_request: Request, { params }: { params: Promise<{ memberId: string }> }) {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await requireLodgeAccess(lodgeId, session?.user?.role, 'accounts', 'read');
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const { memberId } = await params;
  const detail = await loadMemberCredit(lodgeId, memberId, { forTreasury: true });
  if (!detail) return NextResponse.json({ error: 'Irmão não encontrado.' }, { status: 404 });
  return NextResponse.json(detail);
}
