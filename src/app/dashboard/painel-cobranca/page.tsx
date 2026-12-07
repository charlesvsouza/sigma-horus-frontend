import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { withTenant } from '@/lib/prisma';
import { requireLodgeAccess } from '@/lib/rbac';
import { normalizeCollectionMode } from '@/lib/collection';

// "Painel de cobrança": um item só no menu, que abre o painel do provedor escolhido pela loja em
// Configurações → Recebimento das cobranças (decisão do dono, 07/12/2026):
//  - Modo Asaas → Painel do Asaas;  Modo Banco → Painel do banco (Itaú ou outro);
//  - Modo Loja → não há provedor: explica e leva à Conciliação bancária (onde o extrato dá as baixas).
export default async function ChargePanelPage() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId ? String(session.user.lodgeId) : null;
  if (!lodgeId) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Sessão expirada.</p></main>;
  const access = await requireLodgeAccess(lodgeId, session?.user?.role, 'accounts', 'read');
  if (!access.ok) return <main className="min-h-screen px-6 py-10"><p className="text-sm text-sand-dark">Acesso negado.</p></main>;

  const data = await withTenant(lodgeId, async (db) => ({
    lodge: await db.lodge.findUnique({ where: { id: lodgeId }, select: { collectionMode: true } }),
    // Histórico de outro modo (a loja já usou o Asaas ou o banco antes): oferece o painel antigo.
    asaasCharges: await db.invoice.count({ where: { lodgeId, asaasPaymentId: { not: null } } }),
    bankCharges: await db.invoice.count({ where: { lodgeId, chargeExternalId: { not: null }, chargeProvider: { not: 'asaas' } } }),
  }));

  const mode = normalizeCollectionMode(data.lodge?.collectionMode);
  if (mode === 'asaas') redirect('/dashboard/asaas');
  if (mode === 'bank') redirect('/dashboard/banco');

  const linkClass = 'inline-flex min-h-11 items-center rounded-full border border-white/10 px-4 py-2 text-sm text-sand-light transition-colors hover:border-white/25';
  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-sand-light">Painel de cobrança</h1>
          <p className="mt-1 text-sm text-sand-dark">Mostra as cobranças emitidas pelo provedor que a loja escolheu para receber (Asaas ou o banco da loja).</p>
        </div>
        <section className="rounded-xl border border-white/6 bg-sigma-card p-6 text-sm leading-relaxed text-sand-dark">
          <h2 className="text-base font-semibold text-sand-light">A loja está no Modo Loja</h2>
          <p className="mt-2">
            No Modo Loja não há provedor de cobrança: os irmãos pagam por Pix na chave da loja ou por depósito, direto na conta da loja.
            A baixa é feita pela Tesouraria — pelo extrato do banco, na <strong className="text-sand">Conciliação bancária</strong>, ou pelos avisos de
            “Já paguei” em Pagamentos.
          </p>
          <p className="mt-2">Para emitir pelo Asaas ou pelo banco (com baixa automática), o Administrador muda o modo em Configurações da loja → Recebimento das cobranças.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/dashboard/conciliacao-bancaria" className="inline-flex min-h-11 items-center rounded-full bg-gold px-5 py-2 text-sm font-medium text-sigma-blue-deep transition-colors hover:bg-gold-light">Ir para a Conciliação bancária</Link>
            <Link href="/dashboard/pagamentos" className={linkClass}>Pagamentos</Link>
            <Link href="/dashboard/configuracoes" className={linkClass}>Configurações da loja</Link>
          </div>
        </section>
        {data.asaasCharges > 0 || data.bankCharges > 0 ? (
          <section className="rounded-xl border border-white/6 bg-sigma-card p-6 text-sm text-sand-dark">
            <h2 className="text-base font-semibold text-sand-light">Histórico</h2>
            <p className="mt-2">A loja já emitiu cobranças por um provedor. As que ainda estão em aberto continuam valendo.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {data.asaasCharges > 0 ? <Link href="/dashboard/asaas" className={linkClass}>Painel do Asaas ({data.asaasCharges})</Link> : null}
              {data.bankCharges > 0 ? <Link href="/dashboard/banco" className={linkClass}>Painel do banco ({data.bankCharges})</Link> : null}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
