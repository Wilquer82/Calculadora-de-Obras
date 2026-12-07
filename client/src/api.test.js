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
  globalThis.fetch = async (_url, options) => {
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

test('troca de senha salva o token atualizado retornado pelo servidor', async () => {
  const storage = new Map([['calculadora-obra-token', 'old-token']]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  });
  let authorization;
  globalThis.fetch = async (_url, options) => {
    authorization = options.headers.Authorization;
    return jsonResponse(200, {
      token: 'updated-token',
      user: { _id: 'user-1', email: 'user@example.com' },
    });
  };

  const result = await setPassword('a-secure-password');

  assert.equal(authorization, 'Bearer old-token');
  assert.equal(result.token, 'updated-token');
  assert.equal(storage.get('calculadora-obra-token'), 'updated-token');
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
