import { auth } from '@/lib/auth';
import { createCreditRequest } from '@/lib/member-credit-server';
import { requireLodgeAccess } from '@/lib/rbac';
import { NextResponse } from 'next/server';

// Pedido da Tesouraria para quitar captações com o crédito do irmão (fica aguardando o aceite dele no portal).
export async function POST(request: Request) {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId || !session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await requireLodgeAccess(lodgeId, session.user.role, 'accounts', 'write');
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const body = await request.json().catch(() => ({}));
  const items = Array.isArray(body?.items)
    ? (body.items as { accountId?: unknown; amount?: unknown }[]).map((i) => ({ accountId: String(i?.accountId ?? ''), amount: Number(i?.amount) }))
    : [];
  const r = await createCreditRequest(lodgeId, { id: String(session.user.id), name: session.user.name ?? null }, {
    memberId: String(body?.memberId ?? ''), items, note: String(body?.note ?? ''),
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, requestId: r.requestId });
}
