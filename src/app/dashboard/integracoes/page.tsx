import Link from 'next/link';
import { ArrowRight, Banknote, CreditCard, Landmark, MessageSquare, type LucideIcon } from 'lucide-react';
import { Alert, Badge, Card, type BadgeVariant } from '@/components/ui';
import { auth } from '@/lib/auth';
import { BANCOS } from '@/lib/bank-catalog';
import { decryptSecret } from '@/lib/crypto';
import { buildLodgeChannels, LODGE_MESSAGING_SELECT } from '@/lib/lodge-channels';
import { channelsAvailable } from '@/lib/messaging';
import { withTenant } from '@/lib/prisma';
import { normalizeRole } from '@/lib/rbac';

interface CardBadge {
  variant: BadgeVariant;
  label: string;
}

function bankBadge(status?: string): CardBadge {
  switch (status) {
    case 'active':
      return { variant: 'success', label: 'Conectada' };
    case 'pending':
      return { variant: 'warning', label: 'Aguardando credenciais' };
    case 'error':
      return { variant: 'error', label: 'Com erro' };
    case 'disabled':
      return { variant: 'canceled', label: 'Desligada' };
    default:
      return { variant: 'canceled', label: 'Não conectada' };
  }
}

function HubCard({
  href,
  icon: Icon,
  title,
  description,
  badge,
  cta = 'Abrir módulo',
}: {
  href?: string;
  icon: LucideIcon;
  title: string;
  description: string;
  badge: CardBadge;
  cta?: string;
}) {
  const inner = (
    <Card variant={href ? 'interactive' : 'default'} className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-3">
        <span className="rounded-lg border border-gold/20 bg-gold/10 p-2 text-gold">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      <h3 className="mt-4 text-base font-semibold text-sand-light">{title}</h3>
      <p className="mt-1 flex-1 text-sm text-sand-dark">{description}</p>
      {href ? (
        <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-gold">
          {cta}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </span>
      ) : (
        <span className="mt-4 text-xs uppercase tracking-wide text-sand-dark/60">Em breve</span>
      )}
    </Card>
  );

  return href ? (
    <Link href={href} className="block h-full">
      {inner}
    </Link>
  ) : (
    <div className="h-full">{inner}</div>
  );
}

export default async function IntegracoesPage() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId;

  if (!lodgeId) {
    return (
      <main className="min-h-screen px-6 py-12">
        <div className="mx-auto max-w-3xl">
          <Alert intent="danger">Sessão expirada. Entre novamente.</Alert>
        </div>
      </main>
    );
  }

  if (normalizeRole(session?.user?.role) !== 'admin') {
    return (
      <main className="min-h-screen px-6 py-12">
        <div className="mx-auto max-w-3xl">
          <Alert intent="danger">Acesso restrito ao administrador.</Alert>
        </div>
      </main>
    );
  }

  const lodge = await withTenant(String(lodgeId), (db) =>
    db.lodge.findUnique({
      where: { id: String(lodgeId) },
      select: {
        asaasApiKeyEnc: true,
        asaasEnv: true,
        bankIntegrations: { select: { provider: true, env: true, status: true } },
        ...LODGE_MESSAGING_SELECT,
      },
    }),
  );

  const apiKey = decryptSecret(lodge?.asaasApiKeyEnc);
  const asaasConfigured = Boolean(apiKey);
  const asaasEnv = lodge?.asaasEnv ?? 'sandbox';
  const integrations = new Map((lodge?.bankIntegrations ?? []).map((b) => [b.provider, b]));

  const channels = channelsAvailable(buildLodgeChannels(lodge));
  const messagingConfigured = channels.whatsapp || channels.sms;

  const readyBanks = BANCOS.filter((b) => b.status === 'ready');
  const plannedBanks = BANCOS.filter((b) => b.status === 'planned');

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-5xl space-y-10">
        <div>
          <h1 className="font-display text-2xl font-bold text-sand-light">Integrações</h1>
          <p className="mt-1 max-w-2xl text-sm text-sand-dark">
            Cada loja conecta a própria conta. Escolha um integrador para abrir o módulo e configurar as credenciais.
          </p>
        </div>

        <section>
          <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-sand-dark">Cobrança</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <HubCard
              href="/dashboard/integracoes/asaas"
              icon={Banknote}
              title="Asaas"
              description="Boleto, Pix e cartão com o dinheiro caindo direto na conta da loja."
              badge={
                asaasConfigured
                  ? { variant: 'success', label: asaasEnv === 'production' ? 'Conectado · produção' : 'Conectado · testes' }
                  : { variant: 'canceled', label: 'Não conectado' }
              }
            />

            {readyBanks.map((bank) => {
              const integ = integrations.get(bank.id);
              return (
                <HubCard
                  key={bank.id}
                  href={`/dashboard/integracoes/${bank.id}`}
                  icon={Landmark}
                  title={bank.label}
                  description={
                    bank.id === 'itau'
                      ? 'Pix e boleto emitidos pela conta da loja no Itaú, sem intermediário.'
                      : 'Cobrança pela conta da loja no banco.'
                  }
                  badge={bankBadge(integ?.status)}
                />
              );
            })}
          </div>
        </section>

        {plannedBanks.length > 0 ? (
          <section>
            <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-sand-dark">Outros bancos (em breve)</h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {plannedBanks.map((bank) => (
                <HubCard
                  key={bank.id}
                  icon={Landmark}
                  title={bank.label}
                  description={bank.pendencia ?? 'Integração planejada.'}
                  badge={{ variant: 'info', label: 'Em breve' }}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section>
          <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-sand-dark">Comunicação e plataforma</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <HubCard
              href="/dashboard/integracoes/comunicacao"
              icon={MessageSquare}
              title="Comunicação"
              description="WhatsApp e SMS pela conta da loja. O e-mail é provido pela plataforma."
              badge={
                messagingConfigured
                  ? { variant: 'success', label: 'Configurada' }
                  : { variant: 'canceled', label: 'Não configurada' }
              }
            />
            <HubCard
              href="/dashboard/assinatura"
              icon={CreditCard}
              title="Assinatura da plataforma"
              description="Cobrança da mensalidade da loja para a plataforma."
              badge={{ variant: 'info', label: 'Stripe' }}
              cta="Gerenciar assinatura"
            />
          </div>
        </section>
      </div>
    </main>
  );
}
