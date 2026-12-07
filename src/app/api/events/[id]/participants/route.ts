import { logAudit } from '@/lib/audit';
import { eventGuard } from '../../shared';
import { hasAtMostCents, round2 } from '@/lib/money';
import { withTenant } from '@/lib/prisma';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ id: string }> };

/**
 * Grava a lista de irmãos que aderiram ao evento (a lista inteira, como está na tela).
 * Só quem está marcado recebe a cobrança da cota. Quem já tem cobrança gerada não sai da lista
 * nem muda de valor por aqui: a cobrança é cancelada/ajustada em Cobranças (onde o Asaas/banco é avisado).
 */
export async function PUT(request: Request, { params }: Ctx) {
  const g = await eventGuard('organize');
  if (!g.ok) return g.res;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const raw: unknown[] = Array.isArray(body?.members) ? body.members : [];
  const wanted = new Map<string, number>();
  for (const r of raw) {
    const o = (r ?? {}) as { memberId?: unknown; quotaAmount?: unknown };
    const memberId = typeof o.memberId === 'string' ? o.memberId : '';
    const quota = Number(o.quotaAmount);
    if (!memberId) continue;
    if (!Number.isFinite(quota) || quota < 0 || !hasAtMostCents(quota)) return NextResponse.json({ error: 'Há cota com valor inválido (use reais, com no máximo 2 casas decimais).' }, { status: 400 });
    wanted.set(memberId, round2(quota));
  }

  const result = await withTenant(g.lodgeId, async (db) => {
    const e = await db.lodgeEvent.findFirst({
      where: { id, lodgeId: g.lodgeId },
      select: { status: true, participants: { select: { id: true, memberId: true, quotaAmount: true, accountId: true, member: { select: { name: true } } } } },
    });
    if (!e) return { status: 404, error: 'Evento não encontrado.' } as const;
    if (e.status !== 'open') return { status: 409, error: 'O evento não está em andamento.' } as const;

    const ids = [...wanted.keys()];
    const valid = ids.length ? await db.member.findMany({ where: { lodgeId: g.lodgeId, id: { in: ids }, status: { not: 'candidate' } }, select: { id: true } }) : [];
    if (valid.length !== ids.length) return { status: 400, error: 'Há irmão inválido na lista (não é desta loja).' } as const;

    const current = new Map(e.participants.map((p) => [p.memberId, p]));
    const locked = e.participants.filter((p) => p.accountId && (!wanted.has(p.memberId) || wanted.get(p.memberId) !== round2(Number(p.quotaAmount))));
    if (locked.length > 0) {
      return { status: 409, error: `Já há cobrança gerada para ${locked.map((p) => p.member.name).join(', ')}. Para tirar da lista ou mudar o valor, cancele ou ajuste a cobrança em Cobranças primeiro.` } as const;
    }

    const removeIds = e.participants.filter((p) => !p.accountId && !wanted.has(p.memberId)).map((p) => p.id);
    if (removeIds.length) await db.lodgeEventParticipant.deleteMany({ where: { id: { in: removeIds } } });
    let added = 0;
    for (const [memberId, quotaAmount] of wanted) {
      const cur = current.get(memberId);
      if (!cur) {
        await db.lodgeEventParticipant.create({ data: { lodgeId: g.lodgeId, eventId: id, memberId, quotaAmount } });
        added++;
      } else if (!cur.accountId && round2(Number(cur.quotaAmount)) !== quotaAmount) {
        await db.lodgeEventParticipant.update({ where: { id: cur.id }, data: { quotaAmount } });
      }
    }
    await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'UPDATE', entity: 'lodge-event', entityId: id, metadata: { participants: wanted.size, added, removed: removeIds.length } });
    return { ok: true, total: wanted.size, added, removed: removeIds.length } as const;
  });
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
