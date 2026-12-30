require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const { OAuth2Client } = require('google-auth-library');
const {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} = require('node:crypto');
const { promisify } = require('node:util');
const mailer = require('./mailer');
const {
  PLANS,
  AsaasError,
  buildCheckoutPayload,
  createAsaasClient,
  getPlan,
  mapWebhookToSubscriptionUpdate,
  verifyWebhookToken,
} = require('./billing');

const app = express();
const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DATABASE = 'CalculoObras';
const SESSION_SECRET = process.env.SESSION_SECRET;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const googleOAuthClient = new OAuth2Client();
const scryptAsync = promisify(scrypt);
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;
const SESSION_COOKIE_NAME = 'calculadora_obra_session';
const SESSION_COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const CONFIGURED_CLIENT_URLS = String(process.env.CLIENT_URL || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const CLIENT_URLS = (CONFIGURED_CLIENT_URLS.length ? CONFIGURED_CLIENT_URLS : ['http://localhost:5173'])
  .map((origin) => origin.replace(/\/+$/, ''));

// ---------------------------------------------------------------------------
// Modo Demonstração
// ---------------------------------------------------------------------------
// Cada sessão de demonstração usa uma conta isolada e tem limite de 15 orçamentos.
const DEMO_BUDGET_LIMIT = 15;
const DEMO_NAME = 'Demonstração';
const DEMO_WHATSAPP = '00000000000';

app.disable('x-powered-by');
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  if (process.env.NODE_ENV === 'production' && !req.secure) {
    return res.status(400).json({ error: 'HTTPS é obrigatório.' });
  }
  if (process.env.NODE_ENV === 'production' && req.secure) {
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
app.use(cors({ origin: CLIENT_URLS, credentials: true }));
app.use(express.json());

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const normalizeWhatsapp = (whatsapp) => String(whatsapp || '').replace(/\D/g, '');
const isValidEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/',
    maxAge: SESSION_COOKIE_MAX_AGE,
  };
}

function setSessionCookie(res, user) {
  res.cookie(SESSION_COOKIE_NAME, signToken(user._id, user.tokenVersion), sessionCookieOptions());
}

function clearSessionCookie(res) {
  const { maxAge, ...options } = sessionCookieOptions();
  res.clearCookie(SESSION_COOKIE_NAME, options);
}

function readCookie(req, name) {
  const cookie = String(req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice(name.length + 1));
  } catch {
    return null;
  }
}

function deriveCsrfToken(sessionToken) {
  return createHmac('sha256', SESSION_SECRET).update(`csrf:${sessionToken}`).digest('hex');
}

function safeStringEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function issueSession(res, user) {
  setSessionCookie(res, user);
  return { user: publicUser(user) };
}

function rateLimit({ scope, limit, windowMs }) {
  return async (req, res, next) => {
    try {
      const identity = req.ip || req.socket.remoteAddress || 'unknown';
      const identityHash = createHmac('sha256', SESSION_SECRET)
        .update(`${scope}:${identity}`)
        .digest('hex');
      const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
      const bucket = await RateLimitBucket.findOneAndUpdate(
        { _id: `${identityHash}:${windowStart}` },
        {
          $inc: { count: 1 },
          $setOnInsert: { expiresAt: new Date(windowStart + windowMs * 2) },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();
      const resetAt = windowStart + windowMs;
      const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
      res.set({
        'RateLimit-Limit': String(limit),
        'RateLimit-Remaining': String(Math.max(0, limit - bucket.count)),
        'RateLimit-Reset': String(Math.ceil(resetAt / 1000)),
      });
      if (bucket.count > limit) {
        res.set('Retry-After', String(retryAfter));
        return res.status(429).json({ error: 'Muitas tentativas. Aguarde antes de tentar novamente.' });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return `A senha deve ter entre ${PASSWORD_MIN_LENGTH} e ${PASSWORD_MAX_LENGTH} caracteres.`;
  }
  return null;
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derivedKey = await scryptAsync(password, salt, 64);
  return `${salt.toString('base64')}:${derivedKey.toString('base64')}`;
}

async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') return false;
  const [saltText, hashText, extra] = storedHash.split(':');
  if (!saltText || !hashText || extra !== undefined) return false;
  const salt = Buffer.from(saltText, 'base64');
  const expected = Buffer.from(hashText, 'base64');
  if (salt.length !== 16 || expected.length !== 64) return false;
  const actual = await scryptAsync(password, salt, expected.length);
  return timingSafeEqual(expected, actual);
}

const signToken = (userId, tokenVersion = 0) =>
  jwt.sign({ userId: String(userId), tokenVersion }, SESSION_SECRET, { expiresIn: '30d' });

function publicSubscription(user) {
  const subscription = user?.subscription || {};
  const plan = getPlan(subscription.planId);
  return {
    status: subscription.status || 'none',
    planId: plan?.id || null,
    planName: plan?.name || null,
    value: plan?.value || null,
    cycle: plan?.cycle || subscription.cycle || null,
    currentPeriodStart: subscription.currentPeriodStart || null,
    currentPeriodEnd: subscription.currentPeriodEnd || null,
    nextDueDate: subscription.nextDueDate || subscription.currentPeriodEnd || null,
    canceledAt: subscription.canceledAt || null,
  };
}

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  whatsapp: user.whatsapp,
  isDemo: !!user.isDemo,
  isAdmin: !user.isDemo && user.role === 'admin',
  needsPassword: !user.passwordHash && !user.googleId && !user.isDemo,
  demoBudgetLimit: user.isDemo ? DEMO_BUDGET_LIMIT : null,
  subscription: publicSubscription(user),
});

// ---------------------------------------------------------------------------
// Modelos
// ---------------------------------------------------------------------------
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    whatsapp: { type: String, default: '', trim: true }, // só dígitos
    passwordHash: { type: String, default: null },
    googleId: { type: String, default: null },
    isDemo: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    tokenVersion: { type: Number, default: 0 },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    passwordResetTokenHash: { type: String, default: null, index: true },
    passwordResetExpiresAt: { type: Date, default: null },
    lastLoginIpHash: { type: String, default: null },
    lastLoginAt: { type: Date, default: null },
    lastLoginAlertAt: { type: Date, default: null },
    subscription: {
      status: {
        type: String,
        enum: ['none', 'checkout_pending', 'pending', 'active', 'past_due', 'canceled', 'refunded', 'checkout_canceled'],
        default: 'none',
      },
      planId: { type: String, enum: ['mensal', 'semestral', 'anual', null], default: null },
      cycle: { type: String, enum: ['MONTHLY', 'SEMIANNUALLY', 'YEARLY', null], default: null },
      asaasCustomerId: { type: String, default: null, index: true },
      asaasSubscriptionId: { type: String, default: null, index: true },
      asaasCheckoutId: { type: String, default: null, index: true },
      externalReference: { type: String, default: null },
      currentPeriodStart: { type: Date, default: null },
      currentPeriodEnd: { type: Date, default: null },
      nextDueDate: { type: Date, default: null },
      lastPaymentId: { type: String, default: null },
      lastEvent: { type: String, default: null },
      canceledAt: { type: Date, default: null },
      updatedAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);
userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } },
);
const User = mongoose.model('User', userSchema);

const obraSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    clientName: { type: String, trim: true },
    clientAddress: { type: String, trim: true },
    clientPhone: { type: String, trim: true },
    proName: { type: String, trim: true },
    proPhone: { type: String, trim: true },
    address: { type: String, trim: true },
    notes: { type: String, trim: true },
    status: { type: String, default: 'ativa', trim: true },
  },
  { timestamps: true }
);
const Obra = mongoose.model('Obra', obraSchema);

const budgetSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    idempotencyKey: { type: String, trim: true },
    obraId: { type: mongoose.Schema.Types.ObjectId, ref: 'Obra', default: null },
    kind: { type: String, enum: ['avulso', 'parte', 'empreita'], required: true },
    etapa: { type: String, trim: true },
    clientName: { type: String, trim: true },
    clientPhone: { type: String, trim: true },
    proName: { type: String, trim: true },
    proPhone: { type: String, trim: true },
    title: { type: String, trim: true },
    laborType: { type: String, enum: ['por_etapa', 'por_m2', 'fechado', null], default: null },
    laborValue: { type: Number, default: 0 },
    areaM2: { type: Number, default: null },
    deadlineDays: { type: Number, default: null },
    deliveryDate: { type: Date, default: null },
    notes: { type: String, trim: true },
    status: {
      type: String,
      enum: ['rascunho', 'enviado', 'aprovado', 'concluido'],
      default: 'rascunho',
    },
  },
  { timestamps: true }
);
budgetSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
const Budget = mongoose.model('Budget', budgetSchema);

const budgetItemSchema = new mongoose.Schema(
  {
    budgetId: { type: mongoose.Schema.Types.ObjectId, ref: 'Budget', required: true, index: true },
    category: { type: String, trim: true },
    label: { type: String, required: true, trim: true },
    qty: { type: Number, required: true, default: 1, min: 0 },
    unit: { type: String, trim: true },
    unitPrice: { type: Number, required: true, default: 0, min: 0 },
    total: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true }
);
const BudgetItem = mongoose.model('BudgetItem', budgetItemSchema);

const rateLimitBucketSchema = new mongoose.Schema(
  {
    _id: { type: String },
    count: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false, collection: 'rate_limit_buckets' },
);
rateLimitBucketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const RateLimitBucket = mongoose.model('RateLimitBucket', rateLimitBucketSchema);

const billingEventSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true },
    event: { type: String, required: true },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'billing_events' },
);
const BillingEvent = mongoose.model('BillingEvent', billingEventSchema);

let billingClientOverride = null;
function setBillingClient(client) {
  billingClientOverride = client;
}
function isBillingConfigured() {
  return Boolean(billingClientOverride || (process.env.ASAAS_API_KEY && process.env.ASAAS_WEBHOOK_TOKEN));
}
function getBillingClient() {
  if (billingClientOverride) return billingClientOverride;
  if (!process.env.ASAAS_API_KEY || !process.env.ASAAS_WEBHOOK_TOKEN) {
    throw new AsaasError('Assinatura ainda não configurada neste serviço.', 503);
  }
  return createAsaasClient({
    apiKey: process.env.ASAAS_API_KEY,
    environment: process.env.ASAAS_ENV || 'production',
  });
}

// ---------------------------------------------------------------------------
// Middleware de autenticação
// ---------------------------------------------------------------------------
function auth(req, res, next) {
  const cookieToken = readCookie(req, SESSION_COOKIE_NAME);
  if (!cookieToken) return res.status(401).json({ error: 'Sessão não informada.' });
  let payload;
  try {
    payload = jwt.verify(cookieToken, SESSION_SECRET);
  } catch (err) {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
  if (!payload.userId || !mongoose.isValidObjectId(payload.userId)) {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
  User.findById(payload.userId)
    .select('isActive tokenVersion')
    .then((user) => {
      if (!user || user.isActive === false) {
        clearSessionCookie(res);
        return res.status(401).json({ error: 'Conta desativada ou não encontrada.' });
      }
      if ((payload.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
        clearSessionCookie(res);
        return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.' });
      }
      req.userId = String(user._id);
      req.sessionToken = cookieToken;
      if (UNSAFE_METHODS.has(req.method)) {
        const csrfToken = req.get('X-CSRF-Token');
        if (!safeStringEqual(csrfToken, deriveCsrfToken(cookieToken))) {
          return res.status(403).json({ error: 'Verificação de segurança da sessão falhou.' });
        }
      }
      return next();
    })
    .catch(next);
}

function requireAdmin(req, res, next) {
  auth(req, res, () => {
    User.findById(req.userId)
      .select('role isDemo')
      .then((user) => {
        if (!user || user.isDemo) return res.status(401).json({ error: 'Conta não encontrada.' });
        if (user.role !== 'admin') return res.status(403).json({ error: 'Acesso restrito ao administrador.' });
        return next();
      })
      .catch(next);
  });
}

function requireOperationalUser(req, res, next) {
  auth(req, res, () => {
    User.findById(req.userId)
      .select('role isDemo')
      .then((user) => {
        if (!user) return res.status(401).json({ error: 'Conta não encontrada.' });
        if (user.role === 'admin') {
          return res.status(403).json({ error: 'A conta Administradora pode apenas consultar o painel de gestão.' });
        }
        return next();
      })
      .catch(next);
  });
}

function isValidId(id) {
  return mongoose.isValidObjectId(id);
}

function parseAdminPagination(req, res) {
  const page = req.query.page === undefined ? 1 : Number(req.query.page);
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  const skip = (page - 1) * limit;
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50 || skip > 1000000) {
    res.status(400).json({ error: 'Paginação inválida. Use page >= 1 e limit entre 1 e 50.' });
    return null;
  }
  return { page, limit, skip };
}

function adminPagination(total, { page, limit }) {
  return { total, page, limit, pages: Math.ceil(total / limit) };
}

function validateManagedAccount(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Informe os dados do cadastro.' };
  }
  const { name, email, whatsapp } = body;
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = normalizeEmail(email);
  const cleanWhatsapp = normalizeWhatsapp(whatsapp);
  if (!cleanName || cleanName.length > 100) {
    return { error: 'Informe um nome com até 100 caracteres.' };
  }
  if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { error: 'Informe um e-mail válido.' };
  }
  if (cleanWhatsapp.length < 8 || cleanWhatsapp.length > 15) {
    return { error: 'Informe um WhatsApp com 8 a 15 dígitos.' };
  }
  return { value: { name: cleanName, email: cleanEmail, whatsapp: cleanWhatsapp } };
}

function adminUserRecord(user) {
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    whatsapp: user.whatsapp,
    isDemo: !!user.isDemo,
    role: user.role || 'user',
    isActive: user.isActive !== false,
    createdAt: user.createdAt,
  };
}

async function findManagedUser(req, res) {
  if (!isValidId(req.params.id)) {
    res.status(404).json({ error: 'Cadastro não encontrado.' });
    return null;
  }
  const managedUser = await User.findOne({
    _id: req.params.id,
    isDemo: { $ne: true },
    role: { $ne: 'admin' },
  });
  if (!managedUser) {
    res.status(404).json({ error: 'Cadastro não encontrado ou não pode ser alterado.' });
    return null;
  }
  if (String(managedUser._id) === req.userId) {
    res.status(403).json({ error: 'Não é permitido alterar a própria conta por esta tela.' });
    return null;
  }
  return managedUser;
}

async function recordSuccessfulLogin(user, req) {
  const ipAddress = req.ip || req.socket.remoteAddress || 'desconhecido';
  const ipHash = createHmac('sha256', SESSION_SECRET).update(ipAddress).digest('hex');
  const now = new Date();
  const isNewNetwork = Boolean(user.lastLoginIpHash && user.lastLoginIpHash !== ipHash);
  const canSendAlert =
    isNewNetwork &&
    (!user.lastLoginAlertAt || now.getTime() - new Date(user.lastLoginAlertAt).getTime() >= 60 * 60 * 1000);

  user.lastLoginIpHash = ipHash;
  user.lastLoginAt = now;
  if (canSendAlert) user.lastLoginAlertAt = now;
  await user.save();

  if (!canSendAlert) return;
  if (!mailer.isEmailConfigured()) {
    console.warn('[security] Alerta de novo login não enviado: SMTP não configurado.');
    return;
  }
  try {
    await mailer.sendEmail({
      to: user.email,
      subject: 'Novo acesso à sua conta Calculadora de Obra',
      text: `Detectamos um acesso à sua conta a partir de uma nova rede (IP ${ipAddress}) em ${now.toLocaleString('pt-BR')}. Se não foi você, redefina sua senha imediatamente.`,
    });
  } catch (error) {
    console.error('[security] Falha ao enviar alerta de novo login:', error.message);
  }
}

// ---------------------------------------------------------------------------
// Saúde
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
app.post('/api/auth/register', rateLimit({ scope: 'auth-register', limit: 5, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    const { name, email, whatsapp, password } = req.body || {};
    const cleanEmail = normalizeEmail(email);
    const cleanWhatsapp = normalizeWhatsapp(whatsapp);
    const passwordError = validatePassword(password);
    if (!name || !cleanEmail || !cleanWhatsapp || passwordError) {
      return res.status(400).json({ error: passwordError || 'Informe nome, e-mail e WhatsApp.' });
    }
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    const user = await User.create({
      name: String(name).trim(),
      email: cleanEmail,
      whatsapp: cleanWhatsapp,
      passwordHash: await hashPassword(password),
    });
    await recordSuccessfulLogin(user, req);
    return res.status(201).json(issueSession(res, user));
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    return next(err);
  }
});

app.post('/api/auth/login', rateLimit({ scope: 'auth-login', limit: 10, windowMs: RATE_LIMIT_WINDOW_MS }), async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || typeof password !== 'string' || !password) return res.status(400).json({ error: 'Informe e-mail e senha.' });
    const user = await User.findOne({ email: cleanEmail });
    if (!user || user.isActive === false || !user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    }
    await recordSuccessfulLogin(user, req);
    return res.json(issueSession(res, user));
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/google', rateLimit({ scope: 'auth-google', limit: 10, windowMs: RATE_LIMIT_WINDOW_MS }), async (req, res, next) => {
  if (!GOOGLE_CLIENT_ID) {
    return res.status(503).json({ error: 'O login com Google ainda não está configurado neste serviço.' });
  }

  const { credential } = req.body || {};
  if (typeof credential !== 'string' || credential.length === 0 || credential.length > 8192) {
    return res.status(400).json({ error: 'Credencial Google inválida.' });
  }

  let payload;
  try {
    const ticket = await googleOAuthClient.verifyIdToken({
      idToken: credential,
      audience: GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch {
    return res.status(401).json({ error: 'Não foi possível validar sua conta Google. Tente novamente.' });
  }

  if (!payload?.sub || !payload.email || payload.email_verified !== true) {
    return res.status(401).json({ error: 'A conta Google precisa ter um e-mail verificado.' });
  }

  try {
    const cleanEmail = normalizeEmail(payload.email);
    let user = await User.findOne({ googleId: payload.sub });
    let created = false;

    if (!user) {
      user = await User.findOne({ email: cleanEmail });
      if (user?.isActive === false) {
        return res.status(403).json({ error: 'Esta conta está desativada. Fale com o administrador.' });
      }
      if (user?.isDemo) {
        return res.status(409).json({ error: 'Não é possível vincular uma conta Google ao modo Demonstração.' });
      }
      if (user?.googleId && user.googleId !== payload.sub) {
        return res.status(409).json({ error: 'Este e-mail já está vinculado a outra conta Google.' });
      }

      if (user) {
        user.googleId = payload.sub;
        await user.save();
      } else {
        user = await User.create({
          name: String(payload.name || cleanEmail.split('@')[0]).trim(),
          email: cleanEmail,
          whatsapp: '',
          googleId: payload.sub,
        });
        created = true;
      }
    }

    if (user.isActive === false) {
      return res.status(403).json({ error: 'Esta conta está desativada. Fale com o administrador.' });
    }
    await recordSuccessfulLogin(user, req);
    return res.status(created ? 201 : 200).json(issueSession(res, user));
  } catch (err) {
    if (err && err.code === 11000) {
      try {
        const user = await User.findOne({ email: normalizeEmail(payload.email) });
        if (user?.googleId === payload.sub && user.isActive !== false) {
          await recordSuccessfulLogin(user, req);
          return res.json(issueSession(res, user));
        }
        if (user?.googleId === payload.sub) {
          return res.status(403).json({ error: 'Esta conta está desativada. Fale com o administrador.' });
        }
      } catch (lookupError) {
        return next(lookupError);
      }
      return res.status(409).json({ error: 'Já existe uma conta vinculada a este e-mail.' });
    }
    return next(err);
  }
});

// Modo Demonstração: gera uma conta isolada por sessão, limitada a 15 orçamentos.
app.post('/api/auth/demo', rateLimit({ scope: 'auth-demo', limit: 5, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    const demoUser = await User.create({
      name: DEMO_NAME,
      email: `demo+${randomUUID()}@calculadora-de-obra.local`,
      whatsapp: DEMO_WHATSAPP,
      isDemo: true,
    });
    return res.json(issueSession(res, demoUser));
  } catch (err) {
    return next(err);
  }
});

app.get('/api/auth/csrf', auth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ csrfToken: deriveCsrfToken(req.sessionToken) });
});

app.post('/api/auth/logout', auth, (req, res) => {
  clearSessionCookie(res);
  return res.json({ message: 'Sessão encerrada.' });
});

app.post('/api/auth/password-reset', rateLimit({ scope: 'auth-password-reset', limit: 5, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Informe um e-mail válido.' });
    if (!mailer.isEmailConfigured()) {
      return res.status(503).json({ error: 'A redefinição por e-mail não está configurada neste serviço.' });
    }

    const user = await User.findOne({
      email,
      isActive: { $ne: false },
      isDemo: { $ne: true },
    });
    if (user) {
      const token = randomBytes(32).toString('hex');
      user.passwordResetTokenHash = createHash('sha256').update(token).digest('hex');
      user.passwordResetExpiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
      await user.save();

      const resetUrl = new URL('/', CLIENT_URLS[0]);
      resetUrl.hash = `reset-password=${token}`;
      try {
        await mailer.sendEmail({
          to: user.email,
          subject: 'Redefina sua senha da Calculadora de Obra',
          text: `Recebemos uma solicitação para redefinir sua senha. Acesse este link nos próximos 30 minutos: ${resetUrl.toString()}\n\nSe você não solicitou a redefinição, ignore esta mensagem.`,
        });
      } catch (error) {
        console.error('[security] Falha ao enviar e-mail de redefinição:', error.message);
      }
    }
    return res.status(202).json({ message: 'Se existir uma conta para este e-mail, enviaremos um link de redefinição.' });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/password-reset/confirm', rateLimit({ scope: 'auth-password-reset-confirm', limit: 10, windowMs: RATE_LIMIT_WINDOW_MS }), async (req, res, next) => {
  try {
    const { token, password } = req.body || {};
    const passwordError = validatePassword(password);
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || passwordError) {
      return res.status(400).json({ error: passwordError || 'Link de redefinição inválido ou expirado.' });
    }

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const filter = {
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
      isActive: { $ne: false },
      isDemo: { $ne: true },
    };
    const candidate = await User.findOne(filter);
    if (!candidate) return res.status(400).json({ error: 'Link de redefinição inválido ou expirado.' });

    const passwordHash = await hashPassword(password);
    const user = await User.findOneAndUpdate(
      filter,
      {
        $set: { passwordHash, passwordResetTokenHash: null, passwordResetExpiresAt: null },
        $inc: { tokenVersion: 1 },
      },
      { new: true, runValidators: true },
    );
    if (!user) return res.status(400).json({ error: 'Link de redefinição inválido ou expirado.' });
    return res.json({ message: 'Senha redefinida. Entre novamente com a nova senha.' });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/auth/me', auth, async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
    return res.json({ user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

app.put('/api/auth/password', auth, async (req, res, next) => {
  try {
    const { password } = req.body || {};
    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
    if (user.isDemo) return res.status(403).json({ error: 'Contas de demonstração não podem definir senha.' });
    user.passwordHash = await hashPassword(password);
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    await user.save();
    return res.json(issueSession(res, user));
  } catch (err) {
    return next(err);
  }
});


// ---------------------------------------------------------------------------
// Assinatura opcional (Asaas) — nenhum recurso atual é bloqueado por plano.
// ---------------------------------------------------------------------------
app.get('/api/billing/plans', (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({
    plans: PLANS,
    optional: true,
    configured: isBillingConfigured(),
    paymentMethod: 'Cartão de crédito no checkout seguro do Asaas',
  });
});

app.get('/api/billing/subscription', requireOperationalUser, async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
    res.set('Cache-Control', 'no-store');
    return res.json({ subscription: publicSubscription(user), optional: true, configured: isBillingConfigured() });
  } catch (err) {
    return next(err);
  }
});

app.post(
  '/api/billing/checkout',
  rateLimit({ scope: 'billing-checkout', limit: 10, windowMs: RATE_LIMIT_WINDOW_MS }),
  requireOperationalUser,
  async (req, res, next) => {
    try {
      const plan = getPlan(req.body?.planId);
      if (!plan) return res.status(400).json({ error: 'Plano inválido.' });
      const user = await User.findById(req.userId);
      if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
      if (user.isDemo) return res.status(403).json({ error: 'Crie uma conta para assinar; o modo Demonstração não pode contratar plano.' });
      const current = user.subscription || {};
      const periodEnd = current.currentPeriodEnd ? new Date(current.currentPeriodEnd) : null;
      if (['active', 'past_due'].includes(current.status) && (!periodEnd || periodEnd > new Date())) {
        return res.status(409).json({ error: 'Você já tem uma assinatura vigente. Cancele a atual antes de contratar outro plano.' });
      }
      const client = getBillingClient();
      user.subscription = { ...current };
      if (!user.subscription.asaasCustomerId) {
        const customer = await client.createCustomer({
          name: user.name,
          email: user.email,
          mobilePhone: normalizeWhatsapp(user.whatsapp).length >= 10 ? normalizeWhatsapp(user.whatsapp) : undefined,
          externalReference: String(user._id),
        });
        if (!customer?.id) throw new AsaasError('Asaas não devolveu o cliente criado.');
        user.subscription.asaasCustomerId = customer.id;
        await user.save();
      }
      const externalReference = `calc:${user._id}:${plan.id}:${randomUUID()}`;
      const checkout = await client.createCheckout(buildCheckoutPayload({
        plan,
        customerId: user.subscription.asaasCustomerId,
        externalReference,
        clientUrl: CLIENT_URLS[0],
      }));
      if (!checkout?.id) throw new AsaasError('Asaas não devolveu o checkout criado.');
      user.subscription = {
        ...user.subscription,
        status: 'checkout_pending',
        planId: plan.id,
        cycle: plan.cycle,
        asaasCheckoutId: checkout.id,
        externalReference,
        canceledAt: null,
        updatedAt: new Date(),
      };
      await user.save();
      return res.status(201).json({
        checkoutUrl: client.checkoutUrl(checkout.id),
        plan,
        subscription: publicSubscription(user),
      });
    } catch (err) {
      if (err instanceof AsaasError) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },
);

app.post(
  '/api/billing/cancel',
  rateLimit({ scope: 'billing-cancel', limit: 10, windowMs: RATE_LIMIT_WINDOW_MS }),
  requireOperationalUser,
  async (req, res, next) => {
    try {
      const user = await User.findById(req.userId);
      if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
      const subscriptionId = user.subscription?.asaasSubscriptionId;
      if (!subscriptionId || ['canceled', 'refunded', 'none'].includes(user.subscription.status)) {
        return res.status(409).json({ error: 'Não há assinatura vigente para cancelar nesta conta.' });
      }
      await getBillingClient().cancelSubscription(subscriptionId);
      user.subscription = {
        ...user.subscription,
        status: 'canceled',
        canceledAt: new Date(),
        updatedAt: new Date(),
      };
      await user.save();
      return res.json({
        message: 'Assinatura cancelada. Novas cobranças foram interrompidas; o período já pago continua registrado.',
        subscription: publicSubscription(user),
      });
    } catch (err) {
      if (err instanceof AsaasError) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },
);

app.post(
  '/api/billing/webhook',
  rateLimit({ scope: 'billing-webhook', limit: 300, windowMs: RATE_LIMIT_WINDOW_MS }),
  async (req, res, next) => {
    const expectedToken = process.env.ASAAS_WEBHOOK_TOKEN;
    if (!expectedToken) return res.status(503).json({ error: 'Webhook de assinatura não configurado.' });
    if (!verifyWebhookToken(req.get('asaas-access-token'), expectedToken)) {
      return res.status(401).json({ error: 'Token do webhook inválido.' });
    }
    const eventId = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    const event = typeof req.body?.event === 'string' ? req.body.event.trim() : '';
    if (!eventId || eventId.length > 200 || !event || event.length > 100) {
      return res.status(400).json({ error: 'Evento do Asaas inválido.' });
    }
    let claimed = false;
    try {
      try {
        await BillingEvent.create({ eventId, event });
        claimed = true;
      } catch (err) {
        if (err?.code === 11000) return res.json({ ok: true, duplicate: true });
        throw err;
      }
      const update = mapWebhookToSubscriptionUpdate(req.body);
      const reference = req.body.payment?.externalReference
        || req.body.subscription?.externalReference
        || req.body.checkout?.externalReference
        || '';
      const referenceUserId = String(reference).match(/^calc:([a-f0-9]{24}):/)?.[1];
      let user = null;
      if (referenceUserId) user = await User.findOne({ _id: referenceUserId });
      if (!user && update.asaasSubscriptionId) {
        user = await User.findOne({ 'subscription.asaasSubscriptionId': update.asaasSubscriptionId });
      }
      if (!user && update.asaasCheckoutId) {
        user = await User.findOne({ 'subscription.asaasCheckoutId': update.asaasCheckoutId });
      }
      if (!user && update.asaasCustomerId) {
        user = await User.findOne({ 'subscription.asaasCustomerId': update.asaasCustomerId });
      }
      if (!user) {
        await BillingEvent.findOneAndUpdate({ eventId }, { $set: { processedAt: new Date() } });
        return res.json({ ok: true, ignored: true });
      }
      const current = user.subscription || {};
      let status = update.status || current.status || 'none';
      if (status === 'pending' && ['active', 'past_due'].includes(current.status)) status = current.status;
      if (status === 'checkout_canceled' && current.status !== 'checkout_pending') status = current.status;
      user.subscription = {
        ...current,
        status,
        planId: update.planId || current.planId || null,
        cycle: update.cycle || current.cycle || null,
        asaasCustomerId: update.asaasCustomerId || current.asaasCustomerId || null,
        asaasSubscriptionId: update.asaasSubscriptionId || current.asaasSubscriptionId || null,
        asaasCheckoutId: update.asaasCheckoutId || current.asaasCheckoutId || null,
        currentPeriodStart: update.currentPeriodStart || current.currentPeriodStart || null,
        currentPeriodEnd: update.currentPeriodEnd || current.currentPeriodEnd || null,
        nextDueDate: update.nextDueDate || current.nextDueDate || null,
        lastPaymentId: update.lastPaymentId || current.lastPaymentId || null,
        lastEvent: event,
        canceledAt: status === 'canceled' ? (current.canceledAt || new Date()) : current.canceledAt || null,
        updatedAt: new Date(),
      };
      await user.save();
      await BillingEvent.findOneAndUpdate({ eventId }, { $set: { processedAt: new Date() } });
      return res.json({ ok: true });
    } catch (err) {
      if (claimed) {
        try { await BillingEvent.deleteOne({ eventId }); } catch { /* mantém erro original */ }
      }
      return next(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Administração — gerenciamento de contas e consulta global, validada pelo papel persistido
// ---------------------------------------------------------------------------
app.get('/api/admin/overview', requireAdmin, async (req, res, next) => {
  try {
    const demoUserIds = await User.distinct('_id', { isDemo: true });
    const [registeredUsers, demoSessions, obras, budgets, demoBudgets] = await Promise.all([
      User.countDocuments({ isDemo: { $ne: true } }),
      User.countDocuments({ isDemo: true }),
      Obra.countDocuments(),
      Budget.countDocuments(),
      Budget.countDocuments({ userId: { $in: demoUserIds } }),
    ]);
    return res.json({
      registeredUsers,
      demoSessions,
      obras,
      budgets,
      registeredBudgets: budgets - demoBudgets,
      demoBudgets,
    });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const pagination = parseAdminPagination(req, res);
    if (!pagination) return;
    const [users, total] = await Promise.all([
      User.find()
        .select('name email whatsapp isDemo role isActive createdAt')
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      User.countDocuments(),
    ]);
    return res.json({ users: users.map(adminUserRecord), ...adminPagination(total, pagination) });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const account = validateManagedAccount(req.body);
    if (account.error) return res.status(400).json({ error: account.error });
    const passwordError = validatePassword(req.body?.password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    const user = await User.create({
      ...account.value,
      passwordHash: await hashPassword(req.body.password),
      role: 'user',
      isDemo: false,
      isActive: true,
    });
    return res.status(201).json({ user: adminUserRecord(user) });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    return next(err);
  }
});

app.put('/api/admin/users/:id', requireAdmin, async (req, res, next) => {
  try {
    const account = validateManagedAccount(req.body);
    if (account.error) return res.status(400).json({ error: account.error });
    const user = await findManagedUser(req, res);
    if (!user) return;
    user.name = account.value.name;
    user.email = account.value.email;
    user.whatsapp = account.value.whatsapp;
    await user.save();
    return res.json({ user: adminUserRecord(user) });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    return next(err);
  }
});

app.put('/api/admin/users/:id/password', requireAdmin, async (req, res, next) => {
  try {
    const passwordError = validatePassword(req.body?.password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    const user = await findManagedUser(req, res);
    if (!user) return;
    user.passwordHash = await hashPassword(req.body.password);
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    await user.save();
    return res.json({ user: adminUserRecord(user) });
  } catch (err) {
    return next(err);
  }
});

app.patch('/api/admin/users/:id/status', requireAdmin, async (req, res, next) => {
  try {
    const { isActive } = req.body || {};
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'Informe o estado de acesso como verdadeiro ou falso.' });
    }
    const user = await findManagedUser(req, res);
    if (!user) return;
    if ((user.isActive !== false) !== isActive) {
      user.isActive = isActive;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await user.save();
    }
    return res.json({ user: adminUserRecord(user) });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/admin/users/:id', requireAdmin, async (req, res, next) => {
  try {
    const user = await findManagedUser(req, res);
    if (!user) return;
    if (user.isActive !== false) {
      user.isActive = false;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await user.save();
    }
    return res.json({ user: adminUserRecord(user) });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/admin/obras', requireAdmin, async (req, res, next) => {
  try {
    const pagination = parseAdminPagination(req, res);
    if (!pagination) return;
    const [obras, total] = await Promise.all([
      Obra.find()
        .populate('userId', 'name email isDemo')
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      Obra.countDocuments(),
    ]);
    return res.json({ obras, ...adminPagination(total, pagination) });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/admin/budgets', requireAdmin, async (req, res, next) => {
  try {
    const pagination = parseAdminPagination(req, res);
    if (!pagination) return;
    const [budgets, total] = await Promise.all([
      Budget.find()
        .select('-idempotencyKey')
        .populate('userId', 'name email isDemo')
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      Budget.countDocuments(),
    ]);
    return res.json({ budgets, ...adminPagination(total, pagination) });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/admin/budgets/:id', requireAdmin, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const budget = await Budget.findById(req.params.id)
      .select('-idempotencyKey')
      .populate('userId', 'name email isDemo')
      .lean();
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const items = await BudgetItem.find({ budgetId: budget._id }).sort({ createdAt: 1 }).lean();
    const itemsTotal = items.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
    const laborTotal = budget.laborType === 'por_m2'
      ? (Number(budget.laborValue) || 0) * (Number(budget.areaM2) || 0)
      : Number(budget.laborValue) || 0;
    return res.json({ budget, items, itemsTotal, laborTotal, total: itemsTotal + laborTotal });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// Obras — CRUD com escopo por userId
// ---------------------------------------------------------------------------
app.get('/api/obras', auth, async (req, res, next) => {
  try {
    const obras = await Obra.find({ userId: req.userId }).sort({ createdAt: -1 });
    return res.json({ obras });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/obras', requireOperationalUser, async (req, res, next) => {
  try {
    const { name, clientName, clientAddress, clientPhone, proName, proPhone, address, notes, status } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Informe o nome da obra.' });
    const obra = await Obra.create({
      userId: req.userId,
      name,
      clientName,
      clientAddress,
      clientPhone: clientPhone ? normalizeWhatsapp(clientPhone) : clientPhone,
      proName,
      proPhone: proPhone ? normalizeWhatsapp(proPhone) : proPhone,
      address,
      notes,
      status,
    });
    return res.status(201).json({ obra });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/obras/:id', auth, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Obra não encontrada.' });
    const obra = await Obra.findOne({ _id: req.params.id, userId: req.userId });
    if (!obra) return res.status(404).json({ error: 'Obra não encontrada.' });
    return res.json({ obra });
  } catch (err) {
    return next(err);
  }
});

app.put('/api/obras/:id', requireOperationalUser, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Obra não encontrada.' });
    const update = { ...req.body };
    delete update.userId;
    delete update._id;
    if (update.clientPhone) update.clientPhone = normalizeWhatsapp(update.clientPhone);
    if (update.proPhone) update.proPhone = normalizeWhatsapp(update.proPhone);
    const obra = await Obra.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId },
      update,
      { new: true, runValidators: true }
    );
    if (!obra) return res.status(404).json({ error: 'Obra não encontrada.' });
    return res.json({ obra });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/obras/:id', requireOperationalUser, async (req, res, next) => {
  let session;
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Obra não encontrada.' });
    session = await mongoose.startSession();
    let obra;
    await session.withTransaction(async () => {
      obra = await Obra.findOneAndDelete({ _id: req.params.id, userId: req.userId }, { session });
      if (!obra) return;
      await Budget.updateMany(
        { obraId: obra._id, userId: req.userId },
        { $set: { obraId: null } },
        { session },
      );
    });
    if (!obra) return res.status(404).json({ error: 'Obra não encontrada.' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
});

// ---------------------------------------------------------------------------
// Orçamentos — CRUD com escopo por userId
// ---------------------------------------------------------------------------
app.get('/api/budgets', auth, async (req, res, next) => {
  try {
    const filter = { userId: req.userId };
    if (req.query.obraId) filter.obraId = req.query.obraId;
    if (req.query.kind) filter.kind = req.query.kind;
    if (req.query.status) filter.status = req.query.status;
    const budgets = await Budget.find(filter).sort({ createdAt: -1 });
    // No modo Demonstração, informa o uso do limite (15 orçamentos) para o
    // front-end mostrar o contador "X de 15".
    const user = await User.findById(req.userId);
    const demoLimit = user && user.isDemo
      ? { isDemo: true, limit: DEMO_BUDGET_LIMIT, used: budgets.length, remaining: Math.max(0, DEMO_BUDGET_LIMIT - budgets.length) }
      : null;
    return res.json({ budgets, demoLimit });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/budgets', requireOperationalUser, async (req, res, next) => {
  let session;
  try {
    const body = req.body || {};
    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
    if (idempotencyKey && (idempotencyKey.length < 8 || idempotencyKey.length > 128)) {
      return res.status(400).json({ error: 'idempotencyKey deve ter entre 8 e 128 caracteres.' });
    }
    if (!body.kind) return res.status(400).json({ error: 'Informe kind (avulso, parte ou empreita).' });
    if (body.items !== undefined && !Array.isArray(body.items)) {
      return res.status(400).json({ error: 'items deve ser uma lista.' });
    }
    const items = body.items || [];
    if (items.length > 200) return res.status(400).json({ error: 'O orçamento aceita no máximo 200 itens.' });
    const normalizedItems = [];
    for (const [index, item] of items.entries()) {
      const label = String(item?.label || '').trim();
      const qty = Number(item?.qty ?? 1);
      const unitPrice = Number(item?.unitPrice ?? 0);
      const total = qty * unitPrice;
      if (!label) return res.status(400).json({ error: `Informe a descrição do item ${index + 1}.` });
      if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(total)) {
        return res.status(400).json({ error: `Quantidade ou preço inválido no item ${index + 1}.` });
      }
      normalizedItems.push({
        category: item.category,
        label,
        qty,
        unit: item.unit,
        unitPrice,
        total,
      });
    }
    for (const key of ['laborValue', 'areaM2', 'deadlineDays']) {
      if (body[key] !== undefined && body[key] !== null && body[key] !== '') {
        const value = Number(body[key]);
        if (!Number.isFinite(value) || value < 0) return res.status(400).json({ error: `${key} deve ser um número finito e não negativo.` });
      }
    }
    if (body.obraId) {
      if (!isValidId(body.obraId)) return res.status(400).json({ error: 'obraId inválido.' });
      const obra = await Obra.findOne({ _id: body.obraId, userId: req.userId });
      if (!obra) return res.status(404).json({ error: 'Obra não encontrada.' });
    }
    if (idempotencyKey) {
      const existing = await Budget.findOne({ userId: req.userId, idempotencyKey });
      if (existing) return res.json({ budget: existing });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(401).json({ error: 'Conta não encontrada.' });
    let budget;
    let demoLimitError;
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      if (user.isDemo) {
        const used = await Budget.countDocuments({ userId: req.userId }).session(session);
        if (used >= DEMO_BUDGET_LIMIT) {
          demoLimitError = {
            error: `Limite do modo Demonstração atingido: você já criou ${DEMO_BUDGET_LIMIT} orçamentos. Crie uma conta ou entre com e-mail e senha para criar orçamentos ilimitados.`,
            demoLimit: { isDemo: true, limit: DEMO_BUDGET_LIMIT, used, remaining: 0 },
          };
          return;
        }
      }
      [budget] = await Budget.create([{
        userId: req.userId,
        idempotencyKey: idempotencyKey || undefined,
        obraId: body.obraId || null,
        kind: body.kind,
        etapa: body.etapa,
        clientName: body.clientName,
        clientPhone: body.clientPhone ? normalizeWhatsapp(body.clientPhone) : body.clientPhone,
        proName: body.proName,
        proPhone: body.proPhone ? normalizeWhatsapp(body.proPhone) : body.proPhone,
        title: body.title,
        laborType: body.laborType ?? null,
        laborValue: body.laborValue ?? 0,
        areaM2: body.areaM2 ?? null,
        deadlineDays: body.deadlineDays ?? null,
        deliveryDate: body.deliveryDate || null,
        notes: body.notes,
        status: body.status || 'rascunho',
      }], { session });
      if (normalizedItems.length) {
        await BudgetItem.insertMany(normalizedItems.map((item) => ({ ...item, budgetId: budget._id })), { session });
      }
    });
    if (demoLimitError) return res.status(403).json(demoLimitError);
    return res.status(201).json({ budget });
  } catch (err) {
    if (err && err.code === 11000 && req.body?.idempotencyKey) {
      const existing = await Budget.findOne({ userId: req.userId, idempotencyKey: req.body.idempotencyKey });
      if (existing) return res.json({ budget: existing });
    }
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
});

app.get('/api/budgets/:id', auth, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const budget = await Budget.findOne({ _id: req.params.id, userId: req.userId });
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const items = await BudgetItem.find({ budgetId: budget._id }).sort({ createdAt: 1 });
    const itemsTotal = items.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
    const laborTotal =
      budget.laborType === 'por_m2'
        ? (Number(budget.laborValue) || 0) * (Number(budget.areaM2) || 0)
        : Number(budget.laborValue) || 0;
    const total = itemsTotal + laborTotal;
    return res.json({ budget, items, total, itemsTotal, laborTotal });
  } catch (err) {
    return next(err);
  }
});

app.put('/api/budgets/:id', requireOperationalUser, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const update = { ...req.body };
    delete update.userId;
    delete update._id;
    if (update.clientPhone) update.clientPhone = normalizeWhatsapp(update.clientPhone);
    if (update.proPhone) update.proPhone = normalizeWhatsapp(update.proPhone);
    if (update.obraId) {
      if (!isValidId(update.obraId)) return res.status(400).json({ error: 'obraId inválido.' });
      const obra = await Obra.findOne({ _id: update.obraId, userId: req.userId });
      if (!obra) return res.status(404).json({ error: 'Obra não encontrada.' });
    }
    const budget = await Budget.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId },
      update,
      { new: true, runValidators: true }
    );
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    return res.json({ budget });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/budgets/:id', requireOperationalUser, async (req, res, next) => {
  let session;
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    session = await mongoose.startSession();
    let budget;
    await session.withTransaction(async () => {
      budget = await Budget.findOneAndDelete({ _id: req.params.id, userId: req.userId }, { session });
      if (budget) await BudgetItem.deleteMany({ budgetId: budget._id }, { session });
    });
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
});

// Itens do orçamento
app.post('/api/budgets/:id/items', requireOperationalUser, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const budget = await Budget.findOne({ _id: req.params.id, userId: req.userId });
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const { category, label, qty, unit, unitPrice } = req.body || {};
    if (!label) return res.status(400).json({ error: 'Informe o label do item.' });
    const qtyNum = Number(qty ?? 1);
    const unitPriceNum = Number(unitPrice ?? 0);
    const total = qtyNum * unitPriceNum;
    if (!Number.isFinite(qtyNum) || qtyNum < 0 || !Number.isFinite(unitPriceNum) || unitPriceNum < 0 || !Number.isFinite(total)) {
      return res.status(400).json({ error: 'Quantidade ou preço inválido.' });
    }
    const item = await BudgetItem.create({
      budgetId: budget._id,
      category,
      label: String(label).trim(),
      qty: qtyNum,
      unit,
      unitPrice: unitPriceNum,
      total,
    });
    return res.status(201).json({ item });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/budgets/:id/items/:itemId', requireOperationalUser, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id) || !isValidId(req.params.itemId)) {
      return res.status(404).json({ error: 'Item não encontrado.' });
    }
    const budget = await Budget.findOne({ _id: req.params.id, userId: req.userId });
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const item = await BudgetItem.findOneAndDelete({ _id: req.params.itemId, budgetId: budget._id });
    if (!item) return res.status(404).json({ error: 'Item não encontrado.' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 404 e erros
// ---------------------------------------------------------------------------
app.use((req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (err && err.name === 'ValidationError') {
    return res.status(400).json({ error: err.message });
  }
  return res.status(500).json({ error: 'Erro interno do servidor.' });
});

// ---------------------------------------------------------------------------
// Conexão e boot
// ---------------------------------------------------------------------------
async function start() {
  if (!MONGODB_URI) throw new Error('MONGODB_URI não configurado. Defina essa variável no ambiente do servidor.');
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET deve conter pelo menos 32 caracteres.');
  if (process.env.NODE_ENV === 'production' && !CONFIGURED_CLIENT_URLS.length) {
    throw new Error('CLIENT_URL deve conter ao menos a origem HTTPS do front-end em produção.');
  }
  for (const origin of CLIENT_URLS) {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error(`CLIENT_URL contém uma origem inválida: ${origin}.`);
    }
    if (
      !['http:', 'https:'].includes(parsedOrigin.protocol) ||
      parsedOrigin.origin !== origin ||
      (process.env.NODE_ENV === 'production' && parsedOrigin.protocol !== 'https:')
    ) {
      throw new Error(`CLIENT_URL deve conter somente origens${process.env.NODE_ENV === 'production' ? ' HTTPS' : ''}, sem caminhos: ${origin}.`);
    }
  }
  const asaasConfigured = Boolean(process.env.ASAAS_API_KEY || process.env.ASAAS_WEBHOOK_TOKEN || process.env.ASAAS_ENV);
  if (asaasConfigured) {
    if (!process.env.ASAAS_API_KEY || !process.env.ASAAS_WEBHOOK_TOKEN) {
      throw new Error('ASAAS_API_KEY e ASAAS_WEBHOOK_TOKEN devem ser configurados juntos.');
    }
    if (process.env.ASAAS_WEBHOOK_TOKEN.length < 16) {
      throw new Error('ASAAS_WEBHOOK_TOKEN deve conter pelo menos 16 caracteres.');
    }
    createAsaasClient({ apiKey: process.env.ASAAS_API_KEY, environment: process.env.ASAAS_ENV || 'production' });
  }
  const emailConfiguration = mailer.getEmailConfiguration();
  if (emailConfiguration.error) throw new Error(emailConfiguration.error);
  if (Boolean(ADMIN_EMAIL) !== Boolean(ADMIN_PASSWORD)) {
    throw new Error('ADMIN_EMAIL e ADMIN_PASSWORD devem ser configurados juntos.');
  }
  if (ADMIN_EMAIL && !ADMIN_EMAIL.includes('@')) throw new Error('ADMIN_EMAIL deve ser um e-mail válido.');
  if (ADMIN_PASSWORD) {
    const passwordError = validatePassword(ADMIN_PASSWORD);
    if (passwordError) throw new Error(`ADMIN_PASSWORD inválida: ${passwordError}`);
  }
  await mongoose.connect(MONGODB_URI, { dbName: MONGODB_DATABASE });
  await RateLimitBucket.createIndexes();
  await BillingEvent.createIndexes();
  await User.createIndexes();
  console.log(`[server] MongoDB conectado ao banco ${MONGODB_DATABASE}.`);
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    let admin = await User.findOne({ email: ADMIN_EMAIL });
    if (admin?.isDemo) throw new Error('ADMIN_EMAIL não pode pertencer a uma conta de demonstração.');
    if (admin) {
      admin.role = 'admin';
      admin.passwordHash = await hashPassword(ADMIN_PASSWORD);
      admin.tokenVersion = (admin.tokenVersion || 0) + 1;
      admin.isActive = true;
      await admin.save();
    } else {
      admin = await User.create({
        name: 'Administrador',
        email: ADMIN_EMAIL,
        passwordHash: await hashPassword(ADMIN_PASSWORD),
        role: 'admin',
      });
    }
    console.log('[server] Conta administrativa configurada.');
  }
  app.listen(PORT, () => console.log(`[server] Ouvindo na porta ${PORT}.`));
}

if (require.main === module) {
  start().catch((err) => {
    console.error('[server] Falha ao iniciar:', err);
    process.exit(1);
  });
}

module.exports = { app, User, Obra, RateLimitBucket, BillingEvent, signToken, hashPassword, verifyPassword, setBillingClient };
