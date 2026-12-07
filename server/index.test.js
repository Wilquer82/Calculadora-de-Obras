const TEST_SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';
process.env.SESSION_SECRET = TEST_SESSION_SECRET;

const assert = require('node:assert/strict');
const { createHash, createHmac } = require('node:crypto');
const { after, before, beforeEach, test } = require('node:test');
const mongoose = require('mongoose');
const { app, User, Obra, RateLimitBucket, signToken, hashPassword, verifyPassword } = require('./index');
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

async function request(path, { token, cookie, csrfToken, method = 'GET', body } = {}) {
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
