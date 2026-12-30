const { timingSafeEqual } = require('node:crypto');

const PLANS = Object.freeze([
  Object.freeze({ id: 'mensal', name: 'Mensal', value: 19.9, cycle: 'MONTHLY', periodLabel: 'mês' }),
  Object.freeze({ id: 'semestral', name: 'Semestral', value: 99.9, cycle: 'SEMIANNUALLY', periodLabel: '6 meses' }),
  Object.freeze({ id: 'anual', name: 'Anual', value: 159.9, cycle: 'YEARLY', periodLabel: 'ano' }),
]);

const ASAAS_BASE_URLS = Object.freeze({
  sandbox: 'https://api-sandbox.asaas.com/v3',
  production: 'https://api.asaas.com/v3',
});
const ASAAS_CHECKOUT_URLS = Object.freeze({
  sandbox: 'https://sandbox.asaas.com/checkoutSession/show',
  production: 'https://asaas.com/checkoutSession/show',
});

function getPlan(planId) {
  return PLANS.find((plan) => plan.id === planId) || null;
}

function planByCycle(cycle) {
  return PLANS.find((plan) => plan.cycle === cycle) || null;
}

function planByValue(value) {
  const numeric = Number(value);
  return PLANS.find((plan) => Math.abs(plan.value - numeric) < 0.001) || null;
}

function dateTimeSaoPaulo(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

function parseAsaasDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? new Date(`${text}T00:00:00.000Z`)
    : new Date(text.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function addCycle(date, cycle) {
  const months = { MONTHLY: 1, SEMIANNUALLY: 6, YEARLY: 12 }[cycle];
  if (!months) return null;
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function buildCheckoutPayload({ plan, customerId, externalReference, clientUrl, now = new Date() }) {
  const base = String(clientUrl || '').replace(/\/+$/, '');
  return {
    billingTypes: ['CREDIT_CARD'],
    chargeTypes: ['RECURRENT'],
    minutesToExpire: 60,
    customer: customerId,
    externalReference,
    callback: {
      successUrl: `${base}/#assinatura=sucesso`,
      cancelUrl: `${base}/#assinatura=cancelada`,
      expiredUrl: `${base}/#assinatura=expirada`,
    },
    items: [{
      name: `Calculadora de Obra — plano ${plan.name}`,
      description: `Assinatura ${plan.name.toLowerCase()} da Calculadora de Obra`,
      quantity: 1,
      value: plan.value,
    }],
    subscription: {
      cycle: plan.cycle,
      nextDueDate: dateTimeSaoPaulo(now),
    },
  };
}

class AsaasError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'AsaasError';
    this.status = status;
  }
}

function createAsaasClient({ apiKey, environment = 'production', fetchImpl = globalThis.fetch } = {}) {
  const env = String(environment || 'production').trim().toLowerCase();
  if (!apiKey) throw new AsaasError('ASAAS_API_KEY não configurada no servidor.', 503);
  if (!ASAAS_BASE_URLS[env]) throw new AsaasError('ASAAS_ENV deve ser sandbox ou production.', 503);
  if (typeof fetchImpl !== 'function') throw new AsaasError('Cliente HTTP indisponível no servidor.', 503);

  async function request(path, { method = 'GET', body } = {}) {
    let response;
    try {
      response = await fetchImpl(`${ASAAS_BASE_URLS[env]}${path}`, {
        method,
        headers: {
          access_token: apiKey,
          'Content-Type': 'application/json',
          'User-Agent': 'Calculadora de Obra (Fox Tail Consultoria)',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new AsaasError('Não foi possível falar com o Asaas. Tente novamente em alguns minutos.', 502);
    }
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (!response.ok) {
      const detail = data?.errors?.[0]?.description || data?.error || '';
      const safeDetail = String(detail).slice(0, 240);
      throw new AsaasError(
        safeDetail ? `Asaas recusou a operação: ${safeDetail}` : 'Asaas recusou a operação.',
        response.status >= 400 && response.status < 500 ? 422 : 502,
      );
    }
    return data;
  }

  return {
    environment: env,
    createCustomer: (customer) => request('/customers', { method: 'POST', body: customer }),
    createCheckout: (payload) => request('/checkouts', { method: 'POST', body: payload }),
    cancelSubscription: (subscriptionId) => request(
      `/subscriptions/${encodeURIComponent(subscriptionId)}`,
      { method: 'DELETE' },
    ),
    checkoutUrl: (checkoutId) => `${ASAAS_CHECKOUT_URLS[env]}?id=${encodeURIComponent(checkoutId)}`,
  };
}

function verifyWebhookToken(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string' || !received || !expected) return false;
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
}

function planFromExternalReference(reference) {
  const match = String(reference || '').match(/^calc:[^:]+:(mensal|semestral|anual)(?::|$)/);
  return match ? getPlan(match[1]) : null;
}

function mapWebhookToSubscriptionUpdate(payload = {}) {
  const event = String(payload.event || '');
  const payment = payload.payment || null;
  const subscription = payload.subscription || null;
  const checkout = payload.checkout || null;
  const plan = planFromExternalReference(payment?.externalReference || subscription?.externalReference || checkout?.externalReference)
    || planByCycle(subscription?.cycle || checkout?.subscription?.cycle)
    || planByValue(payment?.value || subscription?.value || checkout?.items?.[0]?.value);
  const update = {
    status: null,
    planId: plan?.id || null,
    cycle: plan?.cycle || subscription?.cycle || checkout?.subscription?.cycle || null,
    asaasCustomerId: payment?.customer || subscription?.customer || checkout?.customer || null,
    asaasSubscriptionId: payment?.subscription || subscription?.id || null,
    asaasCheckoutId: checkout?.id || null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    nextDueDate: parseAsaasDate(subscription?.nextDueDate || checkout?.subscription?.nextDueDate),
    lastPaymentId: payment?.id || null,
    lastEvent: event || null,
  };

  if (['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED', 'CHECKOUT_PAID'].includes(event)) {
    update.status = 'active';
    const start = parseAsaasDate(payment?.dueDate || payment?.paymentDate || payment?.clientPaymentDate) || new Date();
    update.currentPeriodStart = start;
    update.currentPeriodEnd = plan ? addCycle(start, plan.cycle) : null;
    update.nextDueDate = update.currentPeriodEnd;
  } else if (event === 'PAYMENT_OVERDUE') {
    update.status = 'past_due';
  } else if (['PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE'].includes(event)) {
    update.status = 'refunded';
  } else if (['SUBSCRIPTION_DELETED', 'SUBSCRIPTION_INACTIVATED'].includes(event)) {
    update.status = 'canceled';
  } else if (event === 'SUBSCRIPTION_CREATED' || event === 'SUBSCRIPTION_UPDATED') {
    update.status = subscription?.status === 'INACTIVE' ? 'canceled' : 'pending';
  } else if (['CHECKOUT_CANCELED', 'CHECKOUT_EXPIRED'].includes(event)) {
    update.status = 'checkout_canceled';
  }
  return update;
}

module.exports = {
  PLANS,
  AsaasError,
  addCycle,
  buildCheckoutPayload,
  createAsaasClient,
  getPlan,
  mapWebhookToSubscriptionUpdate,
  parseAsaasDate,
  verifyWebhookToken,
};
