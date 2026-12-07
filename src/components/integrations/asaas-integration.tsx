'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, inputClass, useConfirm } from '@/components/ui';

export interface AsaasStatus {
  configured: boolean;
  env: string;
  maskedKey: string | null;
  hasWebhookToken: boolean;
  webhookUrl: string;
}

export default function AsaasIntegration({ asaas }: { asaas: AsaasStatus }) {
  const router = useRouter();
  const askConfirm = useConfirm();
  const [apiKey, setApiKey] = useState('');
  const [env, setEnv] = useState(asaas.env ?? 'sandbox');
  const [webhookToken, setWebhookToken] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [hook, setHook] = useState<{ registered: boolean; enabled: boolean; interrupted: boolean; tokenOk: boolean } | null>(null);
  const [hookBusy, setHookBusy] = useState(false);

  useEffect(() => {
    if (!asaas.configured) return;
    let active = true;
    fetch('/api/integrations/asaas/webhook').then((r) => (r.ok ? r.json() : null)).then((d) => { if (active) setHook(d); }).catch(() => {});
    return () => { active = false; };
  }, [asaas.configured]);

  async function registerWebhook() {
    setHookBusy(true);
    setMessage(null);
    const res = await fetch('/api/integrations/asaas/webhook', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setHookBusy(false);
    if (!res.ok) { setMessage({ kind: 'error', text: data.error ?? 'Não foi possível registrar o webhook.' }); return; }
    setMessage({ kind: 'ok', text: 'Webhook registrado no Asaas com um token novo. As baixas passam a ser automáticas.' });
    const st = await fetch('/api/integrations/asaas/webhook').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    setHook(st);
  }

  async function reconcile() {
    setReconciling(true);
    setMessage(null);
    const res = await fetch('/api/asaas/reconcile', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setReconciling(false);
    if (res.ok) {
      setMessage({ kind: 'ok', text: `Verificadas ${data.checked} cobrança(s): ${data.reconciled} baixada(s) agora, ${data.stillPending} ainda em aberto${data.errors ? `, ${data.errors} com erro` : ''}.` });
      if (data.reconciled > 0) router.refresh();
    } else {
      setMessage({ kind: 'error', text: data.error ?? 'Erro ao verificar no Asaas.' });
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKey.trim()) {
      setMessage({ kind: 'error', text: 'Informe a chave da API do Asaas.' });
      return;
    }
    setSaving(true);
    setMessage(null);
    const res = await fetch('/api/integrations/asaas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: apiKey.trim(), env, webhookToken: webhookToken.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (res.ok) {
      setMessage({ kind: 'ok', text: 'Asaas conectado para esta loja.' });
      setApiKey('');
      setWebhookToken('');
      router.refresh();
    } else {
      setMessage({ kind: 'error', text: data.error ?? 'Erro ao salvar.' });
    }
  }

  async function disconnect() {
    if (!(await askConfirm({ title: 'Desconectar Asaas', message: 'Desconectar o Asaas desta loja?', confirmLabel: 'Desconectar', intent: 'danger' }))) return;
    const res = await fetch('/api/integrations/asaas', { method: 'DELETE' });
    if (res.ok) {
      setMessage({ kind: 'ok', text: 'Asaas desconectado.' });
      router.refresh();
    }
  }

  const webhookFullUrl = typeof window !== 'undefined' ? `${window.location.origin}${asaas.webhookUrl}` : asaas.webhookUrl;
  const INPUT = inputClass; // fonte única do design system

  return (
    <section className="rounded-xl border border-white/6 bg-sigma-card p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-sand-light">Asaas</h2>
          <p className="mt-2 text-sm text-sand-dark">Provedor de cobrança via boleto, Pix e cartão. O dinheiro cai direto na conta da sua loja.</p>
        </div>
        {asaas.configured ? (
          <span className="rounded-full border border-emerald-500/20 bg-emerald-500/12 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
            Conectado • {asaas.env} • {asaas.maskedKey}
          </span>
        ) : (
          <span className="rounded-full border border-white/10 bg-white/8 px-2.5 py-0.5 text-xs font-medium text-sand-dark">Não conectado</span>
        )}
      </div>

      {message && (
        <Alert intent={message.kind === 'ok' ? 'ok' : 'danger'} className="mt-4">{message.text}</Alert>
      )}

      <form onSubmit={save} className="mt-5 space-y-4">
        <div>
          <label htmlFor="asaas-api-key" className="block text-xs uppercase tracking-wide text-sand-dark/70">Chave da API do Asaas</label>
          <input
            id="asaas-api-key"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            className={`mt-1.5 ${INPUT}`}
            placeholder={asaas.configured ? 'Cole uma nova chave para substituir' : '$aact_...'}
          />
        </div>
        <div>
          <label htmlFor="asaas-env" className="block text-xs uppercase tracking-wide text-sand-dark/70">Ambiente</label>
          <select id="asaas-env" value={env} onChange={(e) => setEnv(e.target.value)} className={`mt-1.5 ${INPUT}`}>
            <option value="sandbox">Sandbox (testes)</option>
            <option value="production">Produção</option>
          </select>
        </div>
        <div>
          <label htmlFor="asaas-webhook-token" className="block text-xs uppercase tracking-wide text-sand-dark/70">Token do webhook (opcional, recomendado)</label>
          <input
            id="asaas-webhook-token"
            type="text"
            value={webhookToken}
            onChange={(e) => setWebhookToken(e.target.value)}
            className={`mt-1.5 ${INPUT}`}
            placeholder="defina o mesmo token no painel do Asaas"
          />
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={saving}>
            {saving ? 'Validando…' : asaas.configured ? 'Atualizar chave' : 'Conectar Asaas'}
          </Button>
          {asaas.configured && (
            <button type="button" onClick={disconnect} className="rounded-full border border-rose-500/40 px-5 py-2.5 text-sm font-medium text-rose-200 transition-all duration-200 ease-out hover:bg-rose-500/10 active:bg-rose-500/20">
              Desconectar
            </button>
          )}
        </div>
      </form>

      <div className="mt-6 rounded-lg border border-white/5 bg-sigma-blue-deep/50 px-4 py-3 text-xs text-sand-dark">
        <p className="font-medium text-sand">Webhook de baixa automática</p>
        {asaas.configured ? (
          <>
            <p className="mt-1">
              {hook == null ? 'Consultando o Asaas…'
                : hook.registered && hook.enabled && !hook.interrupted && hook.tokenOk ? <span className="text-emerald-300">Ativo: o Asaas avisa o sistema a cada pagamento.</span>
                : hook.registered && hook.interrupted ? <span className="text-amber-300">Cadastrado, mas a fila está interrompida no Asaas — registre de novo para reativar.</span>
                : hook.registered && !hook.tokenOk ? <span className="text-amber-300">Cadastrado, mas o token salvo aqui é curto (o Asaas exige 32+ caracteres) — registre de novo.</span>
                : <span className="text-amber-300">Não cadastrado no Asaas: os pagamentos não dão baixa sozinhos.</span>}
            </p>
            <button type="button" onClick={() => void registerWebhook()} disabled={hookBusy} className="mt-2 rounded-full border border-gold/40 px-4 py-2 text-xs font-medium text-gold/80 transition-all duration-200 ease-out hover:border-gold/60 hover:text-gold disabled:opacity-40">
              {hookBusy ? 'Registrando…' : hook?.registered ? 'Registrar de novo (token novo)' : 'Registrar webhook no Asaas'}
            </button>
            <p className="mt-2">O sistema gera um token seguro e cadastra no Asaas esta URL, com os eventos de pagamento:</p>
          </>
        ) : <p className="mt-1">Depois de conectar, o botão aqui cadastra no Asaas esta URL de confirmações de pagamento:</p>}
        <code className="mt-2 block break-all text-gold">{webhookFullUrl}</code>
      </div>

      {asaas.configured ? (
        <div className="mt-4 flex items-center gap-3">
          <button type="button" onClick={reconcile} disabled={reconciling} className="rounded-full border border-gold/40 px-4 py-2 text-xs font-medium text-gold/80 transition-all duration-200 ease-out hover:border-gold/60 hover:text-gold disabled:opacity-40">
            {reconciling ? 'Verificando…' : 'Verificar pagamentos no Asaas'}
          </button>
          <span className="text-xs text-sand-dark">Confere no Asaas cobranças emitidas que ainda não baixaram aqui — cobre falha ou atraso do webhook.</span>
        </div>
      ) : null}
    </section>
  );
}
