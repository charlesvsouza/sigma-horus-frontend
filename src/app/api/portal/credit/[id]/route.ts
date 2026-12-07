import { auth } from '@/lib/auth';
import { decideCreditRequest } from '@/lib/member-credit-server';
import { PORTAL_WRITE_DENIED } from '@/lib/portal-dues';
import { requireLodgeAccess } from '@/lib/rbac';
import { NextResponse } from 'next/server';

// Portal: o irmão aceita (a baixa é feita na hora) ou recusa o pedido de uso do crédito dele.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  const memberId = session?.user?.memberId ? String(session.user.memberId) : null;
  if (!lodgeId || !memberId || !session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await requireLodgeAccess(lodgeId, session.user.role, 'portal', 'write');
  if (!access.ok) return NextResponse.json({ error: access.status === 403 ? PORTAL_WRITE_DENIED : access.error }, { status: access.status });

  const body = await request.json().catch(() => ({}));
  const decision = body?.decision === 'accept' ? 'accept' : body?.decision === 'decline' ? 'decline' : null;
  if (!decision) return NextResponse.json({ error: 'Responda aceitando ou recusando o pedido.' }, { status: 400 });
  const { id } = await params;
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
  const r = await decideCreditRequest(lodgeId, { userId: String(session.user.id), memberId, ip }, { requestId: id, decision, reason: String(body?.reason ?? '') });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
