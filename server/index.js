require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const { OAuth2Client } = require('google-auth-library');
const { randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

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

const CLIENT_URLS = String(process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

// ---------------------------------------------------------------------------
// Modo Demonstração
// ---------------------------------------------------------------------------
// Cada sessão de demonstração usa uma conta isolada e tem limite de 15 orçamentos.
const DEMO_BUDGET_LIMIT = 15;
const DEMO_NAME = 'Demonstração';
const DEMO_WHATSAPP = '00000000000';

app.use(cors({ origin: CLIENT_URLS, credentials: true }));
app.use(express.json());

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const normalizeWhatsapp = (whatsapp) => String(whatsapp || '').replace(/\D/g, '');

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

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  whatsapp: user.whatsapp,
  isDemo: !!user.isDemo,
  isAdmin: !user.isDemo && user.role === 'admin',
  needsPassword: !user.passwordHash && !user.googleId && !user.isDemo,
  demoBudgetLimit: user.isDemo ? DEMO_BUDGET_LIMIT : null,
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

// ---------------------------------------------------------------------------
// Middleware de autenticação
// ---------------------------------------------------------------------------
function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Token não informado.' });
  let payload;
  try {
    payload = jwt.verify(token, SESSION_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
  if (!payload.userId || !mongoose.isValidObjectId(payload.userId)) {
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
  User.findById(payload.userId)
    .select('isActive tokenVersion')
    .then((user) => {
      if (!user || user.isActive === false) {
        return res.status(401).json({ error: 'Conta desativada ou não encontrada.' });
      }
      if ((payload.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
        return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.' });
      }
      req.userId = String(user._id);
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

// ---------------------------------------------------------------------------
// Saúde
// ---------------------------------------------------------------------------
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
app.post('/api/auth/register', async (req, res, next) => {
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
    return res.status(201).json({ token: signToken(user._id, user.tokenVersion), user: publicUser(user) });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    return next(err);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || typeof password !== 'string' || !password) return res.status(400).json({ error: 'Informe e-mail e senha.' });
    const user = await User.findOne({ email: cleanEmail });
    if (!user || user.isActive === false || !user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    }
    return res.json({ token: signToken(user._id, user.tokenVersion), user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/google', async (req, res, next) => {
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
    return res.status(created ? 201 : 200).json({ token: signToken(user._id, user.tokenVersion), user: publicUser(user) });
  } catch (err) {
    if (err && err.code === 11000) {
      try {
        const user = await User.findOne({ email: normalizeEmail(payload.email) });
        if (user?.googleId === payload.sub && user.isActive !== false) {
          return res.json({ token: signToken(user._id, user.tokenVersion), user: publicUser(user) });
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
app.post('/api/auth/demo', async (req, res, next) => {
  try {
    const demoUser = await User.create({
      name: DEMO_NAME,
      email: `demo+${randomUUID()}@calculadora-de-obra.local`,
      whatsapp: DEMO_WHATSAPP,
      isDemo: true,
    });
    return res.json({ token: signToken(demoUser._id, demoUser.tokenVersion), user: publicUser(demoUser) });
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
    await user.save();
    return res.json({
      token: signToken(user._id, user.tokenVersion),
      user: publicUser(user),
    });
  } catch (err) {
    return next(err);
  }
});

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
  if (Boolean(ADMIN_EMAIL) !== Boolean(ADMIN_PASSWORD)) {
    throw new Error('ADMIN_EMAIL e ADMIN_PASSWORD devem ser configurados juntos.');
  }
  if (ADMIN_EMAIL && !ADMIN_EMAIL.includes('@')) throw new Error('ADMIN_EMAIL deve ser um e-mail válido.');
  if (ADMIN_PASSWORD) {
    const passwordError = validatePassword(ADMIN_PASSWORD);
    if (passwordError) throw new Error(`ADMIN_PASSWORD inválida: ${passwordError}`);
  }
  await mongoose.connect(MONGODB_URI, { dbName: MONGODB_DATABASE });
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

module.exports = { app, User, Obra, signToken, hashPassword, verifyPassword };
