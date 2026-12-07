import { auth } from '@/lib/auth';
import { canSeeEventFinance } from '@/lib/lodge-event';
import { isEventChargeRole } from '@/lib/event-charge-access';
import { requireLodgeAccess, requireLodgeAccessAny } from '@/lib/rbac';
import { requireActiveSubscription } from '@/lib/subscription-guard';
import { NextResponse } from 'next/server';

// Quem faz o quê nos eventos (decisão do dono, 07/12/2026):
//  - organizar (criar/editar o evento, marcar os irmãos que aderiram): Hospitalaria ('campaigns') ou Tesouraria ('accounts');
//  - cobranças das cotas (gerar, enviar o Pix, cancelar): quem lança no caixa ('accounts') e também o Administrador e o
//    Venerável Mestre, mesmo sem 'accounts' (decisão do dono, 07/12/2026 — lib/event-charge-access);
//  - dinheiro (lançar/vincular gastos, encerrar com repasse ao Tronco): só quem lança no caixa ('accounts');
//  - ver quem pagou a cota: Tesoureiro, Venerável e Administrador (o Hospitaleiro vê só os totais).
export type EventPower = 'read' | 'organize' | 'charges' | 'money';

export type EventGuard =
  | { ok: true; lodgeId: string; userId: string; role: string; finance: boolean }
  | { ok: false; res: NextResponse };

export async function eventGuard(power: EventPower): Promise<EventGuard> {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  const role = session?.user?.role ? String(session.user.role) : '';
  if (!lodgeId || !session?.user?.id) return { ok: false, res: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const access =
    power === 'charges' ? await chargesAccess(lodgeId, role)
    : power === 'money' ? await requireLodgeAccess(lodgeId, role, 'accounts', 'write')
    : power === 'organize' ? await requireLodgeAccessAny(lodgeId, role, ['campaigns', 'accounts'], 'write')
    : await requireLodgeAccessAny(lodgeId, role, ['campaigns', 'accounts'], 'read');
  if (!access.ok) return { ok: false, res: NextResponse.json({ error: access.error }, { status: access.status }) };
  return { ok: true, lodgeId, userId: String(session.user.id), role, finance: canSeeEventFinance(role) };
}

/** Cobranças das cotas: Contas (escrita) ou, na falta, Administrador/Venerável (com assinatura vigente). */
async function chargesAccess(lodgeId: string, role: string) {
  const normal = await requireLodgeAccess(lodgeId, role, 'accounts', 'write');
  if (normal.ok || !isEventChargeRole(role)) return normal;
  return requireActiveSubscription(lodgeId);
}
