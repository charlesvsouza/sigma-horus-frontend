import { normalizeRole } from '@/lib/rbac';
import { withTenant } from '@/lib/prisma';
import { requireActiveSubscription } from '@/lib/subscription-guard';

// Prerrogativa das cobranças de EVENTO (decisão do dono, 07/12/2026): Administrador e Venerável Mestre
// geram, enviam (Pix por e-mail/WhatsApp, emissão no Asaas) e cancelam as cobranças das cotas dos
// irmãos que aderiram a um evento, mesmo sem a permissão geral de Contas. A exceção vale só para
// cobranças de cota de evento: o resto da Tesouraria continua pela matriz de Permissões.

type Access = { ok: true } | { ok: false; status: number; error: string };

export function isEventChargeRole(role?: string | null): boolean {
  const r = normalizeRole(role);
  return r === 'admin' || r === 'venerable';
}

/**
 * Segunda chance para quem não tem `accounts` escrita: libera se o cargo é Administrador/Venerável e
 * TODAS as cobranças pedidas são cotas de evento. Recebe o resultado da guarda normal e o devolve
 * quando a exceção não se aplica (mesma mensagem de sempre).
 */
export async function eventQuotaAccess(lodgeId: string, role: string | null | undefined, invoiceIds: string[], denied: Access): Promise<Access> {
  if (denied.ok) return denied;
  if (!isEventChargeRole(role) || invoiceIds.length === 0) return denied;
  const ids = [...new Set(invoiceIds)];
  const quotas = await withTenant(lodgeId, (db) =>
    db.invoice.count({ where: { lodgeId, id: { in: ids }, account: { eventId: { not: null }, eventParticipant: { isNot: null } } } }),
  );
  if (quotas !== ids.length) return denied;
  return requireActiveSubscription(lodgeId);
}
