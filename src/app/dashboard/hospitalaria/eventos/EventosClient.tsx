'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, EmptyState, Toast, inputClass, type ToastMessage } from '@/components/ui';
import { brl } from '@/lib/currency';
import { formatDateOnly } from '@/lib/date-only';
import { EVENT_KINDS, EVENT_STATUS_LABEL, type EventSummary } from '@/lib/lodge-event';

interface EventItem { id: string; title: string; kindLabel: string; date: string; status: string; isPublic: boolean; participants: number; summary: EventSummary }
interface Chart { id: string; code: string; name: string; type: string }

const STATUS_TONE: Record<string, string> = {
  open: 'border-gold/40 text-gold',
  closed: 'border-emerald-500/30 text-emerald-300',
  canceled: 'border-white/15 text-sand-dark',
};

export default function EventosClient({ items, charts, defaults, canOrganize }: {
  items: EventItem[];
  charts: Chart[];
  defaults: { revenueChartId: string | null; expenseChartId: string | null };
  canOrganize: boolean;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<ToastMessage>(null);
  const empty = {
    title: '', kind: 'agape', kindOther: '', date: '', description: '', quotaAmount: '', quotaDueDate: '',
    revenueChartId: defaults.revenueChartId ?? '', expenseChartId: defaults.expenseChartId ?? '', isPublic: true,
  };
  const [form, setForm] = useState(empty);
  const revenueCharts = charts.filter((c) => c.type === 'REVENUE');
  const expenseCharts = charts.filter((c) => c.type === 'EXPENSE');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) { setMessage({ kind: 'error', text: data.error ?? 'Não foi possível criar o evento.' }); return; }
    router.push(`/dashboard/hospitalaria/eventos/${data.item.id}`);
  }

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-5xl space-y-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-sand-light">Eventos da loja</h1>
            <p className="mt-1 max-w-2xl text-sm text-sand-dark">
              Ágapes, banquetes, festas e confraternizações. Marque os irmãos que aderiram, combine a cota de cada um e envie o Pix.
              Os gastos e as cotas entram no caixa da loja. A prestação de contas mostra o custo, o que foi arrecadado e o que ficou a cargo da loja.
            </p>
          </div>
          {canOrganize ? <Button onClick={() => setCreating((v) => !v)}>{creating ? 'Fechar' : '+ Novo evento'}</Button> : null}
        </div>

        {creating ? (
          <section className="rounded-xl border border-white/6 bg-sigma-card p-6">
            <h2 className="text-base font-semibold text-sand-light">Novo evento</h2>
            <form onSubmit={create} className="mt-5 space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-sand-dark/70">Tipo de evento *</span>
                  <select className={inputClass} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                    {EVENT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </select>
                </label>
                {form.kind === 'other' ? (
                  <label className="block">
                    <span className="text-xs uppercase tracking-wide text-sand-dark/70">Qual? *</span>
                    <input className={inputClass} value={form.kindOther} onChange={(e) => setForm({ ...form, kindOther: e.target.value })} placeholder="Ex.: Feijoada beneficente" required />
                  </label>
                ) : <div className="hidden md:block" />}
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-sand-dark/70">Nome do evento *</span>
                  <input className={inputClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ex.: Ágape de São João 2026" required />
                </label>
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-sand-dark/70">Data do evento *</span>
                  <input type="date" className={inputClass} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
                </label>
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-sand-dark/70">Cota combinada por irmão (R$)</span>
                  <input type="number" inputMode="decimal" step="0.01" min="0" className={inputClass} value={form.quotaAmount} onChange={(e) => setForm({ ...form, quotaAmount: e.target.value })} placeholder="Ex.: 120,00" />
                </label>
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-sand-dark/70">Vencimento da cota</span>
                  <input type="date" className={inputClass} value={form.quotaDueDate} onChange={(e) => setForm({ ...form, quotaDueDate: e.target.value })} />
                </label>
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-sand-dark/70">Categoria das cotas (entrada)</span>
                  <select className={inputClass} value={form.revenueChartId} onChange={(e) => setForm({ ...form, revenueChartId: e.target.value })}>
                    <option value="">Escolha…</option>
                    {revenueCharts.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs uppercase tracking-wide text-sand-dark/70">Categoria dos gastos (saída)</span>
                  <select className={inputClass} value={form.expenseChartId} onChange={(e) => setForm({ ...form, expenseChartId: e.target.value })}>
                    <option value="">Escolha…</option>
                    {expenseCharts.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
                  </select>
                </label>
              </div>
              <textarea className={inputClass} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Descrição, local, cardápio… (opcional)" />
              <label className="flex items-start gap-2 text-sm text-sand">
                <input type="checkbox" className="mt-1" checked={form.isPublic} onChange={(e) => setForm({ ...form, isPublic: e.target.checked })} />
                <span>Mostrar a prestação de contas a todos os irmãos no portal (custo, arrecadado e saldo da loja; sem dizer quem pagou).</span>
              </label>
              <p className="text-xs text-sand-dark">A ideia é que todos participem, mas a cota só é cobrada de quem for marcado na lista de adesões, na próxima tela.</p>
              <div className="flex gap-3">
                <Button type="submit" disabled={saving}>{saving ? 'Criando…' : 'Criar evento'}</Button>
                <Button type="button" variant="secondary" onClick={() => { setCreating(false); setForm(empty); }}>Cancelar</Button>
              </div>
            </form>
          </section>
        ) : null}

        {items.length === 0 ? (
          <EmptyState title="Nenhum evento ainda" description={canOrganize ? 'Crie o primeiro evento em “+ Novo evento”.' : 'Quando a loja criar um evento, ele aparece aqui.'} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {items.map((e) => (
              <Link key={e.id} href={`/dashboard/hospitalaria/eventos/${e.id}`} className="group rounded-xl border border-white/6 bg-sigma-card p-5 transition-colors hover:border-gold/30">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs uppercase tracking-wide text-sand-dark">{e.kindLabel} · {formatDateOnly(e.date)}</p>
                    <h2 className="mt-1 truncate text-base font-semibold text-sand-light group-hover:text-gold">{e.title}</h2>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs ${STATUS_TONE[e.status] ?? STATUS_TONE.canceled}`}>{EVENT_STATUS_LABEL[e.status] ?? e.status}</span>
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-2 text-sm">
                  <div><dt className="text-xs text-sand-dark">Custo</dt><dd className="tabular-nums text-sand-light">{brl(e.summary.costTotal)}</dd></div>
                  <div><dt className="text-xs text-sand-dark">Arrecadado</dt><dd className="tabular-nums text-emerald-300">{brl(e.summary.totalReceived)}</dd></div>
                  <div>
                    <dt className="text-xs text-sand-dark">{e.summary.surplus > 0 ? 'Sobra' : 'A cargo da loja'}</dt>
                    <dd className={`tabular-nums ${e.summary.surplus > 0 ? 'text-emerald-300' : 'text-gold'}`}>{brl(e.summary.surplus > 0 ? e.summary.surplus : e.summary.lodgeShare)}</dd>
                  </div>
                </dl>
                <p className="mt-3 text-xs text-sand-dark">{e.participants} irmão(s) aderiram{e.isPublic ? '' : ' · prestação de contas só para a gestão'}</p>
              </Link>
            ))}
          </div>
        )}
      </div>
      <Toast message={message} onClose={() => setMessage(null)} />
    </main>
  );
}
