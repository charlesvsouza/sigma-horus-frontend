import { auth } from '@/lib/auth';
import { loadMemberCredit } from '@/lib/member-credit-server';
import { requireLodgeAccess } from '@/lib/rbac';
import { NextResponse } from 'next/server';

// Portal: o crédito do PRÓPRIO irmão e os pedidos da Tesouraria aguardando o aceite dele.
export async function GET() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  const memberId = session?.user?.memberId ? String(session.user.memberId) : null;
  if (!lodgeId || !memberId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await requireLodgeAccess(lodgeId, session?.user?.role, 'portal', 'read');
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  const detail = await loadMemberCredit(lodgeId, memberId, { forTreasury: false });
  if (!detail) return NextResponse.json({ balance: null, entries: [], requests: [] });
  return NextResponse.json({ balance: detail.balance, entries: detail.entries, requests: detail.requests });
}
