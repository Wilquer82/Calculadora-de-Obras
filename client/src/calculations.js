// Calculadoras de quantitativo da Calculadora de Obra.
//
// Regras que valem para todas:
// - Decimais com vírgula são aceitos: "2,5" vira 2.5 (parseNumber).
// - Margem de perda ajustável de 5% a 10% (padrão 10%). A perda só é
//   aplicada a quantidades de material, nunca a medidas, degraus ou prazo.
// - NENHUM preço de material é inventado aqui: não há preço em nenhuma
//   calculadora. Preço só existe quando o usuário digita no orçamento.
// - Ferragem (aço) é sempre quantificada em METROS (unit 'm'): o preço
//   unitário no orçamento é R$/m, como o pedreiro compra (barra de 12 m).
//   O peso em kg aparece só no passo a passo, como referência, e nunca
//   como item de orçamento. Onde o aço é estimado em kg/m³ ou kg/m²,
//   a conversão para metros usa Ø 10 mm (0,617 kg/m) como referência.
// - Todo resultado é estimativa de quantitativo, não dimensionamento
//   estrutural (o aviso também aparece em App.jsx, em cada resultado).
//
// Contrato de cada calculadora:
//   { id, group, name, inputs: [{ key, label, type: 'number'|'select',
//     options?, def, step? }],
//     compute(values, lossPct) => { items: [{ label, qty, unit }],
//                                    steps: [string], warnings: [string] } }
// `values` chega com os valores brutos do formulário (string ou número).

export function parseNumber(value, def = 0) {
  if (value === null || value === undefined || value === '') return def;
  if (typeof value === 'number') return Number.isFinite(value) ? value : def;
  const text = String(value).trim();
  // Com vírgula decimal ("1.250,50" ou "2,5"): ponto é milhar, vírgula é decimal.
  // Sem vírgula ("2.5"): ponto já é o decimal, não mexer.
  const cleaned = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : def;
}

export function clampLoss(lossPct) {
  const n = parseNumber(lossPct, 10);
  if (!Number.isFinite(n)) return 10;
  return Math.min(10, Math.max(5, n));
}

export function lossFactor(lossPct) {
  return 1 + clampLoss(lossPct) / 100;
}

/** Quantidade com perda aplicada e arredondada para 2 casas. */
export function withLoss(qty, lossPct) {
  return Math.round(qty * lossFactor(lossPct) * 100) / 100;
}

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function formatBR(n, decimals = 2) {
  const v = Number(n) || 0;
  return v.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

// Peso do aço CA-50 por metro (kg/m), por diâmetro.
export const STEEL_KG_PER_M = {
  4.2: 0.109,
  5: 0.154,
  6.3: 0.245,
  8: 0.395,
  10: 0.617,
  12.5: 0.963,
  16: 1.578,
  20: 2.466,
  25: 3.853,
};

export const STEEL_OPTIONS = Object.keys(STEEL_KG_PER_M).map((d) => ({
  value: d,
  label: `${d.replace('.', ',')} mm`,
}));

// Espessuras usuais de estribo (CA-60/CA-50): 4,2 a 8 mm.
export const STIRRUP_OPTIONS = ['4.2', '5', '6.3', '8'].map((d) => ({
  value: d,
  label: `${d.replace('.', ',')} mm`,
}));

function num(values, key, def = 0) {
  return parseNumber(values ? values[key] : undefined, def);
}

function sel(values, key, def) {
  const v = values ? values[key] : undefined;
  return v === undefined || v === null || v === '' ? def : String(v);
}

const ESTIMATIVA =
  'Estimativa de quantitativo, não dimensionamento estrutural.';

// ---------------------------------------------------------------------------
// 1. Parede / muro
// ---------------------------------------------------------------------------
const parede = {
  id: 'parede',
  group: 'Alvenaria e revestimento',
  name: 'Parede / Muro',
  inputs: [
    { key: 'comprimento', label: 'Comprimento (m)', type: 'number', def: 10, step: 0.1 },
    { key: 'altura', label: 'Altura (m)', type: 'number', def: 3, step: 0.1 },
    {
      key: 'tipo', label: 'Bloco / tijolo', type: 'select', def: 'bloco',
      options: [
        { value: 'bloco', label: 'Bloco 14x19x39 cm — 12,5 un/m²' },
        { value: 'tijolo', label: 'Tijolo 9x14x19 cm — 25 un/m²' },
        { value: 'estrutural', label: 'Bloco estrutural 14x19x39 cm — 12,5 un/m²' },
      ],
    },
    { key: 'aberturas', label: 'Aberturas avulsas a abater (m²)', type: 'number', def: 0, step: 0.1 },
    { key: 'portas', label: 'Portas (un.) — 0,90 x 2,10 m cada', type: 'number', def: 0, step: 1 },
    { key: 'janelas', label: 'Janelas (un.) — 1,20 x 1,20 m cada', type: 'number', def: 0, step: 1 },
    { key: 'portoes', label: 'Portões (un.) — 3,00 x 2,20 m cada', type: 'number', def: 0, step: 1 },
    { key: 'colunasCanto', label: 'Colunas de canto (un.)', type: 'number', def: 0, step: 1 },
    { key: 'colunasIntermediarias', label: 'Colunas intermediárias (un.)', type: 'number', def: 0, step: 1 },
    {
      key: 'secaoColuna', label: 'Seção da coluna', type: 'select', def: '15x15',
      options: [
        { value: '15x15', label: '15 x 15 cm' },
        { value: '15x20', label: '15 x 20 cm' },
        { value: '20x20', label: '20 x 20 cm' },
      ],
    },
    {
      key: 'barrasColuna', label: 'Ferros por coluna (armação)', type: 'select', def: '4',
      options: [
        { value: '2', label: '2 ferros' },
        { value: '3', label: '3 ferros' },
        { value: '4', label: '4 ferros' },
      ],
    },
    { key: 'diametroColuna', label: 'Espessura do ferro da coluna (bitola)', type: 'select', def: '10', options: STEEL_OPTIONS },
    { key: 'espacamentoEstribo', label: 'Espaçamento entre os estribos (cm)', type: 'number', def: 15, step: 1 },
    { key: 'diametroEstribo', label: 'Espessura do estribo (bitola)', type: 'select', def: '4.2', options: STIRRUP_OPTIONS },
    { key: 'vigaAmarracao', label: 'Viga de amarração no topo', type: 'select', def: 'sim', options: [{ value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' }] },
    { key: 'baldrame', label: 'Viga baldrame na base', type: 'select', def: 'nao', options: [{ value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' }] },
  ],
  compute(values, lossPct) {
    const comp = num(values, 'comprimento', 10);
    const alt = num(values, 'altura', 3);
    const tipo = sel(values, 'tipo', 'bloco');
    const unPorM2 = tipo === 'tijolo' ? 25 : 12.5;
    const areaAberturas =
      num(values, 'aberturas', 0) +
      num(values, 'portas', 0) * 1.89 +
      num(values, 'janelas', 0) * 1.44 +
      num(values, 'portoes', 0) * 6.6;
    const areaBruta = comp * alt;
    const areaLiquida = Math.max(0, areaBruta - areaAberturas);
    const unidades = withLoss(areaLiquida * unPorM2, lossPct);
    // Argamassa de assentamento: 0,02 m³ por m² de parede.
    const argamassaM3 = withLoss(areaLiquida * 0.02, lossPct);
    const items = [
      { label: tipo === 'tijolo' ? 'Tijolos 9x14x19 cm' : tipo === 'estrutural' ? 'Blocos estruturais 14x19x39 cm' : 'Blocos 14x19x39 cm', qty: unidades, unit: 'un' },
      { label: 'Argamassa de assentamento', qty: argamassaM3, unit: 'm³' },
    ];
    const steps = [
      `Área bruta: ${formatBR(comp)} m × ${formatBR(alt)} m = ${formatBR(areaBruta)} m².`,
      `Aberturas a abater: ${formatBR(areaAberturas)} m² (avulsas + portas 1,89 m² + janelas 1,44 m² + portões 6,60 m² cada).`,
      `Área líquida: ${formatBR(areaBruta)} − ${formatBR(areaAberturas)} = ${formatBR(areaLiquida)} m².`,
      `Blocos/tijolos: ${formatBR(areaLiquida)} m² × ${formatBR(unPorM2, 1)} un/m² = ${formatBR(areaLiquida * unPorM2, 1)} un, com perda de ${clampLoss(lossPct)}% = ${formatBR(unidades, 1)} un.`,
      `Argamassa: ${formatBR(areaLiquida)} m² × 0,02 m³/m² = ${formatBR(areaLiquida * 0.02)} m³, com perda = ${formatBR(argamassaM3)} m³.`,
    ];
    const warnings = [ESTIMATIVA];
    const nCanto = num(values, 'colunasCanto', 0);
    const nInter = num(values, 'colunasIntermediarias', 0);
    const nCol = nCanto + nInter;
    if (nCol > 0) {
      const [l, p] = sel(values, 'secaoColuna', '15x15').split('x').map((s) => parseNumber(s, 15) / 100);
      const volCol = nCol * l * p * alt;
      const barras = num(values, 'barrasColuna', 4);
      const diamCol = sel(values, 'diametroColuna', '10');
      const kgMCol = STEEL_KG_PER_M[diamCol] || 0.617;
      const esp = Math.max(5, num(values, 'espacamentoEstribo', 15)) / 100;
      const perEstribo = 2 * (l + p);
      // Mesma configuração para colunas de canto e intermediárias:
      // aço por coluna, estribos pelo espaçamento e total em metros.
      const acoPorColuna = withLoss(barras * alt, lossPct);
      const acoCantoM = withLoss(nCanto * barras * alt, lossPct);
      const acoInterM = withLoss(nInter * barras * alt, lossPct);
      const acoM = withLoss(nCol * barras * alt, lossPct);
      const acoKg = withLoss(nCol * barras * alt * kgMCol, lossPct);
      const estribosPorColuna = Math.ceil(alt / esp);
      const nEstribos = nCol * estribosPorColuna;
      const diamEst = sel(values, 'diametroEstribo', '4.2');
      const kgMEst = STEEL_KG_PER_M[diamEst] || 0.109;
      const estribosM = withLoss(nEstribos * perEstribo, lossPct);
      const pesoEstribos = withLoss(nEstribos * perEstribo * kgMEst, lossPct);
      const barrasEst12m = Math.ceil(estribosM / 12);
      const barras12m = Math.ceil(acoM / 12);
      items.push({ label: 'Concreto das colunas', qty: round2(volCol), unit: 'm³' });
      if (nCanto > 0) items.push({ label: `Aço Ø ${diamCol.replace('.', ',')} mm — colunas de canto`, qty: acoCantoM, unit: 'm' });
      if (nInter > 0) items.push({ label: `Aço Ø ${diamCol.replace('.', ',')} mm — colunas intermediárias`, qty: acoInterM, unit: 'm' });
      items.push(
        { label: `Estribos Ø ${diamEst.replace('.', ',')} mm das colunas`, qty: nEstribos, unit: 'un' },
        { label: 'Comprimento total dos estribos das colunas', qty: estribosM, unit: 'm' },
        { label: 'Barras de 12 m para os estribos das colunas', qty: barrasEst12m, unit: 'un' },
      );
      steps.push(`Colunas: ${formatBR(nCol, 0)} no total (${formatBR(nCanto, 0)} de canto + ${formatBR(nInter, 0)} intermediárias) × (${formatBR(l * 100, 0)} × ${formatBR(p * 100, 0)} cm) × ${formatBR(alt)} m = ${formatBR(volCol)} m³ de concreto.`);
      steps.push(`Aço por coluna: ${formatBR(barras, 0)} ferros Ø ${diamCol.replace('.', ',')} mm × ${formatBR(alt)} m = ${formatBR(acoPorColuna)} m, com perda.`);
      if (nCanto > 0) steps.push(`Aço — colunas de canto: ${formatBR(nCanto, 0)} × ${formatBR(acoPorColuna)} m = ${formatBR(acoCantoM)} m.`);
      if (nInter > 0) steps.push(`Aço — colunas intermediárias: ${formatBR(nInter, 0)} × ${formatBR(acoPorColuna)} m = ${formatBR(acoInterM)} m.`);
      steps.push(`Total de aço das colunas: ${formatBR(acoM)} m (peso de referência: ${formatBR(acoKg)} kg) — ${formatBR(barras12m, 0)} barras de 12 m a comprar.`);
      steps.push(`Estribos Ø ${diamEst.replace('.', ',')} mm: 1 a cada ${formatBR(esp * 100, 0)} cm → ${formatBR(estribosPorColuna, 0)} por coluna × ${formatBR(nCol, 0)} colunas = ${formatBR(nEstribos, 0)} estribos; perímetro ${formatBR(perEstribo)} m cada = ${formatBR(estribosM)} m no total, com perda (peso de referência: ${formatBR(pesoEstribos)} kg) = ${formatBR(barrasEst12m, 0)} barras de 12 m.`);
      warnings.push('Coluna não dimensiona a estrutura: seção e aço aqui são só quantitativo. Pilar e viga precisam de projeto estrutural.');
    }
    if (sel(values, 'vigaAmarracao', 'sim') === 'sim') {
      const vol = comp * 0.15 * 0.2;
      items.push({ label: 'Concreto da viga de amarração (15x20 cm)', qty: round2(vol), unit: 'm³' });
      steps.push(`Viga de amarração: ${formatBR(comp)} m × 0,15 m × 0,20 m = ${formatBR(vol)} m³.`);
    }
    if (sel(values, 'baldrame', 'nao') === 'sim') {
      const vol = comp * 0.15 * 0.3;
      items.push({ label: 'Concreto da viga baldrame (15x30 cm)', qty: round2(vol), unit: 'm³' });
      steps.push(`Viga baldrame: ${formatBR(comp)} m × 0,15 m × 0,30 m = ${formatBR(vol)} m³.`);
    }
    return { items, steps, warnings };
  },
};

// ---------------------------------------------------------------------------
// 2. Concreto
// ---------------------------------------------------------------------------
const TRACOS = {
  '1:2:3': { cimento: 350, areia: 0.5, brita: 0.7, agua: 175, uso: 'estrutural (lajes, vigas, pilares)' },
  '1:2:4': { cimento: 300, areia: 0.45, brita: 0.8, agua: 165, uso: 'estrutural leve / fundação' },
  '1:3:3': { cimento: 280, areia: 0.55, brita: 0.65, agua: 170, uso: 'contrapiso / enchimento' },
  '1:2.5:3.5': { cimento: 320, areia: 0.48, brita: 0.75, agua: 170, uso: 'estrutural' },
};

const concreto = {
  id: 'concreto',
  group: 'Estrutura e fundação',
  name: 'Concreto',
  inputs: [
    { key: 'volume', label: 'Volume de concreto (m³)', type: 'number', def: 1, step: 0.1 },
    {
      key: 'traco', label: 'Traço (cimento : areia : brita)', type: 'select', def: '1:2:3',
      options: Object.keys(TRACOS).map((t) => ({ value: t, label: `${t} — ${TRACOS[t].uso}` })),
    },
  ],
  compute(values, lossPct) {
    const vol = num(values, 'volume', 1);
    const traco = TRACOS[sel(values, 'traco', '1:2:3')] || TRACOS['1:2:3'];
    const volPerda = vol * lossFactor(lossPct);
    const cimentoKg = withLoss(vol * traco.cimento, lossPct);
    const items = [
      { label: 'Cimento', qty: cimentoKg, unit: 'kg' },
      { label: 'Cimento (sacos de 50 kg)', qty: Math.ceil(cimentoKg / 50), unit: 'sc' },
      { label: 'Areia', qty: withLoss(vol * traco.areia, lossPct), unit: 'm³' },
      { label: 'Brita', qty: withLoss(vol * traco.brita, lossPct), unit: 'm³' },
      { label: 'Água', qty: withLoss(vol * traco.agua, lossPct), unit: 'L' },
    ];
    const steps = [
      `Volume com perda de ${clampLoss(lossPct)}%: ${formatBR(vol)} m³ × ${formatBR(lossFactor(lossPct))} = ${formatBR(volPerda)} m³.`,
      `Traço ${sel(values, 'traco', '1:2:3')}: ${traco.cimento} kg de cimento, ${formatBR(traco.areia)} m³ de areia, ${formatBR(traco.brita)} m³ de brita e ${traco.agua} L de água por m³.`,
      `Cimento: ${formatBR(vol)} × ${traco.cimento} = ${formatBR(vol * traco.cimento, 0)} kg, com perda = ${formatBR(cimentoKg, 0)} kg (${Math.ceil(cimentoKg / 50)} sacos de 50 kg).`,
    ];
    return { items, steps, warnings: [ESTIMATIVA, 'O traço é uma referência de consumo; a resistência (fck) depende do projeto estrutural e do controle da obra.'] };
  },
};

// ---------------------------------------------------------------------------
// 3. Reboco
// ---------------------------------------------------------------------------
const reboco = {
  id: 'reboco',
  group: 'Alvenaria e revestimento',
  name: 'Reboco',
  inputs: [
    { key: 'area', label: 'Área a rebocar (m²)', type: 'number', def: 10, step: 0.5 },
    { key: 'espessura', label: 'Espessura (cm)', type: 'number', def: 2, step: 0.5 },
    {
      key: 'traco', label: 'Traço', type: 'select', def: '1:4',
      options: [
        { value: '1:4', label: '1:4 (cimento : areia) — interno' },
        { value: '1:3', label: '1:3 (cimento : areia) — externo' },
      ],
    },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 10);
    const esp = num(values, 'espessura', 2) / 100;
    const vol = area * esp;
    // Argamassa 1:4 ≈ 300 kg cimento/m³; 1:3 ≈ 360 kg/m³. Areia ≈ 1,05 m³/m³.
    const cimPorM3 = sel(values, 'traco', '1:4') === '1:3' ? 360 : 300;
    const cimentoKg = withLoss(vol * cimPorM3, lossPct);
    const items = [
      { label: 'Argamassa de reboco', qty: withLoss(vol, lossPct), unit: 'm³' },
      { label: 'Cimento', qty: cimentoKg, unit: 'kg' },
      { label: 'Cimento (sacos de 50 kg)', qty: Math.ceil(cimentoKg / 50), unit: 'sc' },
      { label: 'Areia', qty: withLoss(vol * 1.05, lossPct), unit: 'm³' },
    ];
    return {
      items,
      steps: [
        `Volume de argamassa: ${formatBR(area)} m² × ${formatBR(esp * 100, 1)} cm = ${formatBR(vol)} m³.`,
        `Cimento (traço ${sel(values, 'traco', '1:4')}, ${cimPorM3} kg/m³): ${formatBR(vol)} × ${cimPorM3} = ${formatBR(vol * cimPorM3, 0)} kg, com perda de ${clampLoss(lossPct)}% = ${formatBR(cimentoKg, 0)} kg.`,
        `Areia: ${formatBR(vol)} m³ × 1,05 = ${formatBR(vol * 1.05)} m³, com perda = ${formatBR(withLoss(vol * 1.05, lossPct))} m³.`,
      ],
      warnings: [ESTIMATIVA],
    };
  },
};

// ---------------------------------------------------------------------------
// 4. Contrapiso
// ---------------------------------------------------------------------------
const contrapiso = {
  id: 'contrapiso',
  group: 'Alvenaria e revestimento',
  name: 'Contrapiso',
  inputs: [
    { key: 'area', label: 'Área (m²)', type: 'number', def: 10, step: 0.5 },
    { key: 'espessura', label: 'Espessura (cm)', type: 'number', def: 3, step: 0.5 },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 10);
    const esp = num(values, 'espessura', 3) / 100;
    const vol = area * esp;
    const cimentoKg = withLoss(vol * 300, lossPct);
    return {
      items: [
        { label: 'Argamassa de contrapiso', qty: withLoss(vol, lossPct), unit: 'm³' },
        { label: 'Cimento', qty: cimentoKg, unit: 'kg' },
        { label: 'Cimento (sacos de 50 kg)', qty: Math.ceil(cimentoKg / 50), unit: 'sc' },
        { label: 'Areia', qty: withLoss(vol * 1.05, lossPct), unit: 'm³' },
      ],
      steps: [
        `Volume: ${formatBR(area)} m² × ${formatBR(esp * 100, 1)} cm = ${formatBR(vol)} m³.`,
        `Cimento (300 kg/m³ de argamassa 1:4): ${formatBR(vol * 300, 0)} kg, com perda de ${clampLoss(lossPct)}% = ${formatBR(cimentoKg, 0)} kg.`,
      ],
      warnings: [ESTIMATIVA],
    };
  },
};

// ---------------------------------------------------------------------------
// 5. Ferragem
// ---------------------------------------------------------------------------
const ferragem = {
  id: 'ferragem',
  group: 'Estrutura e fundação',
  name: 'Ferragem (aço)',
  inputs: [
    { key: 'diametro', label: 'Diâmetro da barra', type: 'select', def: '10', options: STEEL_OPTIONS },
    { key: 'barras', label: 'Quantidade de barras', type: 'number', def: 10, step: 1 },
    { key: 'comprimentoBarra', label: 'Comprimento de cada barra (m)', type: 'number', def: 12, step: 0.5 },
    { key: 'estribos', label: 'Estribos (un.) — opcional', type: 'number', def: 0, step: 1 },
    { key: 'perimetroEstribo', label: 'Perímetro de cada estribo (m)', type: 'number', def: 0.6, step: 0.05 },
    { key: 'diametroEstribo', label: 'Espessura do estribo (bitola)', type: 'select', def: '4.2', options: STIRRUP_OPTIONS },
  ],
  compute(values, lossPct) {
    const diam = sel(values, 'diametro', '10');
    const kgM = STEEL_KG_PER_M[diam] || 0.617;
    const barras = num(values, 'barras', 10);
    const compBarra = num(values, 'comprimentoBarra', 12);
    const totalM = barras * compBarra;
    const peso = withLoss(totalM * kgM, lossPct);
    const items = [
      { label: `Barras Ø ${diam.replace('.', ',')} mm (${formatBR(compBarra)} m cada)`, qty: barras, unit: 'un' },
      { label: 'Comprimento total de aço', qty: withLoss(totalM, lossPct), unit: 'm' },
    ];
    const steps = [
      `Comprimento total: ${formatBR(barras, 0)} barras × ${formatBR(compBarra)} m = ${formatBR(totalM)} m, com perda de ${clampLoss(lossPct)}% = ${formatBR(withLoss(totalM, lossPct))} m.`,
      `Peso de referência (não entra no orçamento): ${formatBR(totalM)} m × ${formatBR(kgM, 3)} kg/m = ${formatBR(totalM * kgM)} kg, com perda de ${clampLoss(lossPct)}% = ${formatBR(peso)} kg.`,
    ];
    const nEst = num(values, 'estribos', 0);
    if (nEst > 0) {
      const per = num(values, 'perimetroEstribo', 0.6);
      const diamEst = sel(values, 'diametroEstribo', '4.2');
      const kgMEst = STEEL_KG_PER_M[diamEst] || 0.109;
      const totalEstM = withLoss(nEst * per, lossPct);
      const pesoEst = withLoss(nEst * per * kgMEst, lossPct);
      const barrasEst12m = Math.ceil(totalEstM / 12);
      items.push({ label: `Estribos Ø ${diamEst.replace('.', ',')} mm`, qty: nEst, unit: 'un' });
      items.push({ label: `Comprimento total dos estribos Ø ${diamEst.replace('.', ',')} mm`, qty: totalEstM, unit: 'm' });
      items.push({ label: 'Barras de 12 m para os estribos', qty: barrasEst12m, unit: 'un' });
      steps.push(`Estribos Ø ${diamEst.replace('.', ',')} mm: ${formatBR(nEst, 0)} × ${formatBR(per)} m = ${formatBR(totalEstM)} m, com perda (peso de referência: ${formatBR(pesoEst)} kg) = ${formatBR(barrasEst12m, 0)} barras de 12 m.`);
    }
    return { items, steps, warnings: [ESTIMATIVA, 'Bitola e quantidade de aço dependem do projeto estrutural; aqui é só o comprimento do que foi digitado.'] };
  },
};

// ---------------------------------------------------------------------------
// 6. Colunas e pilares
// ---------------------------------------------------------------------------
const colunas = {
  id: 'colunas',
  group: 'Estrutura e fundação',
  name: 'Colunas e Pilares',
  inputs: [
    { key: 'quantidade', label: 'Quantidade de colunas', type: 'number', def: 4, step: 1 },
    {
      key: 'secao', label: 'Seção da coluna', type: 'select', def: '15x15',
      options: [
        { value: '15x15', label: '15 x 15 cm' },
        { value: '15x20', label: '15 x 20 cm' },
        { value: '20x20', label: '20 x 20 cm' },
        { value: '20x30', label: '20 x 30 cm' },
        { value: '25x25', label: '25 x 25 cm' },
        { value: '30x30', label: '30 x 30 cm' },
      ],
    },
    { key: 'altura', label: 'Altura de cada coluna (m)', type: 'number', def: 3, step: 0.1 },
    { key: 'barras', label: 'Barras por coluna', type: 'number', def: 4, step: 1 },
    { key: 'diametro', label: 'Diâmetro das barras', type: 'select', def: '10', options: STEEL_OPTIONS },
    { key: 'espacamentoEstribo', label: 'Espaçamento dos estribos (cm)', type: 'number', def: 15, step: 1 },
    { key: 'diametroEstribo', label: 'Espessura do estribo (bitola)', type: 'select', def: '4.2', options: STIRRUP_OPTIONS },
  ],
  compute(values, lossPct) {
    const qtd = num(values, 'quantidade', 4);
    // Seção escolhida (ex.: 15x15, 20x20); orçamentos antigos sem 'secao'
    // usam largura/profundidade salvos.
    const secao = sel(values, 'secao', '');
    const [larg, prof] = secao && secao.includes('x')
      ? secao.split('x').map((v) => parseNumber(v, 15) / 100)
      : [num(values, 'largura', 15) / 100, num(values, 'profundidade', 15) / 100];
    const alt = num(values, 'altura', 3);
    const barras = num(values, 'barras', 4);
    const diam = sel(values, 'diametro', '10');
    const kgM = STEEL_KG_PER_M[diam] || 0.617;
    const vol = qtd * larg * prof * alt;
    const acoM = withLoss(qtd * barras * alt, lossPct);
    const acoKg = withLoss(qtd * barras * alt * kgM, lossPct);
    const esp = Math.max(5, num(values, 'espacamentoEstribo', 15)) / 100;
    const estribos = Math.ceil(qtd * (alt / esp));
    const diamEst = sel(values, 'diametroEstribo', '4.2');
    const kgMEst = STEEL_KG_PER_M[diamEst] || 0.109;
    const perEstribo = 2 * (larg + prof);
    const estribosM = withLoss(estribos * perEstribo, lossPct);
    const pesoEstribos = withLoss(estribos * perEstribo * kgMEst, lossPct);
    const barrasEst12m = Math.ceil(estribosM / 12);
    const formaM2 = qtd * 2 * (larg + prof) * alt;
    return {
      items: [
        { label: 'Concreto das colunas', qty: round2(vol), unit: 'm³' },
        { label: `Aço Ø ${diam.replace('.', ',')} mm`, qty: acoM, unit: 'm' },
        { label: `Estribos Ø ${diamEst.replace('.', ',')} mm`, qty: estribos, unit: 'un' },
        { label: 'Comprimento total dos estribos', qty: estribosM, unit: 'm' },
        { label: 'Barras de 12 m para os estribos', qty: barrasEst12m, unit: 'un' },
        { label: 'Fôrma (madeira)', qty: round2(formaM2), unit: 'm²' },
      ],
      steps: [
        `Concreto: ${formatBR(qtd, 0)} × ${formatBR(larg * 100, 0)} × ${formatBR(prof * 100, 0)} cm × ${formatBR(alt)} m = ${formatBR(vol)} m³.`,
        `Aço: ${formatBR(qtd, 0)} × ${formatBR(barras, 0)} barras × ${formatBR(alt)} m = ${formatBR(acoM)} m, com perda (peso de referência: ${formatBR(acoKg)} kg).`,
        `Estribos Ø ${diamEst.replace('.', ',')} mm: ${formatBR(alt)} m ÷ ${formatBR(esp * 100, 0)} cm por coluna × ${formatBR(qtd, 0)} colunas = ${formatBR(estribos, 0)} un; perímetro ${formatBR(perEstribo)} m cada = ${formatBR(estribosM)} m no total, com perda (peso de referência: ${formatBR(pesoEstribos)} kg) = ${formatBR(barrasEst12m, 0)} barras de 12 m.`,
        `Fôrma: perímetro ${formatBR(2 * (larg + prof))} m × altura ${formatBR(alt)} m × ${formatBR(qtd, 0)} = ${formatBR(formaM2)} m².`,
      ],
      warnings: [ESTIMATIVA, 'Seção, barras e estribos não dimensionam o pilar. Siga o projeto estrutural.'],
    };
  },
};

// ---------------------------------------------------------------------------
// 7. Fundação
// ---------------------------------------------------------------------------
const fundacao = {
  id: 'fundacao',
  group: 'Estrutura e fundação',
  name: 'Fundação',
  inputs: [
    {
      key: 'tipo', label: 'Tipo de fundação', type: 'select', def: 'sapata',
      options: [
        { value: 'sapata', label: 'Sapata' },
        { value: 'baldrame', label: 'Viga baldrame' },
        { value: 'estaca', label: 'Estaca' },
      ],
    },
    { key: 'quantidade', label: 'Quantidade (sapatas / estacas)', type: 'number', def: 4, step: 1 },
    { key: 'largura', label: 'Largura / diâmetro (m)', type: 'number', def: 0.8, step: 0.05 },
    { key: 'comprimento', label: 'Comprimento (m) — sapata / baldrame', type: 'number', def: 0.8, step: 0.05 },
    { key: 'altura', label: 'Altura / profundidade (m)', type: 'number', def: 0.5, step: 0.05 },
  ],
  compute(values, lossPct) {
    const tipo = sel(values, 'tipo', 'sapata');
    const qtd = num(values, 'quantidade', 4);
    const larg = num(values, 'largura', 0.8);
    const comp = num(values, 'comprimento', 0.8);
    const alt = num(values, 'altura', 0.5);
    let vol;
    let escavacao;
    if (tipo === 'estaca') {
      const r = larg / 2;
      vol = qtd * Math.PI * r * r * alt;
      escavacao = vol;
    } else if (tipo === 'baldrame') {
      vol = comp * larg * alt;
      escavacao = comp * (larg + 0.2) * (alt + 0.1);
    } else {
      vol = qtd * larg * comp * alt;
      escavacao = qtd * (larg + 0.2) * (comp + 0.2) * (alt + 0.1);
    }
    const acoKg = withLoss(vol * 80, lossPct);
    // Aço estimado em kg/m³ convertido para metros com Ø 10 mm (0,617 kg/m) de referência.
    const acoM = withLoss((vol * 80) / (STEEL_KG_PER_M[10] || 0.617), lossPct);
    const rotulo = tipo === 'sapata' ? 'Sapatas' : tipo === 'baldrame' ? 'Viga baldrame' : 'Estacas';
    return {
      items: [
        { label: `Concreto — ${rotulo}`, qty: round2(vol), unit: 'm³' },
        { label: 'Escavação', qty: round2(escavacao), unit: 'm³' },
        { label: 'Aço estimado (80 kg/m³, Ø 10 mm ref.)', qty: acoM, unit: 'm' },
      ],
      steps: [
        tipo === 'estaca'
          ? `Estaca: ${formatBR(qtd, 0)} × π × (${formatBR(larg)} ÷ 2)² × ${formatBR(alt)} m = ${formatBR(vol)} m³.`
          : tipo === 'baldrame'
            ? `Baldrame: ${formatBR(comp)} m × ${formatBR(larg)} m × ${formatBR(alt)} m = ${formatBR(vol)} m³.`
            : `Sapata: ${formatBR(qtd, 0)} × ${formatBR(larg)} m × ${formatBR(comp)} m × ${formatBR(alt)} m = ${formatBR(vol)} m³.`,
        `Escavação (com folga de trabalho): ${formatBR(escavacao)} m³.`,
        `Aço (referência de 80 kg/m³, Ø 10 mm — 0,617 kg/m): ${formatBR(vol)} × 80 = ${formatBR(vol * 80, 0)} kg ≈ ${formatBR(acoM)} m, com perda.`,
      ],
      warnings: [ESTIMATIVA, 'O tipo e as dimensões da fundação dependem de sondagem do solo e projeto estrutural.'],
    };
  },
};

// ---------------------------------------------------------------------------
// 8. Vigas
// ---------------------------------------------------------------------------
const vigas = {
  id: 'vigas',
  group: 'Estrutura e fundação',
  name: 'Vigas',
  inputs: [
    { key: 'comprimento', label: 'Comprimento total das vigas (m)', type: 'number', def: 10, step: 0.5 },
    { key: 'largura', label: 'Largura (cm)', type: 'number', def: 15, step: 1 },
    { key: 'altura', label: 'Altura (cm)', type: 'number', def: 30, step: 1 },
    { key: 'barras', label: 'Barras por viga (total)', type: 'number', def: 4, step: 1 },
    { key: 'diametro', label: 'Diâmetro das barras', type: 'select', def: '10', options: STEEL_OPTIONS },
    { key: 'espacamentoEstribo', label: 'Espaçamento dos estribos (cm)', type: 'number', def: 15, step: 1 },
    { key: 'diametroEstribo', label: 'Espessura do estribo (bitola)', type: 'select', def: '4.2', options: STIRRUP_OPTIONS },
  ],
  compute(values, lossPct) {
    const comp = num(values, 'comprimento', 10);
    const larg = num(values, 'largura', 15) / 100;
    const alt = num(values, 'altura', 30) / 100;
    const barras = num(values, 'barras', 4);
    const diam = sel(values, 'diametro', '10');
    const kgM = STEEL_KG_PER_M[diam] || 0.617;
    const vol = comp * larg * alt;
    const acoM = withLoss(barras * comp, lossPct);
    const acoKg = withLoss(barras * comp * kgM, lossPct);
    const esp = Math.max(5, num(values, 'espacamentoEstribo', 15)) / 100;
    const estribos = Math.ceil(comp / esp);
    const diamEst = sel(values, 'diametroEstribo', '4.2');
    const kgMEst = STEEL_KG_PER_M[diamEst] || 0.109;
    const perEstribo = 2 * (larg + alt);
    const estribosM = withLoss(estribos * perEstribo, lossPct);
    const pesoEstribos = withLoss(estribos * perEstribo * kgMEst, lossPct);
    const barrasEst12m = Math.ceil(estribosM / 12);
    const formaM2 = comp * (2 * alt + larg);
    return {
      items: [
        { label: 'Concreto das vigas', qty: round2(vol), unit: 'm³' },
        { label: `Aço Ø ${diam.replace('.', ',')} mm`, qty: acoM, unit: 'm' },
        { label: `Estribos Ø ${diamEst.replace('.', ',')} mm`, qty: estribos, unit: 'un' },
        { label: 'Comprimento total dos estribos', qty: estribosM, unit: 'm' },
        { label: 'Barras de 12 m para os estribos', qty: barrasEst12m, unit: 'un' },
        { label: 'Fôrma (madeira)', qty: round2(formaM2), unit: 'm²' },
      ],
      steps: [
        `Concreto: ${formatBR(comp)} m × ${formatBR(larg * 100, 0)} cm × ${formatBR(alt * 100, 0)} cm = ${formatBR(vol)} m³.`,
        `Aço: ${formatBR(barras, 0)} barras × ${formatBR(comp)} m = ${formatBR(acoM)} m, com perda (peso de referência: ${formatBR(acoKg)} kg).`,
        `Estribos Ø ${diamEst.replace('.', ',')} mm: ${formatBR(comp)} m ÷ ${formatBR(esp * 100, 0)} cm = ${formatBR(estribos, 0)} un; perímetro ${formatBR(perEstribo)} m cada = ${formatBR(estribosM)} m no total, com perda (peso de referência: ${formatBR(pesoEstribos)} kg) = ${formatBR(barrasEst12m, 0)} barras de 12 m.`,
      ],
      warnings: [ESTIMATIVA, 'Seção e aço da viga precisam de projeto estrutural.'],
    };
  },
};

// ---------------------------------------------------------------------------
// 9. Laje
// ---------------------------------------------------------------------------
const laje = {
  id: 'laje',
  group: 'Estrutura e fundação',
  name: 'Laje',
  inputs: [
    { key: 'area', label: 'Área da laje (m²)', type: 'number', def: 20, step: 0.5 },
    {
      key: 'tipo', label: 'Tipo de laje', type: 'select', def: 'macica',
      options: [
        { value: 'macica', label: 'Maciça' },
        { value: 'trelicada', label: 'Treliçada com lajota' },
        { value: 'pre-moldada', label: 'Pré-moldada com vigota' },
      ],
    },
    { key: 'espessura', label: 'Espessura / capa (cm)', type: 'number', def: 10, step: 1 },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 20);
    const tipo = sel(values, 'tipo', 'macica');
    const esp = num(values, 'espessura', 10) / 100;
    const vol = tipo === 'macica' ? area * esp : area * Math.max(esp, 0.04);
    const acoKg = withLoss(area * (tipo === 'macica' ? 10 : 6), lossPct);
    // Aço estimado em kg/m² convertido para metros com Ø 10 mm (0,617 kg/m) de referência.
    const acoM = withLoss((area * (tipo === 'macica' ? 10 : 6)) / (STEEL_KG_PER_M[10] || 0.617), lossPct);
    const items = [
      { label: 'Concreto da laje', qty: withLoss(vol, lossPct), unit: 'm³' },
      { label: 'Aço (malha / treliça, Ø 10 mm ref.)', qty: acoM, unit: 'm' },
      { label: 'Escoramento / fôrma', qty: round2(area), unit: 'm²' },
    ];
    const steps = [
      tipo === 'macica'
        ? `Concreto (maciça): ${formatBR(area)} m² × ${formatBR(esp * 100, 0)} cm = ${formatBR(vol)} m³, com perda = ${formatBR(withLoss(vol, lossPct))} m³.`
        : `Concreto (capa de ${formatBR(Math.max(esp, 0.04) * 100, 0)} cm): ${formatBR(area)} m² × ${formatBR(Math.max(esp, 0.04))} m = ${formatBR(vol)} m³, com perda = ${formatBR(withLoss(vol, lossPct))} m³.`,
      `Aço: ${formatBR(area)} m² × ${tipo === 'macica' ? 10 : 6} kg/m² = ${formatBR(acoKg)} kg ≈ ${formatBR(acoM)} m (Ø 10 mm ref.), com perda.`,
    ];
    if (tipo !== 'macica') {
      const pecas = Math.ceil(withLoss(area * 2, lossPct));
      items.push({ label: tipo === 'trelicada' ? 'Lajotas cerâmicas' : 'Vigotas pré-moldadas (aprox.)', qty: pecas, unit: 'un' });
      steps.push(`Peças: ${formatBR(area)} m² × 2 un/m², com perda = ${formatBR(pecas, 0)} un (verifique o vão e o catálogo do fornecedor).`);
    }
    return { items, steps, warnings: [ESTIMATIVA, 'Vão, espessura e aço da laje dependem de projeto estrutural.'] };
  },
};

// ---------------------------------------------------------------------------
// 10. Escada
// ---------------------------------------------------------------------------
const escada = {
  id: 'escada',
  group: 'Cobertura e circulação',
  name: 'Escada',
  inputs: [
    {
      key: 'tipo', label: 'Tipo de escada', type: 'select', def: 'reta',
      options: [
        { value: 'reta', label: 'Reta (1 lance)' },
        { value: 'l', label: 'Em L (2 lances + patamar)' },
        { value: 'u', label: 'Em U (2 lances + patamar)' },
        { value: 'patamar', label: 'Reta com patamar' },
        { value: 'caracol', label: 'Caracol' },
      ],
    },
    { key: 'altura', label: 'Altura total a vencer (m)', type: 'number', def: 3, step: 0.1 },
    { key: 'espelho', label: 'Espelho — altura do degrau (cm)', type: 'number', def: 17.5, step: 0.5 },
    { key: 'piso', label: 'Piso — profundidade do degrau (cm)', type: 'number', def: 28, step: 1 },
    { key: 'largura', label: 'Largura da escada (m)', type: 'number', def: 1, step: 0.1 },
    { key: 'patamarComprimento', label: 'Comprimento do patamar (m)', type: 'number', def: 1, step: 0.1, showWhen: { key: 'tipo', not: 'reta' } },
    { key: 'patamarLargura', label: 'Largura do patamar (m)', type: 'number', def: 1, step: 0.1, showWhen: { key: 'tipo', not: 'reta' } },
  ],
  compute(values, lossPct) {
    const tipo = sel(values, 'tipo', 'reta');
    const altura = num(values, 'altura', 3);
    const espelhoCm = num(values, 'espelho', 17.5);
    const pisoCm = num(values, 'piso', 28);
    const largura = num(values, 'largura', 1);
    if (altura <= 0 || espelhoCm <= 0 || pisoCm <= 0 || largura <= 0) {
      throw new Error('Altura, espelho, piso e largura da escada devem ser maiores que zero.');
    }
    const degraus = Math.max(1, Math.ceil((altura * 100) / espelhoCm));
    const espelhoReal = (altura * 100) / degraus;
    const projecao = ((degraus - 1) * pisoCm) / 100;
    const inclinada = Math.sqrt(projecao * projecao + altura * altura);
    const hasLanding = ['l', 'u', 'patamar'].includes(tipo);
    const patamarComprimento = hasLanding ? num(values, 'patamarComprimento', 1) : 0;
    const patamarLargura = hasLanding ? num(values, 'patamarLargura', 1) : 0;
    if (hasLanding && (patamarComprimento <= 0 || patamarLargura <= 0)) {
      throw new Error('As dimensões do patamar devem ser maiores que zero.');
    }
    const areaPatamar = patamarComprimento * patamarLargura;
    const vol = inclinada * largura * 0.1 + areaPatamar * 0.1;
    const acoKg = withLoss(vol * 90, lossPct);
    // Aço estimado em kg/m³ convertido para metros com Ø 10 mm (0,617 kg/m) de referência.
    const acoM = withLoss((vol * 90) / (STEEL_KG_PER_M[10] || 0.617), lossPct);
    const areaForma = inclinada * largura + areaPatamar;
    const items = [
      { label: 'Degraus', qty: degraus, unit: 'un' },
      { label: 'Espelho real de cada degrau', qty: round2(espelhoReal), unit: 'cm' },
      { label: 'Projeção horizontal', qty: round2(projecao), unit: 'm' },
      { label: 'Concreto (lance + patamar, 10 cm)', qty: withLoss(vol, lossPct), unit: 'm³' },
      { label: 'Aço estimado (90 kg/m³, Ø 10 mm ref.)', qty: acoM, unit: 'm' },
      { label: 'Fôrma (lance e patamar)', qty: round2(areaForma), unit: 'm²' },
    ];
    if (hasLanding) {
      items.push({ label: 'Área do patamar', qty: round2(areaPatamar), unit: 'm²' });
    }
    const steps = [
      `Degraus = altura ÷ espelho: ${formatBR(altura * 100, 0)} cm ÷ ${formatBR(espelhoCm, 1)} cm = ${formatBR((altura * 100) / espelhoCm, 1)} → ${formatBR(degraus, 0)} degraus (arredondado para cima).`,
      `Espelho real: ${formatBR(altura * 100, 0)} ÷ ${formatBR(degraus, 0)} = ${formatBR(espelhoReal, 1)} cm por degrau.`,
      `Projeção: (${formatBR(degraus, 0)} − 1) degraus × ${formatBR(pisoCm, 0)} cm = ${formatBR(projecao)} m.`,
      `Concreto: lance inclinado + patamar = ${formatBR(vol)} m³, com perda = ${formatBR(withLoss(vol, lossPct))} m³.`,
      `Aço (referência de 90 kg/m³, Ø 10 mm — 0,617 kg/m): ${formatBR(vol)} × 90 = ${formatBR(vol * 90, 0)} kg ≈ ${formatBR(acoM)} m, com perda.`,
    ];
    if (hasLanding) {
      steps.push(`Patamar: ${formatBR(patamarComprimento)} m × ${formatBR(patamarLargura)} m = ${formatBR(areaPatamar)} m²; volume aproximado com 10 cm de espessura.`);
    }
    const warnings = [
      ESTIMATIVA,
      ...(hasLanding ? ['Patamar considerado como uma placa de 10 cm; valide espessura, apoios e geometria com projeto estrutural.'] : []),
    ];
    if (espelhoReal < 16 || espelhoReal > 18.5) warnings.push(`Espelho real de ${formatBR(espelhoReal, 1)} cm está fora da faixa confortável (16 a 18,5 cm) — revise a altura ou o espelho.`);
    if (tipo === 'caracol') warnings.push('Escada caracol: o cálculo acima é uma aproximação reta; o projeto deve considerar o raio e a largura útil do degrau.');
    return { items, steps, warnings };
  },
};

// ---------------------------------------------------------------------------
// 11. Piso
// ---------------------------------------------------------------------------
const piso = {
  id: 'piso',
  group: 'Alvenaria e revestimento',
  name: 'Piso',
  inputs: [
    { key: 'area', label: 'Área (m²)', type: 'number', def: 10, step: 0.5 },
    {
      key: 'tipo', label: 'Tipo de piso', type: 'select', def: 'ceramico',
      options: [
        { value: 'ceramico', label: 'Cerâmico' },
        { value: 'porcelanato', label: 'Porcelanato' },
        { value: 'laminado', label: 'Laminado' },
        { value: 'vinilico', label: 'Vinílico' },
      ],
    },
    { key: 'pecaLado', label: 'Lado da peça (cm) — ex.: 60 para 60x60', type: 'number', def: 60, step: 5 },
    { key: 'rodape', label: 'Rodapé (m linear)', type: 'number', def: 0, step: 0.5 },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 10);
    const tipo = sel(values, 'tipo', 'ceramico');
    const lado = Math.max(5, num(values, 'pecaLado', 60)) / 100;
    const areaPeca = lado * lado;
    const pecas = Math.ceil(withLoss(area / areaPeca, lossPct));
    const items = [
      { label: tipo === 'porcelanato' ? 'Porcelanato' : tipo === 'laminado' ? 'Piso laminado' : tipo === 'vinilico' ? 'Piso vinílico' : 'Piso cerâmico', qty: pecas, unit: 'un' },
      { label: 'Área de piso (com perda)', qty: withLoss(area, lossPct), unit: 'm²' },
    ];
    const steps = [
      `Peças: ${formatBR(area)} m² ÷ ${formatBR(areaPeca)} m² por peça = ${formatBR(area / areaPeca, 1)} un, com perda de ${clampLoss(lossPct)}% = ${formatBR(pecas, 0)} un.`,
    ];
    if (tipo === 'ceramico' || tipo === 'porcelanato') {
      const argamassaKg = withLoss(area * 5, lossPct);
      const rejunteKg = withLoss(area * 0.5, lossPct);
      items.push(
        { label: 'Argamassa colante (5 kg/m²)', qty: argamassaKg, unit: 'kg' },
        { label: 'Rejunte (0,5 kg/m²)', qty: rejunteKg, unit: 'kg' },
      );
      steps.push(`Argamassa colante: ${formatBR(area)} × 5 kg/m², com perda = ${formatBR(argamassaKg)} kg. Rejunte: ${formatBR(area)} × 0,5 kg/m², com perda = ${formatBR(rejunteKg)} kg.`);
    }
    const rodape = num(values, 'rodape', 0);
    if (rodape > 0) {
      items.push({ label: 'Rodapé', qty: withLoss(rodape, lossPct), unit: 'm' });
      steps.push(`Rodapé: ${formatBR(rodape)} m, com perda = ${formatBR(withLoss(rodape, lossPct))} m.`);
    }
    return { items, steps, warnings: [ESTIMATIVA] };
  },
};

// ---------------------------------------------------------------------------
// 12. Chapisco
// ---------------------------------------------------------------------------
const chapisco = {
  id: 'chapisco',
  group: 'Alvenaria e revestimento',
  name: 'Chapisco',
  inputs: [
    { key: 'area', label: 'Área a chapiscar (m²)', type: 'number', def: 10, step: 0.5 },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 10);
    const cimentoKg = withLoss(area * 3, lossPct);
    return {
      items: [
        { label: 'Cimento (3 kg/m², traço 1:3)', qty: cimentoKg, unit: 'kg' },
        { label: 'Areia grossa (0,005 m³/m²)', qty: withLoss(area * 0.005, lossPct), unit: 'm³' },
      ],
      steps: [
        `Cimento: ${formatBR(area)} m² × 3 kg/m² = ${formatBR(area * 3, 0)} kg, com perda de ${clampLoss(lossPct)}% = ${formatBR(cimentoKg, 0)} kg.`,
        `Areia: ${formatBR(area)} m² × 0,005 m³/m², com perda = ${formatBR(withLoss(area * 0.005, lossPct))} m³.`,
      ],
      warnings: [ESTIMATIVA],
    };
  },
};

// ---------------------------------------------------------------------------
// 13. Pintura
// ---------------------------------------------------------------------------
const pintura = {
  id: 'pintura',
  group: 'Alvenaria e revestimento',
  name: 'Pintura',
  inputs: [
    { key: 'area', label: 'Área a pintar (m²)', type: 'number', def: 50, step: 1 },
    { key: 'demaos', label: 'Demãos', type: 'number', def: 2, step: 1 },
    {
      key: 'tipo', label: 'Tipo de tinta', type: 'select', def: 'latex',
      options: [
        { value: 'latex', label: 'Látex / acrílica (interna)' },
        { value: 'acrilica-externa', label: 'Acrílica externa' },
        { value: 'esmalte', label: 'Esmalte (madeira/metal)' },
      ],
    },
    { key: 'selador', label: 'Aplicar selador', type: 'select', def: 'sim', options: [{ value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' }] },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 50);
    const demaos = Math.max(1, num(values, 'demaos', 2));
    // Rendimento: ~10 m² por litro por demão (0,10 L/m²/demão).
    const tintaL = withLoss(area * demaos * 0.1, lossPct);
    const items = [
      { label: 'Tinta', qty: tintaL, unit: 'L' },
      { label: 'Tinta (latas de 18 L)', qty: Math.ceil(tintaL / 18), unit: 'un' },
    ];
    const steps = [
      `Tinta: ${formatBR(area)} m² × ${formatBR(demaos, 0)} demãos × 0,10 L/m² = ${formatBR(area * demaos * 0.1)} L, com perda de ${clampLoss(lossPct)}% = ${formatBR(tintaL)} L (${Math.ceil(tintaL / 18)} latas de 18 L).`,
    ];
    if (sel(values, 'selador', 'sim') === 'sim') {
      const selL = withLoss(area * 0.12, lossPct);
      items.push({ label: 'Selador (0,12 L/m²)', qty: selL, unit: 'L' });
      steps.push(`Selador: ${formatBR(area)} m² × 0,12 L/m², com perda = ${formatBR(selL)} L.`);
    }
    return { items, steps, warnings: [ESTIMATIVA, 'O rendimento real varia com a marca, a cor e a absorção da parede — confira o rótulo da tinta escolhida.'] };
  },
};

// ---------------------------------------------------------------------------
// 14. Telhado
// ---------------------------------------------------------------------------
const TELHAS = {
  ceramica: { minInclinacao: 30, consumoPorM2: 16, unidade: 'un', rotulo: 'Telhas cerâmicas (16 un/m²)' },
  fibrocimento: { minInclinacao: 15, consumoPorM2: 0.55, unidade: 'un', rotulo: 'Placas de fibrocimento (0,55 un/m²)' },
  metalica: { minInclinacao: 10, consumoPorM2: 1.1, unidade: 'm²', rotulo: 'Telha metálica (1,1 m² de telha por m² de telhado)' },
  sanduiche: { minInclinacao: 10, consumoPorM2: 1.1, unidade: 'm²', rotulo: 'Telha sanduíche (1,1 m² de telha por m² de telhado)' },
};

const telhado = {
  id: 'telhado',
  group: 'Cobertura e circulação',
  name: 'Telhado',
  inputs: [
    { key: 'comprimento', label: 'Comprimento da cobertura (m)', type: 'number', def: 10, step: 0.5 },
    { key: 'largura', label: 'Largura da cobertura (m)', type: 'number', def: 8, step: 0.5 },
    {
      key: 'aguas', label: 'Número de águas', type: 'select', def: '2',
      options: [
        { value: '1', label: '1 água' },
        { value: '2', label: '2 águas' },
        { value: '3', label: '3 águas' },
        { value: '4', label: '4 águas' },
      ],
    },
    {
      key: 'tipoTelha', label: 'Tipo de telha', type: 'select', def: 'ceramica',
      options: [
        { value: 'ceramica', label: 'Cerâmica — inclinação mínima 30%' },
        { value: 'fibrocimento', label: 'Fibrocimento — inclinação mínima 15%' },
        { value: 'metalica', label: 'Metálica — inclinação mínima 10%' },
        { value: 'sanduiche', label: 'Sanduíche — inclinação mínima 10%' },
      ],
    },
    { key: 'inclinacao', label: 'Inclinação (%)', type: 'number', def: 30, step: 1 },
    { key: 'beiral', label: 'Beiral (m)', type: 'number', def: 0.5, step: 0.1 },
  ],
  compute(values, lossPct) {
    const comp = num(values, 'comprimento', 10);
    const larg = num(values, 'largura', 8);
    const aguas = Number(sel(values, 'aguas', '2'));
    const tipo = TELHAS[sel(values, 'tipoTelha', 'ceramica')] || TELHAS.ceramica;
    const incl = num(values, 'inclinacao', 30);
    const beiral = num(values, 'beiral', 0.5);
    if (comp <= 0 || larg <= 0) throw new Error('Comprimento e largura da cobertura devem ser maiores que zero.');
    if (![1, 2, 3, 4].includes(aguas)) throw new Error('Selecione de 1 a 4 águas.');
    if (incl < 0 || beiral < 0) throw new Error('Inclinação e beiral não podem ser negativos.');
    const projecao = (comp + 2 * beiral) * (larg + 2 * beiral);
    const fator = Math.sqrt(1 + Math.pow(incl / 100, 2));
    const areaTelhado = projecao * fator;
    const qtdTelha = withLoss(areaTelhado * tipo.consumoPorM2, lossPct);
    const ladoLongo = Math.max(comp, larg) + 2 * beiral;
    const ladoCurto = Math.min(comp, larg) + 2 * beiral;
    const cumeeiraM = aguas === 1 ? 0 : aguas === 2 ? ladoLongo : Math.max(0, ladoLongo - ladoCurto);
    const calhaM = aguas === 1
      ? ladoLongo
      : aguas === 2
        ? 2 * ladoLongo
        : aguas === 3
          ? 2 * ladoLongo + ladoCurto
          : 2 * (ladoLongo + ladoCurto);
    const items = [
      { label: tipo.rotulo, qty: tipo.unidade === 'm²' ? round2(qtdTelha) : Math.ceil(qtdTelha), unit: tipo.unidade },
      { label: 'Área do telhado', qty: round2(areaTelhado), unit: 'm²' },
      { label: 'Cumeeira', qty: round2(cumeeiraM), unit: 'm' },
      { label: 'Calha', qty: round2(calhaM), unit: 'm' },
      { label: 'Madeiramento (ripa + caibro, referência)', qty: round2(areaTelhado * 0.03), unit: 'm³' },
    ];
    const steps = [
      `Área de projeção com beiral: (${formatBR(comp)} + 2 × ${formatBR(beiral)}) × (${formatBR(larg)} + 2 × ${formatBR(beiral)}) = ${formatBR(projecao)} m².`,
      `Área do telhado: ${formatBR(projecao)} m² × √(1 + (${formatBR(incl, 0)}%)²) = ${formatBR(areaTelhado)} m².`,
      `Telhas: ${formatBR(areaTelhado)} m² × ${formatBR(tipo.consumoPorM2)} ${tipo.unidade}/m², com perda de ${clampLoss(lossPct)}% = ${formatBR(qtdTelha, tipo.unidade === 'm²' ? 2 : 0)} ${tipo.unidade}.`,
      `Cobertura com ${aguas} água(s): cumeeira aproximada de ${formatBR(cumeeiraM)} m e calhas de ${formatBR(calhaM)} m.`,
    ];
    const warnings = [ESTIMATIVA];
    if (aguas >= 3) warnings.push('Estimativa de cumeeira e calhas para 3 ou 4 águas pressupõe cobertura retangular; confirme o desenho e os encontros do telhado.');
    if (incl < tipo.minInclinacao) {
      warnings.push(`Inclinação de ${formatBR(incl, 0)}% está abaixo da mínima de ${tipo.minInclinacao}% para este tipo de telha — risco de retorno de água.`);
    }
    return { items, steps, warnings };
  },
};

// ---------------------------------------------------------------------------
// 15. Gesso / forro
// ---------------------------------------------------------------------------
const gesso = {
  id: 'gesso',
  group: 'Alvenaria e revestimento',
  name: 'Gesso / Forro',
  inputs: [
    { key: 'area', label: 'Área (m²)', type: 'number', def: 10, step: 0.5 },
    {
      key: 'tipo', label: 'Tipo', type: 'select', def: 'forro',
      options: [
        { value: 'forro', label: 'Forro de gesso acartonado' },
        { value: 'placa', label: 'Placa de gesso' },
        { value: 'parede', label: 'Parede de gesso (drywall)' },
      ],
    },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 10);
    const tipo = sel(values, 'tipo', 'forro');
    const areaPlaca = 2.16; // 1,20 x 1,80 m
    const placas = Math.ceil(withLoss(area / areaPlaca, lossPct));
    return {
      items: [
        { label: 'Placas de gesso (1,20 x 1,80 m)', qty: placas, unit: 'un' },
        { label: 'Perfil metálico', qty: withLoss(area * 1.2, lossPct), unit: 'm' },
        { label: 'Parafusos', qty: Math.ceil(withLoss(area * 10, lossPct)), unit: 'un' },
        { label: 'Massa para junta', qty: withLoss(area * 0.3, lossPct), unit: 'kg' },
      ],
      steps: [
        `Placas: ${formatBR(area)} m² ÷ 2,16 m² por placa = ${formatBR(area / areaPlaca, 1)} un, com perda de ${clampLoss(lossPct)}% = ${formatBR(placas, 0)} un.`,
        `Perfil: ${formatBR(area)} m² × 1,2 m/m², com perda = ${formatBR(withLoss(area * 1.2, lossPct))} m.`,
      ],
      warnings: tipo === 'parede'
        ? [ESTIMATIVA, 'Parede de gesso não é estrutural: não substitui alvenaria portante.']
        : [ESTIMATIVA],
    };
  },
};

// ---------------------------------------------------------------------------
// 16. Azulejo
// ---------------------------------------------------------------------------
const azulejo = {
  id: 'azulejo',
  group: 'Alvenaria e revestimento',
  name: 'Azulejo',
  inputs: [
    { key: 'area', label: 'Área a revestir (m²)', type: 'number', def: 10, step: 0.5 },
    {
      key: 'peca', label: 'Tamanho da peça', type: 'select', def: '30x30',
      options: [
        { value: '20x20', label: '20 x 20 cm' },
        { value: '30x30', label: '30 x 30 cm' },
        { value: '32x57', label: '32 x 57 cm' },
        { value: '60x60', label: '60 x 60 cm' },
      ],
    },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 10);
    const [a, b] = sel(values, 'peca', '30x30').split('x').map((s) => parseNumber(s, 30) / 100);
    const areaPeca = a * b;
    const pecas = Math.ceil(withLoss(area / areaPeca, lossPct));
    const argamassaKg = withLoss(area * 5, lossPct);
    const rejunteKg = withLoss(area * 0.5, lossPct);
    return {
      items: [
        { label: `Azulejos ${sel(values, 'peca', '30x30').replace('x', ' x ')} cm`, qty: pecas, unit: 'un' },
        { label: 'Argamassa colante (5 kg/m²)', qty: argamassaKg, unit: 'kg' },
        { label: 'Rejunte (0,5 kg/m²)', qty: rejunteKg, unit: 'kg' },
      ],
      steps: [
        `Peças: ${formatBR(area)} m² ÷ ${formatBR(areaPeca)} m² por peça = ${formatBR(area / areaPeca, 1)} un, com perda de ${clampLoss(lossPct)}% = ${formatBR(pecas, 0)} un.`,
        `Argamassa: ${formatBR(area)} × 5 kg/m², com perda = ${formatBR(argamassaKg)} kg. Rejunte: ${formatBR(area)} × 0,5 kg/m², com perda = ${formatBR(rejunteKg)} kg.`,
      ],
      warnings: [ESTIMATIVA],
    };
  },
};

// ---------------------------------------------------------------------------
// 17. Impermeabilização
// ---------------------------------------------------------------------------
const impermeabilizacao = {
  id: 'impermeabilizacao',
  group: 'Alvenaria e revestimento',
  name: 'Impermeabilização',
  inputs: [
    { key: 'area', label: 'Área a impermeabilizar (m²)', type: 'number', def: 10, step: 0.5 },
    {
      key: 'tipo', label: 'Sistema', type: 'select', def: 'manta',
      options: [
        { value: 'manta', label: 'Manta asfáltica' },
        { value: 'liquida', label: 'Impermeabilizante líquido (2 demãos)' },
        { value: 'argamassa', label: 'Argamassa polimérica (2 demãos)' },
      ],
    },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 10);
    const tipo = sel(values, 'tipo', 'manta');
    let items;
    let steps;
    if (tipo === 'manta') {
      items = [
        { label: 'Manta asfáltica (rolo de 10 m²)', qty: Math.ceil(withLoss(area / 10, lossPct)), unit: 'rolos' },
        { label: 'Primer asfáltico (0,4 L/m²)', qty: withLoss(area * 0.4, lossPct), unit: 'L' },
      ];
      steps = [`Manta: ${formatBR(area)} m² ÷ 10 m² por rolo, com perda de ${clampLoss(lossPct)}% = ${formatBR(Math.ceil(withLoss(area / 10, lossPct)), 0)} rolos (inclui transpasse).`];
    } else if (tipo === 'liquida') {
      const kg = withLoss(area * 2 * 1.2, lossPct);
      items = [{ label: 'Impermeabilizante líquido (1,2 kg/m² por demão, 2 demãos)', qty: kg, unit: 'kg' }];
      steps = [`Líquido: ${formatBR(area)} m² × 2 demãos × 1,2 kg/m², com perda = ${formatBR(kg)} kg.`];
    } else {
      const kg = withLoss(area * 2 * 1.5, lossPct);
      items = [{ label: 'Argamassa polimérica (1,5 kg/m² por demão, 2 demãos)', qty: kg, unit: 'kg' }];
      steps = [`Argamassa polimérica: ${formatBR(area)} m² × 2 demãos × 1,5 kg/m², com perda = ${formatBR(kg)} kg.`];
    }
    return { items, steps, warnings: [ESTIMATIVA, 'Impermeabilização exige superfície regularizada e cura conforme o fabricante; teste de estanqueidade é recomendado.'] };
  },
};

// ---------------------------------------------------------------------------
// 18. Fossa séptica + caixa d'água
// ---------------------------------------------------------------------------
const fossa = {
  id: 'fossa',
  group: 'Instalações e serviços',
  name: 'Fossa Séptica + Caixa d’Água',
  inputs: [
    { key: 'pessoas', label: 'Número de pessoas na casa', type: 'number', def: 4, step: 1 },
    { key: 'consumoPessoa', label: 'Consumo por pessoa (L/dia)', type: 'number', def: 150, step: 10 },
    {
      key: 'caixa', label: 'Caixa d’água', type: 'select', def: '1000',
      options: [
        { value: '500', label: '500 L' },
        { value: '1000', label: '1.000 L' },
        { value: '2000', label: '2.000 L' },
        { value: '5000', label: '5.000 L' },
      ],
    },
    { key: 'diasReserva', label: 'Dias de reserva da caixa d’água', type: 'number', def: 1, step: 1 },
  ],
  compute(values, lossPct) {
    const pessoas = Math.max(1, num(values, 'pessoas', 4));
    const consumo = num(values, 'consumoPessoa', 150);
    const consumoDia = pessoas * consumo;
    // Referência simplificada (NBR 7229): volume útil ≈ 1000 L + N × 100 L.
    const volFossaL = 1000 + pessoas * 100;
    const volSumidouroM3 = round2(pessoas * 0.5);
    const caixaL = parseNumber(sel(values, 'caixa', '1000'), 1000);
    const reservaNecessaria = consumoDia * Math.max(1, num(values, 'diasReserva', 1));
    const caixas = Math.max(1, Math.ceil(reservaNecessaria / caixaL));
    const items = [
      { label: 'Fossa séptica — volume útil', qty: volFossaL, unit: 'L' },
      { label: 'Filtro anaeróbio — volume útil', qty: Math.round(volFossaL * 0.5), unit: 'L' },
      { label: 'Sumidouro — volume de escavação', qty: volSumidouroM3, unit: 'm³' },
      { label: `Caixa d’água de ${formatBR(caixaL, 0)} L`, qty: caixas, unit: 'un' },
      { label: 'Tubo PVC esgoto 100 mm (fossa → sumidouro)', qty: 6, unit: 'm' },
    ];
    const steps = [
      `Consumo diário: ${formatBR(pessoas, 0)} pessoas × ${formatBR(consumo, 0)} L = ${formatBR(consumoDia, 0)} L/dia.`,
      `Fossa (referência: 1.000 L + ${formatBR(pessoas, 0)} × 100 L): ${formatBR(volFossaL, 0)} L úteis.`,
      `Reserva de água: ${formatBR(consumoDia, 0)} L/dia × ${formatBR(num(values, 'diasReserva', 1), 0)} dia(s) = ${formatBR(reservaNecessaria, 0)} L → ${formatBR(caixas, 0)} caixa(s) de ${formatBR(caixaL, 0)} L.`,
    ];
    const warnings = [ESTIMATIVA];
    if (caixaL < reservaNecessaria) warnings.push(`Uma caixa de ${formatBR(caixaL, 0)} L não cobre a reserva de ${formatBR(reservaNecessaria, 0)} L — foram contadas ${formatBR(caixas, 0)} caixas.`);
    warnings.push('Fossa e sumidouro dependem do tipo de solo e das normas municipais — confirme distâncias de poços e divisas antes de executar.');
    return { items, steps, warnings };
  },
};

// ---------------------------------------------------------------------------
// 19. Elétrica (por ponto)
// ---------------------------------------------------------------------------
const eletrica = {
  id: 'eletrica',
  group: 'Instalações e serviços',
  name: 'Elétrica (por ponto)',
  inputs: [
    { key: 'tomadas', label: 'Tomadas (pontos)', type: 'number', def: 10, step: 1 },
    { key: 'interruptores', label: 'Interruptores (pontos)', type: 'number', def: 5, step: 1 },
    { key: 'luz', label: 'Pontos de luz', type: 'number', def: 5, step: 1 },
    { key: 'chuveiros', label: 'Chuveiros (pontos)', type: 'number', def: 1, step: 1 },
    { key: 'ar', label: 'Ar-condicionado (pontos)', type: 'number', def: 0, step: 1 },
  ],
  compute(values, lossPct) {
    const tomadas = num(values, 'tomadas', 10);
    const interruptores = num(values, 'interruptores', 5);
    const luz = num(values, 'luz', 5);
    const chuveiros = num(values, 'chuveiros', 1);
    const ar = num(values, 'ar', 0);
    const totalPontos = tomadas + interruptores + luz + chuveiros + ar;
    const cabo25 = withLoss(totalPontos * 8, lossPct);
    const cabo6 = withLoss(chuveiros * 12 + ar * 15, lossPct);
    const eletroduto = withLoss(totalPontos * 6, lossPct);
    return {
      items: [
        { label: 'Pontos elétricos (total)', qty: totalPontos, unit: 'pt' },
        { label: 'Tomadas 2P+T', qty: tomadas, unit: 'un' },
        { label: 'Interruptores', qty: interruptores, unit: 'un' },
        { label: 'Cabo 2,5 mm² (8 m por ponto)', qty: cabo25, unit: 'm' },
        { label: 'Cabo 6 mm² — chuveiro/ar (12–15 m por ponto)', qty: cabo6, unit: 'm' },
        { label: 'Eletroduto (6 m por ponto)', qty: eletroduto, unit: 'm' },
        { label: 'Disjuntores (1 por circuito + geral)', qty: Math.ceil(totalPontos / 8) + 1, unit: 'un' },
      ],
      steps: [
        `Pontos: ${formatBR(tomadas, 0)} tomadas + ${formatBR(interruptores, 0)} interruptores + ${formatBR(luz, 0)} luz + ${formatBR(chuveiros, 0)} chuveiro(s) + ${formatBR(ar, 0)} ar = ${formatBR(totalPontos, 0)} pontos.`,
        `Cabo 2,5 mm²: ${formatBR(totalPontos, 0)} × 8 m, com perda de ${clampLoss(lossPct)}% = ${formatBR(cabo25)} m.`,
        `Eletroduto: ${formatBR(totalPontos, 0)} × 6 m, com perda = ${formatBR(eletroduto)} m.`,
      ],
      warnings: [ESTIMATIVA, 'Instalação elétrica deve seguir a NBR 5410 e ser executada por profissional habilitado; quadro e DR não estão dimensionados aqui.'],
    };
  },
};

// ---------------------------------------------------------------------------
// 20. Hidráulica (por ponto)
// ---------------------------------------------------------------------------
const hidraulica = {
  id: 'hidraulica',
  group: 'Instalações e serviços',
  name: 'Hidráulica (por ponto)',
  inputs: [
    { key: 'aguaFria', label: 'Pontos de água fria', type: 'number', def: 6, step: 1 },
    { key: 'aguaQuente', label: 'Pontos de água quente', type: 'number', def: 0, step: 1 },
    { key: 'esgoto', label: 'Pontos de esgoto', type: 'number', def: 4, step: 1 },
    { key: 'registros', label: 'Registros (un.)', type: 'number', def: 2, step: 1 },
  ],
  compute(values, lossPct) {
    const fria = num(values, 'aguaFria', 6);
    const quente = num(values, 'aguaQuente', 0);
    const esgoto = num(values, 'esgoto', 4);
    const registros = num(values, 'registros', 2);
    const totalAgua = fria + quente;
    return {
      items: [
        { label: 'Pontos hidráulicos (água + esgoto)', qty: totalAgua + esgoto, unit: 'pt' },
        { label: 'Tubo PVC soldável 25 mm — água fria (6 m por ponto)', qty: withLoss(fria * 6, lossPct), unit: 'm' },
        { label: 'Tubo PVC soldável 25 mm — água quente (6 m por ponto)', qty: withLoss(quente * 6, lossPct), unit: 'm' },
        { label: 'Tubo PVC esgoto 100 mm (4 m por ponto)', qty: withLoss(esgoto * 4, lossPct), unit: 'm' },
        { label: 'Conexões (joelhos, tês, luvas — 4 por ponto de água)', qty: Math.ceil(withLoss(totalAgua * 4, lossPct)), unit: 'un' },
        { label: 'Registros', qty: registros, unit: 'un' },
      ],
      steps: [
        `Pontos de água: ${formatBR(fria, 0)} fria + ${formatBR(quente, 0)} quente = ${formatBR(totalAgua, 0)}. Esgoto: ${formatBR(esgoto, 0)}.`,
        `Tubo de água: ${formatBR(totalAgua, 0)} pontos × 6 m, com perda de ${clampLoss(lossPct)}%.`,
        `Tubo de esgoto: ${formatBR(esgoto, 0)} pontos × 4 m, com perda = ${formatBR(withLoss(esgoto * 4, lossPct))} m.`,
      ],
      warnings: [ESTIMATIVA, 'Diâmetros e caimentos de esgoto dependem do projeto hidrossanitário.'],
    };
  },
};

// ---------------------------------------------------------------------------
// 21. Madeira / escoramento
// ---------------------------------------------------------------------------
const madeira = {
  id: 'madeira',
  group: 'Estrutura e fundação',
  name: 'Madeira / Escoramento',
  inputs: [
    { key: 'area', label: 'Área a escorar (m²)', type: 'number', def: 20, step: 0.5 },
    { key: 'altura', label: 'Altura do escoramento (m)', type: 'number', def: 3, step: 0.1 },
  ],
  compute(values, lossPct) {
    const area = num(values, 'area', 20);
    const altura = num(values, 'altura', 3);
    const pontaletes = Math.ceil(withLoss(area * 1, lossPct));
    const tabuasM2 = withLoss(area * 1.1, lossPct);
    const sarrafosM = withLoss(area * 2, lossPct);
    return {
      items: [
        { label: 'Pontaletes (1 por m²)', qty: pontaletes, unit: 'un' },
        { label: 'Tábuas de fôrma', qty: tabuasM2, unit: 'm²' },
        { label: 'Sarrafos / vigotas', qty: sarrafosM, unit: 'm' },
        { label: 'Pregos (referência)', qty: withLoss(area * 0.1, lossPct), unit: 'kg' },
      ],
      steps: [
        `Pontaletes: ${formatBR(area)} m² × 1 un/m², com perda de ${clampLoss(lossPct)}% = ${formatBR(pontaletes, 0)} un (altura ${formatBR(altura)} m — confira o comprimento do pontalete).`,
        `Tábuas: ${formatBR(area)} m² × 1,1, com perda = ${formatBR(tabuasM2)} m².`,
      ],
      warnings: [ESTIMATIVA, 'Escoramento é estrutura provisória: espaçamento e contraventamento seguem o projeto de fôrmas.'],
    };
  },
};

// ---------------------------------------------------------------------------
// 22. Terraplanagem / escavação
// ---------------------------------------------------------------------------
const terraplanagem = {
  id: 'terraplanagem',
  group: 'Instalações e serviços',
  name: 'Terraplanagem',
  inputs: [
    { key: 'comprimento', label: 'Comprimento (m)', type: 'number', def: 10, step: 0.5 },
    { key: 'largura', label: 'Largura (m)', type: 'number', def: 8, step: 0.5 },
    { key: 'profundidade', label: 'Profundidade de corte / aterro (m)', type: 'number', def: 0.5, step: 0.1 },
    {
      key: 'tipo', label: 'Tipo de serviço', type: 'select', def: 'corte',
      options: [
        { value: 'corte', label: 'Corte (retirar terra)' },
        { value: 'aterro', label: 'Aterro (trazer terra)' },
        { value: 'nivelamento', label: 'Nivelamento' },
      ],
    },
  ],
  compute(values, lossPct) {
    const comp = num(values, 'comprimento', 10);
    const larg = num(values, 'largura', 8);
    const prof = num(values, 'profundidade', 0.5);
    const vol = comp * larg * prof;
    // Empolamento: terra solta ocupa ~30% a mais.
    const volSolto = vol * 1.3;
    const caminhoes = Math.ceil(volSolto / 12);
    const tipo = sel(values, 'tipo', 'corte');
    return {
      items: [
        { label: tipo === 'aterro' ? 'Volume de aterro' : 'Volume de corte', qty: round2(vol), unit: 'm³' },
        { label: 'Volume solto (empolamento de 30%)', qty: round2(volSolto), unit: 'm³' },
        { label: 'Caminhões caçamba (12 m³ cada)', qty: caminhoes, unit: 'un' },
      ],
      steps: [
        `Volume: ${formatBR(comp)} m × ${formatBR(larg)} m × ${formatBR(prof)} m = ${formatBR(vol)} m³.`,
        `Volume solto: ${formatBR(vol)} m³ × 1,30 = ${formatBR(volSolto)} m³.`,
        `Caminhões: ${formatBR(volSolto)} ÷ 12 m³ = ${formatBR(volSolto / 12, 1)} → ${formatBR(caminhoes, 0)} caminhões.`,
      ],
      warnings: [ESTIMATIVA, 'A perda de 5–10% não se aplica a terraplanagem; o empolamento de 30% já está no cálculo.'],
    };
  },
};

// ---------------------------------------------------------------------------
// 23. Mão de obra
// ---------------------------------------------------------------------------
const maoDeObra = {
  id: 'mao-de-obra',
  group: 'Instalações e serviços',
  name: 'Mão de Obra',
  inputs: [
    {
      key: 'modo', label: 'Forma de cobrança', type: 'select', def: 'por_m2',
      options: [
        { value: 'por_etapa', label: 'Por etapa' },
        { value: 'por_m2', label: 'Por m²' },
        { value: 'fechado', label: 'Valor fechado (empreita)' },
      ],
    },
    {
      key: 'etapa', label: 'Etapa', type: 'select', def: 'alvenaria',
      options: [
        { value: 'alvenaria', label: 'Alvenaria' },
        { value: 'fundacao', label: 'Fundação' },
        { value: 'laje', label: 'Laje' },
        { value: 'revestimento', label: 'Revestimento / piso' },
        { value: 'pintura', label: 'Pintura' },
        { value: 'telhado', label: 'Telhado' },
        { value: 'instalacoes', label: 'Instalações' },
        { value: 'geral', label: 'Geral' },
      ],
    },
    { key: 'area', label: 'Área (m²) — para cobrança por m²', type: 'number', def: 10, step: 0.5 },
    { key: 'valorM2', label: 'Valor por m² (R$) — digite o valor', type: 'number', def: 0, step: 0.01 },
    { key: 'dias', label: 'Dias de trabalho — para cobrança por etapa', type: 'number', def: 5, step: 1 },
    { key: 'valorDiaria', label: 'Valor da diária (R$) — digite o valor', type: 'number', def: 0, step: 0.01 },
    { key: 'valorFechado', label: 'Valor fechado (R$) — digite o valor', type: 'number', def: 0, step: 0.01 },
    { key: 'prazoDias', label: 'Prazo (dias)', type: 'number', def: 7, step: 1 },
  ],
  compute(values) {
    const modo = sel(values, 'modo', 'por_m2');
    const etapa = sel(values, 'etapa', 'alvenaria');
    const prazo = Math.max(1, num(values, 'prazoDias', 7));
    let total = 0;
    let formula = '';
    if (modo === 'por_m2') {
      const area = num(values, 'area', 10);
      const valor = num(values, 'valorM2', 0);
      total = area * valor;
      formula = `${formatBR(area)} m² × R$ ${formatBR(valor)} por m² = R$ ${formatBR(total)}.`;
    } else if (modo === 'por_etapa') {
      const dias = num(values, 'dias', 5);
      const valor = num(values, 'valorDiaria', 0);
      total = dias * valor;
      formula = `${formatBR(dias, 0)} dias × R$ ${formatBR(valor)} por dia = R$ ${formatBR(total)}.`;
    } else {
      total = num(values, 'valorFechado', 0);
      formula = `Valor fechado digitado: R$ ${formatBR(total)}.`;
    }
    const items = [{ label: `Mão de obra — ${etapa} (${modo === 'por_m2' ? 'por m²' : modo === 'por_etapa' ? 'por etapa' : 'valor fechado'})`, qty: 1, unit: 'serviço' }];
    const steps = [
      formula,
      `Prazo: ${formatBR(prazo, 0)} dias.`,
      'Os valores acima são os digitados por você — nenhum preço foi sugerido pela calculadora.',
    ];
    const warnings = [ESTIMATIVA];
    if (total === 0) warnings.push('Nenhum valor foi digitado: o total está zerado. Digite o valor por m², a diária ou o valor fechado.');
    return { items, steps, warnings, laborTotal: round2(total), laborMode: modo };
  },
};

// ---------------------------------------------------------------------------
// 24. Muro de arrimo
// ---------------------------------------------------------------------------
const arrimo = {
  id: 'arrimo',
  group: 'Estrutura e fundação',
  name: 'Muro de Arrimo',
  inputs: [
    {
      key: 'tipo', label: 'Tipo de arrimo', type: 'select', def: 'gravidade',
      options: [
        { value: 'gravidade', label: 'Gravidade (bloco / pedra)' },
        { value: 'bloco-armado', label: 'Bloco armado' },
        { value: 'concreto-armado', label: 'Concreto armado' },
      ],
    },
    { key: 'altura', label: 'Altura do muro (m)', type: 'number', def: 1.2, step: 0.1 },
    { key: 'comprimento', label: 'Comprimento (m)', type: 'number', def: 10, step: 0.5 },
    { key: 'espessuraBase', label: 'Espessura na base (m)', type: 'number', def: 0.4, step: 0.05 },
    { key: 'drenagem', label: 'Drenagem', type: 'select', def: 'sim', options: [{ value: 'sim', label: 'Com drenagem' }, { value: 'nao', label: 'Sem drenagem' }] },
  ],
  compute(values, lossPct) {
    const tipo = sel(values, 'tipo', 'gravidade');
    const altura = num(values, 'altura', 1.2);
    const comp = num(values, 'comprimento', 10);
    const espBase = num(values, 'espessuraBase', 0.4);
    const espTopo = 0.2;
    const areaSecao = ((espBase + espTopo) / 2) * altura;
    const vol = areaSecao * comp;
    const items = [];
    const steps = [
      `Seção média: (${formatBR(espBase)} + ${formatBR(espTopo)}) ÷ 2 × ${formatBR(altura)} m = ${formatBR(areaSecao)} m².`,
      `Volume: ${formatBR(areaSecao)} m² × ${formatBR(comp)} m = ${formatBR(vol)} m³.`,
    ];
    if (tipo === 'concreto-armado') {
      items.push(
        { label: 'Concreto do arrimo', qty: withLoss(vol, lossPct), unit: 'm³' },
        { label: 'Aço estimado (80 kg/m³, Ø 10 mm ref.)', qty: withLoss((vol * 80) / (STEEL_KG_PER_M[10] || 0.617), lossPct), unit: 'm' },
      );
      steps.push(`Aço (referência de 80 kg/m³, Ø 10 mm — 0,617 kg/m): ${formatBR(vol)} m³ × 80 kg/m³ = ${formatBR(vol * 80, 0)} kg ≈ ${formatBR(withLoss((vol * 80) / (STEEL_KG_PER_M[10] || 0.617), lossPct))} m, com perda.`);
    } else if (tipo === 'bloco-armado') {
      const blocos = Math.ceil(withLoss(altura * comp * 12.5, lossPct));
      items.push(
        { label: 'Blocos estruturais 14x19x39 cm', qty: blocos, unit: 'un' },
        { label: 'Concreto de preenchimento (graute)', qty: withLoss(vol * 0.4, lossPct), unit: 'm³' },
        { label: 'Aço estimado (Ø 10 mm ref.)', qty: withLoss((altura * comp * 4) / (STEEL_KG_PER_M[10] || 0.617), lossPct), unit: 'm' },
      );
      steps.push(`Blocos: ${formatBR(altura * comp)} m² × 12,5 un/m², com perda = ${formatBR(blocos, 0)} un.`);
      steps.push(`Aço (referência de 4 kg/m², Ø 10 mm — 0,617 kg/m): ${formatBR(altura * comp)} m² × 4 = ${formatBR(altura * comp * 4, 0)} kg ≈ ${formatBR(withLoss((altura * comp * 4) / (STEEL_KG_PER_M[10] || 0.617), lossPct))} m, com perda.`);
    } else {
      items.push({ label: 'Blocos / pedras — volume do muro', qty: withLoss(vol, lossPct), unit: 'm³' });
    }
    if (sel(values, 'drenagem', 'sim') === 'sim') {
      const barbacans = Math.max(1, Math.floor(comp / 2));
      items.push(
        { label: 'Tubo de drenagem (ao longo do muro)', qty: round2(comp), unit: 'm' },
        { label: 'Brita para drenagem', qty: withLoss(comp * altura * 0.1, lossPct), unit: 'm³' },
        { label: 'Barbacãs (1 a cada 2 m)', qty: barbacans, unit: 'un' },
      );
      steps.push(`Drenagem: tubo de ${formatBR(comp)} m, brita ${formatBR(comp * altura * 0.1)} m³ e ${formatBR(barbacans, 0)} barbacãs (1 a cada 2 m).`);
    }
    const warnings = [ESTIMATIVA];
    if (altura > 1.5) {
      warnings.push('ATENÇÃO — ART OBRIGATÓRIA: muro de arrimo com mais de 1,5 m de altura exige projeto e ART de engenheiro responsável. Não execute sem projeto.');
    } else {
      warnings.push('Acima de 1,5 m de altura o arrimo exige projeto e ART de engenheiro responsável.');
    }
    if (sel(values, 'drenagem', 'sim') !== 'sim') {
      warnings.push('Sem drenagem, a água acumulada atrás do muro aumenta muito o empuxo e o risco de ruptura — preveja tubo, brita e barbacãs.');
    }
    warnings.push('O tipo e as dimensões do arrimo dependem do solo e do empuxo — siga o projeto.');
    return { items, steps, warnings };
  },
};

// ---------------------------------------------------------------------------
// Lista completa
// ---------------------------------------------------------------------------
// OBSERVAÇÃO: a tarefa pede "23 calculadoras", mas a lista que ela enumera
// tem 24 itens distintos (as 23 do histórico + o muro de arrimo, novo).
// Para não perder nenhuma calculadora pedida, CALCULATORS traz as 24.
// Se for preciso fechar em 23, basta remover uma entrada desta lista.
export const CALCULATORS = [
  parede,
  concreto,
  reboco,
  contrapiso,
  ferragem,
  colunas,
  fundacao,
  vigas,
  laje,
  escada,
  piso,
  chapisco,
  pintura,
  telhado,
  gesso,
  azulejo,
  impermeabilizacao,
  fossa,
  eletrica,
  hidraulica,
  madeira,
  terraplanagem,
  maoDeObra,
  arrimo,
];

export const CALCULATOR_GROUPS = [
  'Estrutura e fundação',
  'Alvenaria e revestimento',
  'Cobertura e circulação',
  'Instalações e serviços',
];

export function getCalculator(id) {
  return CALCULATORS.find((c) => c.id === id) || null;
}

export function calculatorsByGroup(group) {
  return CALCULATORS.filter((c) => c.group === group);
}
