import { auth } from '@/lib/auth';
import { cancelCredit } from '@/lib/member-credit-server';
import { requireLodgeAccess } from '@/lib/rbac';
import { NextResponse } from 'next/server';

// Desfaz um crédito lançado por engano (só se não foi usado nem está reservado).
export async function DELETE(_request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId || !session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await requireLodgeAccess(lodgeId, session.user.role, 'accounts', 'write');
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const { accountId } = await params;
  const r = await cancelCredit(lodgeId, String(session.user.id), accountId);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
