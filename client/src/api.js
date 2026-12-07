// Cliente HTTP da API do backend (server/index.js).
// Em dev, o Vite faz proxy de /api para http://localhost:5000.
// O token JWT fica em localStorage; o login aceita senha ou credencial Google.

const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'calculadora-obra-token';

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // localStorage indisponível (ex.: navegação privada restrita).
  }
}

export function clearToken() {
  setToken(null);
}

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let res;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(
      'Não foi possível conectar à API da Calculadora de Obra. Verifique sua conexão e se o back-end está no ar no Render.',
    );
  }
  let data = null;
  let parsedJson = false;
  try {
    data = await res.json();
    parsedJson = true;
  } catch {
    data = null;
    parsedJson = false;
  }
  if (!parsedJson) {
    if (res.status === 404) {
      const err = new Error(
        `A rota ${method} /api${path} não existe no back-end (404). Confira se o serviço Web do Render está atualizado, usa a pasta server e se VITE_API_URL aponta para esse serviço.`,
      );
      err.status = res.status;
      err.data = null;
      throw err;
    }
    // Resposta OK mas sem JSON: quase sempre o front chamou o próprio
    // Static Site (VITE_API_URL vazia/errada) e recebeu a página HTML
    // index com 200, em vez da resposta JSON do back-end.
    const err = new Error(
      'A API não respondeu em JSON. Provavelmente a variável VITE_API_URL não está configurada no Static Site do Render, ou o back-end não está no ar. Confira no Render: Static Site > Environment > VITE_API_URL com a URL do back-end (sem /api no final).',
    );
    err.status = res.status;
    err.data = null;
    throw err;
  }
  if (!res.ok) {
    const isMissingRoute = res.status === 404 && data?.error === 'Rota não encontrada.';
    const message = isMissingRoute
      ? `A rota ${method} /api${path} não existe no back-end (404). Confira se o serviço Web do Render está atualizado, usa a pasta server e se VITE_API_URL aponta para esse serviço.`
      : (data && (data.error || data.message)) || `Erro ${res.status} ao chamar ${path}.`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  if (data === null || data === undefined) {
    throw new Error(
      'A API respondeu sem dados. Provavelmente a VITE_API_URL não está configurada no Render ou o back-end não está no ar.',
    );
  }
  return data;
}

function requireToken(data, acao) {
  if (!data || !data.token) {
    throw new Error(
      `A API não devolveu o token de acesso (${acao}). Provavelmente a VITE_API_URL não está configurada no Render ou o back-end não está no ar — confira a variável VITE_API_URL no Static Site.`,
    );
  }
}

// --- Auth -------------------------------------------------------------------
export async function register({ name, email, whatsapp, password }) {
  const data = await request('/auth/register', {
    method: 'POST',
    body: { name, email, whatsapp, password },
    auth: false,
  });
  requireToken(data, 'criar conta');
  setToken(data.token);
  return data; // { token, user }
}

export async function login({ email, password }) {
  const data = await request('/auth/login', {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
  requireToken(data, 'entrar');
  setToken(data.token);
  return data; // { token, user }
}

export async function loginWithGoogle(credential) {
  const data = await request('/auth/google', {
    method: 'POST',
    body: { credential },
    auth: false,
  });
  requireToken(data, 'entrar com Google');
  setToken(data.token);
  return data;
}

export async function setPassword(password) {
  const data = await request('/auth/password', { method: 'PUT', body: { password } });
  requireToken(data, 'alterar senha');
  setToken(data.token);
  return data;
}

export async function me() {
  return request('/auth/me');
}

// --- Administração ---------------------------------------------------------
const ADMIN_COLLECTION_PATHS = {
  users: '/admin/users',
  obras: '/admin/obras',
  budgets: '/admin/budgets',
};

export async function getAdminOverview() {
  return request('/admin/overview');
}

export async function listAdminRecords(collection, page = 1, limit = 20) {
  const path = ADMIN_COLLECTION_PATHS[collection];
  if (!path) throw new Error('Lista administrativa inválida.');
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  return request(`${path}?${query}`);
}

export async function getAdminBudget(id) {
  return request(`/admin/budgets/${encodeURIComponent(id)}`);
}

export async function createAdminUser(user) {
  const data = await request('/admin/users', { method: 'POST', body: user });
  return data.user;
}

export async function updateAdminUser(id, user) {
  const data = await request(`/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', body: user });
  return data.user;
}

export async function resetAdminUserPassword(id, password) {
  const data = await request(`/admin/users/${encodeURIComponent(id)}/password`, {
    method: 'PUT',
    body: { password },
  });
  return data.user;
}

export async function updateAdminUserStatus(id, isActive) {
  const data = await request(`/admin/users/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: { isActive },
  });
  return data.user;
}

export async function deleteAdminUser(id) {
  const data = await request(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return data.user;
}

// Modo Demonstração: entra numa conta isolada, limitada a 15 orçamentos.
export async function demo() {
  const data = await request('/auth/demo', { method: 'POST', body: {}, auth: false });
  requireToken(data, 'modo Demonstração');
  setToken(data.token);
  return data; // { token, user }
}

export async function logout() {
  clearToken();
}

// --- Obras ------------------------------------------------------------------
export async function listObras() {
  const data = await request('/obras');
  return data.obras || [];
}

export async function createObra(obra) {
  const data = await request('/obras', { method: 'POST', body: obra });
  return data.obra;
}

export async function getObra(id) {
  const data = await request(`/obras/${id}`);
  return data.obra;
}

export async function updateObra(id, obra) {
  const data = await request(`/obras/${id}`, { method: 'PUT', body: obra });
  return data.obra;
}

export async function deleteObra(id) {
  return request(`/obras/${id}`, { method: 'DELETE' });
}

// --- Orçamentos -------------------------------------------------------------
// Retorna { budgets, demoLimit } — demoLimit só existe no modo Demonstração:
// { isDemo: true, limit: 15, used, remaining }.
export async function listBudgets(obraId) {
  const qs = obraId ? `?obraId=${encodeURIComponent(obraId)}` : '';
  const data = await request(`/budgets${qs}`);
  return data;
}

export async function listBudgetsOnly(obraId) {
  const data = await listBudgets(obraId);
  return data.budgets || [];
}

export async function createBudget(budget, items) {
  const data = await request('/budgets', { method: 'POST', body: { ...budget, items } });
  return data.budget;
}

export async function getBudget(id) {
  // { budget, items, total, itemsTotal, laborTotal }
  return request(`/budgets/${id}`);
}

export async function updateBudget(id, budget) {
  const data = await request(`/budgets/${id}`, { method: 'PUT', body: budget });
  return data.budget;
}

export async function deleteBudget(id) {
  return request(`/budgets/${id}`, { method: 'DELETE' });
}

export async function deleteItem(budgetId, itemId) {
  return request(`/budgets/${budgetId}/items/${itemId}`, { method: 'DELETE' });
}

export async function health() {
  return request('/health', { auth: false });
}
