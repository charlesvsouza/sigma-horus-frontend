import { logAudit } from '@/lib/audit';
import { parseDateInput } from '@/lib/date-only';
import { EVENT_KIND_VALUES } from '@/lib/lodge-event';
import { eventGuard } from './shared';
import { defaultEventCharts, listEvents, validChart } from '@/lib/lodge-event-server';
import { hasAtMostCents } from '@/lib/money';
import { withTenant } from '@/lib/prisma';
import { NextResponse } from 'next/server';

const str = (v: unknown) => { const s = v == null ? '' : String(v).trim(); return s || null; };

export async function GET() {
  const g = await eventGuard('read');
  if (!g.ok) return g.res;
  const items = await withTenant(g.lodgeId, (db) => listEvents(db, g.lodgeId));
  return NextResponse.json({ items });
}

export async function POST(request: Request) {
  const g = await eventGuard('organize');
  if (!g.ok) return g.res;
  const body = await request.json().catch(() => ({}));

  const title = String(body?.title ?? '').trim();
  const kind = EVENT_KIND_VALUES.includes(body?.kind) ? String(body.kind) : null;
  const date = parseDateInput(body?.date);
  const quotaDueDate = body?.quotaDueDate ? parseDateInput(body.quotaDueDate) : null;
  const quotaAmount = body?.quotaAmount === '' || body?.quotaAmount == null ? 0 : Number(body.quotaAmount);

  if (!title) return NextResponse.json({ error: 'Informe o nome do evento.' }, { status: 400 });
  if (!kind) return NextResponse.json({ error: 'Escolha o tipo de evento.' }, { status: 400 });
  if (kind === 'other' && !str(body?.kindOther)) return NextResponse.json({ error: 'Escreva qual é o tipo do evento.' }, { status: 400 });
  if (!date) return NextResponse.json({ error: 'Informe a data do evento.' }, { status: 400 });
  if (body?.quotaDueDate && !quotaDueDate) return NextResponse.json({ error: 'Vencimento da cota inválido.' }, { status: 400 });
  if (!Number.isFinite(quotaAmount) || quotaAmount < 0 || !hasAtMostCents(quotaAmount)) {
    return NextResponse.json({ error: 'A cota por irmão deve ser um valor em reais, não negativo, com no máximo 2 casas decimais.' }, { status: 400 });
  }

  const item = await withTenant(g.lodgeId, async (db) => {
    const defaults = await defaultEventCharts(db, g.lodgeId);
    const revenueChartId = (await validChart(db, g.lodgeId, body?.revenueChartId, 'REVENUE')) ?? defaults.revenueChartId;
    const expenseChartId = (await validChart(db, g.lodgeId, body?.expenseChartId, 'EXPENSE')) ?? defaults.expenseChartId;
    const created = await db.lodgeEvent.create({
      data: {
        lodgeId: g.lodgeId,
        title,
        kind,
        kindOther: kind === 'other' ? str(body?.kindOther) : null,
        date,
        description: str(body?.description),
        quotaAmount,
        quotaDueDate,
        revenueChartId,
        expenseChartId,
        isPublic: body?.isPublic !== false,
        createdById: g.userId,
      },
      select: { id: true },
    });
    await logAudit(db, { lodgeId: g.lodgeId, userId: g.userId, action: 'CREATE', entity: 'lodge-event', entityId: created.id, metadata: { title, kind, quotaAmount } });
    return created;
  });
  return NextResponse.json({ item });
}
