'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, inputClass, useConfirm } from '@/components/ui';
import { brl } from '@/lib/currency';
import { formatDateOnly } from '@/lib/date-only';
import type { CreditBalance } from '@/lib/member-credit';
import type { CreditRequestView } from '@/lib/member-credit-server';

// "Meu crédito na loja" (portal): o saldo que o irmão pagou adiantado ou a maior e os pedidos da Tesouraria
// para usar esse crédito em captações. A baixa só acontece com o aceite dele aqui (decisão do dono, 07/12/2026).
export function CreditoCard({ onChanged }: { onChanged: () => void }) {
  const askConfirm = useConfirm();
  const [data, setData] = useState<{ balance: CreditBalance | null; requests: CreditRequestView[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/portal/credit');
    if (res.ok) setData(await res.json());
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!data?.balance) return null;
  const pending = data.requests.filter((r) => r.status === 'pending');
  if (data.balance.received <= 0 && pending.length === 0) return null;

  async function decide(id: string, decision: 'accept' | 'decline') {
    if (decision === 'accept') {
      const req = pending.find((r) => r.id === id);
      const ok = await askConfirm({
        title: 'Aceitar o uso do crédito',
        message: `Autorizo usar ${brl(req?.total ?? 0)} do meu crédito na loja para quitar as captações listadas. A baixa é feita agora e o valor sai do meu crédito.`,
        confirmLabel: 'Aceitar e quitar',
      });
      if (!ok) return;
    }
    setBusy(id);
    setMsg(null);
    const res = await fetch(`/api/portal/credit/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, reason }) });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setMsg({ kind: 'danger', text: json.error ?? 'Não foi possível registrar a resposta.' }); return; }
    setMsg({ kind: 'ok', text: decision === 'accept' ? 'Pronto: as captações foram quitadas com o seu crédito.' : 'Pedido recusado. A Tesouraria fica sabendo.' });
    setDeclining(null);
    setReason('');
    await load();
    onChanged();
  }

  return (
    <section className="rounded-xl border border-gold/25 bg-sigma-card p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-sand-light">Meu crédito na loja</h2>
        <p className="text-sm text-sand-dark">Livre: <strong className="tabular-nums text-gold">{brl(data.balance.available)}</strong>{data.balance.reserved > 0 ? ` · reservado em pedido: ${brl(data.balance.reserved)}` : ''}</p>
      </div>
      <p className="mt-1 text-xs text-sand-dark">Valor que você pagou adiantado ou a maior. Ele só é usado para quitar captações com o seu aceite.</p>

      {msg ? <Alert intent={msg.kind} className="mt-3">{msg.text}</Alert> : null}

      {pending.map((r) => (
        <div key={r.id} className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
          <p className="text-sm text-sand-light">
            A Tesouraria{r.requestedByName ? ` (${r.requestedByName})` : ''} pede para usar <strong>{brl(r.total)}</strong> do seu crédito para quitar:
          </p>
          <ul className="mt-2 space-y-1 text-sm text-sand">
            {r.items.map((i) => <li key={i.accountId}>• {i.title} (venc. {formatDateOnly(i.dueDate)}) — {brl(i.amount)}</li>)}
          </ul>
          {r.note ? <p className="mt-2 text-xs text-sand-dark">Observação: {r.note}</p> : null}
          <p className="mt-2 text-xs text-sand-dark">Responda até {formatDateOnly(r.expiresAt)}. Sem resposta, o pedido expira e nada é baixado.</p>
          {declining === r.id ? (
            <div className="mt-3 space-y-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Motivo (opcional)" aria-label="Motivo da recusa" className={inputClass} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => void decide(r.id, 'decline')} disabled={busy === r.id}>{busy === r.id ? 'Enviando…' : 'Confirmar recusa'}</Button>
                <Button size="sm" variant="ghost" onClick={() => setDeclining(null)}>Voltar</Button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void decide(r.id, 'accept')} disabled={busy === r.id}>{busy === r.id ? 'Quitando…' : 'Aceitar'}</Button>
              <Button size="sm" variant="ghost" onClick={() => setDeclining(r.id)} disabled={busy === r.id}>Recusar</Button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
