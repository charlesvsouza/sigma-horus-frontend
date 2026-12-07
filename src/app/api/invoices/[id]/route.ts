import { auth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { withTenant } from '@/lib/prisma';
import { requireLodgeAccess } from '@/lib/rbac';
import { eventQuotaAccess } from '@/lib/event-charge-access';
import { syncMemberBlock } from '@/lib/member-block-sync';
import { NextResponse } from 'next/server';

// Cancela uma cobrança individual (não afeta a Account nem pagamentos já
// registrados — só remove o "título" de cobrança gerado). Bloqueada se já paga.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId;
  const role = session?.user?.role;
  if (!lodgeId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  // Cota de evento: Administrador e Venerável também cancelam (lib/event-charge-access).
  const access = await eventQuotaAccess(String(lodgeId), role, [id], await requireLodgeAccess(String(lodgeId), role, 'accounts', 'write'));
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const result = await withTenant(String(lodgeId), async (db) => {
    const invoice = await db.invoice.findFirst({ where: { id, lodgeId: String(lodgeId) } });
    if (!invoice) return { error: 'notfound' as const };
    if (invoice.status === 'paid') return { error: 'paid' as const };

    await db.invoice.delete({ where: { id } });

    // Lançamento 1:1 gerado pela cobrança: sai junto (se não houver pagamento nem
    // outra cobrança nele) — senão ficaria pendente e, sendo mensalidade, o Art. 002
    // passaria a contá-lo como dívida. Conta compartilhada (em massa antiga, sem
    // membro) ou com pagamento é preservada.
    const account = await db.account.findFirst({
      where: { id: invoice.accountId, lodgeId: String(lodgeId), memberId: invoice.memberId ?? undefined },
      select: { id: true, memberId: true, _count: { select: { invoices: true, payments: true } } },
    });
    if (account?.memberId && account._count.invoices === 0 && account._count.payments === 0) {
      await db.account.delete({ where: { id: account.id } });
    }
    await logAudit(db, { lodgeId: String(lodgeId), userId: session.user.id, action: 'DELETE', entity: 'invoice', entityId: id, metadata: { number: invoice.number } });
    if (invoice.memberId) {
      await syncMemberBlock(db, String(lodgeId), invoice.memberId);
    }
    return { ok: true as const };
  });

  if ('error' in result) {
    if (result.error === 'notfound') return NextResponse.json({ error: 'Cobrança não encontrada.' }, { status: 404 });
    return NextResponse.json({ error: 'Cobrança já paga não pode ser cancelada.' }, { status: 409 });
  }

  return NextResponse.json({ success: true });
}
