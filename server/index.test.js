process.env.SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';

const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const mongoose = require('mongoose');
const { app, User, Obra, signToken, hashPassword, verifyPassword } = require('./index');

const ADMIN_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439012';
const OTHER_USER_ID = '507f1f77bcf86cd799439013';
const DEMO_ID = '507f1f77bcf86cd799439014';

const originalUserMethods = {
  findById: User.findById,
  findOne: User.findOne,
  create: User.create,
};
const originalObraFind = Obra.find;
let users;
let obras;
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

async function request(path, { token, method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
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
  makeUser({ _id: ADMIN_ID, name: 'Admin', email: 'admin@example.com', role: 'admin' });
  User.findById = queryUserById;
  User.findOne = async (filter) => {
    const user = filter._id
      ? users.get(String(filter._id))
      : [...users.values()].find((candidate) => candidate.email === filter.email);
    if (!user) return null;
    if (filter.isDemo?.$ne === true && user.isDemo) return null;
    if (filter.role?.$ne === 'admin' && user.role === 'admin') return null;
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
});

after(async () => {
  User.findById = originalUserMethods.findById;
  User.findOne = originalUserMethods.findOne;
  User.create = originalUserMethods.create;
  Obra.find = originalObraFind;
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

test('troca de senha revoga sessões antigas e devolve uma sessão atualizada', async () => {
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
  const currentSession = await request('/api/auth/me', { token: changed.data.token });
  assert.equal(currentSession.response.status, 200);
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
