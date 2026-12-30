const TEST_SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';
process.env.SESSION_SECRET = TEST_SESSION_SECRET;
process.env.ASAAS_WEBHOOK_TOKEN = 'webhook-test-token';

const assert = require('node:assert/strict');
const { createHash, createHmac } = require('node:crypto');
const { after, before, beforeEach, test } = require('node:test');
const mongoose = require('mongoose');
const { app, User, Obra, RateLimitBucket, BillingEvent, signToken, hashPassword, verifyPassword, setBillingClient } = require('./index');
const mailer = require('./mailer');

const ADMIN_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439012';
const OTHER_USER_ID = '507f1f77bcf86cd799439013';
const DEMO_ID = '507f1f77bcf86cd799439014';

const originalUserMethods = {
  findById: User.findById,
  findOne: User.findOne,
  findOneAndUpdate: User.findOneAndUpdate,
  create: User.create,
};
const originalObraFind = Obra.find;
const originalRateLimitFindOneAndUpdate = RateLimitBucket.findOneAndUpdate;
const originalMailerMethods = {
  isEmailConfigured: mailer.isEmailConfigured,
  sendEmail: mailer.sendEmail,
};
let users;
let obras;
let rateLimitBuckets;
let sentEmails;
let billingEvents;
let billingCalls;
let server;
let baseUrl;

function makeUser(data) {
  const user = {
    _id: data._id || new mongoose.Types.ObjectId().toString(),
    name: data.name || 'Pessoa',
    email: data.email || `${data._id || 'user'}@example.com`,
    whatsapp: data.whatsapp || '5511999999999',
    isDemo: data.isDemo || false,
    isActive: data.isActive !== false,
    tokenVersion: data.tokenVersion || 0,
    role: data.role || 'user',
    passwordHash: data.passwordHash || null,
    googleId: data.googleId || null,
    passwordResetTokenHash: data.passwordResetTokenHash || null,
    passwordResetExpiresAt: data.passwordResetExpiresAt || null,
    lastLoginIpHash: data.lastLoginIpHash || null,
    subscription: data.subscription || {},
    createdAt: data.createdAt || new Date(),
    async save() {
      users.set(String(this._id), this);
      return this;
    },
  };
  users.set(String(user._id), user);
  return user;
}

function queryUserById(id) {
  return {
    select() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(users.get(String(id)) || null).then(resolve, reject);
    },
  };
}

async function request(path, { token, cookie, csrfToken, method = 'GET', body, headers: extraHeaders } = {}) {
  const headers = {};
  if (token) {
    headers.Cookie = `calculadora_obra_session=${encodeURIComponent(token)}`;
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      headers['X-CSRF-Token'] = createHmac('sha256', TEST_SESSION_SECRET)
        .update(`csrf:${token}`)
        .digest('hex');
    }
  }
  if (cookie) headers.Cookie = cookie;
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  Object.assign(headers, extraHeaders || {});
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, data: await response.json() };
}

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  users = new Map();
  obras = [];
  rateLimitBuckets = new Map();
  sentEmails = [];
  billingEvents = new Map();
  billingCalls = [];
  setBillingClient({
    createCustomer: async (customer) => { billingCalls.push(['customer', customer]); return { id: 'cus_123' }; },
    createCheckout: async (payload) => { billingCalls.push(['checkout', payload]); return { id: 'checkout-123' }; },
    cancelSubscription: async (id) => { billingCalls.push(['cancel', id]); return { id, deleted: true }; },
    checkoutUrl: (id) => `https://asaas.example/checkout?id=${id}`,
  });
  BillingEvent.create = async (event) => {
    if (billingEvents.has(event.eventId)) throw Object.assign(new Error('duplicate'), { code: 11000 });
    billingEvents.set(event.eventId, event);
    return event;
  };
  BillingEvent.findOneAndUpdate = async (filter, update) => {
    const event = billingEvents.get(filter.eventId);
    if (event) Object.assign(event, update.$set || {});
    return event || null;
  };
  BillingEvent.deleteOne = async (filter) => ({ deletedCount: billingEvents.delete(filter.eventId) ? 1 : 0 });
  makeUser({ _id: ADMIN_ID, name: 'Admin', email: 'admin@example.com', role: 'admin' });
  User.findById = queryUserById;
  User.findOne = async (filter) => {
    return [...users.values()].find((candidate) => {
      if (filter._id && String(candidate._id) !== String(filter._id)) return false;
      if (filter.email && candidate.email !== filter.email) return false;
      if (filter.passwordResetTokenHash && candidate.passwordResetTokenHash !== filter.passwordResetTokenHash) return false;
      if (filter.isActive?.$ne === false && candidate.isActive === false) return false;
      if (filter.isDemo?.$ne === true && candidate.isDemo) return false;
      if (filter.role?.$ne === 'admin' && candidate.role === 'admin') return false;
      if (filter.passwordResetExpiresAt?.$gt && !(candidate.passwordResetExpiresAt > filter.passwordResetExpiresAt.$gt)) return false;
      if (filter['subscription.asaasSubscriptionId'] && candidate.subscription?.asaasSubscriptionId !== filter['subscription.asaasSubscriptionId']) return false;
      if (filter['subscription.asaasCustomerId'] && candidate.subscription?.asaasCustomerId !== filter['subscription.asaasCustomerId']) return false;
      if (filter['subscription.asaasCheckoutId'] && candidate.subscription?.asaasCheckoutId !== filter['subscription.asaasCheckoutId']) return false;
      return true;
    }) || null;
  };
  User.findOneAndUpdate = async (filter, update) => {
    const user = await User.findOne(filter);
    if (!user) return null;
    Object.assign(user, update.$set || {});
    for (const [field, amount] of Object.entries(update.$inc || {})) {
      user[field] = (user[field] || 0) + amount;
    }
    return user;
  };
  User.create = async (data) => {
    if ([...users.values()].some((user) => user.email === data.email)) {
      throw Object.assign(new Error('duplicate key'), { code: 11000 });
    }
    return makeUser({ ...data, _id: new mongoose.Types.ObjectId().toString() });
  };
  Obra.find = (filter) => ({
    sort() {
      return Promise.resolve(obras.filter((obra) => String(obra.userId) === String(filter.userId)));
    },
  });
  RateLimitBucket.findOneAndUpdate = (filter, update) => ({
    lean: async () => {
      const bucket = rateLimitBuckets.get(filter._id) || { ...update.$setOnInsert, count: 0 };
      bucket.count += update.$inc.count;
      rateLimitBuckets.set(filter._id, bucket);
      return bucket;
    },
  });
  mailer.isEmailConfigured = () => true;
  mailer.sendEmail = async (message) => {
    sentEmails.push(message);
    return { accepted: [message.to] };
  };
});

after(async () => {
  User.findById = originalUserMethods.findById;
  User.findOne = originalUserMethods.findOne;
  User.findOneAndUpdate = originalUserMethods.findOneAndUpdate;
  User.create = originalUserMethods.create;
  Obra.find = originalObraFind;
  RateLimitBucket.findOneAndUpdate = originalRateLimitFindOneAndUpdate;
  mailer.isEmailConfigured = originalMailerMethods.isEmailConfigured;
  mailer.sendEmail = originalMailerMethods.sendEmail;
  if (server) {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('admin cria apenas contas comuns e a API barra acessos e valida dados no servidor', async () => {
  const adminToken = signToken(ADMIN_ID, 0);
  const unauthenticated = await request('/api/admin/users', { method: 'POST', body: {} });
  assert.equal(unauthenticated.response.status, 401);

  const invalid = await request('/api/admin/users', {
    token: adminToken,
    method: 'POST',
    body: { name: 'Pessoa', email: 'email-invalido', whatsapp: '12345678', password: 'a-secure-password' },
  });
  assert.equal(invalid.response.status, 400);

  const created = await request('/api/admin/users', {
    token: adminToken,
    method: 'POST',
    body: {
      name: 'Pessoa',
      email: 'pessoa@example.com',
      whatsapp: '5511999999999',
      password: 'a-secure-password',
      role: 'admin',
      isDemo: true,
    },
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.data.user.role, 'user');
  assert.equal(created.data.user.isDemo, false);
  assert.equal(Object.hasOwn(created.data.user, 'passwordHash'), false);
  const createdAccount = [...users.values()].find((user) => user.email === 'pessoa@example.com');
  assert.ok(createdAccount.passwordHash);
  assert.equal(createdAccount.passwordHash.includes('a-secure-password'), false);
  assert.equal(await verifyPassword('a-secure-password', createdAccount.passwordHash), true);

  const protectedAdmin = await request(`/api/admin/users/${ADMIN_ID}`, {
    token: adminToken,
    method: 'PUT',
    body: { name: 'Alterado', email: 'admin@example.com', whatsapp: '5511999999999' },
  });
  assert.equal(protectedAdmin.response.status, 404);

  const nonAdmin = makeUser({ _id: USER_ID, email: 'user@example.com' });
  const forbidden = await request('/api/admin/users', {
    token: signToken(nonAdmin._id, 0),
    method: 'POST',
    body: {
      name: 'Outra Pessoa',
      email: 'outra@example.com',
      whatsapp: '5511999999998',
      password: 'another-secure-password',
    },
  });
  assert.equal(forbidden.response.status, 403);
});

test('respostas da API trazem cabeçalhos seguros e CORS rejeita origens fora da lista', async () => {
  const allowedOrigin = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'http://localhost:5173' },
  });
  assert.equal(allowedOrigin.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(allowedOrigin.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(allowedOrigin.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(allowedOrigin.headers.get('x-frame-options'), 'DENY');
  assert.equal(allowedOrigin.headers.get('x-powered-by'), null);

  const rejectedOrigin = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://untrusted.example' },
  });
  assert.equal(rejectedOrigin.headers.get('access-control-allow-origin'), null);
});

test('redefinir senha e desativar conta revoga sessões anteriores', async () => {
  const adminToken = signToken(ADMIN_ID, 0);
  const account = makeUser({
    _id: USER_ID,
    email: 'user@example.com',
    passwordHash: await hashPassword('initial-secure-password'),
  });
  const oldToken = signToken(account._id, account.tokenVersion);

  const reset = await request(`/api/admin/users/${USER_ID}/password`, {
    token: adminToken,
    method: 'PUT',
    body: { password: 'replacement-secure-password' },
  });
  assert.equal(reset.response.status, 200);
  assert.equal(Object.hasOwn(reset.data.user, 'passwordHash'), false);
  assert.equal(account.tokenVersion, 1);
  assert.equal(await verifyPassword('replacement-secure-password', account.passwordHash), true);

  const staleSession = await request('/api/auth/me', { token: oldToken });
  assert.equal(staleSession.response.status, 401);
  const currentSession = await request('/api/auth/me', { token: signToken(USER_ID, 1) });
  assert.equal(currentSession.response.status, 200);

  const deactivated = await request(`/api/admin/users/${USER_ID}`, {
    token: adminToken,
    method: 'DELETE',
  });
  assert.equal(deactivated.response.status, 200);
  assert.equal(deactivated.data.user.isActive, false);
  assert.equal(users.has(USER_ID), true);
  const disabledSession = await request('/api/auth/me', { token: signToken(USER_ID, 1) });
  assert.equal(disabledSession.response.status, 401);

  const reactivated = await request(`/api/admin/users/${USER_ID}/status`, {
    token: adminToken,
    method: 'PATCH',
    body: { isActive: true },
  });
  assert.equal(reactivated.response.status, 200);
  assert.equal(reactivated.data.user.isActive, true);
  assert.equal((await request('/api/auth/me', { token: signToken(USER_ID, 1) })).response.status, 401);
});

test('troca de senha revoga sessões antigas e devolve uma nova sessão HttpOnly', async () => {
  const account = makeUser({
    _id: USER_ID,
    email: 'user@example.com',
    passwordHash: await hashPassword('initial-secure-password'),
  });
  const oldToken = signToken(account._id, account.tokenVersion);

  const changed = await request('/api/auth/password', {
    token: oldToken,
    method: 'PUT',
    body: { password: 'replacement-secure-password' },
  });
  assert.equal(changed.response.status, 200);
  assert.equal(account.tokenVersion, 1);
  assert.equal(await verifyPassword('replacement-secure-password', account.passwordHash), true);

  const staleSession = await request('/api/auth/me', { token: oldToken });
  assert.equal(staleSession.response.status, 401);
  assert.equal(Object.hasOwn(changed.data, 'token'), false);
  const sessionCookie = changed.response.headers.get('set-cookie').split(';')[0];
  const currentSession = await request('/api/auth/me', { cookie: sessionCookie });
  assert.equal(currentSession.response.status, 200);
});

test('login emite cookie HttpOnly e gravações com cookie exigem CSRF', async () => {
  const account = makeUser({
    _id: USER_ID,
    email: 'user@example.com',
    passwordHash: await hashPassword('initial-secure-password'),
  });

  const loggedIn = await request('/api/auth/login', {
    method: 'POST',
    body: { email: account.email, password: 'initial-secure-password' },
  });
  assert.equal(loggedIn.response.status, 200);
  assert.equal(Object.hasOwn(loggedIn.data, 'token'), false);
  const setCookie = loggedIn.response.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  const cookie = setCookie.split(';')[0];

  const legacyBearer = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${signToken(account._id, account.tokenVersion)}` },
  });
  assert.equal(legacyBearer.status, 401);

  const blockedLogout = await request('/api/auth/logout', { cookie, method: 'POST' });
  assert.equal(blockedLogout.response.status, 403);

  const csrf = await request('/api/auth/csrf', { cookie });
  assert.equal(csrf.response.status, 200);
  const loggedOut = await request('/api/auth/logout', {
    cookie,
    csrfToken: csrf.data.csrfToken,
    method: 'POST',
  });
  assert.equal(loggedOut.response.status, 200);
  assert.match(loggedOut.response.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/i);
});

test('limita tentativas de login usando buckets persistidos', async () => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await request('/api/auth/login', {
      method: 'POST',
      body: { email: 'missing@example.com', password: 'wrong-password' },
    });
    assert.equal(response.response.status, 401);
  }

  const limited = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'missing@example.com', password: 'wrong-password' },
  });
  assert.equal(limited.response.status, 429);
  assert.ok(Number(limited.response.headers.get('retry-after')) > 0);
});

test('alerta novo IP e redefinição expira e consome o token uma única vez', async () => {
  const account = makeUser({
    _id: USER_ID,
    email: 'user@example.com',
    passwordHash: await hashPassword('initial-secure-password'),
    lastLoginIpHash: 'previous-ip-hash',
  });

  const loggedIn = await request('/api/auth/login', {
    method: 'POST',
    body: { email: account.email, password: 'initial-secure-password' },
  });
  assert.equal(loggedIn.response.status, 200);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, account.email);
  assert.match(sentEmails[0].subject, /Novo acesso/);

  const requested = await request('/api/auth/password-reset', {
    method: 'POST',
    body: { email: account.email },
  });
  assert.equal(requested.response.status, 202);
  const resetToken = sentEmails[1].text.match(/reset-password=([a-f0-9]{64})/)[1];
  assert.notEqual(account.passwordResetTokenHash, resetToken);
  assert.ok(account.passwordResetExpiresAt > new Date());

  const completed = await request('/api/auth/password-reset/confirm', {
    method: 'POST',
    body: { token: resetToken, password: 'replacement-secure-password' },
  });
  assert.equal(completed.response.status, 200);
  assert.equal(account.passwordResetTokenHash, null);
  assert.equal(account.passwordResetExpiresAt, null);
  assert.equal(account.tokenVersion, 1);
  assert.equal(await verifyPassword('replacement-secure-password', account.passwordHash), true);

  const reused = await request('/api/auth/password-reset/confirm', {
    method: 'POST',
    body: { token: resetToken, password: 'another-secure-password' },
  });
  assert.equal(reused.response.status, 400);

  const expiredToken = 'a'.repeat(64);
  account.passwordResetTokenHash = createHash('sha256').update(expiredToken).digest('hex');
  account.passwordResetExpiresAt = new Date(Date.now() - 1000);
  const expired = await request('/api/auth/password-reset/confirm', {
    method: 'POST',
    body: { token: expiredToken, password: 'another-secure-password' },
  });
  assert.equal(expired.response.status, 400);
});

test('usuários enxergam apenas as próprias obras e Admin não pode gravar obras', async () => {
  makeUser({ _id: USER_ID, email: 'user@example.com' });
  makeUser({ _id: OTHER_USER_ID, email: 'other@example.com' });
  makeUser({ _id: DEMO_ID, email: 'demo@example.com', isDemo: true });
  obras = [
    { _id: 'obra-1', userId: USER_ID, name: 'Obra da primeira conta' },
    { _id: 'obra-2', userId: OTHER_USER_ID, name: 'Obra da outra conta' },
  ];

  const firstUser = await request('/api/obras', { token: signToken(USER_ID, 0) });
  assert.equal(firstUser.response.status, 200);
  assert.deepEqual(firstUser.data.obras.map((obra) => obra._id), ['obra-1']);

  const otherUser = await request('/api/obras', { token: signToken(OTHER_USER_ID, 0) });
  assert.deepEqual(otherUser.data.obras.map((obra) => obra._id), ['obra-2']);

  const adminWrite = await request('/api/obras', {
    token: signToken(ADMIN_ID, 0),
    method: 'POST',
    body: {},
  });
  assert.equal(adminWrite.response.status, 403);

  const demoEdit = await request(`/api/admin/users/${DEMO_ID}/password`, {
    token: signToken(ADMIN_ID, 0),
    method: 'PUT',
    body: { password: 'another-secure-password' },
  });
  assert.equal(demoEdit.response.status, 404);
});


test('planos públicos e checkout autenticado ignoram preço enviado pelo cliente', async () => {
  const plans = await request('/api/billing/plans');
  assert.equal(plans.response.status, 200);
  assert.deepEqual(plans.data.plans.map((plan) => [plan.id, plan.value, plan.cycle]), [
    ['mensal', 19.9, 'MONTHLY'],
    ['semestral', 99.9, 'SEMIANNUALLY'],
    ['anual', 159.9, 'YEARLY'],
  ]);
  assert.equal(plans.data.optional, true);

  const account = makeUser({ _id: USER_ID, email: 'user@example.com' });
  const checkout = await request('/api/billing/checkout', {
    token: signToken(USER_ID, 0),
    method: 'POST',
    body: { planId: 'anual', value: 0.01 },
  });
  assert.equal(checkout.response.status, 201);
  assert.equal(checkout.data.checkoutUrl, 'https://asaas.example/checkout?id=checkout-123');
  assert.equal(billingCalls[0][0], 'customer');
  assert.equal(billingCalls[0][1].externalReference, USER_ID);
  assert.equal(billingCalls[1][1].items[0].value, 159.9);
  assert.equal(billingCalls[1][1].subscription.cycle, 'YEARLY');
  assert.equal(account.subscription.status, 'checkout_pending');
  assert.equal(account.subscription.planId, 'anual');
  assert.equal(account.subscription.asaasCustomerId, 'cus_123');
});

test('checkout barra demo, plano inválido e assinatura ativa duplicada', async () => {
  makeUser({ _id: DEMO_ID, email: 'demo@example.com', isDemo: true });
  const demoCheckout = await request('/api/billing/checkout', {
    token: signToken(DEMO_ID, 0), method: 'POST', body: { planId: 'mensal' },
  });
  assert.equal(demoCheckout.response.status, 403);

  makeUser({ _id: USER_ID, email: 'user@example.com', subscription: { status: 'active', planId: 'mensal', currentPeriodEnd: new Date(Date.now() + 86400000) } });
  const invalid = await request('/api/billing/checkout', {
    token: signToken(USER_ID, 0), method: 'POST', body: { planId: 'gratis' },
  });
  assert.equal(invalid.response.status, 400);
  const duplicate = await request('/api/billing/checkout', {
    token: signToken(USER_ID, 0), method: 'POST', body: { planId: 'anual' },
  });
  assert.equal(duplicate.response.status, 409);
});

test('webhook exige token, ativa uma vez e repetição é idempotente', async () => {
  const account = makeUser({
    _id: USER_ID,
    email: 'user@example.com',
    subscription: { status: 'checkout_pending', planId: 'semestral', asaasCustomerId: 'cus_123', asaasCheckoutId: 'checkout-123' },
  });
  const payload = {
    id: 'evt_123',
    event: 'PAYMENT_CONFIRMED',
    payment: { id: 'pay_123', customer: 'cus_123', subscription: 'sub_123', value: 99.9, dueDate: '2026-12-30', externalReference: `calc:${USER_ID}:semestral:abc` },
  };
  const denied = await request('/api/billing/webhook', { method: 'POST', body: payload });
  assert.equal(denied.response.status, 401);
  assert.equal(account.subscription.status, 'checkout_pending');

  const accepted = await request('/api/billing/webhook', {
    method: 'POST', body: payload, headers: { 'asaas-access-token': 'webhook-test-token' },
  });
  assert.equal(accepted.response.status, 200);
  assert.equal(account.subscription.status, 'active');
  assert.equal(account.subscription.asaasSubscriptionId, 'sub_123');
  assert.equal(new Date(account.subscription.currentPeriodEnd).toISOString(), '2027-06-30T00:00:00.000Z');

  account.subscription.status = 'past_due';
  const repeated = await request('/api/billing/webhook', {
    method: 'POST', body: payload, headers: { 'asaas-access-token': 'webhook-test-token' },
  });
  assert.equal(repeated.response.status, 200);
  assert.equal(repeated.data.duplicate, true);
  assert.equal(account.subscription.status, 'past_due');
});

test('status e cancelamento usam somente assinatura da conta autenticada', async () => {
  const account = makeUser({
    _id: USER_ID,
    email: 'user@example.com',
    subscription: { status: 'active', planId: 'mensal', asaasSubscriptionId: 'sub_123', currentPeriodEnd: new Date('2027-01-30T00:00:00Z') },
  });
  const status = await request('/api/billing/subscription', { token: signToken(USER_ID, 0) });
  assert.equal(status.response.status, 200);
  assert.equal(status.data.subscription.status, 'active');
  assert.equal(Object.hasOwn(status.data.subscription, 'asaasCustomerId'), false);

  const canceled = await request('/api/billing/cancel', {
    token: signToken(USER_ID, 0), method: 'POST', body: { subscriptionId: 'sub_de_outra_pessoa' },
  });
  assert.equal(canceled.response.status, 200);
  assert.deepEqual(billingCalls, [['cancel', 'sub_123']]);
  assert.equal(account.subscription.status, 'canceled');
  assert.equal(new Date(account.subscription.currentPeriodEnd).toISOString(), '2027-01-30T00:00:00.000Z');
});
