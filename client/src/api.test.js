import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  createAdminUser,
  createObra,
  deleteAdminUser,
  getObra,
  login,
  resetAdminUserPassword,
  setPassword,
  updateAdminUser,
  updateAdminUserStatus,
} from './api.js';

const originalFetch = globalThis.fetch;
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
  } else {
    delete globalThis.localStorage;
  }
});

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('404 de rota de autenticação orienta a atualizar o Web Service', async () => {
  globalThis.fetch = async () => jsonResponse(404, { error: 'Rota não encontrada.' });

  await assert.rejects(
    login({ email: 'user@example.com', password: 'a-secure-password' }),
    (error) => {
      assert.equal(error.status, 404);
      assert.match(error.message, /serviço Web do Render está atualizado/);
      return true;
    },
  );
});

test('404 de recurso mantém a mensagem específica enviada pela API', async () => {
  globalThis.fetch = async () => jsonResponse(404, { error: 'Obra não encontrada.' });

  await assert.rejects(getObra('missing-id'), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.message, 'Obra não encontrada.');
    return true;
  });
});

test('cadastro da obra envia o endereço do cliente para a API', async () => {
  const obraData = {
    name: 'Reforma',
    address: 'Rua A, 10',
    clientName: 'Cliente',
    clientAddress: 'Rua B, 20',
  };
  let requestBody;
  globalThis.fetch = async (url, options) => {
    if (url === '/api/auth/csrf') return jsonResponse(200, { csrfToken: 'csrf-test' });
    requestBody = JSON.parse(options.body);
    return jsonResponse(201, { obra: { _id: 'obra-1', ...obraData } });
  };

  const obra = await createObra(obraData);

  assert.deepEqual(requestBody, obraData);
  assert.equal(obra.clientAddress, obraData.clientAddress);
});

test('gestão administrativa envia os métodos e dados esperados para cada ação de conta', async () => {
  const calls = [];
  const userId = '507f1f77bcf86cd799439011';
  globalThis.fetch = async (url, options) => {
    if (url === '/api/auth/csrf') return jsonResponse(200, { csrfToken: 'csrf-test' });
    calls.push({
      url,
      method: options.method,
      body: options.body ? JSON.parse(options.body) : undefined,
    });
    return jsonResponse(options.method === 'POST' ? 201 : 200, { user: { _id: userId } });
  };

  await createAdminUser({
    name: 'Pessoa',
    email: 'pessoa@example.com',
    whatsapp: '5511999999999',
    password: 'a-secure-password',
  });
  await updateAdminUser(userId, {
    name: 'Pessoa Atualizada',
    email: 'pessoa@example.com',
    whatsapp: '5511999999999',
  });
  await resetAdminUserPassword(userId, 'another-secure-password');
  await updateAdminUserStatus(userId, false);
  await deleteAdminUser(userId);

  assert.deepEqual(calls, [
    {
      url: '/api/admin/users',
      method: 'POST',
      body: {
        name: 'Pessoa',
        email: 'pessoa@example.com',
        whatsapp: '5511999999999',
        password: 'a-secure-password',
      },
    },
    {
      url: `/api/admin/users/${userId}`,
      method: 'PUT',
      body: {
        name: 'Pessoa Atualizada',
        email: 'pessoa@example.com',
        whatsapp: '5511999999999',
      },
    },
    {
      url: `/api/admin/users/${userId}/password`,
      method: 'PUT',
      body: { password: 'another-secure-password' },
    },
    {
      url: `/api/admin/users/${userId}/status`,
      method: 'PATCH',
      body: { isActive: false },
    },
    {
      url: `/api/admin/users/${userId}`,
      method: 'DELETE',
      body: undefined,
    },
  ]);
});

test('troca de senha usa cookie e token CSRF sem expor JWT ao cliente', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === '/api/auth/csrf') return jsonResponse(200, { csrfToken: 'csrf-test' });
    return jsonResponse(200, {
      user: { _id: 'user-1', email: 'user@example.com' },
    });
  };

  await login({ email: 'user@example.com', password: 'a-secure-password' });
  calls.length = 0;
  const result = await setPassword('a-secure-password');

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, '/api/auth/csrf');
  assert.equal(calls[0].options.credentials, 'include');
  assert.equal(calls[1].url, '/api/auth/password');
  assert.equal(calls[1].options.credentials, 'include');
  assert.equal(calls[1].options.headers.Authorization, undefined);
  assert.equal(calls[1].options.headers['X-CSRF-Token'], 'csrf-test');
  assert.equal(Object.hasOwn(result, 'token'), false);
});

test('erro 500 preserva a mensagem da API', async () => {
  globalThis.fetch = async () => jsonResponse(500, { error: 'Erro interno do servidor.' });

  await assert.rejects(
    login({ email: 'user@example.com', password: 'a-secure-password' }),
    (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.message, 'Erro interno do servidor.');
      return true;
    },
  );
});

test('assinatura usa rotas autenticadas e só envia o plano escolhido', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === '/api/auth/csrf') return jsonResponse(200, { csrfToken: 'csrf-test' });
    if (url === '/api/billing/plans') return jsonResponse(200, { plans: [], optional: true, configured: true });
    if (url === '/api/billing/subscription') return jsonResponse(200, { subscription: { status: 'none' } });
    if (url === '/api/billing/checkout') return jsonResponse(201, { checkoutUrl: 'https://asaas.example/checkout' });
    if (url === '/api/billing/cancel') return jsonResponse(200, { subscription: { status: 'canceled' } });
    return jsonResponse(404, { error: 'Rota não encontrada.' });
  };
  const api = await import('./api.js');
  await api.listBillingPlans();
  await api.getSubscription();
  const checkout = await api.createBillingCheckout('semestral');
  await api.cancelSubscription();
  assert.equal(checkout.checkoutUrl, 'https://asaas.example/checkout');
  assert.deepEqual(calls.filter((call) => call.url !== '/api/auth/csrf').map((call) => [call.url, call.options.method, call.options.body]), [
    ['/api/billing/plans', 'GET', undefined],
    ['/api/billing/subscription', 'GET', undefined],
    ['/api/billing/checkout', 'POST', JSON.stringify({ planId: 'semestral' })],
    ['/api/billing/cancel', 'POST', JSON.stringify({})],
  ]);
});
