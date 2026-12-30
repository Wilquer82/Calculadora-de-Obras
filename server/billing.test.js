const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  PLANS,
  addCycle,
  buildCheckoutPayload,
  createAsaasClient,
  getPlan,
  mapWebhookToSubscriptionUpdate,
  verifyWebhookToken,
} = require('./billing');

test('planos aprovados têm preços e ciclos exatos do Asaas', () => {
  assert.deepEqual(
    PLANS.map(({ id, value, cycle }) => ({ id, value, cycle })),
    [
      { id: 'mensal', value: 19.9, cycle: 'MONTHLY' },
      { id: 'semestral', value: 99.9, cycle: 'SEMIANNUALLY' },
      { id: 'anual', value: 159.9, cycle: 'YEARLY' },
    ],
  );
  assert.equal(getPlan('anual').value, 159.9);
  assert.equal(getPlan('inventado'), null);
});

test('checkout recorrente usa cliente existente, valor do servidor e callbacks do front', () => {
  const payload = buildCheckoutPayload({
    plan: getPlan('semestral'),
    customerId: 'cus_123',
    externalReference: 'calc:user-1:semestral:abc',
    clientUrl: 'https://calculadora.example/',
    now: new Date('2026-12-30T12:00:00Z'),
  });
  assert.deepEqual(payload.billingTypes, ['CREDIT_CARD']);
  assert.deepEqual(payload.chargeTypes, ['RECURRENT']);
  assert.equal(payload.customer, 'cus_123');
  assert.equal(payload.items[0].value, 99.9);
  assert.equal(payload.subscription.cycle, 'SEMIANNUALLY');
  assert.equal(payload.subscription.nextDueDate, '2026-12-30 09:00:00');
  assert.match(payload.callback.successUrl, /#assinatura=sucesso$/);
  assert.equal(Object.hasOwn(payload, 'customerData'), false);
});

test('cliente Asaas escolhe ambiente, autentica sem vazar chave e cancela assinatura', async () => {
  const calls = [];
  const client = createAsaasClient({
    apiKey: 'secret-test-key',
    environment: 'sandbox',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ id: 'sub_123', deleted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  await client.cancelSubscription('sub_123');
  assert.equal(calls[0].url, 'https://api-sandbox.asaas.com/v3/subscriptions/sub_123');
  assert.equal(calls[0].options.method, 'DELETE');
  assert.equal(calls[0].options.headers.access_token, 'secret-test-key');
  assert.match(calls[0].options.headers['User-Agent'], /Calculadora de Obra/);
});

test('cliente Asaas recusa ambiente inválido e ausência de chave', () => {
  assert.throws(() => createAsaasClient({ apiKey: '', environment: 'production' }), /ASAAS_API_KEY/);
  assert.throws(() => createAsaasClient({ apiKey: 'x', environment: 'staging' }), /ASAAS_ENV/);
});

test('token do webhook usa comparação segura e nunca aceita vazio', () => {
  assert.equal(verifyWebhookToken('token-correto', 'token-correto'), true);
  assert.equal(verifyWebhookToken('token-errado', 'token-correto'), false);
  assert.equal(verifyWebhookToken('', ''), false);
  assert.equal(verifyWebhookToken(undefined, 'token-correto'), false);
});

test('webhook de pagamento confirmado ativa plano e calcula fim do período', () => {
  const update = mapWebhookToSubscriptionUpdate({
    id: 'evt_1',
    event: 'PAYMENT_CONFIRMED',
    payment: {
      id: 'pay_1',
      customer: 'cus_123',
      subscription: 'sub_123',
      value: 99.9,
      dueDate: '2026-12-30',
      externalReference: 'calc:user-1:semestral:abc',
    },
  });
  assert.equal(update.status, 'active');
  assert.equal(update.planId, 'semestral');
  assert.equal(update.asaasSubscriptionId, 'sub_123');
  assert.equal(update.currentPeriodStart.toISOString(), '2026-12-30T00:00:00.000Z');
  assert.equal(update.currentPeriodEnd.toISOString(), '2027-06-30T00:00:00.000Z');
});

test('webhooks de vencimento, estorno e remoção mudam status sem inventar plano', () => {
  assert.equal(mapWebhookToSubscriptionUpdate({
    event: 'PAYMENT_OVERDUE',
    payment: { subscription: 'sub_1', customer: 'cus_1', value: 19.9 },
  }).status, 'past_due');
  assert.equal(mapWebhookToSubscriptionUpdate({
    event: 'PAYMENT_REFUNDED',
    payment: { subscription: 'sub_1', customer: 'cus_1', value: 19.9 },
  }).status, 'refunded');
  const deleted = mapWebhookToSubscriptionUpdate({
    event: 'SUBSCRIPTION_DELETED',
    subscription: { id: 'sub_1', customer: 'cus_1', cycle: 'YEARLY', value: 159.9, status: 'INACTIVE' },
  });
  assert.equal(deleted.status, 'canceled');
  assert.equal(deleted.planId, 'anual');
});

test('adição de ciclo trata virada de mês sem transbordar', () => {
  assert.equal(addCycle(new Date('2027-01-31T00:00:00Z'), 'MONTHLY').toISOString(), '2027-02-28T00:00:00.000Z');
  assert.equal(addCycle(new Date('2028-02-29T00:00:00Z'), 'YEARLY').toISOString(), '2029-02-28T00:00:00.000Z');
});
