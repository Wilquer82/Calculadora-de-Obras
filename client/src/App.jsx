import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  BrickWall,
  Calculator,
  ClipboardList,
  Columns3,
  Construction,
  Cuboid,
  Droplets,
  Fence,
  Footprints,
  Grid2X2,
  HardHat,
  House,
  LandPlot,
  Layers,
  LayoutGrid,
  Mountain,
  Paintbrush,
  PaintBucket,
  PaintRoller,
  PanelTop,
  PanelsTopLeft,
  Ruler,
  ShieldCheck,
  TreePine,
  Toilet,
  Users,
  WalletCards,
  Wrench,
  Zap,
} from 'lucide-react';
import { CALCULATORS, CALCULATOR_GROUPS, formatBR, parseNumber, clampLoss } from './calculations.js';
import {
  createBudget,
  createAdminUser,
  createObra,
  deleteAdminUser,
  deleteBudget,
  demo,
  getBudget,
  getAdminBudget,
  getAdminOverview,
  listAdminRecords,
  listBudgets,
  listObras,
  login,
  loginWithGoogle,
  logout,
  me,
  register,
  requestPasswordReset,
  cancelSubscription,
  confirmPasswordReset,
  createBillingCheckout,
  getSubscription,
  listBillingPlans,
  resetAdminUserPassword,
  setPassword,
  updateAdminUser,
  updateAdminUserStatus,
  updateBudget,
} from './api.js';

const DEMO_BUDGET_LIMIT = 15;
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';

const AVISO_ESTRUTURAL =
  'Estimativa de quantitativo, não dimensionamento estrutural.';

function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function waLink(phone, text) {
  const digits = onlyDigits(phone);
  const ddi = digits && !digits.startsWith('55') ? `55${digits}` : digits;
  return `https://wa.me/${ddi}?text=${encodeURIComponent(text)}`;
}

function brl(value) {
  return `R$ ${formatBR(Number(value) || 0)}`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Data indisponível' : date.toLocaleDateString('pt-BR');
}

function normalizeSearchText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const EMPTY_DRAFT = {
  kind: 'avulso',
  etapa: '',
  title: '',
  obraId: '',
  clientName: '',
  clientPhone: '',
  proName: '',
  proPhone: '',
  laborType: 'por_m2',
  laborValue: '',
  areaM2: '',
  deadlineDays: '',
  deliveryDate: '',
  notes: '',
  items: [],
};

function hasDraftContent(draft) {
  if (draft.kind !== EMPTY_DRAFT.kind || draft.laborType !== EMPTY_DRAFT.laborType || draft.items.length > 0) {
    return true;
  }
  return [
    'etapa',
    'title',
    'obraId',
    'clientName',
    'clientPhone',
    'proName',
    'proPhone',
    'laborValue',
    'areaM2',
    'deadlineDays',
    'deliveryDate',
    'notes',
  ].some((key) => String(draft[key] ?? '').trim() !== '');
}

function defaultValues(calc) {
  const out = {};
  for (const input of calc.inputs) out[input.key] = input.def ?? '';
  return out;
}

const CALCULATOR_DESCRIPTIONS = {
  parede: 'Tijolos e blocos',
  concreto: 'Concreto e traços',
  reboco: 'Argamassa de revestimento',
  chapisco: 'Base do reboco, traço 1:3',
  contrapiso: 'Argamassa de regularização',
  piso: 'Cerâmica e porcelanato',
  azulejo: 'Revestimentos de parede',
  ferragem: 'Aço por comprimento e bitola',
  colunas: 'Concreto e aço para pilares',
  fundacao: 'Sapata, radier e baldrame',
  vigas: 'Concreto e aço para vigas',
  laje: 'Concreto e aço para lajes',
  escada: 'Degraus, patamares e concreto',
  telhado: 'Telhas e estrutura de cobertura',
  pintura: 'Tinta, selador e demãos',
  gesso: 'Forro, drywall e PVC',
  impermeabilizacao: 'Manta e proteção de áreas',
  caixa: 'Consumo e volume de reserva',
  eletrica: 'Pontos e materiais elétricos',
  hidraulica: 'Tubos e conexões',
  madeira: 'Madeira para escoramento',
  terraplanagem: 'Volume de corte e aterro',
  'mao-de-obra': 'Estimativa de mão de obra',
  arrimo: 'Materiais para muro de arrimo',
  fossa: 'Volume e dimensões da fossa',
};

const GROUP_DESCRIPTIONS = {
  'Estrutura e fundação': 'Fundação, colunas, vigas, laje, concreto e aço',
  'Alvenaria e revestimento': 'Parede, reboco, piso e acabamento',
  'Cobertura e circulação': 'Telhado, escada, pintura e impermeabilização',
  'Instalações e serviços': 'Água, elétrica, madeira, terra e mão de obra',
};

const CALCULATOR_ICONS = {
  parede: BrickWall,
  concreto: Cuboid,
  reboco: PaintRoller,
  contrapiso: Layers,
  ferragem: Ruler,
  colunas: Columns3,
  fundacao: LandPlot,
  vigas: Construction,
  laje: PanelsTopLeft,
  escada: Footprints,
  piso: Grid2X2,
  chapisco: Paintbrush,
  pintura: PaintBucket,
  telhado: House,
  gesso: PanelTop,
  azulejo: LayoutGrid,
  impermeabilizacao: ShieldCheck,
  fossa: Toilet,
  eletrica: Zap,
  hidraulica: Droplets,
  madeira: TreePine,
  terraplanagem: Mountain,
  'mao-de-obra': HardHat,
  arrimo: Fence,
};

const GROUP_ICONS = {
  'Estrutura e fundação': Construction,
  'Alvenaria e revestimento': BrickWall,
  'Cobertura e circulação': House,
  'Instalações e serviços': Wrench,
};

function CalculatorIcon({ id }) {
  const Icon = CALCULATOR_ICONS[id] || Calculator;
  return <Icon className="icon" strokeWidth={1.8} aria-hidden="true" />;
}

function GroupIcon({ group }) {
  const Icon = GROUP_ICONS[group] || Calculator;
  return <Icon className="icon" strokeWidth={1.8} aria-hidden="true" />;
}

function buildBudgetText({ budget, items, showPrices, laborTotal }) {
  const lines = [];
  lines.push(`*Orçamento — ${budget.title || 'Calculadora de Obra'}*`);
  if (budget.kind === 'parte') lines.push(`Parte da obra: ${budget.etapa || '-'}`);
  if (budget.kind === 'empreita') lines.push('Empreita (valor fechado)');
  if (budget.clientName) lines.push(`Cliente: ${budget.clientName}`);
  if (budget.proName) lines.push(`Profissional: ${budget.proName}`);
  if (budget.deadlineDays) lines.push(`Prazo: ${budget.deadlineDays} dias`);
  if (budget.deliveryDate) lines.push(`Entrega: ${budget.deliveryDate}`);
  lines.push('');
  lines.push('*Itens (quantitativos):*');
  for (const item of items) {
    const qty = formatBR(Number(item.qty) || 0);
    if (showPrices && Number(item.unitPrice)) {
      lines.push(`• ${item.label}: ${qty} ${item.unit || ''} — ${brl(item.unitPrice)} cada = ${brl((Number(item.qty) || 0) * Number(item.unitPrice))}`);
    } else {
      lines.push(`• ${item.label}: ${qty} ${item.unit || ''}`);
    }
  }
  if (showPrices) {
    const itemsTotal = items.reduce(
      (s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0),
      0,
    );
    lines.push('');
    if (Number(laborTotal)) lines.push(`Mão de obra: ${brl(laborTotal)}`);
    lines.push(`*Total: ${brl(itemsTotal + (Number(laborTotal) || 0))}*`);
  }
  if (budget.notes) {
    lines.push('');
    lines.push(budget.notes);
  }
  lines.push('');
  lines.push('_Estimativa de quantitativo, não dimensionamento estrutural._');
  return lines.join('\n');
}

function LegalFooter() {
  return (
    <footer className="legal-footer">
      <p>
        <a href="/privacidade.html" target="_blank" rel="noreferrer">Privacidade</a>
        {' · '}
        <a href="/termos.html" target="_blank" rel="noreferrer">Termos de Uso</a>
      </p>
      <p>Wilquer Figueiredo / Fox Tail Consultoria — Lindóia/SP — fox.tail.cons@gmail.com</p>
    </footer>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [passwordResetToken, setPasswordResetToken] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get('reset-password') || '',
  );
  const [authMode, setAuthMode] = useState(() => (
    new URLSearchParams(window.location.hash.slice(1)).has('reset-password') ? 'redefinir' : 'login'
  ));
  const [authForm, setAuthForm] = useState({ name: '', email: '', whatsapp: '', password: '' });
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authStatus, setAuthStatus] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [resetPasswordForm, setResetPasswordForm] = useState({ password: '', confirm: '' });
  const [passwordForm, setPasswordForm] = useState({ password: '', confirm: '' });
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordMessageKind, setPasswordMessageKind] = useState('status');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const googleButtonRef = useRef(null);

  const [tab, setTab] = useState('calculadoras'); // calculadoras | obras | orcamentos
  const [expandedGroups, setExpandedGroups] = useState(() => ({ [CALCULATORS[0].group]: true }));
  const [calculatorSearch, setCalculatorSearch] = useState('');
  const [selectedCalcId, setSelectedCalcId] = useState(CALCULATORS[0].id);
  const [calculatorValues, setCalculatorValues] = useState(() => ({
    [CALCULATORS[0].id]: defaultValues(CALCULATORS[0]),
  }));
  const [lossPct, setLossPct] = useState(10);
  const [result, setResult] = useState(null);
  const [calcError, setCalcError] = useState('');

  const [obras, setObras] = useState([]);
  const [obrasLoading, setObrasLoading] = useState(true);
  const [obrasError, setObrasError] = useState('');
  const obrasRequestId = useRef(0);
  const [obraForm, setObraForm] = useState({ name: '', address: '', clientName: '', clientAddress: '', clientPhone: '', proName: '', proPhone: '', notes: '' });
  const [obraMsg, setObraMsg] = useState('');
  const [obraMsgKind, setObraMsgKind] = useState('status');
  const [creatingObra, setCreatingObra] = useState(false);
  const creatingObraRef = useRef(false);

  const [budgets, setBudgets] = useState([]);
  const [budgetsLoading, setBudgetsLoading] = useState(true);
  const [budgetsError, setBudgetsError] = useState('');
  const budgetsRequestId = useRef(0);
  const [demoLimit, setDemoLimit] = useState(null); // { isDemo, limit, used, remaining } — só no modo Demonstração
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [draftMsg, setDraftMsg] = useState('');
  const [draftMsgKind, setDraftMsgKind] = useState('status');
  const [savingDraft, setSavingDraft] = useState(false);
  const savingDraftRef = useRef(false);
  const [selectedBudgetId, setSelectedBudgetId] = useState('');
  const [budgetDetail, setBudgetDetail] = useState(null);
  const [showClientMode, setShowClientMode] = useState(false);
  const [professionalLogo, setProfessionalLogo] = useState({ ownerId: '', dataUrl: '' });
  const [logoNotice, setLogoNotice] = useState({ text: '', kind: 'status' });
  const [pdfNotice, setPdfNotice] = useState('');
  const [waTarget, setWaTarget] = useState('cliente'); // cliente | profissional | ambos
  const [waSentNote, setWaSentNote] = useState('');
  const [waSentNoteKind, setWaSentNoteKind] = useState('status');
  const [adminOverview, setAdminOverview] = useState(null);
  const [adminOverviewLoading, setAdminOverviewLoading] = useState(false);
  const [adminOverviewError, setAdminOverviewError] = useState('');
  const [adminSection, setAdminSection] = useState('users');
  const [adminPage, setAdminPage] = useState(1);
  const [adminListData, setAdminListData] = useState(null);
  const [adminListLoading, setAdminListLoading] = useState(false);
  const [adminListError, setAdminListError] = useState('');
  const [adminBudgetDetailId, setAdminBudgetDetailId] = useState('');
  const [adminBudgetDetail, setAdminBudgetDetail] = useState(null);
  const [adminBudgetDetailLoading, setAdminBudgetDetailLoading] = useState(false);
  const [adminBudgetDetailError, setAdminBudgetDetailError] = useState('');
  const [adminRefreshKey, setAdminRefreshKey] = useState(0);
  const [adminUserForm, setAdminUserForm] = useState(null);
  const [adminUserFormError, setAdminUserFormError] = useState('');
  const [adminUserMessage, setAdminUserMessage] = useState('');
  const [adminUserActionId, setAdminUserActionId] = useState('');
  const [adminUserSubmitting, setAdminUserSubmitting] = useState(false);
  const adminDetailRequestId = useRef(0);
  const [billingPlans, setBillingPlans] = useState([]);
  const [billingConfigured, setBillingConfigured] = useState(false);
  const [subscription, setSubscription] = useState(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingAction, setBillingAction] = useState('');
  const [billingMessage, setBillingMessage] = useState('');
  const [billingMessageKind, setBillingMessageKind] = useState('status');

  async function handleSetPassword(e) {
    e.preventDefault();
    setPasswordMessage('');
    if (passwordForm.password !== passwordForm.confirm) {
      setPasswordMessage('As senhas não conferem.');
      setPasswordMessageKind('error');
      return;
    }
    setPasswordSaving(true);
    try {
      const data = await setPassword(passwordForm.password);
      setUser((current) => ({ ...current, ...data.user }));
      setPasswordForm({ password: '', confirm: '' });
      setPasswordMessage('Senha definida. Nas próximas entradas, use seu e-mail e senha.');
      setPasswordMessageKind('status');
    } catch (err) {
      setPasswordMessage(err.message || 'Não foi possível definir a senha.');
      setPasswordMessageKind('error');
    } finally {
      setPasswordSaving(false);
    }
  }

  const selectedCalc = useMemo(
    () => CALCULATORS.find((c) => c.id === selectedCalcId) || CALCULATORS[0],
    [selectedCalcId],
  );
  const values = calculatorValues[selectedCalcId] || defaultValues(selectedCalc);
  const searchTerm = normalizeSearchText(calculatorSearch.trim());

  function showDraftMessage(message, kind = 'status') {
    setDraftMsg(message);
    setDraftMsgKind(kind);
  }

  function showObraMessage(message, kind = 'status') {
    setObraMsg(message);
    setObraMsgKind(kind);
  }

  function showWhatsAppNote(message, kind = 'status') {
    setWaSentNote(message);
    setWaSentNoteKind(kind);
  }

  function acceptAuthenticatedUser(authenticatedUser) {
    setUser(authenticatedUser);
    setTab(authenticatedUser.isAdmin ? 'admin' : 'calculadoras');
  }

  async function toggleAdminBudget(id) {
    if (adminBudgetDetailId === id) {
      adminDetailRequestId.current += 1;
      setAdminBudgetDetailId('');
      setAdminBudgetDetail(null);
      setAdminBudgetDetailError('');
      return;
    }
    const requestId = ++adminDetailRequestId.current;
    setAdminBudgetDetailId(id);
    setAdminBudgetDetail(null);
    setAdminBudgetDetailLoading(true);
    setAdminBudgetDetailError('');
    try {
      const data = await getAdminBudget(id);
      if (requestId === adminDetailRequestId.current) setAdminBudgetDetail(data);
    } catch (err) {
      if (requestId === adminDetailRequestId.current) {
        setAdminBudgetDetailError(err.message || 'Não foi possível carregar os itens deste orçamento.');
      }
    } finally {
      if (requestId === adminDetailRequestId.current) setAdminBudgetDetailLoading(false);
    }
  }

  useEffect(() => {
    async function boot() {
      try {
        const data = await me();
        setUser(data.user);
        if (data.user.isAdmin) setTab('admin');
        else if (window.location.hash.startsWith('#assinatura=')) setTab('assinatura');
      } catch (error) {
        setUser(null);
        if (error.status !== 401) setAuthError(error.message || 'Não foi possível verificar sua sessão.');
      } finally {
        setCheckingAuth(false);
      }
    }
    boot();
  }, []);

  useEffect(() => {
    const button = googleButtonRef.current;
    if (checkingAuth || user || authMode !== 'login' || !GOOGLE_CLIENT_ID || !button) return;

    let active = true;
    const renderGoogleButton = () => {
      if (!active || !window.google?.accounts?.id) return;
      button.replaceChildren();
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: ({ credential }) => {
          if (credential) handleGoogleCredential(credential);
          else setAuthError('O Google não devolveu uma credencial válida. Tente novamente.');
        },
      });
      window.google.accounts.id.renderButton(button, {
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        width: Math.min(button.clientWidth || 320, 400),
      });
    };
    const handleScriptError = () => {
      if (active) setAuthError('Não foi possível carregar o login Google. Entre com e-mail e senha.');
    };

    if (window.google?.accounts?.id) {
      renderGoogleButton();
      return () => {
        active = false;
        button.replaceChildren();
      };
    }

    let script = document.querySelector('script[data-google-identity]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.googleIdentity = 'true';
      document.head.appendChild(script);
    }
    script.addEventListener('load', renderGoogleButton);
    script.addEventListener('error', handleScriptError);

    return () => {
      active = false;
      script.removeEventListener('load', renderGoogleButton);
      script.removeEventListener('error', handleScriptError);
      button.replaceChildren();
    };
  }, [checkingAuth, user, authMode]);

  useEffect(() => {
    if (!user || user.isAdmin) return undefined;
    refreshObras();
    refreshBudgets();
    return () => {
      obrasRequestId.current += 1;
      budgetsRequestId.current += 1;
    };
  }, [user]);

  useEffect(() => {
    const ownerId = user?.id;
    setProfessionalLogo({ ownerId: '', dataUrl: '' });
    setLogoNotice({ text: '', kind: 'status' });
    if (!ownerId) return;

    try {
      const dataUrl = window.localStorage.getItem(`calculadora-de-obra:professional-logo:${ownerId}`);
      if (dataUrl) setProfessionalLogo({ ownerId, dataUrl });
    } catch (error) {
      setLogoNotice({ text: 'Não foi possível carregar a logo salva neste navegador.', kind: 'error' });
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user?.isAdmin || tab !== 'admin') return undefined;
    let active = true;
    setAdminOverviewLoading(true);
    setAdminOverviewError('');
    getAdminOverview()
      .then((data) => {
        if (active) setAdminOverview(data);
      })
      .catch((err) => {
        if (active) setAdminOverviewError(err.message || 'Não foi possível carregar os indicadores administrativos.');
      })
      .finally(() => {
        if (active) setAdminOverviewLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, user?.isAdmin, tab, adminRefreshKey]);

  useEffect(() => {
    if (!user?.isAdmin || tab !== 'admin') return undefined;
    let active = true;
    setAdminListLoading(true);
    setAdminListError('');
    listAdminRecords(adminSection, adminPage)
      .then((data) => {
        if (active) setAdminListData(data);
      })
      .catch((err) => {
        if (active) setAdminListError(err.message || 'Não foi possível carregar os registros.');
      })
      .finally(() => {
        if (active) setAdminListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, user?.isAdmin, tab, adminSection, adminPage, adminRefreshKey]);

  useEffect(() => {
    if (!hasDraftContent(draft)) return undefined;
    const warnBeforeLeaving = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [draft]);

  useEffect(() => {
    if (!user || user.isAdmin || tab !== 'assinatura') return undefined;
    let active = true;
    setBillingLoading(true);
    Promise.all([listBillingPlans(), getSubscription()])
      .then(([plansData, subscriptionData]) => {
        if (!active) return;
        setBillingPlans(plansData.plans || []);
        setBillingConfigured(!!plansData.configured);
        setSubscription(subscriptionData.subscription || null);
        const callback = new URLSearchParams(window.location.hash.slice(1)).get('assinatura');
        if (callback === 'sucesso') {
          setBillingMessage('Retorno do Asaas recebido. A confirmação final chega pelo webhook; atualize em alguns instantes se o status ainda estiver pendente.');
          setBillingMessageKind('success');
        } else if (callback === 'cancelada' || callback === 'expirada') {
          setBillingMessage('Checkout não concluído. Nenhuma assinatura foi ativada por esse retorno.');
          setBillingMessageKind('status');
        }
      })
      .catch((err) => {
        if (active) {
          setBillingMessage(err.message || 'Não foi possível carregar os planos.');
          setBillingMessageKind('error');
        }
      })
      .finally(() => { if (active) setBillingLoading(false); });
    return () => { active = false; };
  }, [user?.id, user?.isAdmin, tab]);

  async function handleCheckout(planId) {
    if (billingAction) return;
    setBillingAction(planId);
    setBillingMessage('');
    try {
      const data = await createBillingCheckout(planId);
      if (!data.checkoutUrl) throw new Error('O servidor não devolveu o link seguro do Asaas.');
      window.location.assign(data.checkoutUrl);
    } catch (err) {
      setBillingMessage(err.message || 'Não foi possível abrir o checkout do Asaas.');
      setBillingMessageKind('error');
      setBillingAction('');
    }
  }

  async function handleCancelSubscription() {
    if (billingAction || !window.confirm('Cancelar a assinatura e interromper as próximas cobranças? O período já pago continua registrado.')) return;
    setBillingAction('cancel');
    setBillingMessage('');
    try {
      const data = await cancelSubscription();
      setSubscription(data.subscription);
      setBillingMessage(data.message || 'Assinatura cancelada.');
      setBillingMessageKind('success');
    } catch (err) {
      setBillingMessage(err.message || 'Não foi possível cancelar a assinatura.');
      setBillingMessageKind('error');
    } finally {
      setBillingAction('');
    }
  }

  async function refreshObras() {
    const requestId = ++obrasRequestId.current;
    setObrasLoading(true);
    setObrasError('');
    try {
      const data = await listObras();
      if (requestId === obrasRequestId.current) setObras(data);
    } catch (err) {
      if (requestId === obrasRequestId.current) {
        setObrasError(err.message || 'Não foi possível carregar as obras.');
      }
    } finally {
      if (requestId === obrasRequestId.current) setObrasLoading(false);
    }
  }

  async function refreshBudgets() {
    const requestId = ++budgetsRequestId.current;
    setBudgetsLoading(true);
    setBudgetsError('');
    try {
      const data = await listBudgets();
      if (requestId !== budgetsRequestId.current) return;
      setBudgets(data.budgets || []);
      setDemoLimit(data.demoLimit || null);
    } catch (err) {
      if (requestId === budgetsRequestId.current) {
        setBudgetsError(err.message || 'Não foi possível carregar os orçamentos.');
      }
    } finally {
      if (requestId === budgetsRequestId.current) setBudgetsLoading(false);
    }
  }

  // Modo Demonstração: entra sem cadastro, limitado a 15 orçamentos.
  const isDemo = !!user?.isDemo;
  const demoUsed = demoLimit ? demoLimit.used : isDemo ? budgets.length : 0;
  const demoLimitReached = isDemo && demoUsed >= DEMO_BUDGET_LIMIT;
  const adminRecords = adminListData?.[adminSection] || [];

  function openAdminUserForm(mode, record = null) {
    setAdminUserForm({
      mode,
      userId: record?._id || '',
      userName: record?.name || '',
      name: record?.name || '',
      email: record?.email || '',
      whatsapp: record?.whatsapp || '',
      password: '',
      passwordConfirm: '',
    });
    setAdminUserFormError('');
    setAdminUserMessage('');
  }

  async function handleAdminUserSubmit(event) {
    event.preventDefault();
    if (!adminUserForm || adminUserSubmitting) return;
    setAdminUserFormError('');
    setAdminUserMessage('');

    if (adminUserForm.mode !== 'edit') {
      if (adminUserForm.password !== adminUserForm.passwordConfirm) {
        setAdminUserFormError('As senhas não conferem.');
        return;
      }
      if (adminUserForm.password.length < 12 || adminUserForm.password.length > 128) {
        setAdminUserFormError('A senha deve ter entre 12 e 128 caracteres.');
        return;
      }
    }

    setAdminUserSubmitting(true);
    try {
      if (adminUserForm.mode === 'create') {
        await createAdminUser({
          name: adminUserForm.name,
          email: adminUserForm.email,
          whatsapp: adminUserForm.whatsapp,
          password: adminUserForm.password,
        });
        setAdminUserMessage('Cadastro criado. Compartilhe a senha inicial com a pessoa por um canal seguro.');
      } else if (adminUserForm.mode === 'edit') {
        await updateAdminUser(adminUserForm.userId, {
          name: adminUserForm.name,
          email: adminUserForm.email,
          whatsapp: adminUserForm.whatsapp,
        });
        setAdminUserMessage('Cadastro atualizado.');
      } else {
        await resetAdminUserPassword(adminUserForm.userId, adminUserForm.password);
        setAdminUserMessage('Senha redefinida. As sessões anteriores foram encerradas.');
      }
      setAdminUserForm(null);
      setAdminRefreshKey((key) => key + 1);
    } catch (error) {
      setAdminUserFormError(error.message || 'Não foi possível salvar as alterações da conta.');
    } finally {
      setAdminUserSubmitting(false);
    }
  }

  async function handleAdminUserStatus(record) {
    const isActive = record.isActive === false;
    if (!isActive && !window.confirm(`Desativar o acesso de ${record.name}? Obras e orçamentos históricos serão preservados.`)) return;
    setAdminUserActionId(record._id);
    setAdminUserFormError('');
    setAdminUserMessage('');
    try {
      if (isActive) await updateAdminUserStatus(record._id, true);
      else await deleteAdminUser(record._id);
      setAdminUserMessage(isActive ? 'Acesso reativado.' : 'Acesso desativado; obras e orçamentos históricos foram preservados.');
      setAdminRefreshKey((key) => key + 1);
    } catch (error) {
      setAdminUserFormError(error.message || 'Não foi possível alterar o acesso da conta.');
    } finally {
      setAdminUserActionId('');
    }
  }

  function toggleGroup(group) {
    setExpandedGroups((prev) => (prev[group] ? {} : { [group]: true }));
  }

  function updateCalculatorValue(key, value) {
    setCalculatorValues((prev) => ({
      ...prev,
      [selectedCalcId]: {
        ...(prev[selectedCalcId] || defaultValues(selectedCalc)),
        [key]: value,
      },
    }));
  }

  function selectCalculator(calc) {
    setSelectedCalcId(calc.id);
    setExpandedGroups({ [calc.group]: true });
    setResult(null);
    setCalcError('');
  }

  function handleCalculate() {
    try {
      for (const input of selectedCalc.inputs) {
        if (input.showWhen && values[input.showWhen.key] === input.showWhen.not) continue;
        const value = values[input.key];
        if (input.type === 'number') {
          if (value === '' || value === null || value === undefined) {
            throw new Error(`Informe ${input.label.toLowerCase()}.`);
          }
          const number = parseNumber(value, Number.NaN);
          if (!Number.isFinite(number) || number < 0) {
            throw new Error(`${input.label} deve ser um número finito e não negativo.`);
          }
        } else if (input.options && !input.options.some((option) => String(option.value) === String(value))) {
          throw new Error(`Seleção inválida para ${input.label.toLowerCase()}.`);
        }
      }
      const out = selectedCalc.compute(values, clampLoss(lossPct));
      if (!out || !Array.isArray(out.items)) throw new Error('A calculadora não retornou itens.');
      if (out.items.some((item) => !Number.isFinite(Number(item.qty)) || Number(item.qty) < 0)) {
        throw new Error('O cálculo gerou uma quantidade inválida. Revise as medidas informadas.');
      }
      setResult(out);
      setCalcError('');
    } catch (err) {
      setResult(null);
      setCalcError(err.message || 'Não foi possível calcular. Confira os valores digitados.');
    }
  }

  function handleAddToBudget() {
    if (!result) return;
    const laborResult = Number.isFinite(Number(result.laborTotal));
    const items = result.items
      .filter((item) => !(laborResult && /^mão de obra/i.test(item.label)))
      .map((item) => ({
      label: item.label,
      qty: item.qty,
      unit: item.unit,
      unitPrice: '',
      category: selectedCalc.name,
      }));
    setDraft((prev) => ({
      ...prev,
      kind: laborResult ? 'empreita' : prev.kind,
      title: prev.title || selectedCalc.name,
      etapa: prev.etapa || selectedCalc.name,
      laborType: laborResult ? 'fechado' : prev.laborType,
        laborValue: laborResult
          ? String(
              (prev.kind === 'empreita'
                ? prev.laborType === 'por_m2'
                  ? parseNumber(prev.laborValue, 0) * parseNumber(prev.areaM2, 0)
                  : parseNumber(prev.laborValue, 0)
                : 0) + Number(result.laborTotal),
            )
          : prev.laborValue,
      items: [...prev.items, ...items],
    }));
    showDraftMessage(
      laborResult
        ? `Mão de obra (${brl(result.laborTotal)}) transferida como valor de empreita. Os quantitativos permanecem separados. Vá em Orçamentos para revisar e salvar.`
        : `${items.length} item(ns) de "${selectedCalc.name}" adicionados ao orçamento em elaboração. Vá na aba Orçamentos para revisar os preços (digite-os) e salvar.`,
    );
  }

  async function handleAuth(e) {
    e.preventDefault();
    setAuthError('');
    setAuthStatus('');
    setAuthLoading(true);
    try {
      if (authMode === 'recuperar') {
        await requestPasswordReset(authForm.email);
        setAuthStatus('Se existir uma conta para este e-mail, enviaremos um link de redefinição.');
      } else if (authMode === 'redefinir') {
        if (resetPasswordForm.password !== resetPasswordForm.confirm) {
          throw new Error('As senhas não conferem.');
        }
        await confirmPasswordReset(passwordResetToken, resetPasswordForm.password);
        setPasswordResetToken('');
        setResetPasswordForm({ password: '', confirm: '' });
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        setAuthMode('login');
        setAuthForm((current) => ({ ...current, password: '' }));
        setAuthStatus('Senha redefinida. Entre com sua nova senha.');
      } else if (authMode === 'cadastro') {
        if (!authForm.name.trim()) throw new Error('Informe o nome.');
        if (!acceptedTerms) throw new Error('Para criar a conta, aceite os Termos de Uso e a Política de Privacidade.');
        const data = await register(authForm);
        if (!data || !data.user) throw new Error('A API não devolveu os dados da conta. Confira a variável VITE_API_URL no Static Site do Render.');
        acceptAuthenticatedUser(data.user);
      } else {
        const data = await login({ email: authForm.email, password: authForm.password });
        if (!data || !data.user) throw new Error('A API não devolveu os dados de acesso. Confira a variável VITE_API_URL no Static Site do Render.');
        acceptAuthenticatedUser(data.user);
      }
    } catch (err) {
      setAuthError(err.message || 'Não foi possível entrar. Confira suas credenciais.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleGoogleCredential(credential) {
    setAuthError('');
    setAuthLoading(true);
    try {
      const data = await loginWithGoogle(credential);
      if (!data || !data.user) throw new Error('A API não devolveu os dados de acesso Google. Confira as variáveis de ambiente no Render.');
      acceptAuthenticatedUser(data.user);
    } catch (err) {
      setAuthError(err.message || 'Não foi possível entrar com Google.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    setLogoutError('');
    try {
      await logout();
    } catch (error) {
      setLogoutError(error.message || 'Não foi possível encerrar a sessão. Tente novamente.');
      return;
    }
    obrasRequestId.current += 1;
    budgetsRequestId.current += 1;
    adminDetailRequestId.current += 1;
    setUser(null);
    setTab('calculadoras');
    setBudgets([]);
    setObras([]);
    setObrasLoading(false);
    setObrasError('');
    setBudgetsLoading(false);
    setBudgetsError('');
    setBudgetDetail(null);
    setDemoLimit(null);
    setAdminOverview(null);
    setAdminListData(null);
    setAdminBudgetDetailId('');
    setAdminBudgetDetail(null);
  }

  async function handleDemo() {
    setAuthError('');
    setAuthLoading(true);
    try {
      const data = await demo();
      if (!data || !data.user) {
        throw new Error(
          'Não foi possível entrar no modo Demonstração: a API não devolveu os dados de acesso. Confira a variável VITE_API_URL no Static Site do Render.',
        );
      }
      acceptAuthenticatedUser(data.user);
    } catch (err) {
      // Erro amigável na tela, sem quebrar o app: o usuário continua na
      // tela de login e pode tentar de novo depois de ajustar o Render.
      setAuthError(err.message || 'Não foi possível entrar no modo Demonstração.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleCreateObra(e) {
    e.preventDefault();
    if (creatingObraRef.current) return;
    creatingObraRef.current = true;
    setCreatingObra(true);
    setObraMsg('');
    try {
      const obra = await createObra(obraForm);
      setObras((prev) => [obra, ...prev]);
      setObrasError('');
      setObraForm({ name: '', address: '', clientName: '', clientAddress: '', clientPhone: '', proName: '', proPhone: '', notes: '' });
      showObraMessage('Obra criada.');
    } catch (err) {
      showObraMessage(err.message || 'Não foi possível criar a obra.', 'error');
    } finally {
      creatingObraRef.current = false;
      setCreatingObra(false);
    }
  }

  async function handleSaveDraft() {
    if (savingDraftRef.current) return;
    setDraftMsg('');
    if (demoLimitReached) {
      showDraftMessage(`Limite do modo Demonstração atingido: você já criou ${DEMO_BUDGET_LIMIT} orçamentos. Crie uma conta ou entre com e-mail e senha para criar orçamentos ilimitados.`, 'error');
      return;
    }
    if (draft.items.length === 0 && draftLaborTotal <= 0) {
      showDraftMessage('Adicione itens ou informe um valor de mão de obra antes de salvar o orçamento.', 'error');
      return;
    }
    savingDraftRef.current = true;
    setSavingDraft(true);
    try {
      const idempotencyKey = draft.idempotencyKey || crypto.randomUUID();
      if (!draft.idempotencyKey) setDraft((prev) => ({ ...prev, idempotencyKey }));
      const payload = {
        kind: draft.kind,
        etapa: draft.etapa || undefined,
        title: draft.title || 'Orçamento',
        obraId: draft.obraId || undefined,
        clientName: draft.clientName || undefined,
        clientPhone: draft.clientPhone || undefined,
        proName: draft.proName || undefined,
        proPhone: draft.proPhone || undefined,
        laborType: draft.kind === 'empreita' ? draft.laborType : undefined,
        laborValue: draft.laborValue === '' ? 0 : parseNumber(draft.laborValue, 0),
        areaM2: draft.areaM2 === '' ? undefined : parseNumber(draft.areaM2, 0),
        deadlineDays: draft.deadlineDays === '' ? undefined : parseNumber(draft.deadlineDays, 0),
        deliveryDate: draft.deliveryDate || undefined,
        notes: draft.notes || undefined,
      };
      const items = draft.items.map((item) => ({
        category: item.category,
        label: item.label,
        qty: Number(item.qty),
        unit: item.unit,
        unitPrice: item.unitPrice === '' ? 0 : parseNumber(item.unitPrice, 0),
      }));
      const budget = await createBudget(
        { ...payload, idempotencyKey },
        items,
      );
      setDraft(EMPTY_DRAFT);
      setBudgets((prev) => [budget, ...prev]);
      await refreshBudgets();
      showDraftMessage('Orçamento salvo.', 'success');
      await openBudget(budget._id);
    } catch (err) {
      showDraftMessage(err.message || 'Não foi possível salvar o orçamento.', 'error');
    } finally {
      savingDraftRef.current = false;
      setSavingDraft(false);
    }
  }

  function handleClearDraft() {
    if (savingDraftRef.current) return;
    if (hasDraftContent(draft) && !window.confirm('Limpar o orçamento em elaboração? Esta ação não pode ser desfeita.')) return;
    setDraft(EMPTY_DRAFT);
    setDraftMsg('');
  }

  async function openBudget(id) {
    setSelectedBudgetId(id);
    try {
      const detail = await getBudget(id);
      setBudgetDetail(detail);
      setWaSentNote('');
    } catch (err) {
      setBudgetDetail(null);
      showDraftMessage(err.message || 'Não foi possível abrir o orçamento.', 'error');
    }
  }

  async function handleDeleteBudget(id) {
    if (!window.confirm('Excluir este orçamento?')) return;
    try {
      await deleteBudget(id);
      setBudgets((prev) => prev.filter((b) => b._id !== id));
      await refreshBudgets();
      if (selectedBudgetId === id) {
        setSelectedBudgetId('');
        setBudgetDetail(null);
      }
    } catch (err) {
      showDraftMessage(err.message || 'Não foi possível excluir o orçamento.', 'error');
    }
  }

  async function handleBudgetStatus(status) {
    if (!budgetDetail) return;
    try {
      await updateBudget(budgetDetail.budget._id, { status });
      const detail = await getBudget(budgetDetail.budget._id);
      setBudgetDetail(detail);
      setBudgets((prev) => prev.map((b) => (b._id === detail.budget._id ? detail.budget : b)));
    } catch (err) {
      showDraftMessage(err.message || 'Não foi possível atualizar o status.', 'error');
    }
  }

  const draftItemsTotal = draft.items.reduce(
    (s, i) => s + (Number(i.qty) || 0) * (parseNumber(i.unitPrice, 0) || 0),
    0,
  );
  const draftLaborTotal =
    draft.kind === 'empreita'
      ? draft.laborType === 'por_m2'
        ? parseNumber(draft.laborValue, 0) * parseNumber(draft.areaM2, 0)
        : parseNumber(draft.laborValue, 0)
      : 0;

  const waPreview = budgetDetail
    ? buildBudgetText({
        budget: budgetDetail.budget,
        items: budgetDetail.items || [],
        showPrices: !showClientMode,
        laborTotal: budgetDetail.laborTotal || 0,
      })
    : '';

  function handleProfessionalLogoUpload(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setLogoNotice({ text: 'Selecione uma imagem PNG ou JPG.', kind: 'error' });
      return;
    }
    if (!user?.id) {
      setLogoNotice({ text: 'Não foi possível identificar a conta para salvar a logo.', kind: 'error' });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setLogoNotice({ text: 'Não foi possível ler a imagem selecionada.', kind: 'error' });
        return;
      }
      try {
        window.localStorage.setItem(
          `calculadora-de-obra:professional-logo:${user.id}`,
          reader.result,
        );
        setProfessionalLogo({ ownerId: user.id, dataUrl: reader.result });
        setLogoNotice({ text: 'Logo salva neste navegador.', kind: 'status' });
      } catch (error) {
        setLogoNotice({ text: 'Não foi possível salvar a logo no armazenamento deste navegador.', kind: 'error' });
      }
    };
    reader.onerror = () => {
      setLogoNotice({ text: 'Não foi possível ler a imagem selecionada.', kind: 'error' });
    };
    reader.readAsDataURL(file);
  }

  function removeProfessionalLogo() {
    if (!user?.id) return;
    try {
      window.localStorage.removeItem(`calculadora-de-obra:professional-logo:${user.id}`);
      setProfessionalLogo({ ownerId: user.id, dataUrl: '' });
      setLogoNotice({ text: 'Logo removida.', kind: 'status' });
    } catch (error) {
      setLogoNotice({ text: 'Não foi possível remover a logo salva neste navegador.', kind: 'error' });
    }
  }

  async function handleDownloadBudgetPdf() {
    if (!budgetDetail) return;
    const { budget } = budgetDetail;
    const obra = obras.find((item) => String(item._id) === String(budget.obraId));
    const hasCurrentLogo = professionalLogo.ownerId === user?.id;

    setPdfNotice('');
    try {
      const { generateBudgetPdf } = await import('./pdf.js');
      generateBudgetPdf({
        budget: { ...budget, obra: obra || null },
        items: (budgetDetail.items || []).map((item) => (
          showClientMode
            ? { label: item.label, qty: item.qty, unit: item.unit }
            : { ...item, unitPrice: brl(item.unitPrice), total: brl(item.total) }
        )),
        total: showClientMode ? '' : brl(budgetDetail.total),
        itemsTotal: showClientMode ? '' : brl(budgetDetail.itemsTotal),
        laborTotal: showClientMode ? '' : brl(budgetDetail.laborTotal),
        showClientMode,
        logoDataUrl: hasCurrentLogo ? professionalLogo.dataUrl : '',
        proName: budget.proName || user?.name || '',
        proWhatsapp: budget.proPhone || user?.whatsapp || '',
        proEmail: user?.email || '',
      });
    } catch (error) {
      setPdfNotice('Não foi possível gerar o PDF. Tente novamente.');
    }
  }

  function openWhatsApp() {
    if (!budgetDetail) return;
    const b = budgetDetail.budget;
    const targets = [];
    if (waTarget === 'cliente' || waTarget === 'ambos') {
      if (b.clientPhone) targets.push({ who: 'cliente', phone: b.clientPhone });
    }
    if (waTarget === 'profissional' || waTarget === 'ambos') {
      if (b.proPhone) targets.push({ who: 'profissional', phone: b.proPhone });
    }
    if (targets.length === 0) {
      showWhatsAppNote('Cadastre o WhatsApp do destinatário escolhido no orçamento antes de enviar.', 'error');
      return;
    }
    window.open(waLink(targets[0].phone, waPreview), '_blank');
    showWhatsAppNote(
      targets.length > 1
        ? `Abrindo o WhatsApp do ${targets[0].who}. Toque no link do ${targets[1].who} abaixo para enviar a cópia.`
        : `Abrindo o WhatsApp do ${targets[0].who}. Confira a mensagem antes de enviar.`,
    );
  }

  if (checkingAuth) {
    return (
      <div className="app">
        <p role="status">Carregando…</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="app">
        <header className="app-header">
          <div>
            <h1>Calculadora de Obra</h1>
            <p>Quantitativos, obras e orçamentos para compartilhar no WhatsApp.</p>
          </div>
        </header>
        <main className="card">
          <h2>
            {authMode === 'cadastro'
              ? 'Criar conta'
              : authMode === 'recuperar'
                ? 'Recuperar senha'
                : authMode === 'redefinir'
                  ? 'Definir nova senha'
                  : 'Entrar'}
          </h2>
          <p className="muted">
            {authMode === 'cadastro'
              ? 'Acesse sua conta com e-mail e senha.'
              : authMode === 'recuperar'
                ? 'Informe o e-mail da sua conta para receber o link de redefinição.'
                : authMode === 'redefinir'
                  ? 'Escolha uma senha nova para sua conta.'
                  : 'Entre com o e-mail e a senha da sua conta.'}
          </p>
          <form onSubmit={handleAuth}>
            {authMode === 'cadastro' && (
              <div className="field">
                <label htmlFor="auth-name">Nome</label>
                <input
                  id="auth-name"
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                  placeholder="Seu nome"
                  autoComplete="name"
                />
              </div>
            )}
            {authMode !== 'redefinir' && (
              <div className="field">
                <label htmlFor="auth-email">E-mail</label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={authForm.email}
                  onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                  placeholder="voce@email.com"
                  autoComplete="email"
                />
              </div>
            )}
            {authMode === 'cadastro' && (
              <div className="field">
                <label htmlFor="auth-whatsapp">WhatsApp</label>
                <input
                  id="auth-whatsapp"
                  type="tel"
                  inputMode="tel"
                  required
                  value={authForm.whatsapp}
                  onChange={(e) => setAuthForm({ ...authForm, whatsapp: e.target.value })}
                  placeholder="(19) 99999-9999"
                  autoComplete="tel"
                />
              </div>
            )}
            {(authMode === 'login' || authMode === 'cadastro') && (
              <div className="field">
                <label htmlFor="auth-password">Senha</label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={12}
                  maxLength={128}
                  value={authForm.password}
                  onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                  autoComplete={authMode === 'cadastro' ? 'new-password' : 'current-password'}
                />
                {authMode === 'cadastro' && <span className="muted small">Use pelo menos 12 caracteres.</span>}
              </div>
            )}
            {authMode === 'redefinir' && (
              <>
                <div className="field">
                  <label htmlFor="reset-password">Nova senha</label>
                  <input
                    id="reset-password"
                    type="password"
                    required
                    minLength={12}
                    maxLength={128}
                    value={resetPasswordForm.password}
                    onChange={(e) => setResetPasswordForm({ ...resetPasswordForm, password: e.target.value })}
                    autoComplete="new-password"
                  />
                </div>
                <div className="field">
                  <label htmlFor="reset-password-confirm">Confirmar nova senha</label>
                  <input
                    id="reset-password-confirm"
                    type="password"
                    required
                    minLength={12}
                    maxLength={128}
                    value={resetPasswordForm.confirm}
                    onChange={(e) => setResetPasswordForm({ ...resetPasswordForm, confirm: e.target.value })}
                    autoComplete="new-password"
                  />
                </div>
              </>
            )}
            {authMode === 'cadastro' && (
              <div className="field terms-accept">
                <label htmlFor="auth-terms">
                  <input
                    id="auth-terms"
                    type="checkbox"
                    required
                    checked={acceptedTerms}
                    onChange={(e) => setAcceptedTerms(e.target.checked)}
                  />
                  <span>
                    Li e aceito os{' '}
                    <a href="/termos.html" target="_blank" rel="noreferrer">Termos de Uso</a>
                    {' '}e a{' '}
                    <a href="/privacidade.html" target="_blank" rel="noreferrer">Política de Privacidade</a>.
                  </span>
                </label>
              </div>
            )}
            {authError && <p className="error" role="alert">{authError}</p>}
            <button className="btn btn-block" type="submit" disabled={authLoading}>
              {authLoading
                ? 'Aguarde…'
                : authMode === 'cadastro'
                  ? 'Criar conta'
                  : authMode === 'recuperar'
                    ? 'Enviar link'
                    : authMode === 'redefinir'
                      ? 'Salvar nova senha'
                      : 'Entrar'}
            </button>
          </form>
          {authStatus &&           <p className="success" role="status">{authStatus}</p>}
          {authMode === 'login' && (
            <p>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setAuthMode('recuperar');
                  setAuthError('');
                  setAuthStatus('');
                }}
              >
                Esqueci minha senha
              </button>
            </p>
          )}
          {authMode === 'login' && GOOGLE_CLIENT_ID && (
            <div className="google-login">
              <p className="muted small">ou continue com</p>
              <div ref={googleButtonRef} className="google-login-button" />
            </div>
          )}
          {(authMode === 'login' || authMode === 'cadastro') && (
            <>
              <p>
                {authMode === 'cadastro' ? 'Já tem conta? ' : 'Ainda não tem conta? '}
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    setAuthMode(authMode === 'cadastro' ? 'login' : 'cadastro');
                    setAuthError('');
                    setAuthStatus('');
                  }}
                >
                  {authMode === 'cadastro' ? 'Entrar' : 'Criar conta'}
                </button>
              </p>
              {authMode === 'login' && (
                <>
                  <p className="muted small">Só quer testar? O modo Demonstração permite criar até {DEMO_BUDGET_LIMIT} orçamentos, sem cadastro.</p>
                  <button type="button" className="btn secondary btn-block" onClick={handleDemo} disabled={authLoading}>
                    Entrar no modo Demonstração
                  </button>
                </>
              )}
            </>
          )}
          {(authMode === 'recuperar' || authMode === 'redefinir') && (
            <p>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError('');
                  setAuthStatus('');
                }}
              >
                Voltar para entrar
              </button>
            </p>
          )}
        </main>
        <LegalFooter />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>Calculadora de Obra</h1>
        </div>
        <div className="row">
          <span className="user-line">Conta de <strong>{user.name}</strong>{isDemo ? ' · Demonstração' : ''}</span>
          <button type="button" className="btn ghost" onClick={handleLogout}>Sair</button>
        </div>
      </header>
      {logoutError && <p className="error" role="alert">{logoutError}</p>}

      {(user.needsPassword || passwordMessage.startsWith('Senha definida.')) && (
        <section className="card password-setup" aria-labelledby="password-setup-title">
          <h2 id="password-setup-title">{user.needsPassword ? 'Proteja sua conta' : 'Senha definida'}</h2>
          {user.needsPassword ? (
            <>
            <p className="muted">Esta conta foi criada antes do acesso por senha. Defina uma senha para continuar entrando com segurança.</p>
            <form onSubmit={handleSetPassword}>
            <div className="field">
              <label htmlFor="new-password">Nova senha</label>
              <input
                id="new-password"
                type="password"
                required
                minLength={12}
                maxLength={128}
                autoComplete="new-password"
                value={passwordForm.password}
                onChange={(e) => setPasswordForm({ ...passwordForm, password: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="confirm-password">Confirme a senha</label>
              <input
                id="confirm-password"
                type="password"
                required
                minLength={12}
                maxLength={128}
                autoComplete="new-password"
                value={passwordForm.confirm}
                onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })}
              />
            </div>
            {passwordMessage && (
              <p
                className={passwordMessageKind === 'error' ? 'error' : 'success'}
                role={passwordMessageKind === 'error' ? 'alert' : 'status'}
              >
                {passwordMessage}
              </p>
            )}
            <button type="submit" className="btn" disabled={passwordSaving}>
              {passwordSaving ? 'Salvando…' : 'Definir senha'}
            </button>
            </form>
            </>
          ) : (
            <p className="success" role="status">{passwordMessage}</p>
          )}
        </section>
      )}

      <nav className="tabs" aria-label="Abas principais">
        {user.isAdmin ? (
          <button type="button" className={tab === 'admin' ? 'active' : ''} onClick={() => setTab('admin')} aria-current={tab === 'admin' ? 'page' : undefined}>
            <ShieldCheck className="icon" strokeWidth={1.8} aria-hidden="true" /><span>Admin</span>
          </button>
        ) : (
          <>
            <button type="button" className={tab === 'calculadoras' ? 'active' : ''} onClick={() => setTab('calculadoras')} aria-current={tab === 'calculadoras' ? 'page' : undefined}>
              <Calculator className="icon" strokeWidth={1.8} aria-hidden="true" /><span>Calcular</span>
            </button>
            <button type="button" className={tab === 'obras' ? 'active' : ''} onClick={() => setTab('obras')} aria-current={tab === 'obras' ? 'page' : undefined}>
              <Building2 className="icon" strokeWidth={1.8} aria-hidden="true" /><span>Obras{obras.length ? ` (${obras.length})` : ''}</span>
            </button>
            <button type="button" className={tab === 'orcamentos' ? 'active' : ''} onClick={() => setTab('orcamentos')} aria-current={tab === 'orcamentos' ? 'page' : undefined}>
              <ClipboardList className="icon" strokeWidth={1.8} aria-hidden="true" /><span>Orçamentos{budgets.length ? ` (${budgets.length})` : ''}</span>
            </button>
            <button type="button" className={tab === 'assinatura' ? 'active' : ''} onClick={() => setTab('assinatura')} aria-current={tab === 'assinatura' ? 'page' : undefined}>
              <WalletCards className="icon" strokeWidth={1.8} aria-hidden="true" /><span>Assinatura</span>
            </button>
          </>
        )}
      </nav>

      {tab === 'admin' && user.isAdmin && (
        <main className="admin-dashboard">
          <section className="card">
            <div className="row-between admin-heading">
              <div>
                <p className="eyebrow">Visão geral</p>
                <h2>Painel administrativo</h2>
                <p className="muted small">Gerencie contas cadastradas e consulte métricas, obras e orçamentos. Este perfil não cria nem altera registros operacionais.</p>
              </div>
              <button type="button" className="btn ghost" onClick={() => setAdminRefreshKey((key) => key + 1)}>
                Atualizar
              </button>
            </div>
            {adminOverviewError && <p className="error" role="alert">{adminOverviewError}</p>}
            {adminOverviewLoading && !adminOverview && <p className="muted" role="status">Carregando indicadores…</p>}
            {adminOverview && (
              <div className="admin-stat-grid" aria-busy={adminOverviewLoading}>
                <article className="admin-stat">
                  <Users className="icon" aria-hidden="true" />
                  <span>Contas cadastradas</span>
                  <strong>{adminOverview.registeredUsers}</strong>
                </article>
                <article className="admin-stat">
                  <Users className="icon" aria-hidden="true" />
                  <span>Sessões de demonstração</span>
                  <strong>{adminOverview.demoSessions}</strong>
                </article>
                <article className="admin-stat">
                  <Building2 className="icon" aria-hidden="true" />
                  <span>Obras</span>
                  <strong>{adminOverview.obras}</strong>
                </article>
                <article className="admin-stat">
                  <ClipboardList className="icon" aria-hidden="true" />
                  <span>Orçamentos — contas</span>
                  <strong>{adminOverview.registeredBudgets}</strong>
                </article>
                <article className="admin-stat">
                  <ClipboardList className="icon" aria-hidden="true" />
                  <span>Orçamentos — demonstração</span>
                  <strong>{adminOverview.demoBudgets}</strong>
                </article>
                <article className="admin-stat">
                  <ClipboardList className="icon" aria-hidden="true" />
                  <span>Total de orçamentos</span>
                  <strong>{adminOverview.budgets}</strong>
                </article>
              </div>
            )}
          </section>

          <section className="card">
            <h2>Logins, obras e orçamentos</h2>
            <div className="admin-section-tabs" role="group" aria-label="Tipo de registro administrativo">
              {[
                ['users', 'Logins', Users],
                ['obras', 'Obras', Building2],
                ['budgets', 'Orçamentos', ClipboardList],
              ].map(([section, label, Icon]) => (
                <button
                  type="button"
                  key={section}
                  className={adminSection === section ? 'active' : ''}
                  onClick={() => {
                    setAdminSection(section);
                    setAdminPage(1);
                    setAdminUserForm(null);
                    setAdminUserFormError('');
                    setAdminUserMessage('');
                    setAdminBudgetDetailId('');
                    setAdminBudgetDetail(null);
                    setAdminBudgetDetailError('');
                  }}
                  aria-pressed={adminSection === section}
                >
                  <Icon className="icon" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            {adminSection === 'users' && (
              <>
                <div className="row-between admin-user-heading">
                  <p className="muted small">Contas de demonstração e perfis Admin não podem ser alterados aqui.</p>
                  <button type="button" className="btn" onClick={() => openAdminUserForm('create')}>
                    Novo cadastro
                  </button>
                </div>
                {adminUserMessage && <p className="success" role="status">{adminUserMessage}</p>}
                {adminUserFormError && <p className="error" role="alert">{adminUserFormError}</p>}
                {adminUserForm && (
                  <form className="admin-user-form" onSubmit={handleAdminUserSubmit} aria-busy={adminUserSubmitting}>
                    <h3>
                      {adminUserForm.mode === 'create'
                        ? 'Novo cadastro'
                        : adminUserForm.mode === 'edit'
                          ? `Editar cadastro: ${adminUserForm.userName}`
                          : `Redefinir senha: ${adminUserForm.userName}`}
                    </h3>
                    {adminUserForm.mode !== 'password' && (
                      <>
                        <div className="grid2">
                          <div className="field">
                            <label htmlFor="admin-user-name">Nome</label>
                            <input
                              id="admin-user-name"
                              autoComplete="name"
                              maxLength={100}
                              required
                              value={adminUserForm.name}
                              onChange={(event) => setAdminUserForm({ ...adminUserForm, name: event.target.value })}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="admin-user-email">E-mail</label>
                            <input
                              id="admin-user-email"
                              type="email"
                              autoComplete="email"
                              maxLength={254}
                              required
                              value={adminUserForm.email}
                              onChange={(event) => setAdminUserForm({ ...adminUserForm, email: event.target.value })}
                            />
                          </div>
                        </div>
                        <div className="field">
                          <label htmlFor="admin-user-whatsapp">WhatsApp</label>
                          <input
                            id="admin-user-whatsapp"
                            type="tel"
                            autoComplete="tel"
                            inputMode="tel"
                            required
                            value={adminUserForm.whatsapp}
                            onChange={(event) => setAdminUserForm({ ...adminUserForm, whatsapp: event.target.value })}
                          />
                        </div>
                      </>
                    )}
                    {adminUserForm.mode !== 'edit' && (
                      <div className="grid2">
                        <div className="field">
                          <label htmlFor="admin-user-password">Senha</label>
                          <input
                            id="admin-user-password"
                            type="password"
                            autoComplete="new-password"
                            minLength={12}
                            maxLength={128}
                            required
                            value={adminUserForm.password}
                            aria-describedby="admin-user-password-hint"
                            onChange={(event) => setAdminUserForm({ ...adminUserForm, password: event.target.value })}
                          />
                          <p id="admin-user-password-hint" className="hint">Use de 12 a 128 caracteres. A senha não será exibida novamente.</p>
                        </div>
                        <div className="field">
                          <label htmlFor="admin-user-password-confirm">Confirmar senha</label>
                          <input
                            id="admin-user-password-confirm"
                            type="password"
                            autoComplete="new-password"
                            minLength={12}
                            maxLength={128}
                            required
                            value={adminUserForm.passwordConfirm}
                            onChange={(event) => setAdminUserForm({ ...adminUserForm, passwordConfirm: event.target.value })}
                          />
                        </div>
                      </div>
                    )}
                    <div className="row">
                      <button type="submit" className="btn" disabled={adminUserSubmitting}>
                        {adminUserSubmitting
                          ? 'Salvando…'
                          : adminUserForm.mode === 'create'
                            ? 'Criar cadastro'
                            : adminUserForm.mode === 'edit'
                              ? 'Salvar cadastro'
                              : 'Redefinir senha'}
                      </button>
                      <button type="button" className="btn ghost" onClick={() => setAdminUserForm(null)} disabled={adminUserSubmitting}>
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}

            {adminListError && (
              <div className="notice" role="alert">
                <p className="error">{adminListError}</p>
                <button type="button" className="btn ghost" onClick={() => setAdminRefreshKey((key) => key + 1)}>Tentar novamente</button>
              </div>
            )}
            {adminListLoading && <p className="muted" role="status">Carregando registros…</p>}
            {!adminListLoading && !adminListError && adminListData && (
              <>
                <div className="admin-record-list" aria-busy={adminListLoading}>
                  {adminRecords.length === 0 && <p className="muted">Nenhum registro encontrado.</p>}
                  {adminSection === 'users' && adminRecords.map((record) => (
                    <article className="list-item admin-record" key={record._id}>
                      <div className="row-between">
                        <h3>{record.name}</h3>
                        <div className="row">
                          <span className="badge">{record.isDemo ? 'Demonstração' : record.role === 'admin' ? 'Administrador' : 'Conta'}</span>
                          {record.isActive === false && <span className="badge">Acesso desativado</span>}
                        </div>
                      </div>
                      <p className="muted small">{record.email}{record.whatsapp ? ` · WhatsApp: ${record.whatsapp}` : ''}</p>
                      <p className="muted small">Cadastro em {formatDate(record.createdAt)}</p>
                      {!record.isDemo && record.role !== 'admin' && String(record._id) !== String(user?.id) && (
                        <div className="row">
                          <button
                            type="button"
                            className="btn ghost"
                            onClick={() => openAdminUserForm('edit', record)}
                          >
                            Editar cadastro
                          </button>
                          <button
                            type="button"
                            className="btn ghost"
                            onClick={() => openAdminUserForm('password', record)}
                          >
                            Redefinir senha
                          </button>
                          <button
                            type="button"
                            className="btn ghost"
                            disabled={adminUserActionId === record._id}
                            onClick={() => handleAdminUserStatus(record)}
                          >
                            {adminUserActionId === record._id
                              ? 'Atualizando…'
                              : record.isActive === false
                                ? 'Reativar acesso'
                                : 'Excluir cadastro'}
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                  {adminSection === 'obras' && adminRecords.map((record) => (
                    <article className="list-item admin-record" key={record._id}>
                      <div className="row-between">
                        <h3>{record.name}</h3>
                        {record.userId?.isDemo && <span className="badge">Demonstração</span>}
                      </div>
                      <p className="muted small">Conta: {record.userId?.name || 'Indisponível'} · {record.userId?.email || 'sem e-mail'}</p>
                      <p className="muted small">
                        {record.clientName ? `Cliente: ${record.clientName} · ` : ''}{record.clientAddress ? `Endereço do cliente: ${record.clientAddress} · ` : ''}{record.address ? `Endereço da obra: ${record.address} · ` : ''}{record.status || 'ativa'} · {formatDate(record.createdAt)}
                      </p>
                    </article>
                  ))}
                  {adminSection === 'budgets' && adminRecords.map((record) => (
                    <article className="list-item admin-record" key={record._id}>
                      <div className="row-between">
                        <h3>{record.title || 'Orçamento sem título'}</h3>
                        {record.userId?.isDemo && <span className="badge">Demonstração</span>}
                      </div>
                      <p className="muted small">
                        Conta: {record.userId?.name || 'Indisponível'} · {record.userId?.email || 'sem e-mail'}
                      </p>
                      <p className="muted small">
                        {record.kind} · {record.status} · {record.clientName ? `Cliente: ${record.clientName} · ` : ''}{formatDate(record.createdAt)}
                      </p>
                      <button type="button" className="btn ghost" onClick={() => toggleAdminBudget(record._id)}>
                        {adminBudgetDetailId === record._id ? 'Ocultar detalhes' : 'Ver orçamento e itens'}
                      </button>
                      {adminBudgetDetailId === record._id && (
                        <div className="admin-budget-detail">
                          {adminBudgetDetailLoading && <p className="muted" role="status">Carregando itens…</p>}
                          {adminBudgetDetailError && <p className="error" role="alert">{adminBudgetDetailError}</p>}
                          {adminBudgetDetail && (
                            <>
                              {adminBudgetDetail.budget.notes && <p>{adminBudgetDetail.budget.notes}</p>}
                              {adminBudgetDetail.items.length === 0 && <p className="muted">Este orçamento não tem itens.</p>}
                              {adminBudgetDetail.items.map((item) => (
                                <div className="row-between admin-budget-item" key={item._id}>
                                  <span>{item.label} · {formatBR(Number(item.qty) || 0)} {item.unit || ''}</span>
                                  <strong>{brl(item.total)}</strong>
                                </div>
                              ))}
                              <div className="row-between admin-budget-total">
                                <span>Materiais: {brl(adminBudgetDetail.itemsTotal)} · Mão de obra: {brl(adminBudgetDetail.laborTotal)}</span>
                                <strong>Total: {brl(adminBudgetDetail.total)}</strong>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
                <div className="row-between admin-pagination">
                  <button type="button" className="btn ghost" disabled={adminPage <= 1} onClick={() => setAdminPage((page) => page - 1)}>
                    Anterior
                  </button>
                  <span className="muted small">
                    Página {adminListData.page} de {Math.max(1, adminListData.pages)} · {adminListData.total} registros
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={adminPage >= adminListData.pages}
                    onClick={() => setAdminPage((page) => page + 1)}
                  >
                    Próxima
                  </button>
                </div>
              </>
            )}
          </section>
        </main>
      )}

      {tab === 'calculadoras' && (
        <>
        <section className="selected-calc-card" aria-live="polite">
          <CalculatorIcon id={selectedCalc.id} />
          <div>
            <p className="eyebrow">Calculadora em uso — resumo sempre visível</p>
            <h2>{selectedCalc.name}</h2>
            <p>{CALCULATOR_DESCRIPTIONS[selectedCalc.id] || selectedCalc.group} · resultado logo abaixo das opções</p>
          </div>
        </section>
        <p className="intro-copy">Escolha o cálculo, meça, confira o material e monte o orçamento na hora.</p>
        <div className="layout">
          <aside aria-label="Menu de calculadoras">
            <div className="field calculator-search">
              <label htmlFor="calculator-search">Buscar calculadora</label>
              <input
                id="calculator-search"
                type="search"
                value={calculatorSearch}
                onChange={(e) => {
                  const search = e.target.value;
                  setCalculatorSearch(search);
                  if (search.trim()) {
                    setExpandedGroups(Object.fromEntries(CALCULATOR_GROUPS.map((group) => [group, true])));
                  }
                }}
                placeholder="Ex.: parede, piso, telhado"
              />
            </div>
            {CALCULATOR_GROUPS.map((group) => {
              const allInGroup = CALCULATORS.filter((c) => c.group === group);
              const list = allInGroup.filter((calc) => (
                !searchTerm
                || normalizeSearchText(`${calc.name} ${CALCULATOR_DESCRIPTIONS[calc.id] || calc.group} ${calc.group}`).includes(searchTerm)
              ));
              if (searchTerm && list.length === 0) return null;
              const open = !!expandedGroups[group];
              const hasSelected = allInGroup.some((calc) => calc.id === selectedCalcId);
              return (
                <section className={`group${hasSelected ? ' has-selected' : ''}`} key={group}>
                  <button type="button" className="group-toggle" onClick={() => toggleGroup(group)} aria-expanded={open}>
                    <span className="group-heading">
                      <span className="group-title">
                        <GroupIcon group={group} />
                        <strong>{group}</strong>
                      </span>
                      <span className="group-description">{GROUP_DESCRIPTIONS[group] || `${list.length} calculadoras`}</span>
                    </span>
                    <span className="group-trailing">
                      {hasSelected && <span className="count active-count">Em uso</span>}
                      <span className="count" aria-hidden="true">{open ? '⌃' : '⌄'}</span>
                    </span>
                  </button>
                  {open && (
                    <div className="group-items">
                      {list.map((calc) => (
                        <button
                          key={calc.id}
                          type="button"
                          className={`calc-btn${calc.id === selectedCalcId ? ' active' : ''}`}
                          onClick={() => selectCalculator(calc)}
                          aria-pressed={calc.id === selectedCalcId}
                        >
                          <CalculatorIcon id={calc.id} />
                          <strong>{calc.name}</strong>
                          <span>{CALCULATOR_DESCRIPTIONS[calc.id] || calc.group}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
            {searchTerm && !CALCULATORS.some((calc) => (
              normalizeSearchText(`${calc.name} ${CALCULATOR_DESCRIPTIONS[calc.id] || calc.group} ${calc.group}`).includes(searchTerm)
            )) && <p className="muted" role="status">Nenhuma calculadora encontrada. Tente outro termo.</p>}
            <p className="muted small">Decimais podem ser digitados com vírgula (ex.: 2,5). Nenhum preço é sugerido: preços só entram no orçamento, digitados por você.</p>
          </aside>

          <main>
            <section className="card">
              <div className="calculator-form-heading">
                <div>
                  <p className="eyebrow">Medidas e opções</p>
                  <h2>{selectedCalc.name}</h2>
                </div>
              </div>
              <div className="grid2">
                {selectedCalc.inputs.filter((input) => !input.showWhen || values[input.showWhen.key] !== input.showWhen.not).map((input) => (
                  <div className="field" key={input.key}>
                    <label htmlFor={`calc-${input.key}`}>{input.label}</label>
                    {input.type === 'select' ? (
                      <select
                        id={`calc-${input.key}`}
                        value={values[input.key] ?? ''}
                        onChange={(e) => updateCalculatorValue(input.key, e.target.value)}
                      >
                        {input.options.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`calc-${input.key}`}
                        type="text"
                        inputMode="decimal"
                        value={values[input.key] ?? ''}
                        onChange={(e) => updateCalculatorValue(input.key, e.target.value)}
                        placeholder="Ex.: 2,5"
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="field">
                <label htmlFor="loss">Margem de perda: {clampLoss(lossPct)}%</label>
                <div className="loss-row">
                  <input
                    id="loss"
                    type="range"
                    min="5"
                    max="10"
                    step="1"
                    value={clampLoss(lossPct)}
                    onChange={(e) => setLossPct(Number(e.target.value))}
                  />
                  <span className="muted small">5% a 10% (padrão 10%)</span>
                </div>
              </div>
              <div className="row">
                <button type="button" className="btn" onClick={handleCalculate}>Calcular</button>
                {result && (
                  <button type="button" className="btn secondary" onClick={handleAddToBudget}>
                    Adicionar ao orçamento
                  </button>
                )}
              </div>
              {calcError && <p className="error" role="alert">{calcError}</p>}
              {draftMsg && tab === 'calculadoras' && (
                <p
                  className={draftMsgKind === 'error' ? 'error' : draftMsgKind === 'success' ? 'success' : 'muted'}
                  role={draftMsgKind === 'error' ? 'alert' : 'status'}
                >
                  {draftMsg}
                </p>
              )}
            </section>

            {result && (
              <section className="card" aria-label="Resultado">
                <h2 aria-live="polite">Resultado — {selectedCalc.name}</h2>
                <div className="result-list">
                  {result.items.map((item, i) => (
                    <div className={`result-row${i === 0 ? ' featured' : ''}`} key={`${item.label}-${i}`}>
                      <span>{item.label}</span>
                      <strong>{formatBR(Number(item.qty) || 0)} <small>{item.unit}</small></strong>
                    </div>
                  ))}
                </div>
                <h3>Passo a passo</h3>
                <ol className="steps">
                  {result.steps.map((step, i) => (<li key={i}>{step}</li>))}
                </ol>
                {(result.warnings || []).map((w, i) => (
                  <p key={i} className={/ART/i.test(w) ? 'warning art' : 'warning'}>{w}</p>
                ))}
                <p className="notice">{AVISO_ESTRUTURAL}</p>
                <div className="row">
                  <button type="button" className="btn secondary" onClick={handleAddToBudget}>
                    Adicionar ao orçamento
                  </button>
                </div>
              </section>
            )}
          </main>
        </div>
        </>
      )}

      {tab === 'obras' && (
        <main>
          <section className="card">
            <h2>Nova obra</h2>
            <form onSubmit={handleCreateObra} aria-busy={creatingObra}>
              <div className="grid2">
                <div className="field">
                  <label htmlFor="obra-name">Nome da obra *</label>
                  <input id="obra-name" required value={obraForm.name} onChange={(e) => setObraForm({ ...obraForm, name: e.target.value })} placeholder="Ex.: Casa da Rua das Flores" />
                </div>
                <div className="field">
                  <label htmlFor="obra-address">Endereço da obra</label>
                  <input id="obra-address" autoComplete="street-address" value={obraForm.address} onChange={(e) => setObraForm({ ...obraForm, address: e.target.value })} placeholder="Rua, número, bairro e cidade" />
                </div>
                <div className="field">
                  <label htmlFor="obra-client">Cliente — nome</label>
                  <input id="obra-client" value={obraForm.clientName} onChange={(e) => setObraForm({ ...obraForm, clientName: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="obra-client-address">Cliente — endereço</label>
                  <input id="obra-client-address" autoComplete="street-address" value={obraForm.clientAddress} onChange={(e) => setObraForm({ ...obraForm, clientAddress: e.target.value })} placeholder="Rua, número, bairro e cidade" />
                </div>
                <div className="field">
                  <label htmlFor="obra-client-phone">Cliente — WhatsApp</label>
                  <input id="obra-client-phone" type="tel" inputMode="tel" autoComplete="tel" value={obraForm.clientPhone} onChange={(e) => setObraForm({ ...obraForm, clientPhone: e.target.value })} placeholder="(19) 99999-9999" />
                </div>
                <div className="field">
                  <label htmlFor="obra-pro">Profissional — nome</label>
                  <input id="obra-pro" value={obraForm.proName} onChange={(e) => setObraForm({ ...obraForm, proName: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="obra-pro-phone">Profissional — WhatsApp</label>
                  <input id="obra-pro-phone" type="tel" inputMode="tel" autoComplete="tel" value={obraForm.proPhone} onChange={(e) => setObraForm({ ...obraForm, proPhone: e.target.value })} placeholder="(19) 99999-9999" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="obra-notes">Observações</label>
                <textarea id="obra-notes" rows="2" value={obraForm.notes} onChange={(e) => setObraForm({ ...obraForm, notes: e.target.value })} />
              </div>
              <button className="btn" type="submit" disabled={creatingObra}>
                {creatingObra ? 'Criando…' : 'Criar obra'}
              </button>
              {obraMsg && (
                <p className={obraMsgKind === 'error' ? 'error' : 'success'} role={obraMsgKind === 'error' ? 'alert' : 'status'}>
                  {obraMsg}
                </p>
              )}
            </form>
          </section>

          <section className="card" aria-busy={obrasLoading}>
            <h2>Minhas obras{!obrasLoading && !obrasError ? ` (${obras.length})` : ''}</h2>
            {obrasLoading && <p className="muted" role="status">Carregando obras…</p>}
            {obrasError && (
              <div>
                <p className="error" role="alert">{obrasError}</p>
                <button type="button" className="btn ghost" onClick={refreshObras}>Tentar carregar novamente</button>
              </div>
            )}
            {!obrasLoading && !obrasError && obras.length === 0 && <p className="muted">Nenhuma obra ainda. Crie a primeira acima.</p>}
            {obras.map((obra) => (
              <article className="list-item" key={obra._id}>
                <h4>{obra.name}</h4>
                <p className="muted small">
                  {obra.address ? `Endereço da obra: ${obra.address} · ` : ''}{obra.clientName ? `Cliente: ${obra.clientName}` : ''}{obra.clientAddress ? ` · Endereço do cliente: ${obra.clientAddress}` : ''}{obra.status ? ` · ${obra.status}` : ''}
                </p>
                <div className="row">
                  <button type="button" className="btn ghost" onClick={() => { setDraft({ ...EMPTY_DRAFT, obraId: obra._id, clientName: obra.clientName || '', clientPhone: obra.clientPhone || '', proName: obra.proName || '', proPhone: obra.proPhone || '' }); setTab('orcamentos'); }}>
                    Novo orçamento para esta obra
                  </button>
                </div>
              </article>
            ))}
          </section>
        </main>
      )}

      {tab === 'orcamentos' && (
        <main>
          <section className="card" aria-busy={savingDraft}>
            <h2>Orçamento em elaboração</h2>
            {isDemo && (
              <p className={demoLimitReached ? 'warning' : 'muted'}>
                Modo Demonstração: {demoUsed} de {DEMO_BUDGET_LIMIT} orçamentos.
                {demoLimitReached
                  ? ' Limite atingido — crie uma conta ou entre com e-mail e senha para criar orçamentos ilimitados.'
                  : ` Restam ${DEMO_BUDGET_LIMIT - demoUsed}.`}
              </p>
            )}
            <p className="muted small">Calcule nas Calculadoras e use “Adicionar ao orçamento”, ou monte os itens aqui. Preços não são sugeridos — digite o preço unitário de cada item.</p>
            <div className="grid2">
              <div className="field">
                <label htmlFor="draft-kind">Tipo</label>
                <select id="draft-kind" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
                  <option value="avulso">Avulso</option>
                  <option value="parte">Por parte de obra</option>
                  <option value="empreita">Empreita</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="draft-title">Título</label>
                <input id="draft-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Ex.: Orçamento — parede da cozinha" />
              </div>
              {draft.kind === 'parte' && (
                <div className="field">
                  <label htmlFor="draft-etapa">Etapa / parte da obra</label>
                  <input id="draft-etapa" value={draft.etapa} onChange={(e) => setDraft({ ...draft, etapa: e.target.value })} placeholder="Ex.: Alvenaria" />
                </div>
              )}
              <div className="field">
                <label htmlFor="draft-obra">Obra (opcional)</label>
                <select id="draft-obra" value={draft.obraId} onChange={(e) => setDraft({ ...draft, obraId: e.target.value })}>
                  <option value="">Avulso — sem obra vinculada</option>
                  {obras.map((o) => (<option key={o._id} value={o._id}>{o.name}</option>))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="draft-client">Cliente — nome</label>
                <input id="draft-client" value={draft.clientName} onChange={(e) => setDraft({ ...draft, clientName: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="draft-client-phone">Cliente — WhatsApp</label>
                <input id="draft-client-phone" type="tel" inputMode="tel" autoComplete="tel" value={draft.clientPhone} onChange={(e) => setDraft({ ...draft, clientPhone: e.target.value })} placeholder="(19) 99999-9999" />
              </div>
              <div className="field">
                <label htmlFor="draft-pro">Profissional — nome</label>
                <input id="draft-pro" value={draft.proName} onChange={(e) => setDraft({ ...draft, proName: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="draft-pro-phone">Profissional — WhatsApp</label>
                <input id="draft-pro-phone" type="tel" inputMode="tel" autoComplete="tel" value={draft.proPhone} onChange={(e) => setDraft({ ...draft, proPhone: e.target.value })} placeholder="(19) 99999-9999" />
              </div>
              <div className="field">
                <label htmlFor="draft-deadline">Prazo (dias)</label>
                <input id="draft-deadline" type="text" inputMode="numeric" value={draft.deadlineDays} onChange={(e) => setDraft({ ...draft, deadlineDays: e.target.value })} placeholder="Ex.: 7" />
              </div>
              <div className="field">
                <label htmlFor="draft-delivery">Data de entrega (opcional)</label>
                <input id="draft-delivery" type="date" value={draft.deliveryDate} onChange={(e) => setDraft({ ...draft, deliveryDate: e.target.value })} />
              </div>
            </div>

            {draft.kind === 'empreita' && (
              <div className="card">
                <h3>Empreita — mão de obra</h3>
                <div className="grid2">
                  <div className="field">
                    <label htmlFor="draft-labor-type">Cobrança</label>
                    <select id="draft-labor-type" value={draft.laborType} onChange={(e) => setDraft({ ...draft, laborType: e.target.value })}>
                      <option value="por_etapa">Por etapa</option>
                      <option value="por_m2">Por m²</option>
                      <option value="fechado">Valor fechado</option>
                    </select>
                  </div>
                  {draft.laborType === 'por_m2' && (
                    <div className="field">
                      <label htmlFor="draft-area">Área (m²)</label>
                      <input id="draft-area" type="text" inputMode="decimal" value={draft.areaM2} onChange={(e) => setDraft({ ...draft, areaM2: e.target.value })} placeholder="Ex.: 10,5" />
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="draft-labor-value">
                      {draft.laborType === 'por_m2' ? 'Valor por m² (R$) — digite' : draft.laborType === 'por_etapa' ? 'Valor da etapa (R$) — digite' : 'Valor fechado (R$) — digite'}
                    </label>
                    <input id="draft-labor-value" type="text" inputMode="decimal" value={draft.laborValue} onChange={(e) => setDraft({ ...draft, laborValue: e.target.value })} placeholder="0,00" />
                  </div>
                </div>
                <p className="muted small">Mão de obra calculada: {brl(draftLaborTotal)} {draft.laborType === 'por_m2' ? `(área × valor por m²)` : ''}</p>
              </div>
            )}

            <h3>Itens ({draft.items.length})</h3>
            {draft.items.length === 0 && <p className="muted">Nenhum item ainda. Calcule algo na aba Calculadoras e toque em “Adicionar ao orçamento”.</p>}
            {draft.items.length > 0 && (
              <div className="table-scroll" role="region" aria-label="Itens do orçamento em elaboração" tabIndex={0}>
              <table className="result-table">
                <thead><tr><th>Item</th><th className="qty">Qtd.</th><th>Preço unit. (R$) — digite</th><th></th></tr></thead>
                <tbody>
                  {draft.items.map((item, i) => (
                    <tr key={i}>
                      <td>{item.label}</td>
                      <td className="qty">{formatBR(Number(item.qty) || 0)} {item.unit}</td>
                      <td>
                        <input
                          aria-label={`Preço unitário de ${item.label}`}
                          type="text"
                          inputMode="decimal"
                          value={item.unitPrice}
                          placeholder="0,00"
                          onChange={(e) => {
                            const next = [...draft.items];
                            next[i] = { ...next[i], unitPrice: e.target.value };
                            setDraft({ ...draft, items: next });
                          }}
                        />
                      </td>
                      <td>
                        <button type="button" className="btn ghost" onClick={() => setDraft({ ...draft, items: draft.items.filter((_, j) => j !== i) })}>Remover</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            {draft.items.length > 0 && (
              <p><strong>Total dos itens: {brl(draftItemsTotal)}</strong>{draft.kind === 'empreita' ? ` + mão de obra ${brl(draftLaborTotal)} = ${brl(draftItemsTotal + draftLaborTotal)}` : ''}</p>
            )}
            <div className="field">
              <label htmlFor="draft-notes">Observações</label>
              <textarea id="draft-notes" rows="2" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
            </div>
            <p className="notice">{AVISO_ESTRUTURAL}</p>
            <p className="muted small">O rascunho fica nesta sessão. Ao recarregar ou fechar a página, o navegador pedirá confirmação para evitar perda acidental.</p>
            <div className="row">
              <button type="button" className="btn" onClick={handleSaveDraft} disabled={demoLimitReached || savingDraft}>
                {savingDraft ? 'Salvando…' : demoLimitReached ? `Limite de ${DEMO_BUDGET_LIMIT} orçamentos atingido` : 'Salvar orçamento'}
              </button>
              <button type="button" className="btn ghost" onClick={handleClearDraft} disabled={savingDraft}>Limpar</button>
            </div>
            {draftMsg && (
              <p
                className={draftMsgKind === 'error' ? 'error' : draftMsgKind === 'success' ? 'success' : 'muted'}
                role={draftMsgKind === 'error' ? 'alert' : 'status'}
              >
                {draftMsg}
              </p>
            )}
          </section>

          <section className="card" aria-busy={budgetsLoading}>
            <h2>Orçamentos salvos{!budgetsLoading && !budgetsError ? ` (${budgets.length})` : ''}</h2>
            {budgetsLoading && <p className="muted" role="status">Carregando orçamentos…</p>}
            {budgetsError && (
              <div>
                <p className="error" role="alert">{budgetsError}</p>
                <button type="button" className="btn ghost" onClick={refreshBudgets}>Tentar carregar novamente</button>
              </div>
            )}
            {!budgetsLoading && !budgetsError && budgets.length === 0 && <p className="muted">Nenhum orçamento salvo ainda.</p>}
            {budgets.map((b) => (
              <article className="list-item" key={b._id}>
                <div className="row-between">
                  <h4>{b.title || 'Orçamento'}</h4>
                  <span className="badge">{b.kind === 'avulso' ? 'Avulso' : b.kind === 'parte' ? `Parte: ${b.etapa || ''}` : 'Empreita'} · {b.status}</span>
                </div>
                <p className="muted small">
                  {b.clientName ? `Cliente: ${b.clientName} · ` : ''}{b.deadlineDays ? `Prazo: ${b.deadlineDays} dias` : ''}
                </p>
                <div className="row">
                  <button type="button" className="btn ghost" onClick={() => openBudget(b._id)}>Abrir / enviar</button>
                  <button type="button" className="btn ghost" onClick={() => handleDeleteBudget(b._id)}>Excluir</button>
                </div>
              </article>
            ))}
          </section>

          {budgetDetail && (
            <section className="card">
              <div className="row-between">
                <h2>{budgetDetail.budget.title || 'Orçamento'}</h2>
                <label className="toggle">
                  <input type="checkbox" checked={showClientMode} onChange={(e) => setShowClientMode(e.target.checked)} />
                  Mostrar ao cliente
                </label>
              </div>
              <p className="muted small">
                {showClientMode
                  ? 'Modo Mostrar ao cliente: preços e total ficam ocultos — só aparecem os quantitativos, o prazo e as observações.'
                  : 'Modo interno: preços e total visíveis. Ative “Mostrar ao cliente” para esconder os valores antes de enviar.'}
                {' '}Status: <strong>{budgetDetail.budget.status}</strong>
              </p>
              <div className="table-scroll" role="region" aria-label="Itens do orçamento" tabIndex={0}>
              <table className="result-table">
                <thead><tr><th>Item</th><th className="qty">Qtd.</th>{!showClientMode && <><th className="qty">Preço unit.</th><th className="qty">Subtotal</th></>}</tr></thead>
                <tbody>
                  {(budgetDetail.items || []).map((item) => (
                    <tr key={item._id}>
                      <td>{item.label}</td>
                      <td className="qty">{formatBR(Number(item.qty) || 0)} {item.unit}</td>
                      {!showClientMode && (
                        <>
                          <td className="qty">{brl(item.unitPrice)}</td>
                          <td className="qty">{brl(item.total)}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              {!showClientMode && (
                <p>
                  Itens: {brl(budgetDetail.itemsTotal || 0)}
                  {(budgetDetail.laborTotal ? ` · Mão de obra: ${brl(budgetDetail.laborTotal)}` : '')}
                  {' · '}<strong>Total: {brl(budgetDetail.total || 0)}</strong>
                </p>
              )}
              {budgetDetail.budget.deadlineDays && <p>Prazo: {budgetDetail.budget.deadlineDays} dias</p>}
              <p className="notice">{AVISO_ESTRUTURAL}</p>

              <div className="logo-upload">
                <div className="field">
                  <label htmlFor="budget-professional-logo">Logo do profissional (PNG ou JPG)</label>
                  <input
                    id="budget-professional-logo"
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={handleProfessionalLogoUpload}
                  />
                </div>
                {professionalLogo.ownerId === user?.id && professionalLogo.dataUrl && (
                  <div className="logo-preview">
                    <img src={professionalLogo.dataUrl} alt="Prévia da logo do profissional" />
                    <button type="button" className="btn ghost" onClick={removeProfessionalLogo}>Remover logo</button>
                  </div>
                )}
                {logoNotice.text && (
                  <p className={logoNotice.kind === 'error' ? 'error small' : 'muted small'} role={logoNotice.kind === 'error' ? 'alert' : 'status'}>
                    {logoNotice.text}
                  </p>
                )}
              </div>

              <h3>Enviar por WhatsApp</h3>
              <div className="radio-row" role="radiogroup" aria-label="Enviar para">
                <label><input type="radio" name="wa-target" checked={waTarget === 'cliente'} onChange={() => setWaTarget('cliente')} /> Só o cliente{budgetDetail.budget.clientPhone ? ` (${budgetDetail.budget.clientPhone})` : ' — sem WhatsApp cadastrado'}</label>
                <label><input type="radio" name="wa-target" checked={waTarget === 'profissional'} onChange={() => setWaTarget('profissional')} /> Só o profissional{budgetDetail.budget.proPhone ? ` (${budgetDetail.budget.proPhone})` : ' — sem WhatsApp cadastrado'}</label>
                <label><input type="radio" name="wa-target" checked={waTarget === 'ambos'} onChange={() => setWaTarget('ambos')} /> Cliente e profissional (cópia para os dois)</label>
              </div>
              <div className="field">
                <label htmlFor="wa-preview">Prévia do texto — confira antes de abrir o WhatsApp</label>
                <textarea id="wa-preview" className="preview" readOnly value={waPreview} />
              </div>
              <div className="row">
                <button type="button" className="btn" onClick={openWhatsApp}>Abrir WhatsApp</button>
                <button type="button" className="btn secondary" onClick={handleDownloadBudgetPdf}>Baixar PDF</button>
                <button type="button" className="btn secondary" onClick={() => handleBudgetStatus('enviado')}>Marcar como enviado</button>
                <button type="button" className="btn ghost" onClick={() => handleBudgetStatus('aprovado')}>Marcar como aprovado</button>
              </div>
              {pdfNotice && <p className="error small" role="alert">{pdfNotice}</p>}
              {waSentNote && (
                <p className={waSentNoteKind === 'error' ? 'error' : 'muted'} role={waSentNoteKind === 'error' ? 'alert' : 'status'}>
                  {waSentNote}
                </p>
              )}
              {waTarget === 'ambos' && budgetDetail.budget.proPhone && (
                <p className="small">
                  Cópia para o profissional:{' '}
                  <a href={waLink(budgetDetail.budget.proPhone, waPreview)} target="_blank" rel="noreferrer">
                    abrir WhatsApp do profissional
                  </a>
                </p>
              )}
              {waTarget === 'ambos' && budgetDetail.budget.clientPhone && (
                <p className="small">
                  Cliente:{' '}
                  <a href={waLink(budgetDetail.budget.clientPhone, waPreview)} target="_blank" rel="noreferrer">
                    abrir WhatsApp do cliente
                  </a>
                </p>
              )}
            </section>
          )}
        </main>
      )}

      {tab === 'assinatura' && !user.isAdmin && (
        <main>
          <section className="card" aria-busy={billingLoading}>
            <p className="eyebrow">Opcional</p>
            <h2>Assinatura da Calculadora de Obra</h2>
            <p className="muted">
              Nesta etapa, assinar é opcional e <strong>não bloqueia os recursos que você já usa</strong>.
              O pagamento é feito no checkout seguro do Asaas; os dados do cartão não passam pela Calculadora.
              A renovação é automática no ciclo escolhido até você cancelar.
            </p>
            {billingLoading && <p className="muted" role="status">Carregando planos…</p>}
            {!billingLoading && !billingConfigured && (
              <p className="warning">A contratação ainda não está configurada neste serviço. Nenhuma cobrança será feita.</p>
            )}
            {subscription && subscription.status !== 'none' && (
              <div className="subscription-status" role="status">
                <strong>Status: {{
                  checkout_pending: 'aguardando conclusão do checkout',
                  pending: 'pendente de confirmação',
                  active: 'ativa',
                  past_due: 'pagamento vencido',
                  canceled: 'cancelada',
                  refunded: 'estornada',
                  checkout_canceled: 'checkout não concluído',
                }[subscription.status] || subscription.status}</strong>
                {subscription.planName && <span>Plano {subscription.planName} — {brl(subscription.value)}</span>}
                {subscription.currentPeriodEnd && <span>Período atual até {formatDate(subscription.currentPeriodEnd)}</span>}
                {subscription.status === 'active' && subscription.nextDueDate && <span>Próxima cobrança em {formatDate(subscription.nextDueDate)}</span>}
              </div>
            )}
            {billingMessage && (
              <p className={billingMessageKind === 'error' ? 'error' : billingMessageKind === 'success' ? 'success' : 'muted'} role={billingMessageKind === 'error' ? 'alert' : 'status'}>
                {billingMessage}
              </p>
            )}
            <div className="plan-grid">
              {billingPlans.map((plan) => {
                const isCurrent = subscription?.planId === plan.id && ['active', 'past_due'].includes(subscription.status);
                return (
                  <article className="plan-card" key={plan.id}>
                    <h3>{plan.name}</h3>
                    <p className="plan-price">{brl(plan.value)}<span> / {plan.periodLabel}</span></p>
                    <p className="muted small">Cartão de crédito, renovação automática a cada {plan.periodLabel}. Cancele quando quiser nesta tela.</p>
                    <button
                      type="button"
                      className="btn btn-block"
                      disabled={!billingConfigured || isDemo || !!billingAction || ['active', 'past_due'].includes(subscription?.status)}
                      onClick={() => handleCheckout(plan.id)}
                    >
                      {isCurrent ? 'Plano atual' : billingAction === plan.id ? 'Abrindo Asaas…' : `Assinar ${plan.name.toLowerCase()}`}
                    </button>
                  </article>
                );
              })}
            </div>
            {isDemo && <p className="muted">Crie uma conta ou entre com e-mail e senha para contratar. O modo Demonstração não pode assinar.</p>}
            {['active', 'past_due', 'pending'].includes(subscription?.status) && (
              <button type="button" className="btn danger" disabled={!!billingAction} onClick={handleCancelSubscription}>
                {billingAction === 'cancel' ? 'Cancelando…' : 'Cancelar assinatura'}
              </button>
            )}
            <p className="muted small">
              Ao assinar, você concorda com os <a href="/termos.html" target="_blank" rel="noreferrer">Termos de Uso</a>,
              incluindo preço, renovação e cancelamento. Desistência em até 7 dias corridos da contratação pela internet,
              conforme o Código de Defesa do Consumidor.
            </p>
          </section>
        </main>
      )}
      <LegalFooter />
    </div>
  );
}
