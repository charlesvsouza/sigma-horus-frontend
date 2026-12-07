'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, inputClass } from '@/components/ui';

type Mode = 'lodge' | 'asaas' | 'bank';

export interface CollectionProps {
  mode: Mode;
  /** Banco conectado em Integrações (null = nenhum). `ready` = validado e ativo. */
  bank: { label: string; ready: boolean; boleto: boolean; settlementAccountId: string } | null;
  settlementAccountId: string;
  billingType: 'PIX' | 'BOLETO';
  /** Emissão automática no Asaas das cobranças que vencem nos próximos dias. */
  autoEmit: boolean;
  asaasConnected: boolean;
  hasPaymentData: boolean; // chave Pix / dados bancários da loja cadastrados
  accounts: { id: string; name: string; bankName: string | null; agency: string | null; accountNumber: string | null }[]; // contas correntes elegíveis ao repasse
  /** Dados bancários cadastrados em "Dados bancários" da loja (para conferir com a conta de repasse). */
  lodgeBank: { bankName: string | null; agency: string | null; account: string | null };
}

const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '').replace(/^0+/, '');
const norm = (v: string | null | undefined) => (v ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

function Option({ value, current, onSelect, title, children }: { value: Mode; current: Mode; onSelect: (v: Mode) => void; title: string; children: React.ReactNode }) {
  return (
    <label className={`block cursor-pointer rounded-lg border p-4 transition-colors ${current === value ? 'border-gold/60 bg-gold/5' : 'border-white/8 hover:border-white/20'}`}>
      <span className="flex items-center gap-3">
        <input type="radio" name="collectionMode" checked={current === value} onChange={() => onSelect(value)} className="accent-gold" />
        <span className="text-sm font-semibold text-sand-light">{title}</span>
      </span>
      <span className="mt-2 block pl-7 text-xs leading-relaxed text-sand-dark">{children}</span>
    </label>
  );
}

// "Recebimento das cobranças": a loja escolhe como recebe — direto na sua conta (Modo Loja),
// pelo Asaas (Modo Asaas) ou pela API do seu banco (Modo Banco). O dinheiro sempre é lançado na conta corrente da loja.
export default function CollectionSettings({ mode: initialMode, bank, settlementAccountId, billingType, autoEmit: initialAutoEmit, asaasConnected, hasPaymentData, accounts, lodgeBank }: CollectionProps) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initialMode);
  // Cada provedor tem a sua conta: a de repasse do Asaas e a onde caem os Pix do banco.
  const [asaasSettlement, setAsaasSettlement] = useState(settlementAccountId);
  const [bankSettlement, setBankSettlement] = useState(bank?.settlementAccountId ?? '');
  const settlement = mode === 'bank' ? bankSettlement : asaasSettlement;
  const setSettlement = mode === 'bank' ? setBankSettlement : setAsaasSettlement;
  const initialSettlement = mode === 'bank' ? bank?.settlementAccountId ?? '' : settlementAccountId;
  const [billing, setBilling] = useState(billingType);
  const [autoEmit, setAutoEmit] = useState(initialAutoEmit);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // A conta de repasse é um cadastro de Cadastros financeiros; os "Dados bancários" da loja são outro. Se os dois divergem, avisa.
  const chosen = accounts.find((a) => a.id === settlement) ?? null;
  const mismatch = (() => {
    if (!chosen) return null;
    const diffs: string[] = [];
    if (lodgeBank.bankName && chosen.bankName && !norm(lodgeBank.bankName).includes(norm(chosen.bankName)) && !norm(chosen.bankName).includes(norm(lodgeBank.bankName))) diffs.push('banco');
    if (digits(lodgeBank.agency) && digits(chosen.agency) && digits(lodgeBank.agency) !== digits(chosen.agency)) diffs.push('agência');
    if (digits(lodgeBank.account) && digits(chosen.accountNumber) && digits(lodgeBank.account) !== digits(chosen.accountNumber)) diffs.push('conta');
    return diffs.length ? diffs : null;
  })();

  const dirty = mode !== initialMode || settlement !== initialSettlement || billing !== billingType || (mode === 'asaas' && autoEmit !== initialAutoEmit);

  async function save() {
    setSaving(true);
    setMsg(null);
    const res = await fetch('/api/lodge/collection', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ collectionMode: mode, settlementAccountId: settlement || null, asaasBillingType: billing, asaasAutoEmit: mode === 'asaas' && autoEmit }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setMsg({ kind: 'error', text: data.error ?? 'Não foi possível salvar.' });
      return;
    }
    const extra = [
      data.openAsaasCharges > 0 ? ` Atenção: ${data.openAsaasCharges} cobrança(s) já emitida(s) no Asaas continuam valendo até serem pagas.` : '',
      data.openBankCharges > 0 ? ` ${data.openBankCharges} cobrança(s) já emitida(s) no banco continuam valendo e com baixa automática.` : '',
    ].join('');
    setMsg({ kind: 'ok', text: `Modo de recebimento salvo.${extra}` });
    router.refresh();
  }

  return (
    <section className="rounded-xl border border-white/6 bg-sigma-card p-6">
      <h2 className="text-base font-semibold text-sand-light">Recebimento das cobranças</h2>
      <p className="mt-1 text-sm text-sand-dark">
        Como a loja recebe as mensalidades, cotas de eventos e demais cobranças. É uma escolha da loja e pode ser mudada quando quiser (vale para as
        cobranças novas). Em qualquer modo, o valor é lançado na <strong>conta corrente da loja</strong>.
      </p>

      <div className="mt-5 space-y-3">
        <Option value="lodge" current={mode} onSelect={setMode} title="Modo Loja — receber direto na conta da loja">
          Os irmãos pagam por Pix (chave da loja) ou depósito/TED, direto na conta da loja, sem intermediário e sem tarifas do sistema.
          As cobranças e lembretes mostram a chave Pix e os dados bancários cadastrados em <em>Dados bancários</em> acima. A baixa é feita pelo
          Tesoureiro (Pagamentos).
          {!hasPaymentData ? <span className="mt-1 block text-amber-300">Cadastre a chave Pix e/ou os dados bancários da loja para que os irmãos saibam onde pagar.</span> : null}
        </Option>
        <Option value="asaas" current={mode} onSelect={setMode} title="Modo Asaas — receber pelo Asaas">
          A cobrança é emitida no Asaas (<strong>Pix ou boleto — cartão fica fora</strong>) e o irmão paga pelo link. O Asaas confirma e o sistema dá
          a baixa sozinho; o valor é <strong>repassado manualmente</strong> pelo Tesoureiro, no painel do Asaas, para a conta corrente escolhida abaixo.
          A <strong>tarifa</strong> do Asaas é lançada como despesa (valor real) e <strong>absorvida pela loja</strong>.
          {!asaasConnected ? (
            <span className="mt-1 block text-amber-300">O Asaas ainda não está conectado — conecte em <Link href="/dashboard/integracoes" className="underline">Integrações</Link>.</span>
          ) : null}
        </Option>
        <Option value="bank" current={mode} onSelect={setMode} title={`Modo Banco — receber pelo banco da loja${bank ? ` (${bank.label})` : ''}`}>
          O próprio banco da loja emite o <strong>Pix</strong> de cada cobrança pela API{bank?.boleto ? ' (o Itaú também emite boleto)' : ''}. O dinheiro cai
          <strong> direto na conta da loja</strong>, sem intermediário, e o sistema consulta o banco e dá a baixa sozinho. A tarifa, se houver, é a do
          contrato da loja com o banco.
          {!bank ? (
            <span className="mt-1 block text-amber-300">Nenhum banco conectado — conecte em <Link href="/dashboard/integracoes" className="underline">Integrações → Cobrança pelo banco</Link>.</span>
          ) : !bank.ready ? (
            <span className="mt-1 block text-amber-300">A integração com o {bank.label} ainda não está validada — confira em <Link href="/dashboard/integracoes" className="underline">Integrações</Link>.</span>
          ) : null}
        </Option>
      </div>

      {mode !== 'lodge' ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="block text-sm text-sand-dark">
            {mode === 'bank' ? `Conta corrente onde caem os Pix do ${bank?.label ?? 'banco'}` : 'Conta corrente que recebe o repasse'}
            <select value={settlement} onChange={(e) => setSettlement(e.target.value)} className={`mt-1.5 ${inputClass}`} aria-label={mode === 'bank' ? 'Conta que recebe as cobranças do banco' : 'Conta de repasse'}>
              <option value="">Selecione a conta corrente</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{[a.name, a.bankName, a.agency ? `ag. ${a.agency}` : null, a.accountNumber ? `c/c ${a.accountNumber}` : null].filter(Boolean).join(' · ')}</option>)}
            </select>
            {!settlement ? <span className="mt-1 block text-xs text-amber-300">{mode === 'bank' ? 'Escolha a conta: sem ela, o banco não emite cobranças e a baixa automática não tem onde ser lançada.' : 'Escolha a conta: sem ela, o Asaas não emite cobranças e o repasse não tem onde ser lançado.'}</span> : null}
            {mismatch ? (
              <span className="mt-1 block text-xs text-amber-300">
                Atenção: o {mismatch.join(', ')} desta conta de repasse não confere com os <em>Dados bancários</em> da loja ({[lodgeBank.bankName, lodgeBank.agency ? `ag. ${lodgeBank.agency}` : null, lodgeBank.account ? `c/c ${lodgeBank.account}` : null].filter(Boolean).join(' · ')}).
                Se a conta mudou, cadastre a conta nova em <Link href="/dashboard/cadastros-financeiros" className="underline">Cadastros financeiros</Link> e escolha-a aqui: os recebimentos do Asaas são lançados nela.
              </span>
            ) : null}
            {accounts.length === 0 ? (
              <span className="mt-1 block text-xs text-amber-300">
                Nenhuma conta corrente cadastrada — crie em <Link href="/dashboard/cadastros-financeiros" className="underline">Cadastros financeiros</Link>.
              </span>
            ) : null}
          </label>
          <label className="block text-sm text-sand-dark">
            {mode === 'bank' ? 'Método emitido no banco' : 'Método emitido no Asaas'}
            <select value={billing} onChange={(e) => setBilling(e.target.value as 'PIX' | 'BOLETO')} className={`mt-1.5 ${inputClass}`} aria-label="Método de cobrança">
              <option value="PIX">Pix (cai na hora)</option>
              {mode === 'asaas' || bank?.boleto ? <option value="BOLETO">Boleto (cai no mesmo dia ou no dia seguinte)</option> : null}
            </select>
            {mode === 'bank' ? <span className="mt-1 block text-xs text-sand-dark">A baixa automática pelo banco vale para o Pix; boleto pago é conferido pelo extrato.</span> : null}
          </label>
          {mode === 'asaas' ? (
          <label className="flex items-start gap-3 rounded-lg border border-white/8 bg-sigma-blue-deep/60 px-4 py-3 sm:col-span-2">
            <input type="checkbox" checked={autoEmit} onChange={(e) => setAutoEmit(e.target.checked)} className="mt-0.5 h-4 w-4 accent-gold" />
            <span className="text-sm text-sand">
              <strong className="text-sand-light">Emitir automaticamente no Asaas</strong>
              <span className="mt-1 block text-xs leading-relaxed text-sand-dark">
                Toda manhã, o sistema emite no Asaas as cobranças ainda não emitidas que vencem de hoje até 5 dias
                (as mensalidades da recorrência e as avulsas), no método acima. Assim o lembrete já chega ao irmão com o
                Pix. Cobranças vencidas não entram — essas continuam com a Tesouraria (ou com o irmão, pelo Pagar do
                portal). Irmão sem CPF no cadastro fica de fora, porque o Asaas exige CPF.
              </span>
            </span>
          </label>
          ) : null}
        </div>
      ) : null}

      {msg ? <Alert intent={msg.kind === 'ok' ? 'ok' : 'danger'} className="mt-4">{msg.text}</Alert> : null}

      <div className="mt-5">
        <Button type="button" onClick={save} disabled={saving || !dirty}>{saving ? 'Salvando…' : 'Salvar modo de recebimento'}</Button>
      </div>
    </section>
  );
}
