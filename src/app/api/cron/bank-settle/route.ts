import { cronAuthorized } from '@/lib/platform-auth';
import { prismaAdmin, withTenant } from '@/lib/prisma';
import { BANK_INTEGRATION_SELECT, resolveBankProvider } from '@/lib/billing-provider-registry';
import { settleBankPixReceipt } from '@/lib/bank-pix-settle-server';
import { NextResponse } from 'next/server';

/**
 * Baixa automática das cobranças emitidas pelo BANCO (Itaú ou outro banco do catálogo), sem depender de webhook.
 *
 * Para cada loja com integração ativa, olha as cobranças em aberto que têm txid no banco, pergunta
 * a situação ao provedor e, quando o Pix foi recebido, dá baixa (lib/bank-pix-settle-server). A
 * operação é idempotente: rodar de novo não duplica pagamento — a baixa é identificada pelo
 * `endToEndId` do Pix recebido.
 *
 * Vale mesmo que a loja tenha trocado de modo depois de emitir: cobrança emitida no banco segue
 * sendo baixada enquanto a integração estiver ativa.
 *
 * Acionado pelo Vercel Cron (GET, `Authorization: Bearer <CRON_SECRET>`) ou manualmente.
 */
const LOTE_POR_LOJA = 100;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const lojas = await prismaAdmin.bankIntegration.findMany({
    where: { status: 'active' },
    select: { lodgeId: true },
    distinct: ['lodgeId'],
  });

  const resumo: { lodgeId: string; abertas: number; baixadas: number; falhas: number; motivo?: string }[] = [];

  for (const { lodgeId } of lojas) {
    const lodge = await withTenant(lodgeId, (db) =>
      db.lodge.findUnique({
        where: { id: lodgeId },
        select: { bankIntegrations: { select: BANK_INTEGRATION_SELECT } },
      }),
    );
    const provider = resolveBankProvider(lodge);
    if (!provider?.fetchCharge) {
      resumo.push({ lodgeId, abertas: 0, baixadas: 0, falhas: 0, motivo: 'provedor sem consulta de situação' });
      continue;
    }

    const abertas = await withTenant(lodgeId, (db) =>
      db.invoice.findMany({
        where: { lodgeId, status: { in: ['pending', 'billed', 'overdue'] }, chargeProvider: provider.id, chargeExternalId: { not: null } },
        select: { id: true, chargeExternalId: true },
        orderBy: { dueDate: 'asc' },
        take: LOTE_POR_LOJA,
      }),
    );

    let baixadas = 0;
    let falhas = 0;
    for (const inv of abertas) {
      if (!inv.chargeExternalId) continue;
      try {
        const situacao = await provider.fetchCharge(inv.chargeExternalId);
        if (!situacao || situacao.state !== 'paid') continue;
        const baixa = await settleBankPixReceipt(lodgeId, inv.id, provider.id, situacao, 'cron:bank-settle');
        if (!baixa.ok) {
          falhas += 1;
          console.error('bank-settle: baixa recusada', lodgeId, inv.id, baixa.error);
        } else if (!baixa.alreadySettled) {
          baixadas += 1;
        }
      } catch (err) {
        falhas += 1;
        console.error('bank-settle: falha ao consultar o banco', lodgeId, inv.id, err);
      }
    }

    // Marca a consulta (o Painel de cobrança mostra quando o banco foi consultado pela última vez).
    await withTenant(lodgeId, (db) =>
      db.bankIntegration.updateMany({ where: { lodgeId, provider: provider.id }, data: { lastPixPollAt: new Date() } }),
    );
    resumo.push({ lodgeId, abertas: abertas.length, baixadas, falhas });
  }

  return NextResponse.json({ lojas: lojas.length, resumo });
}
