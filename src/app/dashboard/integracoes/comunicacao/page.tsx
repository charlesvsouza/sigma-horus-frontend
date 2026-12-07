import { Alert } from '@/components/ui';
import MessagingIntegration from '@/components/integrations/messaging-integration';
import { IntegrationsModuleHeader } from '@/components/integrations/module-header';
import { auth } from '@/lib/auth';
import { buildLodgeChannels, LODGE_MESSAGING_SELECT } from '@/lib/lodge-channels';
import { channelsAvailable } from '@/lib/messaging';
import { withTenant } from '@/lib/prisma';
import { normalizeRole } from '@/lib/rbac';

export default async function ComunicacaoIntegrationPage() {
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
      select: { ...LODGE_MESSAGING_SELECT },
    }),
  );

  const avail = channelsAvailable(buildLodgeChannels(lodge));
  const messaging = {
    emailPlatform: avail.email,
    whatsapp: {
      configured: avail.whatsapp,
      phoneId: lodge?.whatsappPhoneId ?? null,
      template: lodge?.whatsappTemplate ?? null,
      lang: lodge?.whatsappTemplateLang ?? 'pt_BR',
    },
    sms: {
      configured: avail.sms,
      sid: lodge?.smsAccountSid ?? null,
      from: lodge?.smsFrom ?? null,
    },
  };

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-3xl space-y-8">
        <IntegrationsModuleHeader
          title="Comunicação"
          description="Conecte o WhatsApp e o SMS da própria loja. O custo das mensagens é direto da loja; o e-mail é provido pela plataforma."
        />

        <MessagingIntegration initial={messaging} />
      </div>
    </main>
  );
}
