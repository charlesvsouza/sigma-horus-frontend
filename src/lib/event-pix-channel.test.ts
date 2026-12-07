import test from 'node:test';
import assert from 'node:assert/strict';
import { sealBankCredentials } from './bank-credentials.ts';
import { encryptSecret } from './crypto.ts';
import { eventChannelOf } from './event-pix-channel.ts';

process.env.ENCRYPTION_KEY ??= 'chave-de-teste-com-tamanho-suficiente';

const selada = sealBankCredentials({
  clientId: 'client-id-123',
  clientSecret: 'client-secret-456',
  certificatePem: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
  privateKeyPem: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----',
});
const itau = { provider: 'itau', env: 'production', status: 'active', pixKey: 'loja@exemplo.com', tokenPath: null, ...selada };
const base = { pixKey: null as string | null, collectionMode: 'lodge', asaasSettlementAccountId: null as string | null, asaasApiKeyEnc: null as string | null, asaasEnv: null, bankIntegrations: [] as typeof itau[] };

test('Modo Loja: Pix na chave da loja; sem chave, avisa', () => {
  const ok = eventChannelOf({ ...base, pixKey: 'loja@exemplo.com' });
  assert.equal(ok.channel, 'lodge');
  assert.equal(ok.label, 'Modo Loja');
  assert.equal(ok.problem, null);
  assert.match(eventChannelOf(base).problem ?? '', /chave Pix/);
});

test('Modo Loja com banco ou Asaas conectados continua no Modo Loja (o modo é da loja)', () => {
  const c = eventChannelOf({ ...base, pixKey: 'x@y.com', asaasApiKeyEnc: encryptSecret('k'), bankIntegrations: [itau] });
  assert.equal(c.channel, 'lodge');
});

test('Modo Asaas: Pix do Asaas; sem conta de repasse, avisa', () => {
  const lodge = { ...base, collectionMode: 'asaas', asaasApiKeyEnc: encryptSecret('k') };
  const sem = eventChannelOf(lodge);
  assert.equal(sem.channel, 'provider');
  assert.equal(sem.label, 'Asaas');
  assert.match(sem.problem ?? '', /repasse/);
  assert.equal(eventChannelOf({ ...lodge, asaasSettlementAccountId: 'fa1' }).problem, null);
});

test('Modo Asaas sem Asaas conectado: avisa', () => {
  assert.match(eventChannelOf({ ...base, collectionMode: 'asaas' }).problem ?? '', /não está conectado/);
});

test('o modo da loja manda: Modo Asaas usa o Asaas mesmo com banco ativo; Modo Banco usa o banco', () => {
  const lodge = { ...base, asaasApiKeyEnc: encryptSecret('k'), asaasSettlementAccountId: 'fa1', bankIntegrations: [{ ...itau, settlementAccountId: 'fa2' }] };
  assert.equal(eventChannelOf({ ...lodge, collectionMode: 'asaas' }).label, 'Asaas');
  const c = eventChannelOf({ ...lodge, collectionMode: 'bank' });
  assert.equal(c.channel, 'provider');
  assert.equal(c.label, 'Itaú');
  assert.equal(c.problem, null);
  // Modo Banco sem a conta onde caem os Pix: avisa.
  assert.match(eventChannelOf({ ...lodge, collectionMode: 'bank', bankIntegrations: [itau] }).problem ?? '', /caem os Pix/);
});

test('Modo Banco sem banco conectado: aponta o problema e não cai para o Asaas', () => {
  const info = eventChannelOf({ pixKey: 'loja@x.com', collectionMode: 'bank', asaasSettlementAccountId: 'acc', asaasApiKeyEnc: null, asaasEnv: null, bankIntegrations: [] });
  assert.equal(info.channel, 'provider');
  assert.match(info.problem ?? '', /Modo Banco/);
});
