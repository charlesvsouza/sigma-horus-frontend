import { Alert } from '@/components/ui';
import ItauIntegration from '@/components/integrations/itau-integration';
import { IntegrationsModuleHeader } from '@/components/integrations/module-header';
import { auth } from '@/lib/auth';
import { normalizeRole } from '@/lib/rbac';

export default async function ItauIntegrationPage() {
  const session = await auth();

  if (!session?.user?.lodgeId) {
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

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-3xl space-y-8">
        <IntegrationsModuleHeader
          title="Itaú"
          description="Pix e boleto emitidos pela conta da loja no Itaú. O dinheiro cai direto na conta da loja, sem intermediário, mas depende do credenciamento da conta no banco."
        />

        <ItauIntegration />
      </div>
    </main>
  );
}
