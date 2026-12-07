import test from 'node:test';
import assert from 'node:assert/strict';
import { bankHealth, bankSituation, summarizeBankRows } from './bank-panel.ts';

const today = new Date('2026-12-07T00:00:00Z');

test('situação: paga, cancelada, vencida e aguardando', () => {
  assert.equal(bankSituation('paid', new Date('2026-11-01T00:00:00Z'), today), 'settled');
  assert.equal(bankSituation('cancelled', new Date('2026-12-10T00:00:00Z'), today), 'cancelled');
  assert.equal(bankSituation('billed', new Date('2026-12-06T00:00:00Z'), today), 'overdue');
  assert.equal(bankSituation('billed', new Date('2026-12-07T00:00:00Z'), today), 'waiting');
});

test('resumo soma por situação e conta as baixas manuais', () => {
  const s = summarizeBankRows([
    { situation: 'waiting', amount: 100 },
    { situation: 'overdue', amount: 50.1 },
    { situation: 'overdue', amount: 49.9 },
    { situation: 'settled', amount: 120 },
    { situation: 'settled', amount: 80, manual: true },
    { situation: 'cancelled', amount: 10 },
  ]);
  assert.equal(s.count, 6);
  assert.deepEqual(s.waiting, { count: 1, total: 100 });
  assert.deepEqual(s.overdue, { count: 2, total: 100 });
  assert.deepEqual(s.settled, { count: 2, total: 200, manual: 1 });
  assert.equal(s.cancelled.count, 1);
});

test('saúde: tudo certo não gera aviso', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  assert.deepEqual(bankHealth({ status: 'active', hasSettlementAccount: true, certStatus: 'ok', certDaysLeft: 200, lastError: null, lastPollAt: new Date('2026-12-07T10:00:00Z'), now }), []);
});

test('saúde: certificado a vencer, sem conta e consulta parada', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const h = bankHealth({ status: 'active', hasSettlementAccount: false, certStatus: 'renew', certDaysLeft: 12, lastError: null, lastPollAt: new Date('2026-12-04T12:00:00Z'), now });
  assert.equal(h.length, 3);
  assert.match(h[0].message, /12 dia/);
  assert.equal(h[1].level, 'danger');
  assert.match(h[2].message, /não roda há 72 hora/);
});

test('saúde: aguardando credenciais é o primeiro aviso', () => {
  const h = bankHealth({ status: 'pending', hasSettlementAccount: true, certStatus: null, certDaysLeft: null, lastError: null, lastPollAt: null, now: today });
  assert.equal(h.length, 1);
  assert.equal(h[0].level, 'danger');
  assert.match(h[0].message, /aguarda credenciais/);
});
