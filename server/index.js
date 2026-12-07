require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DATABASE = 'CalculoObras';
const SESSION_SECRET = process.env.SESSION_SECRET;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';

if (!MONGODB_URI) console.warn('[server] MONGODB_URI não definido no .env');
if (!SESSION_SECRET) console.warn('[server] SESSION_SECRET não definido no .env');

const CLIENT_URLS = String(process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

// ---------------------------------------------------------------------------
// Modo Demonstração
// ---------------------------------------------------------------------------
// Modo Demonstração = conta de demonstração (sem cadastro próprio). Quem entra
// sem login usa a conta demo, compartilhada, e só pode criar 15 orçamentos.
// Usuários com conta própria (login por e-mail + WhatsApp) não têm limite.
const DEMO_BUDGET_LIMIT = 15;
const DEMO_EMAIL = 'demo@calculadora-de-obra.local';
const DEMO_NAME = 'Demonstração';
const DEMO_WHATSAPP = '00000000000';

app.use(cors({ origin: CLIENT_URLS, credentials: true }));
app.use(express.json());

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const normalizeWhatsapp = (whatsapp) => String(whatsapp || '').replace(/\D/g, '');

const signToken = (userId) =>
  jwt.sign({ userId: String(userId) }, SESSION_SECRET, { expiresIn: '30d' });

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  whatsapp: user.whatsapp,
  isDemo: !!user.isDemo,
  demoBudgetLimit: user.isDemo ? DEMO_BUDGET_LIMIT : null,
});

// ---------------------------------------------------------------------------
// Modelos
// ---------------------------------------------------------------------------
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    whatsapp: { type: String, required: true, trim: true }, // só dígitos
    // Conta de demonstração: limite de 15 orçamentos (DEMO_BUDGET_LIMIT).
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
const User = mongoose.model('User', userSchema);

const obraSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    clientName: { type: String, trim: true },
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
const Budget = mongoose.model('Budget', budgetSchema);

const budgetItemSchema = new mongoose.Schema(
  {
    budgetId: { type: mongoose.Schema.Types.ObjectId, ref: 'Budget', required: true, index: true },
    category: { type: String, trim: true },
    label: { type: String, required: true, trim: true },
    qty: { type: Number, required: true, default: 1 },
    unit: { type: String, trim: true },
    unitPrice: { type: Number, required: true, default: 0 },
    total: { type: Number, required: true, default: 0 },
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
  try {
    const payload = jwt.verify(token, SESSION_SECRET);
    req.userId = payload.userId;
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
}

function isValidId(id) {
  return mongoose.isValidObjectId(id);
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
    const { name, email, whatsapp } = req.body || {};
    const cleanEmail = normalizeEmail(email);
    const cleanWhatsapp = normalizeWhatsapp(whatsapp);
    if (!name || !cleanEmail || !cleanWhatsapp) {
      return res.status(400).json({ error: 'Informe name, email e whatsapp.' });
    }
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    const user = await User.create({ name: String(name).trim(), email: cleanEmail, whatsapp: cleanWhatsapp });
    return res.status(201).json({ token: signToken(user._id), user: publicUser(user) });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    return next(err);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { email, whatsapp } = req.body || {};
    const cleanEmail = normalizeEmail(email);
    const cleanWhatsapp = normalizeWhatsapp(whatsapp);
    if (!cleanEmail || !cleanWhatsapp) {
      return res.status(400).json({ error: 'Informe email e whatsapp.' });
    }
    const user = await User.findOne({ email: cleanEmail });
    if (!user || user.whatsapp !== cleanWhatsapp) {
      return res.status(401).json({ error: 'E-mail ou WhatsApp incorretos.' });
    }
    return res.json({ token: signToken(user._id), user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

// Modo Demonstração: entra sem cadastro, numa conta de demonstração
// compartilhada, limitada a 15 orçamentos. Não exige senha, e-mail ou
// WhatsApp próprios — basta tocar em "Entrar no modo Demonstração".
app.post('/api/auth/demo', async (req, res, next) => {
  try {
    let demoUser = await User.findOne({ email: DEMO_EMAIL });
    if (!demoUser) {
      demoUser = await User.create({
        name: DEMO_NAME,
        email: DEMO_EMAIL,
        whatsapp: DEMO_WHATSAPP,
        isDemo: true,
      });
    } else if (!demoUser.isDemo) {
      demoUser.isDemo = true;
      await demoUser.save();
    }
    return res.json({ token: signToken(demoUser._id), user: publicUser(demoUser) });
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

app.post('/api/obras', auth, async (req, res, next) => {
  try {
    const { name, clientName, clientPhone, proName, proPhone, address, notes, status } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Informe o nome da obra.' });
    const obra = await Obra.create({
      userId: req.userId,
      name,
      clientName,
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

app.put('/api/obras/:id', auth, async (req, res, next) => {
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

app.delete('/api/obras/:id', auth, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Obra não encontrada.' });
    const obra = await Obra.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!obra) return res.status(404).json({ error: 'Obra não encontrada.' });
    // Orçamentos da obra viram avulsos (obraId = null), não são apagados.
    await Budget.updateMany({ obraId: obra._id, userId: req.userId }, { $set: { obraId: null, kind: 'avulso' } });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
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

app.post('/api/budgets', auth, async (req, res, next) => {
  try {
    // Limite do modo Demonstração: no máximo 15 orçamentos. Atingido o
    // limite, o 16º orçamento é recusado — o usuário precisa criar uma
    // conta (ou entrar) para orçamentos ilimitados.
    const user = await User.findById(req.userId);
    if (user && user.isDemo) {
      const used = await Budget.countDocuments({ userId: req.userId });
      if (used >= DEMO_BUDGET_LIMIT) {
        return res.status(403).json({
          error: `Limite do modo Demonstração atingido: você já criou ${DEMO_BUDGET_LIMIT} orçamentos. Crie uma conta ou entre com e-mail e WhatsApp para criar orçamentos ilimitados.`,
          demoLimit: { isDemo: true, limit: DEMO_BUDGET_LIMIT, used, remaining: 0 },
        });
      }
    }
    const body = req.body || {};
    if (!body.kind) return res.status(400).json({ error: 'Informe kind (avulso, parte ou empreita).' });
    if (body.obraId) {
      if (!isValidId(body.obraId)) return res.status(400).json({ error: 'obraId inválido.' });
      const obra = await Obra.findOne({ _id: body.obraId, userId: req.userId });
      if (!obra) return res.status(404).json({ error: 'Obra não encontrada.' });
    }
    const budget = await Budget.create({
      userId: req.userId,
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
    });
    return res.status(201).json({ budget });
  } catch (err) {
    return next(err);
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

app.put('/api/budgets/:id', auth, async (req, res, next) => {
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

app.delete('/api/budgets/:id', auth, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const budget = await Budget.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    await BudgetItem.deleteMany({ budgetId: budget._id });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Itens do orçamento
app.post('/api/budgets/:id/items', auth, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const budget = await Budget.findOne({ _id: req.params.id, userId: req.userId });
    if (!budget) return res.status(404).json({ error: 'Orçamento não encontrado.' });
    const { category, label, qty, unit, unitPrice, total } = req.body || {};
    if (!label) return res.status(400).json({ error: 'Informe o label do item.' });
    const qtyNum = Number(qty ?? 1);
    const unitPriceNum = Number(unitPrice ?? 0);
    const item = await BudgetItem.create({
      budgetId: budget._id,
      category,
      label,
      qty: qtyNum,
      unit,
      unitPrice: unitPriceNum,
      total: total != null ? Number(total) : qtyNum * unitPriceNum,
    });
    return res.status(201).json({ item });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/budgets/:id/items/:itemId', auth, async (req, res, next) => {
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
  if (MONGODB_URI) {
    await mongoose.connect(MONGODB_URI, { dbName: MONGODB_DATABASE });
    console.log(`[server] MongoDB conectado ao banco ${MONGODB_DATABASE}.`);
  } else {
    console.warn('[server] Sem MONGODB_URI — subindo sem banco (rotas de dados vão falhar).');
  }
  app.listen(PORT, () => console.log(`[server] Ouvindo na porta ${PORT}.`));
}

start().catch((err) => {
  console.error('[server] Falha ao iniciar:', err);
  process.exit(1);
});
