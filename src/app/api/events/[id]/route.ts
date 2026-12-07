import { logAudit } from '@/lib/audit';
import { parseDateInput } from '@/lib/date-only';
import { EVENT_KIND_VALUES } from '@/lib/lodge-event';
import { eventGuard } from '../shared';
import { loadEventDetail, validChart } from '@/lib/lodge-event-server';
import { hasAtMostCents } from '@/lib/money';
import { withTenant } from '@/lib/prisma';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ id: string }> };
const str = (v: unknown) => { const s = v == null ? '' : String(v).trim(); return s || null; };

export async function GET(_request: Request, { params }: Ctx) {
  const g = await eventGuard('read');
  if (!g.ok) return g.res;
  const { id } = await params;
  const item = await withTenant(g.lodgeId, (db) => loadEventDetail(db, g.lodgeId, id, { finance: g.finance }));
  if (!item) return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
  return NextResponse.json({ item });
}

/** Edita os dados do evento (enquanto em andamento) ou cancela/reativa ({ status: 'canceled' | 'open' }). */
export async function PATCH(request: Request, { params }: Ctx) {
  const g = await eventGuard('organize');
  if (!g.ok) return g.res;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));

  const result = await withTenant(g.lodgeId, async (db) => {
    const e = await db.lodgeEvent.findFirst({ where: { id, lodgeId: g.lodgeId }, select: { id: true, status: true, _count: { select: { accounts: true } } } });
    if (!e) return { status: 404, error: 'Evento não encontrado.' } as const;

    if (body?.status === 'canceled' || (body?.status === 'open' && e.status === 'canceled')) {
      if (body.status === 'canceled' && e.status !== 'open') return { status: 409, error: 'Só um evento em andamento pode ser cancelado.' } as const;
      if (body.status === 'canceled' && e._count.accounts > 0) {
        return { status: 409, error: 'Este evento já tem cobranças ou gastos vinculados. Cancele/exclua esses lançamentos (em Cobranças e Contas) antes de cancelar o evento, para o caixa não ficar com sobras soltas.' } as const;
      }
      await db.lodgeEvent.update({ where: { id }, data: { status: body.status } });
      await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'UPDATE', entity: 'lodge-event', entityId: id, metadata: { status: body.status } });
      return { ok: true } as const;
    }

    if (e.status !== 'open') return { status: 409, error: 'O evento não está em andamento: reabra para editar.' } as const;
    const data: Record<string, unknown> = {};
    if ('title' in body) { const t = String(body.title ?? '').trim(); if (!t) return { status: 400, error: 'Informe o nome do evento.' } as const; data.title = t; }
    if ('kind' in body) {
      if (!EVENT_KIND_VALUES.includes(body.kind)) return { status: 400, error: 'Tipo de evento inválido.' } as const;
      if (body.kind === 'other' && !str(body.kindOther)) return { status: 400, error: 'Escreva qual é o tipo do evento.' } as const;
      data.kind = body.kind;
      data.kindOther = body.kind === 'other' ? str(body.kindOther) : null;
    }
    if ('date' in body) { const d = parseDateInput(body.date); if (!d) return { status: 400, error: 'Data do evento inválida.' } as const; data.date = d; }
    if ('quotaDueDate' in body) {
      const d = body.quotaDueDate ? parseDateInput(body.quotaDueDate) : null;
      if (body.quotaDueDate && !d) return { status: 400, error: 'Vencimento da cota inválido.' } as const;
      data.quotaDueDate = d;
    }
    if ('description' in body) data.description = str(body.description);
    if ('isPublic' in body) data.isPublic = Boolean(body.isPublic);
    if ('quotaAmount' in body) {
      const v = Number(body.quotaAmount);
      if (!Number.isFinite(v) || v < 0 || !hasAtMostCents(v)) return { status: 400, error: 'Cota por irmão inválida.' } as const;
      data.quotaAmount = v;
    }
    if ('revenueChartId' in body) { const c = await validChart(db, g.lodgeId, body.revenueChartId, 'REVENUE'); if (!c) return { status: 400, error: 'Categoria das cotas inválida.' } as const; data.revenueChartId = c; }
    if ('expenseChartId' in body) { const c = await validChart(db, g.lodgeId, body.expenseChartId, 'EXPENSE'); if (!c) return { status: 400, error: 'Categoria dos gastos inválida.' } as const; data.expenseChartId = c; }

    await db.lodgeEvent.update({ where: { id }, data });
    await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'UPDATE', entity: 'lodge-event', entityId: id, metadata: { fields: Object.keys(data) } });
    return { ok: true } as const;
  });
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true });
}

/** Exclui um evento sem nenhum lançamento vinculado (criado por engano). */
export async function DELETE(_request: Request, { params }: Ctx) {
  const g = await eventGuard('organize');
  if (!g.ok) return g.res;
  const { id } = await params;
  const result = await withTenant(g.lodgeId, async (db) => {
    const e = await db.lodgeEvent.findFirst({ where: { id, lodgeId: g.lodgeId }, select: { title: true, _count: { select: { accounts: true } } } });
    if (!e) return { status: 404, error: 'Evento não encontrado.' } as const;
    if (e._count.accounts > 0) return { status: 409, error: 'O evento tem cobranças ou gastos vinculados e não pode ser excluído. Use "Cancelar evento" depois de tirar esses lançamentos.' } as const;
    await db.lodgeEvent.delete({ where: { id } });
    await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'DELETE', entity: 'lodge-event', entityId: id, metadata: { title: e.title } });
    return { ok: true } as const;
  });
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true });
}
