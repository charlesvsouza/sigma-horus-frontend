import Link from 'next/link';
import { ArrowRight, ChartColumn } from 'lucide-react';
import { Alert, Card } from '@/components/ui';
import AsaasIntegration from '@/components/integrations/asaas-integration';
import { IntegrationsModuleHeader } from '@/components/integrations/module-header';
import { auth } from '@/lib/auth';
import { decryptSecret, maskSecret } from '@/lib/crypto';
import { withTenant } from '@/lib/prisma';
import { normalizeRole } from '@/lib/rbac';

export default async function AsaasIntegrationPage() {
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
      select: { asaasApiKeyEnc: true, asaasEnv: true, asaasWebhookToken: true },
    }),
  );

  const apiKey = decryptSecret(lodge?.asaasApiKeyEnc);
  const asaas = {
    configured: Boolean(apiKey),
    env: lodge?.asaasEnv ?? 'sandbox',
    maskedKey: apiKey ? maskSecret(apiKey) : null,
    hasWebhookToken: Boolean(lodge?.asaasWebhookToken),
    webhookUrl: '/api/asaas/webhook',
  };

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-3xl space-y-8">
        <IntegrationsModuleHeader
          title="Asaas"
          description="Conecte a conta Asaas da loja para emitir boleto, Pix e cartão e receber a baixa automática dos pagamentos."
        />

        <AsaasIntegration asaas={asaas} />

        <Link href="/dashboard/asaas" className="block">
          <Card variant="interactive" className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="rounded-lg border border-gold/20 bg-gold/10 p-2 text-gold">
                <ChartColumn className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-sand-light">Painel do Asaas</h2>
                <p className="mt-1 text-sm text-sand-dark">Acompanhe a conexão e a conciliação das cobranças da loja.</p>
              </div>
            </div>
            <ArrowRight className="h-5 w-5 shrink-0 text-gold" aria-hidden="true" />
          </Card>
        </Link>
      </div>
    </main>
  );
}
