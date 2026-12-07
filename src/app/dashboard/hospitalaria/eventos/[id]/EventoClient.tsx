'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Toast, inputClass, useConfirm, type ToastMessage } from '@/components/ui';
import { ReportActions, ReportDocument, type Signatory } from '@/components/report/report-document';
import { WhatsAppSendDialog, type WhatsAppShare } from '@/components/whatsapp-send-dialog';
import { brl } from '@/lib/currency';
import { formatDateOnly } from '@/lib/date-only';
import { memberStatusLabel } from '@/lib/member-status';
import { EVENT_KINDS, EVENT_STATUS_LABEL, QUOTA_STATE_LABEL, type QuotaState } from '@/lib/lodge-event';
import type { EventDetail, EventEntryView } from '@/lib/lodge-event-server';
import type { EventChannelInfo, QuotaPix } from '@/lib/event-pix-server';

interface MemberOpt { id: string; name: string; status: string }
interface Chart { id: string; code: string; name: string; type: string }
interface Opt { id: string; name: string; isDefault?: boolean }
interface LinkCandidate { id: string; type: string; title: string; amount: number; dueDate: string; status: string; who: string | null; code: string | null }

const STATE_TONE: Record<QuotaState, string> = {
  not_charged: 'text-sand-dark',
  open: 'text-gold',
  partial: 'text-amber-300',
  paid: 'text-emerald-300',
};
const dayInput = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

async function postJson(url: string, body: unknown, method = 'POST') {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

/** Janela de envio (WhatsApp + QR + copia e cola) a partir do Pix da cota preparado pelo servidor. */
function quotaShare(eventId: string, pix: QuotaPix): WhatsAppShare {
  return {
    key: pix.invoiceId,
    heading: 'Pix da cota do evento',
    recipientName: pix.memberName,
    phone: pix.phone,
    rawPhone: pix.rawPhone,
    details: `${pix.number} · ${brl(pix.amount)}${pix.overdue ? ' · vencida' : ''} · Pix pelo ${pix.channelLabel}`,
    text: pix.text,
    itemNoun: 'a cobrança',
    endpoint: `/api/events/${eventId}/pix?invoiceId=${encodeURIComponent(pix.invoiceId)}`,
    footnote: pix.channel === 'lodge'
      ? 'O Pix cai direto na conta da loja. No celular o irmão não consegue escanear o QR da própria tela: o código no texto é o que ele copia e cola no app do banco. A baixa é feita pela Tesouraria (extrato ou “Já paguei”).'
      : `Pix emitido no ${pix.channelLabel}: a baixa é automática quando o irmão paga. No celular, ele usa o código copia e cola do texto.`,
    pixCopyPaste: pix.pixCopyPaste,
    qrDataUrl: pix.qrImage,
    qrFileName: `pix-${pix.number}.png`,
  };
}

export default function EventoClient(props: {
  event: EventDetail;
  members: MemberOpt[];
  charts: Chart[];
  bankAccounts: Opt[];
  counterparties: Opt[];
  lodgeName: string;
  crestUrl: string | null;
  signatures: Signatory[];
  /** De onde sai o Pix das cotas: o modo de recebimento da loja (Modo Loja, Asaas, banco). */
  channel: EventChannelInfo;
  issuedBy: string | null;
  canOrganize: boolean;
  canMoney: boolean;
  /** Gerar, enviar e cancelar as cobranças das cotas (Tesouraria, Administrador e Venerável). */
  canCharge: boolean;
  finance: boolean;
}) {
  const { event: ev, members, charts, bankAccounts, counterparties, channel, canOrganize, canMoney, canCharge, finance } = props;
  const router = useRouter();
  const askConfirm = useConfirm();
  const [message, setMessage] = useState<ToastMessage>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [share, setShare] = useState<WhatsAppShare | null>(null);
  const open = ev.status === 'open';
  const s = ev.summary;

  // ---- adesões (lista marcada na tela) ----
  const initialMarks = useMemo(() => new Map(ev.participants.map((p) => [p.memberId, String(p.quotaAmount)])), [ev.participants]);
  const [marks, setMarks] = useState<Map<string, string>>(initialMarks);
  const [filter, setFilter] = useState('');
  const byMember = useMemo(() => new Map(ev.participants.map((p) => [p.memberId, p])), [ev.participants]);
  const dirty = useMemo(() => {
    if (marks.size !== initialMarks.size) return true;
    for (const [k, v] of marks) if (initialMarks.get(k) !== v) return true;
    return false;
  }, [marks, initialMarks]);
  const visibleMembers = members.filter((m) => !filter.trim() || m.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const notCharged = ev.participants.filter((p) => !p.accountId);
  const openQuotas = ev.participants.filter((p) => p.invoiceId && p.state !== 'paid');

  function toggle(memberId: string, on: boolean) {
    setMarks((prev) => {
      const next = new Map(prev);
      if (on) next.set(memberId, prev.get(memberId) ?? String(ev.quotaAmount || ''));
      else next.delete(memberId);
      return next;
    });
  }
  function markAll(on: boolean) {
    setMarks((prev) => {
      const next = new Map(prev);
      for (const m of visibleMembers) {
        const locked = Boolean(byMember.get(m.id)?.accountId);
        if (on) next.set(m.id, prev.get(m.id) ?? String(ev.quotaAmount || ''));
        else if (!locked) next.delete(m.id);
      }
      return next;
    });
  }

  async function saveParticipants() {
    setBusy('participants');
    const list = [...marks].map(([memberId, q]) => ({ memberId, quotaAmount: Number(String(q).replace(',', '.')) || 0 }));
    const r = await postJson(`/api/events/${ev.id}/participants`, { members: list }, 'PUT');
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível salvar a lista.' }); return; }
    setMessage({ kind: 'ok', text: `Lista salva: ${r.data.total} irmão(s) aderiram.` });
    router.refresh();
  }

  async function generateCharges() {
    const ok = await askConfirm({
      title: 'Gerar as cobranças das cotas',
      message: `Será criada uma cobrança para cada um dos ${notCharged.length} irmão(s) marcado(s) sem cobrança. Ela aparece em Cobranças e no portal do irmão. O Pix sai pelo ${channel.label}.`,
      confirmLabel: 'Gerar cobranças',
    });
    if (!ok) return;
    setBusy('charges');
    const r = await postJson(`/api/events/${ev.id}/charges`, {});
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível gerar as cobranças.' }); return; }
    const skipped = (r.data.skipped ?? []) as { name: string; reason: string }[];
    setMessage({ kind: skipped.length ? 'error' : 'ok', text: `${r.data.created} cobrança(s) gerada(s).${skipped.length ? ` Ficaram de fora: ${skipped.map((x) => `${x.name} (${x.reason})`).join(', ')}.` : ' Agora envie o QR Pix a cada irmão.'}` });
    router.refresh();
  }

  async function sendEmail(invoiceId: string) {
    return postJson(`/api/events/${ev.id}/pix`, { invoiceId, action: 'email' });
  }

  async function emailAll() {
    const ok = await askConfirm({ title: 'Enviar o Pix por e-mail', message: `Um e-mail com o Pix da cota (copia e cola, pelo ${channel.label}) para cada um dos ${openQuotas.length} irmão(s) com cota em aberto.`, confirmLabel: 'Enviar' });
    if (!ok) return;
    setBusy('email');
    let sent = 0; const fails: string[] = [];
    for (const p of openQuotas) {
      const r = await sendEmail(p.invoiceId!);
      if (r.ok) sent++; else fails.push(`${p.memberName}: ${r.data.error ?? 'falhou'}`);
    }
    setBusy(null);
    setMessage({ kind: fails.length ? 'error' : 'ok', text: `${sent} e-mail(s) enviado(s).${fails.length ? ` Não enviados: ${fails.join('; ')}` : ''}` });
    router.refresh();
  }

  async function emailOne(invoiceId: string, name: string) {
    setBusy(`mail:${invoiceId}`);
    const r = await sendEmail(invoiceId);
    setBusy(null);
    setMessage(r.ok ? { kind: 'ok', text: `Pix enviado por e-mail para ${name}.` } : { kind: 'error', text: r.data.error ?? 'Falha ao enviar o e-mail.' });
    if (r.ok) router.refresh();
  }

  async function qrOne(invoiceId: string) {
    setBusy(`qr:${invoiceId}`);
    const r = await postJson(`/api/events/${ev.id}/pix`, { invoiceId, action: 'prepare' });
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível gerar o Pix.' }); return; }
    setShare(quotaShare(ev.id, r.data.pix as QuotaPix));
  }

  async function cancelCharge(invoiceId: string, name: string) {
    const ok = await askConfirm({
      title: 'Cancelar a cobrança da cota',
      message: `A cobrança de ${name} será cancelada. Ele continua na lista de adesões, sem cobrança. Para tirá-lo do evento, desmarque e salve a lista.${channel.channel === 'provider' ? ` Se o Pix já foi emitido no ${channel.label}, cancele-o também no painel do ${channel.label}.` : ''}`,
      confirmLabel: 'Cancelar cobrança',
      intent: 'danger',
    });
    if (!ok) return;
    setBusy(`del:${invoiceId}`);
    const r = await postJson(`/api/invoices/${invoiceId}`, {}, 'DELETE');
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível cancelar a cobrança.' }); return; }
    setMessage({ kind: 'ok', text: `Cobrança de ${name} cancelada.` });
    router.refresh();
  }

  // ---- edição do evento ----
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    title: ev.title, kind: ev.kind, kindOther: ev.kindOther ?? '', date: dayInput(ev.date), description: ev.description ?? '',
    quotaAmount: String(ev.quotaAmount || ''), quotaDueDate: dayInput(ev.quotaDueDate), revenueChartId: ev.revenueChartId ?? '',
    expenseChartId: ev.expenseChartId ?? '', isPublic: ev.isPublic,
  });
  async function saveEvent(e: React.FormEvent) {
    e.preventDefault();
    setBusy('edit');
    const body: Record<string, unknown> = { ...form, quotaAmount: Number(form.quotaAmount || 0) };
    if (!form.revenueChartId) delete body.revenueChartId;
    if (!form.expenseChartId) delete body.expenseChartId;
    const r = await postJson(`/api/events/${ev.id}`, body, 'PATCH');
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível salvar.' }); return; }
    setEditing(false);
    setMessage({ kind: 'ok', text: 'Evento atualizado.' });
    router.refresh();
  }

  async function cancelOrDelete(kind: 'cancel' | 'delete') {
    const ok = await askConfirm({
      title: kind === 'delete' ? 'Excluir o evento' : 'Cancelar o evento',
      message: kind === 'delete' ? 'O evento será apagado. Só é possível enquanto não houver cobranças nem gastos vinculados.' : 'O evento fica como cancelado e sai da prestação de contas do portal.',
      confirmLabel: kind === 'delete' ? 'Excluir' : 'Cancelar evento',
      intent: 'danger',
    });
    if (!ok) return;
    const r = kind === 'delete'
      ? await postJson(`/api/events/${ev.id}`, {}, 'DELETE')
      : await postJson(`/api/events/${ev.id}`, { status: 'canceled' }, 'PATCH');
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível.' }); return; }
    if (kind === 'delete') router.push('/dashboard/hospitalaria/eventos'); else router.refresh();
  }

  // ---- lançamentos (gasto / outra receita) ----
  const [entryType, setEntryType] = useState<'PAYABLE' | 'RECEIVABLE' | null>(null);
  const defaultBank = bankAccounts.find((b) => b.isDefault)?.id ?? bankAccounts[0]?.id ?? '';
  const emptyEntry = { title: '', amount: '', dueDate: today(), chartAccountId: '', counterpartyId: '', description: '', status: 'pending', bankAccountId: defaultBank, paidAt: today() };
  const [entry, setEntry] = useState(emptyEntry);
  const [proof, setProof] = useState<File | null>(null);

  function startEntry(type: 'PAYABLE' | 'RECEIVABLE') {
    setEntryType(type);
    setEntry({ ...emptyEntry, chartAccountId: (type === 'PAYABLE' ? ev.expenseChartId : ev.revenueChartId) ?? '' });
    setProof(null);
  }

  async function saveEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!entryType) return;
    setBusy('entry');
    let proofFields = {};
    if (entryType === 'PAYABLE' && entry.status === 'paid') {
      if (!proof) { setBusy(null); setMessage({ kind: 'error', text: 'Anexe o comprovante do pagamento (PDF ou foto): toda baixa de despesa precisa dele.' }); return; }
      const fd = new FormData();
      fd.append('file', proof);
      const up = await fetch('/api/payment-proofs', { method: 'POST', body: fd });
      const upData = await up.json().catch(() => ({}));
      if (!up.ok) { setBusy(null); setMessage({ kind: 'error', text: upData.error ?? 'Não foi possível enviar o comprovante.' }); return; }
      proofFields = { proofKey: upData.proof.key, proofName: upData.proof.name, proofType: upData.proof.type };
    }
    const chart = charts.find((c) => c.id === entry.chartAccountId);
    const r = await postJson('/api/accounts', {
      type: entryType,
      title: entry.title.trim() || chart?.name || (entryType === 'PAYABLE' ? 'Gasto do evento' : 'Receita do evento'),
      amount: Number(String(entry.amount).replace(',', '.')),
      dueDate: entry.dueDate,
      chartAccountId: entry.chartAccountId || undefined,
      counterpartyId: entry.counterpartyId || undefined,
      description: [entry.description.trim(), `${ev.kindLabel}: ${ev.title}`].filter(Boolean).join(' — '),
      status: entry.status,
      bankAccountId: entry.bankAccountId || undefined,
      paidAt: entry.paidAt,
      eventId: ev.id,
      ...proofFields,
    });
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível lançar.' }); return; }
    const pendingApproval = r.data.item?.approvalStatus === 'pending';
    setMessage({ kind: 'ok', text: pendingApproval ? 'Gasto lançado. Está acima do limite: precisa do visto do Venerável antes de ser pago (em Contas a pagar).' : 'Lançamento registrado no caixa e no evento.' });
    setEntryType(null);
    router.refresh();
  }

  const [linking, setLinking] = useState<LinkCandidate[] | null>(null);
  async function openLinking() {
    setBusy('link');
    const res = await fetch(`/api/events/${ev.id}/link`);
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setMessage({ kind: 'error', text: data.error ?? 'Não foi possível carregar os lançamentos.' }); return; }
    setLinking(data.items ?? []);
  }
  async function link(accountId: string, on: boolean) {
    setBusy(`link:${accountId}`);
    const r = await postJson(`/api/events/${ev.id}/link`, { accountId }, on ? 'POST' : 'DELETE');
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível.' }); return; }
    if (on) setLinking((l) => l?.filter((x) => x.id !== accountId) ?? null);
    setMessage({ kind: 'ok', text: on ? 'Lançamento vinculado ao evento.' : 'Lançamento retirado do evento (continua no caixa).' });
    router.refresh();
  }

  // ---- encerramento ----
  const [closing, setClosing] = useState(false);
  const [closeBank, setCloseBank] = useState(defaultBank);
  const [closeDate, setCloseDate] = useState(today());
  async function closeEvent() {
    setBusy('close');
    const r = await postJson(`/api/events/${ev.id}/close`, { action: 'close', bankAccountId: closeBank, date: closeDate });
    setBusy(null);
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível encerrar.' }); return; }
    setClosing(false);
    setMessage({ kind: 'ok', text: r.data.surplus > 0 ? `Evento encerrado. Sobra de ${brl(r.data.surplus)} repassada ao Tronco.` : `Evento encerrado. Ficou a cargo da loja: ${brl(r.data.lodgeShare)}.` });
    router.refresh();
  }
  async function reopen() {
    const ok = await askConfirm({ title: 'Reabrir o evento', message: ev.surplusAmount ? `O repasse de ${brl(ev.surplusAmount)} ao Tronco será desfeito.` : 'O evento volta a ficar em andamento.', confirmLabel: 'Reabrir' });
    if (!ok) return;
    const r = await postJson(`/api/events/${ev.id}/close`, { action: 'reopen' });
    if (!r.ok) { setMessage({ kind: 'error', text: r.data.error ?? 'Não foi possível reabrir.' }); return; }
    router.refresh();
  }

  const revenueCharts = charts.filter((c) => c.type === 'REVENUE');
  const expenseCharts = charts.filter((c) => c.type === 'EXPENSE');
  const entryRow = (a: EventEntryView, removable: boolean) => (
    <tr key={a.id} className="border-t border-white/5">
      <td className="py-2 pr-3">
        <p className="text-sand-light">{a.title}</p>
        <p className="text-xs text-sand-dark">{[a.counterpartyName, a.category].filter(Boolean).join(' · ')}</p>
      </td>
      <td className="py-2 pr-3 text-xs text-sand-dark">{formatDateOnly(a.lastPaidAt ?? a.dueDate)}</td>
      <td className="py-2 pr-3 text-right tabular-nums text-sand-light">{brl(a.amount)}</td>
      <td className="py-2 pr-3 text-xs">
        {a.paid >= a.amount ? <span className="text-emerald-300">{a.type === 'PAYABLE' ? 'Pago' : 'Recebido'}</span>
          : a.approvalStatus === 'pending' ? <span className="text-amber-300">Aguardando visto</span>
          : <span className="text-gold">{a.type === 'PAYABLE' ? 'A pagar' : 'A receber'}{a.paid > 0 ? ` (${brl(a.amount - a.paid)})` : ''}</span>}
      </td>
      {removable ? (
        <td className="py-2 text-right print:hidden">
          <button type="button" className="text-xs text-sand-dark hover:text-rose-300" disabled={busy === `link:${a.id}`} onClick={() => link(a.id, false)}>Tirar do evento</button>
        </td>
      ) : null}
    </tr>
  );

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-5xl space-y-8">
        <div className="print:hidden">
          <Link href="/dashboard/hospitalaria/eventos" className="text-xs text-sand-dark hover:text-gold">← Eventos</Link>
          <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-wide text-sand-dark">{ev.kindLabel} · {formatDateOnly(ev.date)} · {EVENT_STATUS_LABEL[ev.status] ?? ev.status}</p>
              <h1 className="mt-1 font-display text-2xl font-bold text-sand-light">{ev.title}</h1>
              {ev.description ? <p className="mt-1 max-w-2xl whitespace-pre-line text-sm text-sand-dark">{ev.description}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {canOrganize && open ? <Button variant="secondary" onClick={() => setEditing((v) => !v)}>{editing ? 'Fechar edição' : 'Editar'}</Button> : null}
              {canMoney && open ? <Button onClick={() => setClosing((v) => !v)}>Encerrar evento</Button> : null}
              {canMoney && ev.status === 'closed' ? <Button variant="secondary" onClick={reopen}>Reabrir</Button> : null}
            </div>
          </div>
        </div>

        {editing ? (
          <section className="rounded-xl border border-white/6 bg-sigma-card p-6 print:hidden">
            <form onSubmit={saveEvent} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Tipo</span>
                  <select className={inputClass} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{EVENT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
                </label>
                {form.kind === 'other' ? (
                  <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Qual?</span><input className={inputClass} value={form.kindOther} onChange={(e) => setForm({ ...form, kindOther: e.target.value })} /></label>
                ) : <div className="hidden md:block" />}
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Nome</span><input className={inputClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Data</span><input type="date" className={inputClass} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Cota padrão por irmão (R$)</span><input type="number" step="0.01" min="0" inputMode="decimal" className={inputClass} value={form.quotaAmount} onChange={(e) => setForm({ ...form, quotaAmount: e.target.value })} /></label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Vencimento da cota</span><input type="date" className={inputClass} value={form.quotaDueDate} onChange={(e) => setForm({ ...form, quotaDueDate: e.target.value })} /></label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Categoria das cotas</span>
                  <select className={inputClass} value={form.revenueChartId} onChange={(e) => setForm({ ...form, revenueChartId: e.target.value })}><option value="">Escolha…</option>{revenueCharts.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select>
                </label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Categoria dos gastos</span>
                  <select className={inputClass} value={form.expenseChartId} onChange={(e) => setForm({ ...form, expenseChartId: e.target.value })}><option value="">Escolha…</option>{expenseCharts.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select>
                </label>
              </div>
              <textarea className={inputClass} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Descrição" />
              <label className="flex items-start gap-2 text-sm text-sand"><input type="checkbox" className="mt-1" checked={form.isPublic} onChange={(e) => setForm({ ...form, isPublic: e.target.checked })} /><span>Prestação de contas visível a todos os irmãos no portal</span></label>
              <div className="flex flex-wrap gap-3">
                <Button type="submit" disabled={busy === 'edit'}>Salvar</Button>
                <Button type="button" variant="secondary" onClick={() => cancelOrDelete('cancel')}>Cancelar evento</Button>
                <Button type="button" variant="secondary" onClick={() => cancelOrDelete('delete')}>Excluir</Button>
              </div>
            </form>
          </section>
        ) : null}

        {closing ? (
          <section className="rounded-xl border border-gold/30 bg-sigma-card p-6 print:hidden">
            <h2 className="text-base font-semibold text-sand-light">Encerrar o evento</h2>
            {s.costOpen > 0 ? (
              <p className="mt-2 text-sm text-rose-200">Há {brl(s.costOpen)} de gastos ainda a pagar. Dê baixa em Contas a pagar (ou tire do evento) antes de encerrar.</p>
            ) : s.surplus > 0 ? (
              <>
                <p className="mt-2 text-sm text-sand">O evento teve sobra de <strong className="text-emerald-300">{brl(s.surplus)}</strong>. Ela será repassada ao Tronco: um lançamento de saída do evento e um de entrada no Tronco, no mesmo banco/caixa (o saldo do banco não muda).</p>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Banco/caixa onde está a sobra</span>
                    <select className={inputClass} value={closeBank} onChange={(e) => setCloseBank(e.target.value)}>{bankAccounts.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                  </label>
                  <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Data do repasse</span><input type="date" className={inputClass} value={closeDate} onChange={(e) => setCloseDate(e.target.value)} /></label>
                </div>
              </>
            ) : (
              <p className="mt-2 text-sm text-sand">Ficou a cargo da loja <strong className="text-gold">{brl(s.lodgeShare)}</strong> (já pago pelo caixa). Nada novo é lançado.</p>
            )}
            {s.quotaOpen > 0 ? <p className="mt-2 text-xs text-amber-200">Ainda há {brl(s.quotaOpen)} de cotas em aberto. Elas continuam cobradas; o que entrar depois do encerramento fica no caixa da loja.</p> : null}
            <div className="mt-4 flex gap-3">
              <Button onClick={closeEvent} disabled={busy === 'close' || s.costOpen > 0}>{busy === 'close' ? 'Encerrando…' : 'Confirmar encerramento'}</Button>
              <Button variant="secondary" onClick={() => setClosing(false)}>Voltar</Button>
            </div>
          </section>
        ) : null}

        {/* Resumo */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
          <div className="rounded-xl border border-white/6 bg-sigma-card p-5">
            <p className="text-xs uppercase tracking-wide text-sand-dark">Custo total</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-sand-light">{brl(s.costTotal)}</p>
            <p className="mt-1 text-xs text-sand-dark">pago {brl(s.costPaid)}{s.costOpen > 0 ? ` · a pagar ${brl(s.costOpen)}` : ''}</p>
          </div>
          <div className="rounded-xl border border-white/6 bg-sigma-card p-5">
            <p className="text-xs uppercase tracking-wide text-sand-dark">Arrecadado</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-emerald-300">{brl(s.totalReceived)}</p>
            <p className="mt-1 text-xs text-sand-dark">cotas {brl(s.quotaReceived)}{s.otherReceived > 0 ? ` · outras ${brl(s.otherReceived)}` : ''}</p>
          </div>
          <div className="rounded-xl border border-white/6 bg-sigma-card p-5">
            <p className="text-xs uppercase tracking-wide text-sand-dark">{s.surplus > 0 ? (ev.status === 'closed' ? 'Sobra repassada ao Tronco' : 'Sobra (vai ao Tronco)') : 'Saldo a cargo da loja'}</p>
            <p className={`mt-1 font-display text-2xl font-bold tabular-nums ${s.surplus > 0 ? 'text-emerald-300' : 'text-gold'}`}>{brl(s.surplus > 0 ? s.surplus : s.lodgeShare)}</p>
            <p className="mt-1 text-xs text-sand-dark">custo pago − arrecadado</p>
          </div>
          <div className="rounded-xl border border-white/6 bg-sigma-card p-5">
            <p className="text-xs uppercase tracking-wide text-sand-dark">Cotas combinadas</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-sand-light">{brl(s.quotaAgreed)}</p>
            <p className="mt-1 text-xs text-sand-dark">{ev.participants.length} irmão(s){s.quotaOpen > 0 ? ` · a receber ${brl(s.quotaOpen)}` : ''}{s.quotaNotCharged > 0 ? ` · sem cobrança ${brl(s.quotaNotCharged)}` : ''}</p>
          </div>
        </section>

        {/* Adesões */}
        <section className="rounded-xl border border-white/6 bg-sigma-card p-6 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-sand-light">Irmãos que aderiram</h2>
              <p className="mt-1 text-sm text-sand-dark">A ideia é que todos participem, mas a cota só é cobrada de quem estiver marcado. Cota padrão: {brl(ev.quotaAmount)} (dá para mudar o valor de cada irmão).</p>
            </div>
            {canOrganize && open ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => markAll(true)}>Marcar todos</Button>
                <Button size="sm" variant="secondary" onClick={() => markAll(false)}>Desmarcar</Button>
                <Button size="sm" onClick={saveParticipants} disabled={!dirty || busy === 'participants'}>{busy === 'participants' ? 'Salvando…' : 'Salvar lista'}</Button>
              </div>
            ) : null}
          </div>

          {canCharge && open ? (
            <div className="mt-4 space-y-3 rounded-lg border border-white/5 bg-sigma-blue-deep/50 p-3">
              <p className="text-xs text-sand">
                <span className="font-semibold text-gold">Pix das cotas: {channel.label}.</span> {channel.hint}
              </p>
              {channel.problem ? <p className="text-xs text-amber-200">{channel.problem}</p> : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={generateCharges} disabled={dirty || notCharged.length === 0 || busy === 'charges'}>
                  {busy === 'charges' ? 'Gerando…' : `Gerar cobranças (${notCharged.length})`}
                </Button>
                <Button size="sm" variant="secondary" onClick={emailAll} disabled={openQuotas.length === 0 || busy === 'email' || Boolean(channel.problem)}>{busy === 'email' ? 'Enviando…' : `Enviar Pix por e-mail (${openQuotas.length})`}</Button>
                {dirty ? <span className="text-xs text-amber-200">Salve a lista antes de gerar as cobranças.</span> : null}
              </div>
            </div>
          ) : null}
          {!canCharge && notCharged.length > 0 && open ? (
            <p className="mt-3 text-xs text-sand-dark">{notCharged.length} adesão(ões) aguardando a Tesouraria gerar a cobrança Pix.</p>
          ) : null}

          <input className={`${inputClass} mt-4`} placeholder="Procurar irmão…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="mt-3 max-h-[32rem] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-sigma-card text-left text-xs uppercase tracking-wide text-sand-dark">
                <tr><th className="py-2 pr-3">Aderiu</th><th className="py-2 pr-3">Irmão</th><th className="py-2 pr-3 text-right">Cota</th>{finance ? <><th className="py-2 pr-3">Situação</th><th className="py-2 text-right">Pix</th></> : null}</tr>
              </thead>
              <tbody>
                {visibleMembers.map((m) => {
                  const p = byMember.get(m.id);
                  const checked = marks.has(m.id);
                  const locked = Boolean(p?.accountId);
                  return (
                    <tr key={m.id} className="border-t border-white/5">
                      <td className="py-2 pr-3">
                        <input type="checkbox" aria-label={`${m.name} aderiu`} className="h-5 w-5" checked={checked} disabled={!canOrganize || !open || locked} onChange={(e) => toggle(m.id, e.target.checked)} />
                      </td>
                      <td className="py-2 pr-3 text-sand-light">{m.name}{m.status !== 'active' ? <span className="ml-1 text-xs text-sand-dark">({memberStatusLabel(m.status)})</span> : null}</td>
                      <td className="py-2 pr-3 text-right">
                        {checked && canOrganize && open && !locked ? (
                          <input type="number" step="0.01" min="0" inputMode="decimal" aria-label={`Cota de ${m.name}`} className={`${inputClass} ml-auto w-28 text-right`} value={marks.get(m.id) ?? ''} onChange={(e) => setMarks((prev) => new Map(prev).set(m.id, e.target.value))} />
                        ) : checked ? <span className="tabular-nums text-sand">{brl(Number(marks.get(m.id) ?? p?.quotaAmount ?? 0))}</span> : <span className="text-sand-dark">—</span>}
                      </td>
                      {finance ? (
                        <>
                          <td className="py-2 pr-3 text-xs">
                            {p?.state ? <span className={STATE_TONE[p.state]}>{QUOTA_STATE_LABEL[p.state]}</span> : null}
                            {p?.invoiceNumber ? <span className="ml-1 text-sand-dark">· {p.invoiceNumber}</span> : null}
                          </td>
                          <td className="py-2 text-right">
                            {canCharge && p?.invoiceId && p.state !== 'paid' ? (
                              <div className="flex flex-wrap justify-end gap-2">
                                <button type="button" className="rounded-full border border-emerald-500/30 px-3 py-1 text-xs text-emerald-300 hover:border-emerald-500/60" disabled={busy === `qr:${p.invoiceId}` || Boolean(channel.problem)} onClick={() => qrOne(p.invoiceId!)}>{busy === `qr:${p.invoiceId}` ? 'Gerando…' : 'QR Pix / WhatsApp'}</button>
                                <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs text-sand hover:border-gold/40" disabled={busy === `mail:${p.invoiceId}` || Boolean(channel.problem)} onClick={() => emailOne(p.invoiceId!, m.name)}>E-mail</button>
                                {p.state === 'open' && open ? <button type="button" className="rounded-full border border-white/10 px-3 py-1 text-xs text-sand-dark hover:border-rose-400/50 hover:text-rose-200" disabled={busy === `del:${p.invoiceId}`} onClick={() => cancelCharge(p.invoiceId!, m.name)}>Cancelar cobrança</button> : null}
                              </div>
                            ) : null}
                          </td>
                        </>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-sand-dark">
            O irmão também vê a cobrança no próprio portal e pode avisar “Já paguei”.
            {channel.channel === 'provider' ? ` A baixa é automática pelo ${channel.label}.` : ' No Modo Loja, a baixa é da Tesouraria (extrato ou Baixa de pagamentos).'}
          </p>
        </section>

        {/* Gastos e outras receitas */}
        <section className="rounded-xl border border-white/6 bg-sigma-card p-6 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-sand-light">Gastos do evento</h2>
              <p className="mt-1 text-sm text-sand-dark">Cada gasto é uma conta a pagar da loja (entra no caixa, no balancete e no fechamento) vinculada ao evento.</p>
            </div>
            {canMoney && open ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => startEntry('PAYABLE')}>+ Lançar gasto</Button>
                <Button size="sm" variant="secondary" onClick={() => startEntry('RECEIVABLE')}>+ Outra receita</Button>
                <Button size="sm" variant="secondary" onClick={openLinking} disabled={busy === 'link'}>Vincular lançamento existente</Button>
              </div>
            ) : null}
          </div>

          {entryType ? (
            <form onSubmit={saveEntry} className="mt-5 space-y-4 rounded-lg border border-white/5 bg-sigma-blue-deep/50 p-4">
              <p className="text-sm font-medium text-sand-light">{entryType === 'PAYABLE' ? 'Novo gasto do evento' : 'Outra receita do evento (convite de visitante, patrocínio…)'}</p>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Descrição *</span><input className={inputClass} value={entry.title} onChange={(e) => setEntry({ ...entry, title: e.target.value })} placeholder={entryType === 'PAYABLE' ? 'Ex.: Buffet, bebidas, decoração' : 'Ex.: Convites de visitantes'} required /></label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Valor (R$) *</span><input type="number" step="0.01" min="0.01" inputMode="decimal" className={inputClass} value={entry.amount} onChange={(e) => setEntry({ ...entry, amount: e.target.value })} required /></label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Categoria</span>
                  <select className={inputClass} value={entry.chartAccountId} onChange={(e) => setEntry({ ...entry, chartAccountId: e.target.value })}>
                    <option value="">Escolha…</option>
                    {(entryType === 'PAYABLE' ? expenseCharts : revenueCharts).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
                  </select>
                </label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">{entryType === 'PAYABLE' ? 'Fornecedor' : 'Cliente'}</span>
                  <select className={inputClass} value={entry.counterpartyId} onChange={(e) => setEntry({ ...entry, counterpartyId: e.target.value })}>
                    <option value="">(nenhum)</option>
                    {counterparties.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Vencimento</span><input type="date" className={inputClass} value={entry.dueDate} onChange={(e) => setEntry({ ...entry, dueDate: e.target.value })} required /></label>
                <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Situação</span>
                  <select className={inputClass} value={entry.status} onChange={(e) => setEntry({ ...entry, status: e.target.value })}>
                    <option value="pending">{entryType === 'PAYABLE' ? 'A pagar' : 'A receber'}</option>
                    <option value="paid">{entryType === 'PAYABLE' ? 'Já pago' : 'Já recebido'}</option>
                  </select>
                </label>
                {entry.status === 'paid' ? (
                  <>
                    <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Banco/caixa</span>
                      <select className={inputClass} value={entry.bankAccountId} onChange={(e) => setEntry({ ...entry, bankAccountId: e.target.value })} required>{bankAccounts.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                    </label>
                    <label className="block"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Data do pagamento</span><input type="date" className={inputClass} value={entry.paidAt} onChange={(e) => setEntry({ ...entry, paidAt: e.target.value })} required /></label>
                    {entryType === 'PAYABLE' ? (
                      <label className="block md:col-span-2"><span className="text-xs uppercase tracking-wide text-sand-dark/70">Comprovante (PDF ou foto) *</span>
                        <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className={inputClass} onChange={(e) => setProof(e.target.files?.[0] ?? null)} />
                      </label>
                    ) : null}
                  </>
                ) : null}
              </div>
              <input className={inputClass} value={entry.description} onChange={(e) => setEntry({ ...entry, description: e.target.value })} placeholder="Observação (opcional)" />
              <div className="flex gap-3">
                <Button type="submit" disabled={busy === 'entry'}>{busy === 'entry' ? 'Lançando…' : 'Lançar'}</Button>
                <Button type="button" variant="secondary" onClick={() => setEntryType(null)}>Cancelar</Button>
              </div>
            </form>
          ) : null}

          {linking ? (
            <div className="mt-5 rounded-lg border border-white/5 bg-sigma-blue-deep/50 p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium text-sand-light">Lançamentos sem evento (90 dias antes até 30 dias depois do evento)</p>
                <button type="button" className="text-xs text-sand-dark hover:text-gold" onClick={() => setLinking(null)}>Fechar</button>
              </div>
              {linking.length === 0 ? <p className="mt-3 text-sm text-sand-dark">Nenhum lançamento disponível nesse período.</p> : (
                <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">
                  {linking.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-3 rounded border border-white/5 px-3 py-2 text-sm">
                      <span className="min-w-0">
                        <span className={a.type === 'PAYABLE' ? 'text-rose-200' : 'text-emerald-300'}>{a.type === 'PAYABLE' ? 'Saída' : 'Entrada'}</span>
                        <span className="ml-2 text-sand-light">{a.title}</span>
                        <span className="ml-2 text-xs text-sand-dark">{[a.who, a.code, formatDateOnly(a.dueDate)].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className="tabular-nums text-sand">{brl(a.amount)}</span>
                        <button type="button" className="rounded-full border border-gold/40 px-3 py-1 text-xs text-gold" disabled={busy === `link:${a.id}`} onClick={() => link(a.id, true)}>Vincular</button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {ev.costs.length === 0 ? <p className="mt-4 text-sm text-sand-dark">Nenhum gasto lançado.</p> : (
            <table className="mt-4 w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-sand-dark"><tr><th className="py-2 pr-3">Gasto</th><th className="py-2 pr-3">Data</th><th className="py-2 pr-3 text-right">Valor</th><th className="py-2 pr-3">Situação</th>{canMoney && open ? <th /> : null}</tr></thead>
              <tbody>{ev.costs.map((a) => entryRow(a, canMoney && open))}</tbody>
            </table>
          )}

          {finance && ev.otherRevenues.length > 0 ? (
            <>
              <h3 className="mt-6 text-sm font-semibold text-sand-light">Outras receitas do evento</h3>
              <table className="mt-2 w-full text-sm">
                <tbody>{ev.otherRevenues.map((a) => entryRow(a, canMoney && open))}</tbody>
              </table>
            </>
          ) : null}
        </section>

        {/* Prestação de contas (imprimível) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <h2 className="text-base font-semibold text-sand-light">Prestação de contas</h2>
            <ReportActions />
          </div>
          <ReportDocument
            lodgeName={props.lodgeName}
            crestUrl={props.crestUrl}
            title="Prestação de contas de evento"
            details={[`${ev.kindLabel}: ${ev.title}`, formatDateOnly(ev.date), EVENT_STATUS_LABEL[ev.status]]}
            issuedBy={props.issuedBy}
            signatures={props.signatures}
          >
            <table className="w-full text-sm">
              <tbody>
                <tr className="border-b border-white/10"><td className="py-1.5 font-semibold text-sand-light" colSpan={2}>Entradas</td></tr>
                <tr><td className="py-1 pl-3 text-sand">Cotas dos irmãos que aderiram ({ev.participants.length})</td><td className="py-1 text-right tabular-nums text-sand-light">{brl(s.quotaReceived)}</td></tr>
                {s.otherReceived > 0 ? <tr><td className="py-1 pl-3 text-sand">Outras receitas do evento</td><td className="py-1 text-right tabular-nums text-sand-light">{brl(s.otherReceived)}</td></tr> : null}
                <tr className="border-t border-white/10"><td className="py-1.5 pl-3 font-medium text-sand-light">Total arrecadado</td><td className="py-1.5 text-right font-medium tabular-nums text-emerald-300">{brl(s.totalReceived)}</td></tr>

                <tr className="border-b border-white/10"><td className="pt-4 pb-1.5 font-semibold text-sand-light" colSpan={2}>Saídas</td></tr>
                {ev.costs.filter((c) => c.paid > 0).map((c) => (
                  <tr key={c.id}><td className="py-1 pl-3 text-sand">{c.title}{c.counterpartyName ? ` — ${c.counterpartyName}` : ''}</td><td className="py-1 text-right tabular-nums text-sand-light">{brl(Math.min(c.paid, c.amount))}</td></tr>
                ))}
                <tr className="border-t border-white/10"><td className="py-1.5 pl-3 font-medium text-sand-light">Custo total pago</td><td className="py-1.5 text-right font-medium tabular-nums text-sand-light">{brl(s.costPaid)}</td></tr>

                <tr className="border-t-2 border-white/20">
                  <td className="pt-3 font-semibold text-sand-light">{s.surplus > 0 ? 'Sobra repassada ao Tronco de Beneficência' : 'Saldo a cargo da loja'}</td>
                  <td className={`pt-3 text-right font-semibold tabular-nums ${s.surplus > 0 ? 'text-emerald-300' : 'text-gold'}`}>{brl(s.surplus > 0 ? s.surplus : s.lodgeShare)}</td>
                </tr>
              </tbody>
            </table>
            {(s.costOpen > 0 || s.quotaOpen > 0 || s.quotaNotCharged > 0) ? (
              <p className="mt-4 text-xs text-sand-dark">
                Em aberto (fora da conta acima): {[s.costOpen > 0 && `gastos a pagar ${brl(s.costOpen)}`, s.quotaOpen > 0 && `cotas a receber ${brl(s.quotaOpen)}`, s.quotaNotCharged > 0 && `cotas ainda sem cobrança ${brl(s.quotaNotCharged)}`].filter(Boolean).join(' · ')}.
              </p>
            ) : null}
            <p className="mt-2 text-xs text-sand-dark">Valores pelo realizado: o que de fato entrou e saiu do caixa da loja. Os lançamentos estão no livro caixa, no balancete e no fechamento do veneralato, nas categorias do evento.</p>
          </ReportDocument>
        </section>
      </div>
      {share ? <WhatsAppSendDialog key={share.key} share={share} onClose={() => { setShare(null); router.refresh(); }} /> : null}
      <Toast message={message} onClose={() => setMessage(null)} />
    </main>
  );
}
