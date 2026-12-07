"use client";

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { EmptyState, inputClass } from '@/components/ui';
import { ReportActions } from '@/components/report/report-document';
import { brl } from '@/lib/currency';
import { csvNumber } from '@/lib/csv';
import { BANK_SITUATION_LABEL, type BankHealthLevel, type BankPanelSummary, type BankSituation } from '@/lib/bank-panel';

interface Row {
  id: string; number: string | null; memberName: string | null; amount: number; dueDate: string; situation: BankSituation;
  bankLabel: string; hasPix: boolean; url: string | null; paidAt: string | null; manual: boolean;
}

interface BankInfo {
  label: string; env: string; status: string; pixKey: string | null;
  certNotAfter: string | null; certStatus: 'ok' | 'renew' | 'expired' | null; lastCheckAt: string | null; lastPollAt: string | null;
}

const BR = 'America/Sao_Paulo';
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: BR });
const fmtMoment = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: BR, dateStyle: 'short', timeStyle: 'short' });

const CARD = 'rounded-xl border border-white/6 bg-sigma-card p-5';
const TH = 'border-b border-white/10 px-2 py-2 text-left text-xs uppercase tracking-wide text-sand-dark/70';
const TD = 'border-b border-white/5 px-2 py-2';
const TONE: Record<BankSituation, string> = {
  waiting: 'bg-sky-500/15 text-sky-300',
  overdue: 'bg-rose-500/15 text-rose-300',
  settled: 'bg-emerald-500/15 text-emerald-300',
  cancelled: 'bg-white/10 text-sand-dark',
};
const HEALTH_TONE: Record<BankHealthLevel, string> = {
  ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
  warn: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
  danger: 'border-rose-500/30 bg-rose-500/10 text-rose-200',
};
const STATUS_LABEL: Record<string, string> = { active: 'Ativa', pending: 'Aguardando credenciais', error: 'Com erro', disabled: 'Desligada' };
const CERT_LABEL = { ok: 'em dia', renew: 'renovar logo', expired: 'vencido' } as const;

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: 'out' | 'gold' | 'in'; hint?: string }) {
  const color = tone === 'out' ? 'text-rose-300' : tone === 'gold' ? 'text-gold' : tone === 'in' ? 'text-emerald-300' : 'text-sand-light';
  return (
    <div className={CARD}>
      <p className="text-xs uppercase tracking-[0.15em] text-sand-dark">{label}</p>
      <p className={`mt-2 text-xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-sand-dark">{hint}</p> : null}
    </div>
  );
}

export default function BankPanelClient({ bankMode, bank, health, settlementName, from, to, summary, rows }: {
  bankMode: boolean; bank: BankInfo | null; health: { level: BankHealthLevel; message: string }[]; settlementName: string | null;
  from: string; to: string; summary: BankPanelSummary; rows: Row[];
}) {
  const router = useRouter();
  const [fromVal, setFromVal] = useState(from);
  const [toVal, setToVal] = useState(to);
  const [filter, setFilter] = useState<BankSituation | 'all'>('all');
  const go = (f: string, t: string) => router.push(`/dashboard/banco?from=${f}&to=${t}`);
  const shown = filter === 'all' ? rows : rows.filter((r) => r.situation === filter);
  const title = bank ? `Painel do banco — ${bank.label}` : 'Painel do banco';

  function csvRows(): unknown[][] {
    return [
      ['Vencimento', 'Cobrança', 'Irmão', 'Situação', 'Banco', 'Valor', 'Baixa', 'Como foi a baixa'],
      ...shown.map((r) => [
        fmtDate(r.dueDate), r.number ?? '', r.memberName ?? '', BANK_SITUATION_LABEL[r.situation], r.bankLabel,
        csvNumber(r.amount), r.paidAt ? fmtDay(r.paidAt) : '', r.situation === 'settled' ? (r.manual ? 'Tesouraria' : 'Automática (banco)') : '',
      ]),
    ];
  }

  return (
    <main className="min-h-screen px-6 py-12">
      <div className="mx-auto max-w-6xl space-y-8">
        <div>
          <h1 className="font-display text-2xl font-bold text-sand-light">{title}</h1>
          <p className="mt-1 text-sm text-sand-dark">
            Acompanhe as cobranças emitidas pelo banco da loja: quais estão aguardando, quais venceram e quais já foram pagas e baixadas.
            O dinheiro cai direto na conta da loja, sem intermediário, e o sistema consulta o banco de hora em hora para dar a baixa.
          </p>
        </div>

        {!bankMode ? (
          <div className="rounded-xl border border-white/8 bg-sigma-card p-4 text-sm text-sand-dark">
            A loja não está no <strong>Modo Banco</strong>. Se já emitiu cobranças pelo banco, o histórico continua abaixo e as que estão em aberto seguem com baixa automática enquanto a integração estiver ativa.
          </div>
        ) : null}
        {!bank ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            Nenhum banco conectado. O Administrador conecta em <Link href="/dashboard/integracoes" className="underline">Integrações → Cobrança pelo banco</Link>.
          </div>
        ) : null}
        {health.map((h) => (
          <div key={h.message} className={`rounded-xl border p-4 text-sm ${HEALTH_TONE[h.level]}`}>{h.message}</div>
        ))}

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Aguardando pagamento" value={brl(summary.waiting.total)} hint={`${summary.waiting.count} cobrança(s) no prazo`} />
          <Stat label="Vencidas" value={brl(summary.overdue.total)} tone="out" hint={`${summary.overdue.count} cobrança(s)`} />
          <Stat
            label="Pagas e baixadas"
            value={brl(summary.settled.total)}
            tone="in"
            hint={`${summary.settled.count} cobrança(s)${summary.settled.manual > 0 ? ` · ${summary.settled.manual} baixada(s) pela Tesouraria` : ''}`}
          />
          <Stat label="Canceladas" value={String(summary.cancelled.count)} />
        </section>

        {bank ? (
          <section className={CARD}>
            <h2 className="text-base font-semibold text-sand-light">Integração com o {bank.label}</h2>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div><dt className="text-xs text-sand-dark">Situação</dt><dd className="text-sand-light">{STATUS_LABEL[bank.status] ?? bank.status} · {bank.env === 'sandbox' ? 'homologação (teste)' : 'produção'}</dd></div>
              <div><dt className="text-xs text-sand-dark">Conta onde caem os Pix</dt><dd className="text-sand-light">{settlementName ?? '— escolha em Configurações da loja'}</dd></div>
              <div><dt className="text-xs text-sand-dark">Chave Pix das cobranças</dt><dd className="text-sand-light">{bank.pixKey ?? '—'}</dd></div>
              <div>
                <dt className="text-xs text-sand-dark">Certificado</dt>
                <dd className="text-sand-light">{bank.certNotAfter ? `vence em ${fmtDay(bank.certNotAfter)}${bank.certStatus ? ` (${CERT_LABEL[bank.certStatus]})` : ''}` : '—'}</dd>
              </div>
              <div><dt className="text-xs text-sand-dark">Última validação da conexão</dt><dd className="text-sand-light">{bank.lastCheckAt ? fmtMoment(bank.lastCheckAt) : '—'}</dd></div>
              <div><dt className="text-xs text-sand-dark">Última consulta automática (baixas)</dt><dd className="text-sand-light">{bank.lastPollAt ? fmtMoment(bank.lastPollAt) : 'ainda não rodou'}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2 text-sm">
              {[
                { href: '/dashboard/integracoes', label: 'Integrações (credenciais e certificado)' },
                { href: '/dashboard/cobrancas', label: 'Cobranças (emitir e lembrar)' },
                { href: '/dashboard/pagamentos', label: 'Baixa de pagamentos' },
                { href: '/dashboard/conciliacao-bancaria', label: 'Conciliação bancária' },
              ].map((l) => (
                <Link key={l.href} href={l.href} className="rounded-full border border-white/8 px-3.5 py-1.5 text-xs text-sand-dark transition-colors hover:border-white/20 hover:text-sand-light">{l.label}</Link>
              ))}
            </div>
          </section>
        ) : null}

        <section className={CARD}>
          <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto]">
            <label className="text-xs text-sand-dark">Vencimento de
              <input type="date" value={fromVal} onChange={(e) => setFromVal(e.target.value)} className={`mt-1 ${inputClass}`} />
            </label>
            <label className="text-xs text-sand-dark">até
              <input type="date" value={toVal} onChange={(e) => setToVal(e.target.value)} className={`mt-1 ${inputClass}`} />
            </label>
            <div className="flex items-end">
              <button onClick={() => go(fromVal, toVal)} className="min-h-11 rounded-full bg-gold px-5 py-2.5 text-sm font-medium text-sigma-blue-deep transition-all duration-200 ease-out hover:bg-gold-light active:bg-gold-dark">Aplicar</button>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {([['all', 'Todas'], ['waiting', 'Aguardando'], ['overdue', 'Vencidas'], ['settled', 'Pagas e baixadas'], ['cancelled', 'Canceladas']] as const).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                aria-pressed={filter === k}
                className={`rounded-full border px-3.5 py-1.5 text-xs transition-colors ${filter === k ? 'border-gold text-gold' : 'border-white/8 text-sand-dark hover:border-white/20 hover:text-sand-light'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        {shown.length === 0 ? (
          <EmptyState title="Nenhuma cobrança do banco neste filtro." description="Cobranças emitidas pelo banco aparecem aqui, pelo vencimento. Ajuste o período ou o filtro." />
        ) : (
          <>
            <ReportActions csv={() => ({ filename: `banco_${from}_${to}`, rows: csvRows() })} />
            <section className={CARD}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className={TH}>Vencimento</th><th className={TH}>Cobrança</th><th className={TH}>Irmão</th><th className={TH}>Situação</th>
                      <th className={`${TH} text-right`}>Valor</th><th className={TH}>Baixa</th><th className={TH}><span className="sr-only">Link</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id}>
                        <td className={`${TD} text-sand`}>{fmtDate(r.dueDate)}</td>
                        <td className={`${TD} text-sand-dark`}>{r.number ?? '—'}</td>
                        <td className={`${TD} text-sand`}>{r.memberName ?? '—'}</td>
                        <td className={TD}><span className={`rounded-full px-2.5 py-0.5 text-xs ${TONE[r.situation]}`}>{BANK_SITUATION_LABEL[r.situation]}</span></td>
                        <td className={`${TD} text-right tabular-nums text-sand-light`}>{brl(r.amount)}</td>
                        <td className={`${TD} text-sand-dark`}>
                          {r.paidAt ? fmtDay(r.paidAt) : '—'}
                          {r.situation === 'settled' ? <span className="ml-1 text-xs">{r.manual ? '(Tesouraria)' : '(automática)'}</span> : null}
                        </td>
                        <td className={TD}>{r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="text-xs text-gold hover:text-gold-light">Abrir</a> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-sand-dark">{shown.length} cobrança(s). Sem tarifa de intermediário: o que o banco cobrar segue o contrato da loja e aparece no extrato.</p>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
