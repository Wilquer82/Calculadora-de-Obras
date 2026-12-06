import { useEffect, useMemo, useState } from 'react';
import { CALCULATORS, CALCULATOR_GROUPS, formatBR, parseNumber, clampLoss } from './calculations.js';
import {
  addItem,
  createBudget,
  createObra,
  deleteBudget,
  demo,
  getBudget,
  getToken,
  listBudgets,
  listObras,
  login,
  logout,
  me,
  register,
  updateBudget,
} from './api.js';

const DEMO_BUDGET_LIMIT = 15;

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

function defaultValues(calc) {
  const out = {};
  for (const input of calc.inputs) out[input.key] = input.def ?? '';
  return out;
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

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'cadastro'
  const [authForm, setAuthForm] = useState({ name: '', email: '', whatsapp: '' });
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [tab, setTab] = useState('calculadoras'); // calculadoras | obras | orcamentos
  const [expandedGroups, setExpandedGroups] = useState({ 'Estrutura e fundação': true });
  const [selectedCalcId, setSelectedCalcId] = useState(CALCULATORS[0].id);
  const [values, setValues] = useState(() => defaultValues(CALCULATORS[0]));
  const [lossPct, setLossPct] = useState(10);
  const [result, setResult] = useState(null);
  const [calcError, setCalcError] = useState('');

  const [obras, setObras] = useState([]);
  const [obraForm, setObraForm] = useState({ name: '', address: '', clientName: '', clientPhone: '', proName: '', proPhone: '', notes: '' });
  const [obraMsg, setObraMsg] = useState('');

  const [budgets, setBudgets] = useState([]);
  const [demoLimit, setDemoLimit] = useState(null); // { isDemo, limit, used, remaining } — só no modo Demonstração
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [draftMsg, setDraftMsg] = useState('');
  const [selectedBudgetId, setSelectedBudgetId] = useState('');
  const [budgetDetail, setBudgetDetail] = useState(null);
  const [showClientMode, setShowClientMode] = useState(false);
  const [waTarget, setWaTarget] = useState('cliente'); // cliente | profissional | ambos
  const [waSentNote, setWaSentNote] = useState('');

  const selectedCalc = useMemo(
    () => CALCULATORS.find((c) => c.id === selectedCalcId) || CALCULATORS[0],
    [selectedCalcId],
  );

  useEffect(() => {
    async function boot() {
      if (!getToken()) {
        setCheckingAuth(false);
        return;
      }
      try {
        const data = await me();
        setUser(data.user);
      } catch {
        logout();
        setUser(null);
      } finally {
        setCheckingAuth(false);
      }
    }
    boot();
  }, []);

  useEffect(() => {
    if (!user) return;
    listObras().then(setObras).catch(() => setObras([]));
    refreshBudgets();
  }, [user]);

  async function refreshBudgets() {
    try {
      const data = await listBudgets();
      setBudgets(data.budgets || []);
      setDemoLimit(data.demoLimit || null);
    } catch {
      setBudgets([]);
      setDemoLimit(null);
    }
  }

  // Modo Demonstração: entra sem cadastro, limitado a 15 orçamentos.
  const isDemo = !!user?.isDemo;
  const demoUsed = demoLimit ? demoLimit.used : isDemo ? budgets.length : 0;
  const demoLimitReached = isDemo && demoUsed >= DEMO_BUDGET_LIMIT;

  function toggleGroup(group) {
    setExpandedGroups((prev) => ({ ...prev, [group]: !prev[group] }));
  }

  function selectCalculator(calc) {
    setSelectedCalcId(calc.id);
    setValues(defaultValues(calc));
    setResult(null);
    setCalcError('');
  }

  function handleCalculate() {
    try {
      const out = selectedCalc.compute(values, clampLoss(lossPct));
      if (!out || !Array.isArray(out.items)) throw new Error('A calculadora não retornou itens.');
      setResult(out);
      setCalcError('');
    } catch (err) {
      setResult(null);
      setCalcError(err.message || 'Não foi possível calcular. Confira os valores digitados.');
    }
  }

  function handleAddToBudget() {
    if (!result) return;
    const items = result.items.map((item) => ({
      label: item.label,
      qty: item.qty,
      unit: item.unit,
      unitPrice: '',
      category: selectedCalc.name,
    }));
    setDraft((prev) => ({
      ...prev,
      title: prev.title || selectedCalc.name,
      etapa: prev.etapa || selectedCalc.name,
      items: [...prev.items, ...items],
    }));
    setDraftMsg(`${items.length} item(ns) de "${selectedCalc.name}" adicionados ao orçamento em elaboração. Vá na aba Orçamentos para revisar os preços (digite-os) e salvar.`);
  }

  async function handleAuth(e) {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      if (authMode === 'cadastro') {
        if (!authForm.name.trim()) throw new Error('Informe o nome.');
        const data = await register(authForm);
        if (!data || !data.user) throw new Error('A API não devolveu os dados da conta. Confira a variável VITE_API_URL no Static Site do Render.');
        setUser(data.user);
      } else {
        const data = await login({ email: authForm.email, whatsapp: authForm.whatsapp });
        if (!data || !data.user) throw new Error('A API não devolveu os dados de acesso. Confira a variável VITE_API_URL no Static Site do Render.');
        setUser(data.user);
      }
    } catch (err) {
      setAuthError(err.message || 'Não foi possível entrar. Confira e-mail e WhatsApp.');
    } finally {
      setAuthLoading(false);
    }
  }

  function handleLogout() {
    logout();
    setUser(null);
    setBudgets([]);
    setObras([]);
    setBudgetDetail(null);
    setDemoLimit(null);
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
      setUser(data.user);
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
    setObraMsg('');
    try {
      const obra = await createObra(obraForm);
      setObras((prev) => [obra, ...prev]);
      setObraForm({ name: '', address: '', clientName: '', clientPhone: '', proName: '', proPhone: '', notes: '' });
      setObraMsg('Obra criada.');
    } catch (err) {
      setObraMsg(err.message || 'Não foi possível criar a obra.');
    }
  }

  async function handleSaveDraft() {
    setDraftMsg('');
    if (demoLimitReached) {
      setDraftMsg(`Limite do modo Demonstração atingido: você já criou ${DEMO_BUDGET_LIMIT} orçamentos. Crie uma conta ou entre com e-mail e WhatsApp para criar orçamentos ilimitados.`);
      return;
    }
    if (draft.items.length === 0) {
      setDraftMsg('Adicione itens de uma calculadora antes de salvar o orçamento.');
      return;
    }
    try {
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
      const budget = await createBudget(payload);
      for (const item of draft.items) {
        await addItem(budget._id, {
          category: item.category,
          label: item.label,
          qty: Number(item.qty) || 0,
          unit: item.unit,
          unitPrice: item.unitPrice === '' ? 0 : parseNumber(item.unitPrice, 0),
        });
      }
      setDraft(EMPTY_DRAFT);
      setBudgets((prev) => [budget, ...prev]);
      await refreshBudgets();
      setDraftMsg('Orçamento salvo.');
      await openBudget(budget._id);
    } catch (err) {
      setDraftMsg(err.message || 'Não foi possível salvar o orçamento.');
    }
  }

  async function openBudget(id) {
    setSelectedBudgetId(id);
    try {
      const detail = await getBudget(id);
      setBudgetDetail(detail);
      setWaSentNote('');
    } catch (err) {
      setBudgetDetail(null);
      setDraftMsg(err.message || 'Não foi possível abrir o orçamento.');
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
      setDraftMsg(err.message || 'Não foi possível excluir o orçamento.');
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
      setDraftMsg(err.message || 'Não foi possível atualizar o status.');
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
      setWaSentNote('Cadastre o WhatsApp do destinatário escolhido no orçamento antes de enviar.');
      return;
    }
    window.open(waLink(targets[0].phone, waPreview), '_blank');
    setWaSentNote(
      targets.length > 1
        ? `Abrindo o WhatsApp do ${targets[0].who}. Toque no link do ${targets[1].who} abaixo para enviar a cópia.`
        : `Abrindo o WhatsApp do ${targets[0].who}. Confira a mensagem antes de enviar.`,
    );
  }

  if (checkingAuth) {
    return (
      <div className="app">
        <p>Carregando…</p>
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
          <h2>{authMode === 'cadastro' ? 'Criar conta' : 'Entrar'}</h2>
          <p className="muted">Sem senha: o acesso é por e-mail + WhatsApp.</p>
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
            <div className="field">
              <label htmlFor="auth-whatsapp">WhatsApp</label>
              <input
                id="auth-whatsapp"
                required
                value={authForm.whatsapp}
                onChange={(e) => setAuthForm({ ...authForm, whatsapp: e.target.value })}
                placeholder="(19) 99999-9999"
                autoComplete="tel"
              />
            </div>
            {authError && <p className="error">{authError}</p>}
            <button className="btn btn-block" type="submit" disabled={authLoading}>
              {authLoading ? 'Aguarde…' : authMode === 'cadastro' ? 'Criar conta' : 'Entrar'}
            </button>
          </form>
          <p>
            {authMode === 'cadastro' ? 'Já tem conta? ' : 'Ainda não tem conta? '}
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setAuthMode(authMode === 'cadastro' ? 'login' : 'cadastro');
                setAuthError('');
              }}
            >
              {authMode === 'cadastro' ? 'Entrar' : 'Criar conta'}
            </button>
          </p>
          <p className="muted small">Só quer testar? O modo Demonstração permite criar até {DEMO_BUDGET_LIMIT} orçamentos, sem cadastro.</p>
          <button type="button" className="btn secondary btn-block" onClick={handleDemo} disabled={authLoading}>
            Entrar no modo Demonstração
          </button>
        </main>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>Calculadora de Obra</h1>
          <p>Olá, {user.name}{isDemo ? ' (Modo Demonstração — até 15 orçamentos)' : ''} — quantitativos, obras e orçamentos.</p>
        </div>
        <div className="row">
          <span className="user-line">{user.email}</span>
          <button type="button" className="btn ghost" onClick={handleLogout}>Sair</button>
        </div>
      </header>

      <nav className="tabs" aria-label="Abas principais">
        <button type="button" className={tab === 'calculadoras' ? 'active' : ''} onClick={() => setTab('calculadoras')}>Calculadoras</button>
        <button type="button" className={tab === 'obras' ? 'active' : ''} onClick={() => setTab('obras')}>Obras</button>
        <button type="button" className={tab === 'orcamentos' ? 'active' : ''} onClick={() => setTab('orcamentos')}>Orçamentos</button>
      </nav>

      {tab === 'calculadoras' && (
        <div className="layout">
          <aside aria-label="Menu de calculadoras">
            {CALCULATOR_GROUPS.map((group) => {
              const list = CALCULATORS.filter((c) => c.group === group);
              const open = !!expandedGroups[group];
              return (
                <section className="group" key={group}>
                  <button type="button" className="group-toggle" onClick={() => toggleGroup(group)} aria-expanded={open}>
                    <span>{group}</span>
                    <span className="count">{list.length} · {open ? '▾' : '▸'}</span>
                  </button>
                  {open && (
                    <div className="group-items">
                      {list.map((calc) => (
                        <button
                          key={calc.id}
                          type="button"
                          className={`calc-btn${calc.id === selectedCalcId ? ' active' : ''}`}
                          onClick={() => selectCalculator(calc)}
                        >
                          {calc.name}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
            <p className="muted small">Decimais podem ser digitados com vírgula (ex.: 2,5). Nenhum preço é sugerido: preços só entram no orçamento, digitados por você.</p>
          </aside>

          <main>
            <section className="card">
              <h2>{selectedCalc.name}</h2>
              <p className="muted">{selectedCalc.group}</p>
              <div className="grid2">
                {selectedCalc.inputs.map((input) => (
                  <div className="field" key={input.key}>
                    <label htmlFor={`calc-${input.key}`}>{input.label}</label>
                    {input.type === 'select' ? (
                      <select
                        id={`calc-${input.key}`}
                        value={values[input.key] ?? ''}
                        onChange={(e) => setValues({ ...values, [input.key]: e.target.value })}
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
                        onChange={(e) => setValues({ ...values, [input.key]: e.target.value })}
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
              {calcError && <p className="error">{calcError}</p>}
              {draftMsg && tab === 'calculadoras' && <p className="success">{draftMsg}</p>}
            </section>

            {result && (
              <section className="card" aria-label="Resultado">
                <h2>Resultado — {selectedCalc.name}</h2>
                <table className="result-table">
                  <thead>
                    <tr><th>Item</th><th className="qty">Quantidade</th><th>Unidade</th></tr>
                  </thead>
                  <tbody>
                    {result.items.map((item, i) => (
                      <tr key={i}>
                        <td>{item.label}</td>
                        <td className="qty">{formatBR(Number(item.qty) || 0)}</td>
                        <td>{item.unit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
      )}

      {tab === 'obras' && (
        <main>
          <section className="card">
            <h2>Nova obra</h2>
            <form onSubmit={handleCreateObra}>
              <div className="grid2">
                <div className="field">
                  <label htmlFor="obra-name">Nome da obra *</label>
                  <input id="obra-name" required value={obraForm.name} onChange={(e) => setObraForm({ ...obraForm, name: e.target.value })} placeholder="Ex.: Casa da Rua das Flores" />
                </div>
                <div className="field">
                  <label htmlFor="obra-address">Endereço</label>
                  <input id="obra-address" value={obraForm.address} onChange={(e) => setObraForm({ ...obraForm, address: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="obra-client">Cliente — nome</label>
                  <input id="obra-client" value={obraForm.clientName} onChange={(e) => setObraForm({ ...obraForm, clientName: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="obra-client-phone">Cliente — WhatsApp</label>
                  <input id="obra-client-phone" value={obraForm.clientPhone} onChange={(e) => setObraForm({ ...obraForm, clientPhone: e.target.value })} placeholder="(19) 99999-9999" />
                </div>
                <div className="field">
                  <label htmlFor="obra-pro">Profissional — nome</label>
                  <input id="obra-pro" value={obraForm.proName} onChange={(e) => setObraForm({ ...obraForm, proName: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="obra-pro-phone">Profissional — WhatsApp</label>
                  <input id="obra-pro-phone" value={obraForm.proPhone} onChange={(e) => setObraForm({ ...obraForm, proPhone: e.target.value })} placeholder="(19) 99999-9999" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="obra-notes">Observações</label>
                <textarea id="obra-notes" rows="2" value={obraForm.notes} onChange={(e) => setObraForm({ ...obraForm, notes: e.target.value })} />
              </div>
              <button className="btn" type="submit">Criar obra</button>
              {obraMsg && <p className="muted">{obraMsg}</p>}
            </form>
          </section>

          <section className="card">
            <h2>Minhas obras ({obras.length})</h2>
            {obras.length === 0 && <p className="muted">Nenhuma obra ainda. Crie a primeira acima.</p>}
            {obras.map((obra) => (
              <article className="list-item" key={obra._id}>
                <h4>{obra.name}</h4>
                <p className="muted small">
                  {obra.address ? `${obra.address} · ` : ''}{obra.clientName ? `Cliente: ${obra.clientName} ` : ''}{obra.status ? `· ${obra.status}` : ''}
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
          <section className="card">
            <h2>Orçamento em elaboração</h2>
            {isDemo && (
              <p className={demoLimitReached ? 'warning' : 'muted'}>
                Modo Demonstração: {demoUsed} de {DEMO_BUDGET_LIMIT} orçamentos.
                {demoLimitReached
                  ? ' Limite atingido — crie uma conta ou entre com e-mail e WhatsApp para criar orçamentos ilimitados.'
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
                <input id="draft-client-phone" value={draft.clientPhone} onChange={(e) => setDraft({ ...draft, clientPhone: e.target.value })} placeholder="(19) 99999-9999" />
              </div>
              <div className="field">
                <label htmlFor="draft-pro">Profissional — nome</label>
                <input id="draft-pro" value={draft.proName} onChange={(e) => setDraft({ ...draft, proName: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="draft-pro-phone">Profissional — WhatsApp</label>
                <input id="draft-pro-phone" value={draft.proPhone} onChange={(e) => setDraft({ ...draft, proPhone: e.target.value })} placeholder="(19) 99999-9999" />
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
            )}
            {draft.items.length > 0 && (
              <p><strong>Total dos itens: {brl(draftItemsTotal)}</strong>{draft.kind === 'empreita' ? ` + mão de obra ${brl(draftLaborTotal)} = ${brl(draftItemsTotal + draftLaborTotal)}` : ''}</p>
            )}
            <div className="field">
              <label htmlFor="draft-notes">Observações</label>
              <textarea id="draft-notes" rows="2" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
            </div>
            <p className="notice">{AVISO_ESTRUTURAL}</p>
            <div className="row">
              <button type="button" className="btn" onClick={handleSaveDraft} disabled={demoLimitReached}>
                {demoLimitReached ? `Limite de ${DEMO_BUDGET_LIMIT} orçamentos atingido` : 'Salvar orçamento'}
              </button>
              <button type="button" className="btn ghost" onClick={() => { setDraft(EMPTY_DRAFT); setDraftMsg(''); }}>Limpar</button>
            </div>
            {draftMsg && <p className="muted">{draftMsg}</p>}
          </section>

          <section className="card">
            <h2>Orçamentos salvos ({budgets.length})</h2>
            {budgets.length === 0 && <p className="muted">Nenhum orçamento salvo ainda.</p>}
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
              {!showClientMode && (
                <p>
                  Itens: {brl(budgetDetail.itemsTotal || 0)}
                  {(budgetDetail.laborTotal ? ` · Mão de obra: ${brl(budgetDetail.laborTotal)}` : '')}
                  {' · '}<strong>Total: {brl(budgetDetail.total || 0)}</strong>
                </p>
              )}
              {budgetDetail.budget.deadlineDays && <p>Prazo: {budgetDetail.budget.deadlineDays} dias</p>}
              <p className="notice">{AVISO_ESTRUTURAL}</p>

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
                <button type="button" className="btn secondary" onClick={() => handleBudgetStatus('enviado')}>Marcar como enviado</button>
                <button type="button" className="btn ghost" onClick={() => handleBudgetStatus('aprovado')}>Marcar como aprovado</button>
              </div>
              {waSentNote && <p className="muted">{waSentNote}</p>}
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
    </div>
  );
}
