// Cliente HTTP da API do backend (server/index.js).
// Em dev, o Vite faz proxy de /api para http://localhost:5000.
// O token JWT fica em localStorage; não há senha: login é e-mail + WhatsApp.

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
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
  const res = await fetch(`${API_BASE}/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const message =
      (data && (data.error || data.message)) || `Erro ${res.status} ao chamar ${path}.`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// --- Auth (sem senha) -------------------------------------------------------
export async function register({ name, email, whatsapp }) {
  const data = await request('/auth/register', {
    method: 'POST',
    body: { name, email, whatsapp },
    auth: false,
  });
  if (data.token) setToken(data.token);
  return data; // { token, user }
}

export async function login({ email, whatsapp }) {
  const data = await request('/auth/login', {
    method: 'POST',
    body: { email, whatsapp },
    auth: false,
  });
  if (data.token) setToken(data.token);
  return data; // { token, user }
}

export async function me() {
  return request('/auth/me');
}

// Modo Demonstração: entra sem cadastro, numa conta de demonstração
// limitada a 15 orçamentos (o back-end impõe o limite).
export async function demo() {
  const data = await request('/auth/demo', { method: 'POST', body: {}, auth: false });
  if (data.token) setToken(data.token);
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

export async function createBudget(budget) {
  const data = await request('/budgets', { method: 'POST', body: budget });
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

export async function addItem(budgetId, item) {
  const data = await request(`/budgets/${budgetId}/items`, {
    method: 'POST',
    body: item,
  });
  return data.item;
}

export async function deleteItem(budgetId, itemId) {
  return request(`/budgets/${budgetId}/items/${itemId}`, { method: 'DELETE' });
}

export async function health() {
  return request('/health', { auth: false });
}
