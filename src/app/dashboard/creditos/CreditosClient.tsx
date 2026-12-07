'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, EmptyState, Field, FormCard, Toast, inputClass, useConfirm, type ToastMessage } from '@/components/ui';
import { brl } from '@/lib/currency';
import { formatDateOnly, todayBR } from '@/lib/date-only';
import { CREDIT_ORIGIN_LABEL, CREDIT_REQUEST_STATUS_LABEL, type CreditOrigin } from '@/lib/member-credit';
import type { CreditMemberRow, MemberCreditDetail } from '@/lib/member-credit-server';

interface Option { id: string; name: string }
interface Bank { id: string; name: string; isDefault: boolean }

const CARD = 'rounded-xl border border-white/6 bg-sigma-card p-5';
const TH = 'border-b border-white/10 px-2 py-2 text-left text-xs uppercase tracking-wide text-sand-dark/70';
const TD = 'border-b border-white/5 px-2 py-2';
const STATUS_TONE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-300',
  accepted: 'bg-emerald-500/15 text-emerald-300',
  declined: 'bg-rose-500/15 text-rose-300',
  expired: 'bg-white/10 text-sand-dark',
  canceled: 'bg-white/10 text-sand-dark',
};

export default function CreditosClient({ rows, members, banks, canWrite }: { rows: CreditMemberRow[]; members: Option[]; banks: Bank[]; canWrite: boolean }) {
  const router = useRouter();
  const askConfirm = useConfirm();
  const [message, setMessage] = useState<ToastMessage>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ memberId: '', amount: '', paidAt: todayBR().toISOString().slice(0, 10), bankAccountId: banks.find((b) => b.isDefault)?.id ?? banks[0]?.id ?? '', origin: 'advance' as CreditOrigin, method: 'pix', note: '' });
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<MemberCreditDetail | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [reqNote, setReqNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadDetail(memberId: string) {
    setDetail(null);
    setPicks({});
    const res = await fetch(`/api/member-credits/${memberId}`);
    const json = await res.json().catch(() => ({}));
    if (res.ok) setDetail(json); else setMessage({ kind: 'error', text: json.error ?? 'Não foi possível abrir o crédito do irmão.' });
  }
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (selected) void loadDetail(selected);
  }, [selected]);

  async function register(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch('/api/member-credits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, amount: Number(form.amount) }) });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) { setMessage({ kind: 'error', text: json.error ?? 'Não foi possível registrar o crédito.' }); return; }
    setMessage({ kind: 'ok', text: 'Crédito registrado. O valor entrou no caixa na data informada.' });
    setShowForm(false);
    setForm((f) => ({ ...f, amount: '', note: '' }));
    if (selected === form.memberId) void loadDetail(form.memberId); else setSelected(form.memberId);
    router.refresh();
  }

  const chosen = detail ? detail.captations.filter((c) => picks[c.accountId] !== undefined) : [];
  const chosenTotal = Math.round(chosen.reduce((s, c) => s + Number(picks[c.accountId] || 0), 0) * 100) / 100;

  function toggle(accountId: string, open: number) {
    setPicks((p) => {
      const n = { ...p };
      if (n[accountId] !== undefined) delete n[accountId];
      else n[accountId] = String(open.toFixed(2));
      return n;
    });
  }

  async function sendRequest() {
    if (!detail) return;
    const ok = await askConfirm({
      title: 'Pedir o aceite do irmão',
      message: `Usar ${brl(chosenTotal)} do crédito de ${detail.member.name} para quitar ${chosen.length} captação(ões). A baixa só é feita quando ele aceitar no portal (prazo de 15 dias). Ele recebe um aviso por e-mail.`,
      confirmLabel: 'Enviar pedido',
    });
    if (!ok) return;
    setBusy(true);
    const res = await fetch('/api/member-credits/requests', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId: detail.member.id, note: reqNote, items: chosen.map((c) => ({ accountId: c.accountId, amount: Number(picks[c.accountId]) })) }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMessage({ kind: 'error', text: json.error ?? 'Não foi possível enviar o pedido.' }); return; }
    setMessage({ kind: 'ok', text: 'Pedido enviado. Fica aguardando o aceite do irmão no portal.' });
    setReqNote('');
    void loadDetail(detail.member.id);
    router.refresh();
  }

  async function cancelRequest(id: string) {
    if (!(await askConfirm({ title: 'Cancelar pedido', message: 'O crédito reservado volta a ficar livre.', confirmLabel: 'Cancelar pedido', intent: 'danger' }))) return;
    const res = await fetch(`/api/member-credits/requests/${id}`, { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage({ kind: 'error', text: json.error ?? 'Não foi possível cancelar.' }); return; }
    setMessage({ kind: 'ok', text: 'Pedido cancelado.' });
    if (detail) void loadDetail(detail.member.id);
    router.refresh();
  }

  async function undoCredit(accountId: string) {
    if (!(await askConfirm({ title: 'Desfazer crédito', message: 'Remove a entrada deste crédito do caixa. Use só para lançamento feito por engano.', confirmLabel: 'Desfazer', intent: 'danger' }))) return;
    const res = await fetch(`/api/member-credits/entries/${accountId}`, { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage({ kind: 'error', text: json.error ?? 'Não foi possível desfazer.' }); return; }
    setMessage({ kind: 'ok', text: 'Crédito desfeito.' });
    if (detail) void loadDetail(detail.member.id);
    router.refresh();
  }

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-6xl space-y-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-sand-light">Créditos dos irmãos</h1>
            <p className="mt-1 max-w-3xl text-sm text-sand-dark">
              Valores que irmãos pagaram adiantado ou a maior e que ainda não quitaram nenhuma captação. A Tesouraria pode pedir para usar o crédito
              em captações vigentes ou em atraso (pelo valor original, sem multa e juros); a baixa só acontece quando o irmão dá o aceite no portal.
              Sem resposta em 15 dias, o pedido expira.
            </p>
          </div>
          {canWrite ? <Button type="button" onClick={() => setShowForm((v) => !v)}>{showForm ? 'Fechar' : 'Registrar crédito'}</Button> : null}
        </div>

        {showForm ? (
          <FormCard title="Registrar crédito" description="O dinheiro já está na conta da loja: ele entra no caixa na data informada, na categoria Créditos de Irmãos (adiantamentos). Não é receita de captação ainda.">
            <form onSubmit={register} className="grid gap-4 md:grid-cols-2">
              <Field label="Irmão">
                <select value={form.memberId} onChange={(e) => setForm({ ...form, memberId: e.target.value })} className={inputClass} required>
                  <option value="">Selecione…</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Field>
              <Field label="Origem">
                <select value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value as CreditOrigin })} className={inputClass}>
                  {(Object.keys(CREDIT_ORIGIN_LABEL) as CreditOrigin[]).map((o) => <option key={o} value={o}>{CREDIT_ORIGIN_LABEL[o]}</option>)}
                </select>
              </Field>
              <Field label="Valor">
                <input type="number" inputMode="decimal" step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={inputClass} required />
              </Field>
              <Field label="Data em que o dinheiro entrou">
                <input type="date" value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} className={inputClass} required />
              </Field>
              <Field label="Conta onde o dinheiro caiu">
                <select value={form.bankAccountId} onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })} className={inputClass} required>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </Field>
              <Field label="Forma">
                <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} className={inputClass}>
                  <option value="pix">Pix</option>
                  <option value="transfer">Transferência / depósito</option>
                  <option value="cash">Dinheiro</option>
                </select>
              </Field>
              <Field label="Descrição (obrigatória)" className="md:col-span-2">
                <textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} rows={2} minLength={5} required className={inputClass} placeholder='Ex.: "Pix de 12 captações de 2027, pago em 05/12"' />
              </Field>
              <div className="md:col-span-2"><Button type="submit" disabled={saving}>{saving ? 'Registrando…' : 'Registrar crédito'}</Button></div>
            </form>
          </FormCard>
        ) : null}

        {rows.length === 0 ? (
          <EmptyState title="Nenhum irmão com crédito." description="Registre um crédito acima, ou marque “lançar o excedente como crédito” numa baixa ou na conciliação bancária." />
        ) : (
          <section className={CARD}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={TH}>Irmão</th><th className={`${TH} text-right`}>Recebido</th><th className={`${TH} text-right`}>Usado</th>
                    <th className={`${TH} text-right`}>Reservado</th><th className={`${TH} text-right`}>Livre</th><th className={TH}><span className="sr-only">Abrir</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.memberId} className={selected === r.memberId ? 'bg-gold/5' : ''}>
                      <td className={`${TD} text-sand-light`}>{r.memberName}{r.pending > 0 ? <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">{r.pending} pedido(s) aguardando</span> : null}</td>
                      <td className={`${TD} text-right tabular-nums text-sand`}>{brl(r.balance.received)}</td>
                      <td className={`${TD} text-right tabular-nums text-sand-dark`}>{brl(r.balance.used)}</td>
                      <td className={`${TD} text-right tabular-nums text-amber-300`}>{brl(r.balance.reserved)}</td>
                      <td className={`${TD} text-right tabular-nums font-semibold text-gold`}>{brl(r.balance.available)}</td>
                      <td className={TD}><button type="button" onClick={() => setSelected(r.memberId)} className="min-h-11 px-2 text-xs text-gold hover:text-gold-light">Abrir</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {selected && !detail ? <p className="text-sm text-sand-dark">Carregando…</p> : null}
        {detail ? (
          <section className={`${CARD} space-y-6`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold text-sand-light">{detail.member.name}</h2>
              <p className="text-sm text-sand-dark">Crédito livre: <strong className="tabular-nums text-gold">{brl(detail.balance.available)}</strong>{detail.balance.reserved > 0 ? ` · reservado em pedido: ${brl(detail.balance.reserved)}` : ''}</p>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-sand-light">Entradas de crédito</h3>
              <ul className="mt-2 space-y-1 text-sm">
                {detail.entries.length === 0 ? <li className="text-sand-dark">Nenhuma.</li> : null}
                {detail.entries.map((e) => (
                  <li key={e.accountId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 px-3 py-2">
                    <span className="text-sand">{e.paidAt ? formatDateOnly(e.paidAt) : '—'} · {e.title}{e.note ? ` — ${e.note}` : ''}{e.bankName ? ` · ${e.bankName}` : ''}</span>
                    <span className="flex items-center gap-3">
                      <span className="tabular-nums text-sand-light">{brl(e.amount)}</span>
                      {canWrite ? <button type="button" onClick={() => void undoCredit(e.accountId)} className="text-xs text-rose-300 hover:text-rose-200">Desfazer</button> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {canWrite ? (
              <div>
                <h3 className="text-sm font-semibold text-sand-light">Quitar captações com o crédito</h3>
                <p className="mt-1 text-xs text-sand-dark">Marque as captações e ajuste o valor de cada uma, se quiser quitar só parte. Em atraso, vale o valor original, sem multa e juros.</p>
                {detail.captations.length === 0 ? <p className="mt-2 text-sm text-sand-dark">Nenhuma captação em aberto.</p> : (
                  <ul className="mt-2 space-y-1">
                    {detail.captations.map((c) => {
                      const on = picks[c.accountId] !== undefined;
                      return (
                        <li key={c.accountId} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${on ? 'border-gold/40 bg-gold/5' : 'border-white/5'}`}>
                          <label className="flex min-h-11 items-center gap-2">
                            <input type="checkbox" checked={on} disabled={Boolean(c.blockedReason)} onChange={() => toggle(c.accountId, c.open)} className="h-4 w-4 accent-gold" />
                            <span className="text-sand-light">{c.title}</span>
                            <span className="text-xs text-sand-dark">venc. {formatDateOnly(c.dueDate)}</span>
                            {c.overdue ? <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-xs text-rose-300">Em atraso</span> : null}
                            {c.blockedReason ? <span className="text-xs text-amber-300">{c.blockedReason}</span> : null}
                          </label>
                          <span className="flex items-center gap-2">
                            <span className="text-xs text-sand-dark">saldo {brl(c.open)}</span>
                            {on ? (
                              <input type="number" inputMode="decimal" step="0.01" min="0.01" max={c.open} value={picks[c.accountId]} onChange={(e) => setPicks({ ...picks, [c.accountId]: e.target.value })} aria-label={`Valor a quitar de ${c.title}`} className={`${inputClass} w-28`} />
                            ) : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {chosen.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    <textarea value={reqNote} onChange={(e) => setReqNote(e.target.value)} rows={2} maxLength={300} placeholder="Observação para o irmão (opcional)" className={inputClass} aria-label="Observação para o irmão" />
                    <div className="flex flex-wrap items-center gap-3">
                      <Button type="button" onClick={() => void sendRequest()} disabled={busy || chosenTotal <= 0 || chosenTotal > detail.balance.available + 0.005}>
                        {busy ? 'Enviando…' : `Pedir aceite do irmão (${brl(chosenTotal)})`}
                      </Button>
                      {chosenTotal > detail.balance.available + 0.005 ? <span className="text-xs text-rose-300">Passa do crédito livre ({brl(detail.balance.available)}).</span> : null}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div>
              <h3 className="text-sm font-semibold text-sand-light">Pedidos</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {detail.requests.length === 0 ? <li className="text-sand-dark">Nenhum pedido ainda.</li> : null}
                {detail.requests.map((r) => (
                  <li key={r.id} className="rounded-lg border border-white/5 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sand-light">{formatDateOnly(r.createdAt)} · {brl(r.total)} · {r.items.length} captação(ões){r.requestedByName ? ` · por ${r.requestedByName}` : ''}</span>
                      <span className="flex items-center gap-3">
                        <span className={`rounded-full px-2.5 py-0.5 text-xs ${STATUS_TONE[r.status]}`}>{CREDIT_REQUEST_STATUS_LABEL[r.status]}</span>
                        {canWrite && r.status === 'pending' ? <button type="button" onClick={() => void cancelRequest(r.id)} className="text-xs text-rose-300 hover:text-rose-200">Cancelar</button> : null}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-sand-dark">
                      {r.items.map((i) => `${i.title} (${brl(i.amount)})`).join(' · ')}
                      {r.status === 'pending' ? ` · vence em ${formatDateOnly(r.expiresAt)}` : r.decidedAt ? ` · em ${formatDateOnly(r.decidedAt)}` : ''}
                      {r.declineReason ? ` · motivo: ${r.declineReason}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}
      </div>
      <Toast message={message} onClose={() => setMessage(null)} />
    </main>
  );
}
