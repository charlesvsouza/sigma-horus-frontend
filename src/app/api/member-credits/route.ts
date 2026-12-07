import { auth } from '@/lib/auth';
import { isCreditOrigin } from '@/lib/member-credit';
import { listCreditMembers, registerCredit } from '@/lib/member-credit-server';
import { parseDateInput } from '@/lib/date-only';
import { requireLodgeAccess } from '@/lib/rbac';
import { NextResponse } from 'next/server';

// Créditos dos irmãos (Tesouraria): lista de quem tem crédito e registro manual de um crédito novo.
export async function GET() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await requireLodgeAccess(lodgeId, session?.user?.role, 'accounts', 'read');
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  return NextResponse.json({ members: await listCreditMembers(lodgeId) });
}

export async function POST(request: Request) {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId || !session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const access = await requireLodgeAccess(lodgeId, session.user.role, 'accounts', 'write');
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const body = await request.json().catch(() => ({}));
  const paidAt = parseDateInput(body?.paidAt);
  if (!paidAt) return NextResponse.json({ error: 'Informe a data em que o dinheiro entrou.' }, { status: 400 });
  if (!isCreditOrigin(body?.origin)) return NextResponse.json({ error: 'Escolha a origem do crédito.' }, { status: 400 });
  const r = await registerCredit(lodgeId, String(session.user.id), {
    memberId: String(body?.memberId ?? ''), amount: Number(body?.amount), paidAt, bankAccountId: String(body?.bankAccountId ?? ''),
    origin: body.origin, note: String(body?.note ?? ''), method: String(body?.method ?? 'pix'),
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, accountId: r.accountId });
}
