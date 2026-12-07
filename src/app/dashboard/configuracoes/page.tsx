import { auth } from '@/lib/auth';
import { withTenant } from '@/lib/prisma';
import ConfiguracoesClient from './ConfiguracoesClient';
import { normalizeRole } from '@/lib/rbac';
import { normalizeBillingChoice, normalizeCollectionMode } from '@/lib/collection';
import { BANK_INTEGRATION_SELECT, bancoConfigDe, bancoIntegradoDe } from '@/lib/billing-provider-registry';
import { bancoPorId } from '@/lib/bank-catalog';

const EMPTY: Record<string, string> = {
  name: '', legalName: '', tradeName: '', cnpj: '', email: '', phone: '', crestUrl: '',
  addressLine: '', addressNumber: '', neighborhood: '', city: '', state: '', zipCode: '',
  bankName: '', bankAgency: '', bankAccount: '', pixKey: '',
  riteName: '', powerName: '', openingFormula: '', foundationDate: '', sessionWeekdays: '', sessionFrequency: 'weekly',
  expenseApprovalThreshold: '', lateFeePercent: '', lateInterestPercentMonth: '',
  initiationFee: '', elevationFee: '', exaltationFee: '', affiliationFee: '', powerDuesAmount: '',
  degreeFeeCardEnabled: 'false', cardFeePercentOneTime: '', cardFeePercentInstallment: '', cardFeeFixed: '',
  autoBalanceteEnabled: 'false', art002Enabled: 'true', chargeLateFeesOnPix: 'false', expenseDualApproval: 'false',
  notifyBirthdaysEnabled: 'true', notifyMilestonesEnabled: 'true', notifyBillingRemindersEnabled: 'true',
  notifyFoundationAnniversaryEnabled: 'true',
};

// Server Component: carrega os dados cadastrais da loja para o formulário.
export default async function ConfiguracoesPage() {
  const session = await auth();
  const lodgeId = session?.user?.lodgeId;
  const lodge = lodgeId
    ? await withTenant(String(lodgeId), (db) =>
        db.lodge.findUnique({
          where: { id: String(lodgeId) },
          select: {
            name: true, legalName: true, tradeName: true, cnpj: true, email: true, phone: true, crestUrl: true,
            addressLine: true, addressNumber: true, neighborhood: true, city: true, state: true, zipCode: true,
            bankName: true, bankAgency: true, bankAccount: true, pixKey: true,
            riteName: true, powerName: true, openingFormula: true, foundationDate: true, sessionWeekdays: true, sessionFrequency: true,
            expenseApprovalThreshold: true, lateFeePercent: true, lateInterestPercentMonth: true,
        initiationFee: true, elevationFee: true, exaltationFee: true, affiliationFee: true, powerDuesAmount: true,
        degreeFeeCardEnabled: true, cardFeePercentOneTime: true, cardFeePercentInstallment: true, cardFeeFixed: true,
            autoBalanceteEnabled: true, art002Enabled: true, chargeLateFeesOnPix: true, expenseDualApproval: true,
            notifyBirthdaysEnabled: true, notifyMilestonesEnabled: true, notifyBillingRemindersEnabled: true,
            notifyFoundationAnniversaryEnabled: true,
          },
        }),
      )
    : null;

  // Recebimento das cobranças (Modo Loja / Modo Asaas) + contas correntes elegíveis ao repasse.
  const collectionData = lodgeId
    ? await withTenant(String(lodgeId), async (db) => ({
        lodge: await db.lodge.findUnique({
          where: { id: String(lodgeId) },
          select: {
            collectionMode: true, asaasSettlementAccountId: true, asaasBillingType: true, asaasAutoEmit: true, asaasApiKeyEnc: true, pixKey: true, bankName: true, bankAgency: true, bankAccount: true,
            bankIntegrations: { select: { ...BANK_INTEGRATION_SELECT, settlementAccountId: true } },
          },
        }),
        accounts: await db.financialAccount.findMany({
          where: { lodgeId: String(lodgeId), active: true, kind: 'bank', isInvestment: false, purpose: 'general' },
          select: { id: true, name: true, bankName: true, agency: true, accountNumber: true },
          orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
        }),
      }))
    : null;
  // Banco conectado (Integrações → Cobrança pelo banco): o Modo Banco só pode ser escolhido com ele validado.
  const bankRow = bancoIntegradoDe(collectionData?.lodge);
  const bankSpec = bancoPorId(bankRow?.provider);
  const collection = {
    mode: normalizeCollectionMode(collectionData?.lodge?.collectionMode),
    bank: bankRow
      ? {
          label: bankSpec?.label ?? bankRow.provider,
          ready: Boolean(bancoConfigDe(collectionData?.lodge)),
          boleto: bankSpec?.boleto === 'proprio',
          settlementAccountId: bankRow.settlementAccountId ?? '',
        }
      : null,
    settlementAccountId: collectionData?.lodge?.asaasSettlementAccountId ?? '',
    billingType: normalizeBillingChoice(collectionData?.lodge?.asaasBillingType),
    autoEmit: Boolean(collectionData?.lodge?.asaasAutoEmit),
    asaasConnected: Boolean(collectionData?.lodge?.asaasApiKeyEnc),
    hasPaymentData: Boolean(collectionData?.lodge?.pixKey || collectionData?.lodge?.bankAccount),
    accounts: (collectionData?.accounts ?? []).map((a) => ({ id: a.id, name: a.name, bankName: a.bankName ?? null, agency: a.agency ?? null, accountNumber: a.accountNumber ?? null })),
    lodgeBank: { bankName: collectionData?.lodge?.bankName ?? null, agency: collectionData?.lodge?.bankAgency ?? null, account: collectionData?.lodge?.bankAccount ?? null },
  };

  const initialForm = { ...EMPTY };
  if (lodge) {
    for (const [k, v] of Object.entries(lodge)) {
      initialForm[k] = v == null ? '' : k === 'foundationDate' && v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    }
  }

  return <ConfiguracoesClient initialForm={initialForm} collection={collection} isAdmin={normalizeRole(session?.user?.role) === 'admin'} />;
}
