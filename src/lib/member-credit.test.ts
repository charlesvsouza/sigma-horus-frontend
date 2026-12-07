import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCreditRequest, creditBalance, excessOver, isExpired, requestExpiry, type OpenCaptation } from './member-credit.ts';

const cap = (over: Partial<OpenCaptation> = {}): OpenCaptation => ({
  accountId: 'a1', memberId: 'm1', type: 'RECEIVABLE', isMemberCredit: false, open: 100, pendingRequest: false, inAgreement: false, ...over,
});

test('saldo: recebido − usado − reservado', () => {
  assert.deepEqual(creditBalance({ received: [1200, 50.5], used: [100, 100], reserved: [100] }), { received: 1250.5, used: 200, reserved: 100, available: 950.5 });
});

test('pedido válido soma as captações', () => {
  const caps = new Map([['a1', cap()], ['a2', cap({ accountId: 'a2', open: 80 })]]);
  const r = checkCreditRequest('m1', [{ accountId: 'a1', amount: 100 }, { accountId: 'a2', amount: 50 }], caps, 200);
  assert.deepEqual(r, { ok: true, items: [{ accountId: 'a1', amount: 100 }, { accountId: 'a2', amount: 50 }], total: 150 });
});

test('pedido recusado: passa do crédito, passa do saldo, de outro irmão, em acordo, repetido, já pedido', () => {
  const caps = new Map([['a1', cap()]]);
  assert.match((checkCreditRequest('m1', [{ accountId: 'a1', amount: 100 }], caps, 99) as { error: string }).error, /passa do crédito livre/);
  assert.match((checkCreditRequest('m1', [{ accountId: 'a1', amount: 101 }], caps, 500) as { error: string }).error, /saldo em aberto/);
  assert.match((checkCreditRequest('m2', [{ accountId: 'a1', amount: 10 }], caps, 500) as { error: string }).error, /não é deste irmão/);
  assert.match((checkCreditRequest('m1', [{ accountId: 'a1', amount: 10 }], new Map([['a1', cap({ inAgreement: true })]]), 500) as { error: string }).error, /acordo/);
  assert.match((checkCreditRequest('m1', [{ accountId: 'a1', amount: 10 }, { accountId: 'a1', amount: 10 }], caps, 500) as { error: string }).error, /duas vezes/);
  assert.match((checkCreditRequest('m1', [{ accountId: 'a1', amount: 10 }], new Map([['a1', cap({ pendingRequest: true })]]), 500) as { error: string }).error, /outro pedido/);
  assert.match((checkCreditRequest('m1', [], caps, 500) as { error: string }).error, /pelo menos uma/);
  assert.match((checkCreditRequest('m1', [{ accountId: 'a1', amount: 10 }], new Map([['a1', cap({ isMemberCredit: true })]]), 500) as { error: string }).error, /não pode ser quitada/);
});

test('expiração em 15 dias', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const exp = requestExpiry(now);
  assert.equal(exp.toISOString(), '2026-12-22T12:00:00.000Z');
  assert.equal(isExpired({ status: 'pending', expiresAt: exp }, new Date('2026-12-22T11:59:59Z')), false);
  assert.equal(isExpired({ status: 'pending', expiresAt: exp }, new Date('2026-12-22T12:00:00Z')), true);
  assert.equal(isExpired({ status: 'accepted', expiresAt: exp }, new Date('2027-01-01T00:00:00Z')), false);
});

test('excedente de um recebimento', () => {
  assert.equal(excessOver(150, 100), 50);
  assert.equal(excessOver(100, 100), 0);
  assert.equal(excessOver(100.004, 100), 0);
  assert.equal(excessOver(80, 0), 80);
});
