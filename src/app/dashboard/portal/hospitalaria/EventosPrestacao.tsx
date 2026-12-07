'use client';

import { useEffect, useState } from 'react';
import { brl } from '@/lib/currency';
import { formatDateOnly } from '@/lib/date-only';
import { EVENT_STATUS_LABEL, type EventSummary } from '@/lib/lodge-event';

interface PublicEvent {
  id: string;
  title: string;
  kindLabel: string;
  date: string;
  status: string;
  participants: number;
  summary: EventSummary;
  costs: { id: string; title: string; counterpartyName: string | null; amount: number; paid: number }[];
}

// Prestação de contas dos eventos da loja, para todos os irmãos: custo, arrecadado e o que ficou a cargo
// da loja (ou a sobra que foi ao Tronco). Não mostra quem pagou ou deixou de pagar (decisão do dono, 07/12/2026).
export default function EventosPrestacao() {
  const [items, setItems] = useState<PublicEvent[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/events/public')
      .then((r) => r.json())
      .then((d) => setItems(d.items ?? []))
      .catch(() => setItems([]));
  }, []);

  if (!items || items.length === 0) return null;

  return (
    <section className="rounded-xl border border-white/6 bg-sigma-card p-6">
      <h2 className="text-base font-semibold text-sand-light">Eventos da loja — prestação de contas</h2>
      <p className="mt-1 text-sm text-sand-dark">Quanto cada evento custou, quanto foi arrecadado com as cotas e o que ficou a cargo da loja.</p>
      <div className="mt-4 space-y-3">
        {items.map((e) => {
          const s = e.summary;
          const expanded = openId === e.id;
          return (
            <div key={e.id} className="rounded-lg border border-white/5 bg-sigma-blue-deep/50 p-4">
              <button type="button" className="flex w-full flex-wrap items-start justify-between gap-3 text-left" onClick={() => setOpenId(expanded ? null : e.id)} aria-expanded={expanded}>
                <span>
                  <span className="block text-xs uppercase tracking-wide text-sand-dark">{e.kindLabel} · {formatDateOnly(e.date)} · {EVENT_STATUS_LABEL[e.status] ?? e.status}</span>
                  <span className="mt-0.5 block text-sm font-medium text-sand-light">{e.title}</span>
                </span>
                <span className="text-xs text-sand-dark">{expanded ? 'Fechar' : 'Ver gastos'}</span>
              </button>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-sand-dark">Custo total</dt><dd className="tabular-nums text-sand-light">{brl(s.costTotal)}</dd></div>
                <div><dt className="text-xs text-sand-dark">Arrecadado ({e.participants} irmãos)</dt><dd className="tabular-nums text-emerald-300">{brl(s.totalReceived)}</dd></div>
                <div>
                  <dt className="text-xs text-sand-dark">{s.surplus > 0 ? 'Sobra ao Tronco' : 'A cargo da loja'}</dt>
                  <dd className={`tabular-nums ${s.surplus > 0 ? 'text-emerald-300' : 'text-gold'}`}>{brl(s.surplus > 0 ? s.surplus : s.lodgeShare)}</dd>
                </div>
                {s.costOpen > 0 || s.quotaOpen > 0 ? (
                  <div><dt className="text-xs text-sand-dark">Em aberto</dt><dd className="text-xs text-sand">{[s.costOpen > 0 && `a pagar ${brl(s.costOpen)}`, s.quotaOpen > 0 && `a receber ${brl(s.quotaOpen)}`].filter(Boolean).join(' · ')}</dd></div>
                ) : null}
              </dl>
              {expanded ? (
                e.costs.length === 0 ? <p className="mt-3 text-xs text-sand-dark">Nenhum gasto lançado.</p> : (
                  <ul className="mt-3 space-y-1 border-t border-white/5 pt-3 text-sm">
                    {e.costs.map((c) => (
                      <li key={c.id} className="flex justify-between gap-3">
                        <span className="text-sand">{c.title}{c.counterpartyName ? <span className="text-sand-dark"> — {c.counterpartyName}</span> : null}</span>
                        <span className="tabular-nums text-sand-light">{brl(c.amount)}{c.paid < c.amount ? <span className="ml-1 text-xs text-gold">(a pagar)</span> : null}</span>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
