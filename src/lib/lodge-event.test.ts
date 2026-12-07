import test from 'node:test';
import assert from 'node:assert/strict';
import { canSeeEventFinance, eventKindLabel, quotaState, summarizeEvent, type EventAccountInput } from './lodge-event.ts';

const acc = (over: Partial<EventAccountInput> & Pick<EventAccountInput, 'id' | 'type' | 'amount'>): EventAccountInput => ({
  status: 'pending', approvalStatus: 'approved', paid: 0, isQuota: false, ...over,
});

test('déficit: gastos pagos maiores que o arrecadado ficam a cargo da loja', () => {
  const s = summarizeEvent(
    [{ quotaAmount: 100, accountId: 'q1' }, { quotaAmount: 100, accountId: 'q2' }, { quotaAmount: 100, accountId: null }],
    [
      acc({ id: 'q1', type: 'RECEIVABLE', amount: 100, paid: 100, isQuota: true }),
      acc({ id: 'q2', type: 'RECEIVABLE', amount: 100, paid: 40, isQuota: true }),
      acc({ id: 'g1', type: 'PAYABLE', amount: 350, paid: 350 }),
      acc({ id: 'g2', type: 'PAYABLE', amount: 80 }),
    ],
  );
  assert.equal(s.quotaAgreed, 300);
  assert.equal(s.quotaReceived, 140);
  assert.equal(s.quotaOpen, 60);
  assert.equal(s.quotaNotCharged, 100);
  assert.equal(s.costTotal, 430);
  assert.equal(s.costPaid, 350);
  assert.equal(s.costOpen, 80);
  assert.equal(s.lodgeShare, 210);
  assert.equal(s.surplus, 0);
});

test('sobra: arrecadado maior que o custo pago; repasse ao Tronco fica fora da conta', () => {
  const s = summarizeEvent(
    [{ quotaAmount: 150.1, accountId: 'q1' }, { quotaAmount: 150.2, accountId: 'q2' }],
    [
      acc({ id: 'q1', type: 'RECEIVABLE', amount: 150.1, paid: 150.1, isQuota: true }),
      acc({ id: 'q2', type: 'RECEIVABLE', amount: 150.2, paid: 150.2, isQuota: true }),
      acc({ id: 'v1', type: 'RECEIVABLE', amount: 50, paid: 50 }),
      acc({ id: 'g1', type: 'PAYABLE', amount: 200, paid: 200 }),
      acc({ id: 'rep', type: 'PAYABLE', amount: 150.3, paid: 150.3 }),
    ],
    ['rep'],
  );
  assert.equal(s.totalReceived, 350.3);
  assert.equal(s.otherReceived, 50);
  assert.equal(s.costTotal, 200);
  assert.equal(s.surplus, 150.3);
  assert.equal(s.lodgeShare, 0);
});

test('despesa recusada pelo Venerável e lançamento cancelado não contam', () => {
  const s = summarizeEvent([], [
    acc({ id: 'g1', type: 'PAYABLE', amount: 500, approvalStatus: 'rejected' }),
    acc({ id: 'g2', type: 'PAYABLE', amount: 90, status: 'canceled' }),
  ]);
  assert.equal(s.costTotal, 0);
});

test('situação da cota e rótulos', () => {
  assert.equal(quotaState(null), 'not_charged');
  assert.equal(quotaState({ amount: 100, paid: 0 }), 'open');
  assert.equal(quotaState({ amount: 100, paid: 30 }), 'partial');
  assert.equal(quotaState({ amount: 100, paid: 100 }), 'paid');
  assert.equal(eventKindLabel('agape'), 'Ágape');
  assert.equal(eventKindLabel('other', 'Feijoada'), 'Feijoada');
  assert.equal(eventKindLabel('other', '  '), 'Outro');
});

test('Hospitaleiro não vê quem pagou; Tesouraria e gestão veem', () => {
  assert.equal(canSeeEventFinance('hospitaller'), false);
  assert.equal(canSeeEventFinance('member'), false);
  assert.equal(canSeeEventFinance('treasurer'), true);
  assert.equal(canSeeEventFinance('venerable'), true);
  assert.equal(canSeeEventFinance('Admin'), true);
});
