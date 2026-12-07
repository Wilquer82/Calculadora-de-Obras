import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { getObra, loginLegacy } from './api.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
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
    loginLegacy({ email: 'legacy@example.com', whatsapp: '11999999999' }),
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

test('erro 500 preserva a mensagem da API', async () => {
  globalThis.fetch = async () => jsonResponse(500, { error: 'Erro interno do servidor.' });

  await assert.rejects(
    loginLegacy({ email: 'legacy@example.com', whatsapp: '11999999999' }),
    (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.message, 'Erro interno do servidor.');
      return true;
    },
  );
});
