// Report sections: turn module results into a uniform, printable structure
// {module, title, object, status, verdict, kpis, table, findings, charts}.
// Shared by the web app (preview + sealed report) and the CLI.

import { lineChart, barChart, heatmap } from './charts.js';
import { SHELLS, coneDk, flatHeadK0, pipeCode } from './thickness.js';
import { DEFECTS } from './vibration.js';
import { NOZZLE_SHELLS, assessNozzle } from './nozzle.js';
import { resolveProfile } from './profiles.js';

export const PALETTE = {
  dark: { a: '#ffb020', b: '#22d3ee', bad: '#fb7185', ok: '#34d399', warn: '#fbbf24', mute: '#64748b', fillA: 'rgba(255,176,32,.12)', fillB: 'rgba(34,211,238,.10)', zA: 'rgba(52,211,153,.07)', zB: 'rgba(52,211,153,.03)', zC: 'rgba(251,191,36,.07)', zD: 'rgba(251,113,133,.08)' },
  light: { a: '#d9480f', b: '#0e7490', bad: '#e11d48', ok: '#059669', warn: '#b45309', mute: '#94a3b8', fillA: 'rgba(217,72,15,.08)', fillB: 'rgba(14,116,144,.08)', zA: 'rgba(5,150,105,.08)', zB: 'rgba(5,150,105,.03)', zC: 'rgba(180,83,9,.08)', zD: 'rgba(225,29,72,.08)' },
};

/** Russian number format: decimal comma, ∞, thin-space thousands. */
export function num(v, d = 2) {
  if (v === Infinity) return '∞';
  if (v == null || Number.isNaN(v)) return '—';
  const s = Number(v).toFixed(d);
  const [i, f] = s.split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009') + (f ? `,${f}` : '');
}
const fin = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const q = (o) => (o ? `«${o}»` : '');
export const years = (v) => (v === Infinity || v > 100 ? '> 100' : num(v, 1));
/** Unit after years(): a decimal fraction takes «года» (13,3 года), «> 100» takes «лет». */
export const yearsUnit = (v) => (v === Infinity || v > 100 ? 'лет' : 'года');
export const yearsText = (v) => `${years(v)} ${yearsUnit(v)}`;

export const STATUS_TEXT = { ok: 'Соответствует', warn: 'Требует внимания', fail: 'Не соответствует' };

// --- wall thickness / residual life -----------------------------------------
export function wallSection(input, r, { theme = 'light', grid = null, profile } = {}) {
  const P = PALETTE[theme];
  const PR = resolveProfile(profile);
  const rd = r.method === 'rd';
  const g = r.geometry ?? input.geometry;
  const lifeC = r.lifeCalc ?? r.life;
  const formulaRef = g ? (g.kind === 'pipe' ? (pipeCode(g) === 'gost32388' ? PR.refs.pipeGost : PR.refs.pipe) : SHELLS[g.kind]?.ref) : null;
  const horizon = Math.max(10, Math.min(60, Number.isFinite(lifeC) ? Math.ceil(lifeC * 1.25) : 20));
  const tx = [], ty = [];
  for (let i = 0; i <= 60; i++) { const t = (-input.years || 0) + ((horizon + (input.years || 0)) * i) / 60; tx.push(t); ty.push(r.forecast(t)); }
  const charts = [{
    title: 'Прогноз толщины стенки',
    svg: lineChart({
      theme, h: 240, xLabel: 'годы от текущего контроля', yLabel: 'толщина, мм',
      series: [{ x: tx, y: ty, color: P.a, width: 2 }],
      hlines: [{ y: r.sReject, label: `s отбр. = ${num(r.sReject)} мм`, color: P.bad }, ...(input.sInitial ? [{ y: input.sInitial, label: `s₀ = ${num(input.sInitial)} мм`, color: P.mute, dash: '2 3' }] : [])],
      markers: [{ x: 0, label: 'сейчас', color: P.b }, ...(Number.isFinite(lifeC) && lifeC <= horizon ? [{ x: lifeC, label: `предел: ${num(lifeC, 1)} г.`, color: P.bad, row: 1 }] : []), ...(r.lifeCap && lifeC > r.lifeCap && r.lifeCap <= horizon ? [{ x: r.lifeCap, label: `принято: ${num(r.lifeCap, 0)} лет`, color: P.mute, row: 2 }] : [])],
      points: [{ x: 0, y: r.sActual, color: P.a, r: 4 }, ...(rd ? (r.surveys ?? []).slice(0, -1).map((h) => ({ x: h.years - (input.years || 0), y: h.thickness, color: P.b, r: 3.5 })) : [])],
    }),
  }];
  if (grid) {
    const spread = Math.max(0.2, r.stats.max - r.stats.min);
    const lo = Math.max(r.sReject, r.stats.min - 0.6 * spread), hi = r.stats.max;
    charts.push({ title: 'Карта толщин (развёртка)', svg: heatmap({ theme, grid, lo, hi, mark: r.map?.thinnest }) });
  }
  const table = [
    ['Элемент', input.object || '—'],
    ...(g ? [
      ['Тип / методика', `${SHELLS[g.kind]?.label} · ${formulaRef}`],
      [g.kind === 'pipe' ? 'Наружный диаметр D' : 'Внутренний диаметр D', `${num(g.D, 0)} мм`],
      ...(g.kind === 'ellipticalHead' ? [['Высота днища H', `${num(g.H ?? g.D / 4, 0)} мм`]] : []),
      ...(g.kind === 'cone' ? [['Половина угла раствора α₁', `${num(g.alpha ?? 0, 1)}°`], ['Расчётный диаметр Dк', `${num(coneDk(g, r.sActual - (r.allowance || 0)), 0)} мм${Number.isFinite(g.Dk) ? ' (задан)' : ' (п. 8.1.2)'}`]] : []),
      ...(g.kind === 'flatHead' ? [
        ['Коэффициент конструкции K', `${num(g.K ?? 0.53, 2)} (табл. 4)`],
        ['Расчётный диаметр Dp', `${num(g.Dp ?? g.D, 0)} мм`],
        ['Коэффициент ослабления K₀', `${num(flatHeadK0(g.holes ?? 0, g.Dp ?? g.D), 3)}${g.holes ? ` (Σd = ${num(g.holes, 0)} мм)` : ' (без отверстий)'}`],
      ] : []),
      ['Расчётное давление p', `${num(g.p, 3)} МПа`],
      ...(g.mat ? [
        ['Материал', `${g.mat.steel}${g.mat.column ? ` (${g.mat.column})` : ''}${g.mat.product === 'pipe' ? ', трубы' : g.mat.product === 'forging' ? ', поковки' : ''}`],
        ['Расчётная температура стенки t', `${num(g.mat.T, 0)} °C`],
      ] : []),
      ['Допускаемое напряжение [σ]', `${num(g.sigma, 1)} МПа${g.mat ? ` — ${g.mat.ref}${g.mat.notes?.length ? `; ${g.mat.notes.join('; ')}` : ''}` : ''}`],
      ['Коэффициент прочности шва φ', num(g.phi ?? 1, 2)],
    ] : []),
    ['Исходная толщина s₀', input.sInitial ? `${num(input.sInitial)} мм` : '—'],
    ['Срок эксплуатации τ', input.years ? `${num(input.years, 1)} года` : '—'],
    ['Число замеров n', String(r.stats.n)],
    ['min / среднее / max', `${num(r.stats.min)} / ${num(r.stats.mean)} / ${num(r.stats.max)} мм`],
    ['СКО S, коэф. вариации', `${num(r.stats.std, 3)} мм · ${num(r.stats.cov * 100, 1)} %`],
    ...(r.stats.t ? [[`Нижняя граница (γ = ${num(r.stats.confidence, 2)})`, `${num(r.stats.lowerBound)} мм (t = ${num(r.stats.t, 3)})${rd ? ' — справочно' : ''}`]] : []),
    ['Расчётная толщина s_R', `${num(r.sRequired)} мм${r.allowance ? ` + прибавка ${num(r.allowance)} мм` : ''}`],
    ...(rd ? [
      ['Методика ресурса', `РД 03-421-01, п. 6.1, ф. (6.1) и (${r.equation.replace('*', '')})${r.equation === '6.4*' ? ' — обобщение МНК' : ''}`],
      ...(r.equation === '6.2' ? [['Скорость коррозии по ф. (6.2)', `(s₀ + C₀ − s_ф) / t₁ = (${num(input.sInitial)} + ${num(r.plusTol)} − ${num(r.sActual)}) / ${num(input.years, 1)}`]] : [
        ['Обследования (t от начала эксплуатации, s_ф min)', r.surveys.map((h) => `${num(h.years, 1)} г. — ${num(h.thickness)} мм`).join('; ')],
        ['Коэффициенты K₁, K₂ (п. 6.1.2.2)', `${num(r.K1, 3)}; ${num(r.K2, 3)}${r.kAuto ? ` — ${r.kCase}` : ' — заданы экспертом'}`],
        ['Скорость без учёта K₁K₂ / с учётом', `${num(r.rawRate, 3)} / ${num(r.rate, 3)} мм/год`],
      ]),
      ...(r.lifeCap ? [['Остаточный ресурс: расчётный / принятый', `${years(r.lifeCalc)} / ${yearsText(r.life)} (не более ${num(r.lifeCap, 0)} лет — РД 03-421-01, раздел 6)`]] : []),
    ] : r.lifeCap ? [['Остаточный ресурс: расчётный / принятый', `${years(r.lifeCalc)} / ${yearsText(r.life)} (не более ${num(r.lifeCap, 0)} лет)`]] : []),
  ];
  const kpis = [
    { label: rd ? 'Фактическая min толщина' : 'Фактическая толщина (расч.)', value: num(r.sActual), unit: 'мм', status: r.margin < 0 ? 'fail' : 'ok' },
    { label: 'Отбраковочная толщина', value: num(r.sReject), unit: 'мм' },
    { label: 'Скорость коррозии', value: num(r.rate, 3), unit: 'мм/год' },
    { label: 'Остаточный ресурс', value: years(r.life), unit: yearsUnit(r.life), status: r.status },
    ...(r.pAllowed != null ? [{ label: 'Допускаемое давление [p]', value: num(r.pAllowed, 3), unit: 'МПа', status: r.pAllowed >= r.pDesign ? 'ok' : 'fail' }] : []),
    { label: 'Следующий контроль', value: years(r.nextInspection), unit: yearsUnit(r.nextInspection) },
  ];
  const verdict = r.margin < 0
    ? `Фактическая толщина ${num(r.sActual)} мм меньше отбраковочной ${num(r.sReject)} мм. Элемент не соответствует требованиям прочности; эксплуатация при давлении ${num(r.pDesign ?? 0, 3)} МПа недопустима без ремонта или снижения параметров${r.pAllowed != null ? ` (допускаемое давление ${num(r.pAllowed, 3)} МПа)` : ''}.`
    : `${rd ? 'Фактическая минимальная толщина' : 'Фактическая толщина'} ${num(r.sActual)} мм превышает отбраковочную ${num(r.sReject)} мм на ${num(r.margin)} мм. При скорости коррозии ${num(r.rate, 3)} мм/год остаточный ресурс составляет ${r.lifeCap && r.lifeCalc > r.lifeCap ? `по расчёту ${yearsText(r.lifeCalc)} и принимается равным ${num(r.lifeCap, 0)} годам${rd ? ' (РД 03-421-01, раздел 6)' : ''}` : `${yearsText(r.life)}${rd ? ' (РД 03-421-01, ф. 6.1)' : ''}`}; следующий контроль толщины — не позднее чем через ${yearsText(r.nextInspection)}.`;
  const actions = r.margin < 0
    ? [`Ремонт (замена) элемента ${q(input.object)} либо снижение рабочего давления${r.pAllowed != null ? ` до ${num(r.pAllowed, 3)} МПа` : ''} до выполнения ремонта`.replace('  ', ' ')]
    : [`Контроль толщины стенки элемента ${q(input.object)} — не позднее чем через ${yearsText(r.nextInspection)}`.replace('  ', ' ')];
  return {
    module: 'wall', title: 'Толщинометрия и остаточный ресурс', object: input.object || '', status: r.status,
    verdict, kpis, table, findings: r.warnings.map((text) => ({ level: 'warn', text })), charts,
    life: fin(r.life), lifeLabel: 'по коррозионному износу',
    refs: [g ? formulaRef : 'расчётная толщина задана в исходных данных', g?.mat?.ref, rd ? PR.refs.residual : PR.refs.residualStat].filter(Boolean),
    work: `Ультразвуковая толщинометрия (${r.stats.n} замеров), расчёт отбраковочной толщины и остаточного ресурса`,
    actions,
  };
}

// --- nozzle reinforcement (ГОСТ 34233.3) ------------------------------------------------
export function nozzleSection(input, r, { theme = 'light' } = {}) {
  const P = PALETTE[theme];
  const sh = input.shell, nz = input.nozzle, pad = r.A2 > 0 ? input.pad : null;
  const charts = [{
    title: 'Баланс площадей укрепления, мм² (ф. 35)',
    svg: barChart({
      theme, h: 220, yLabel: 'мм²',
      bars: [
        { label: 'A₁ штуцер', value: fin(r.A1), color: P.b },
        ...(pad ? [{ label: 'A₂ кольцо', value: fin(r.A2), color: P.b }] : []),
        ...(r.A3 > 0 ? [{ label: 'A₃ внутр.', value: fin(r.A3), color: P.b }] : []),
        { label: 'Aс стенка', value: fin(r.As), color: P.b },
        { label: 'Σ имеется', value: fin(r.Aprov), color: r.areaOk ? P.ok : P.bad },
        { label: 'A требуется', value: fin(r.Areq), color: P.a },
      ],
    }),
  }];
  if (input.rate > 0 || input.rate1 > 0) {
    const H = Math.max(10, Math.min(60, Number.isFinite(r.life) ? Math.ceil(r.life * 1.3) : 20));
    const tx = [], ty = [];
    for (let i = 0; i <= 60; i++) {
      const t = (H * i) / 60;
      try {
        const x = assessNozzle({ ...input, rate: undefined, rate1: undefined, shell: { ...sh, s: sh.s - (input.rate ?? 0) * t }, nozzle: { ...nz, s1: nz.s1 - (input.rate1 ?? input.rate ?? 0) * t, s3: (nz.s3 ?? nz.s1) - (input.rate1 ?? input.rate ?? 0) * t } });
        tx.push(t); ty.push(x.pAllowed);
      } catch { break; }
    }
    if (tx.length > 1) {
      charts.push({
        title: 'Допускаемое давление узла врезки во времени',
        svg: lineChart({
          theme, h: 220, xLabel: 'годы от текущего контроля', yLabel: '[p], МПа',
          series: [{ x: tx, y: ty, color: P.a, width: 2 }],
          hlines: [{ y: r.p, label: `p = ${num(r.p, 3)} МПа`, color: P.bad }],
          markers: Number.isFinite(r.life) && r.life <= H ? [{ x: r.life, label: `предел: ${num(r.life, 1)} г.`, color: P.bad }] : [],
        }),
      });
    }
  }
  const table = [
    ['Узел', input.object || '—'],
    ['Укрепляемый элемент', `${NOZZLE_SHELLS[sh.kind] ?? sh.kind}, D = ${num(sh.D, 0)} мм${sh.kind === 'ellipticalHead' ? `, H = ${num(sh.H ?? sh.D / 4, 0)} мм, x = ${num(sh.x ?? 0, 0)} мм` : ''}${sh.kind === 'cone' ? `, α = ${num(sh.alpha ?? 0, 1)}°` : ''}`],
    ['Расчётное давление p', `${num(r.p, 3)} МПа`],
    ['Стенка: s факт / c / [σ] / φ', `${num(sh.s)} мм / ${num(sh.c ?? 0)} мм / ${num(sh.sigma, 1)} МПа / ${num(sh.phi ?? 1, 2)}`],
    ['Штуцер: d / s₁ / cs / l₁ / l₃', `${num(nz.d, 0)} / ${num(nz.s1)} / ${num(nz.cs ?? 0)} / ${nz.l1 != null ? num(nz.l1, 0) : '—'} / ${num(nz.l3 ?? 0, 0)} мм`],
    ['[σ]₁ штуцера, χ₁', `${num(nz.sigma1 ?? sh.sigma, 1)} МПа, χ₁ = ${num(r.chi1, 3)}`],
    ...(pad ? [['Накладное кольцо: s₂ × l₂, χ₂', `${num(pad.s2)} × ${num(pad.l2, 0)} мм, χ₂ = ${num(r.chi2, 3)}`]] : []),
    ['Расчётный диаметр элемента Dp (ф. 3–7)', `${num(r.Dp, 1)} мм`],
    ['Расчётный диаметр отверстия dp (ф. 8)', `${num(r.dp, 1)} мм`],
    ['Расчётные толщины sp / s₁p (ф. 15, 16)', `${num(r.sp, 3)} / ${num(r.s1p, 3)} мм`],
    ['Длины l₁p / l₃p (ф. 17, 18)', `${num(r.l1p, 1)} / ${num(r.l3p, 1)} мм`],
    ['Зона укрепления L₀ / lp (ф. 19, 20)', `${num(r.L0, 1)} / ${num(r.lp, 1)} мм`],
    ...(pad ? [['Расчётная ширина кольца l₂p (ф. 22)', `${num(r.l2p, 1)} мм`]] : []),
    ['d₀p (ф. 24) / d₀ (ф. 26)', `${num(r.d0p, 1)} / ${num(r.d0, 1)} мм`],
    ['Укрепление требуется (dp > d₀)', r.noReinforcement ? 'нет' : 'да'],
    ['Площади: имеется / требуется (ф. 35)', `${num(r.Aprov, 0)} / ${num(r.Areq, 0)} мм²`],
    ...(!r.areaOk && !r.noReinforcement ? [['Требуемая площадь кольца A₂ (ф. 36)', `${num(r.A2need, 0)} мм²`]] : []),
    ['Коэффициент снижения прочности V (ф. 32)', num(r.V, 3)],
  ];
  const kpis = [
    { label: 'Наибольший диаметр без укрепления', value: num(r.d0, 1), unit: 'мм' },
    { label: 'Расчётный диаметр отверстия', value: num(r.dp, 1), unit: 'мм', status: r.noReinforcement ? 'ok' : undefined },
    { label: 'Площадь укрепления: есть / нужно', value: `${num(r.Aprov, 0)} / ${num(r.Areq, 0)}`, unit: 'мм²', status: r.noReinforcement ? undefined : r.areaOk ? 'ok' : 'fail' },
    { label: 'Допускаемое давление [p]', value: num(r.pAllowed, 3), unit: 'МПа', status: r.pAllowed >= r.p ? 'ok' : 'fail' },
    ...(r.life !== undefined ? [{ label: 'Остаточный ресурс', value: years(r.life), unit: yearsUnit(r.life), status: r.status }] : []),
  ];
  const obj = q(input.object);
  const verdict = r.noReinforcement
    ? `Расчётный диаметр отверстия ${num(r.dp, 1)} мм не превышает d₀ = ${num(r.d0, 1)} мм: дополнительного укрепления не требуется (ГОСТ 34233.3, ф. 30). Допускаемое давление с учётом отверстия ${num(r.pAllowed, 3)} МПа.`
    : r.ok
      ? `Отверстие требует укрепления (dp = ${num(r.dp, 1)} мм > d₀ = ${num(r.d0, 1)} мм). Условие укрепления выполнено: площадь укрепляющих элементов ${num(r.Aprov, 0)} мм² ≥ ${num(r.Areq, 0)} мм², допускаемое давление ${num(r.pAllowed, 3)} МПа ≥ p = ${num(r.p, 3)} МПа.`
      : `Условие укрепления отверстия не выполнено: ${!r.areaOk ? `площадь укрепляющих элементов ${num(r.Aprov, 0)} мм² < ${num(r.Areq, 0)} мм²` : ''}${!r.areaOk && r.pAllowed < r.p ? '; ' : ''}${r.pAllowed < r.p ? `допускаемое давление ${num(r.pAllowed, 3)} МПа < p = ${num(r.p, 3)} МПа` : ''}. Эксплуатация узла при давлении ${num(r.p, 3)} МПа недопустима без дополнительного укрепления или снижения давления.`;
  const lifeTxt = Number.isFinite(r.life) && r.life > 0 && r.ok ? ` При заданных скоростях коррозии условие укрепления выполняется ещё ${yearsText(r.life)}.` : '';
  const actions = r.ok
    ? (Number.isFinite(r.life) ? [`Контроль толщины стенки в зоне узла врезки ${obj} — не позднее чем через ${yearsText(Math.min(8, r.life / 2))}`.replace('  ', ' ')] : [])
    : [`Дополнительное укрепление отверстия узла ${obj}${r.A2need > 0 ? ` (накладное кольцо площадью сечения не менее ${num(r.A2need, 0)} мм²)` : ''} либо снижение рабочего давления до ${num(r.pAllowed, 3)} МПа`.replace('  ', ' ')];
  return {
    module: 'nozzle', title: 'Укрепление отверстия (штуцер)', object: input.object || '', status: r.status,
    verdict: verdict + lifeTxt, kpis, table, findings: r.warnings.map((text) => ({ level: 'warn', text })), charts,
    ...(r.life !== undefined ? { life: fin(r.life), lifeLabel: 'по условию укрепления отверстия' } : {}),
    refs: ['ГОСТ 34233.3-2017, раздел 5 (одиночное отверстие, внутреннее давление)', input.sigmaRef].filter(Boolean),
    work: `Поверочный расчёт укрепления отверстия ${obj} по ГОСТ 34233.3-2017 по фактическим толщинам`.replace('  ', ' '),
    actions,
  };
}

// --- pitting (Gumbel) ---------------------------------------------------------
export function pittingSection(input, r, { theme = 'light', profile } = {}) {
  const PR = resolveProfile(profile);
  const P = PALETTE[theme];
  const yT = -Math.log(-Math.log(1 - 1 / r.T));
  const ymin = Math.min(...r.points.map((p) => p.y)) - 0.3;
  const ymax = Math.max(yT, ...r.points.map((p) => p.y)) + 0.3;
  const lx = [ymin, ymax], ly = lx.map((y) => r.lambda + r.alpha * y);
  const svg = lineChart({
    theme, h: 250, xLabel: 'приведённая переменная Гумбеля y = −ln(−ln F)', yLabel: 'глубина питтинга, мм',
    series: [{ x: lx, y: ly, color: P.a, width: 1.8 }],
    points: [...r.points.map((p) => ({ x: p.y, y: p.x, color: P.b, r: 3.5 })), { x: yT, y: r.predicted, color: P.bad, r: 5 }],
    hlines: [{ y: r.allowed, label: `допустимая глубина ${num(r.allowed)} мм`, color: P.bad }],
    markers: [{ x: yT, label: `T = ${num(r.T, 0)}`, color: P.mute }],
  });
  const kpis = [
    { label: 'Прогноз max глубины на всей поверхности', value: num(r.predicted), unit: 'мм', status: r.predicted >= r.allowed ? 'fail' : 'ok' },
    { label: 'Допустимая глубина', value: num(r.allowed), unit: 'мм' },
    { label: 'Вероятность превышения', value: num(r.pExceed * 100, r.pExceed < 0.01 ? 3 : 1), unit: '%', status: r.status },
    { label: 'Глубина с обеспеченностью 99 %', value: num(r.p99), unit: 'мм' },
    ...(r.rate != null ? [{ label: 'Скорость роста питтинга', value: num(r.rate, 3), unit: 'мм/год' }, { label: 'Ресурс по питтингу', value: years(r.life), unit: yearsUnit(r.life), status: r.status }] : []),
  ];
  const table = [
    ['Элемент', input.object || '—'],
    ['Число участков k', String(r.n)],
    ['Площадь участка / общая', `${num(input.sampleArea, 3)} / ${num(input.totalArea, 2)} м²`],
    ['Период повторяемости T', num(r.T, 1)],
    ['Параметры Гумбеля λ, α', `${num(r.lambda, 3)} мм, ${num(r.alpha, 3)} мм${r.r2 != null ? ` (R² = ${num(r.r2, 3)})` : ''}`],
    ['Толщина стенки / отбраковочная', `${num(input.wall)} / ${num(input.sReject ?? 0)} мм`],
    ['Метод', r.method === 'moments' ? 'метод моментов' : 'МНК по вероятностной бумаге Гумбеля (ASTM G46)'],
    ...(r.rate != null ? [['Модель роста глубины', r.growth === 'power' ? `степенная h = C·t^m, m = ${num(r.m, 2)} (${PR.refs.pittingPower})` : 'линейная (консервативно)']] : []),
  ];
  const verdict = r.status === 'fail'
    ? `Прогнозируемая максимальная глубина питтинга на всей поверхности ${num(r.predicted)} мм достигает допустимой ${num(r.allowed)} мм (вероятность превышения ${num(r.pExceed * 100, 1)} %). Требуется дополнительный контроль и ремонт.`
    : `Прогнозируемая максимальная глубина питтинга на всей поверхности ${num(r.predicted)} мм при допустимой ${num(r.allowed)} мм; вероятность превышения ${num(r.pExceed * 100, r.pExceed < 0.01 ? 3 : 1)} %.${r.life != null ? ` Ресурс по питтинговой коррозии — ${yearsText(r.life)}.` : ''}`;
  const findings = [];
  if (r.r2 != null && r.r2 < 0.85) findings.push({ level: 'warn', text: `Слабое соответствие распределению Гумбеля (R² = ${num(r.r2, 2)}): возможно несколько механизмов коррозии, увеличьте число участков` });
  if (r.n < 6) findings.push({ level: 'warn', text: `Мало участков (k = ${r.n}); для надёжной экстраполяции рекомендуется не менее 6–10` });
  const actions = r.status === 'fail'
    ? [`Ремонт участков с питтинговой коррозией ${q(input.object)} (наплавка, вварка заплат или замена) с последующим контролем`.replace('  ', ' ')]
    : r.status === 'warn' ? [`Дополнительный контроль глубины питтинга ${q(input.object)} при следующем техническом диагностировании`.replace('  ', ' ')] : [];
  return {
    module: 'pitting', title: 'Питтинговая коррозия: экстремальная статистика', object: input.object || '', status: r.status, verdict, kpis, table, findings, charts: [{ title: 'График Гумбеля', svg }],
    life: r.life != null ? fin(r.life) : null, lifeLabel: 'по питтинговой коррозии',
    refs: [PR.refs.pitting, ...(r.growth === 'power' && r.rate != null ? [PR.refs.pittingPower] : [])],
    work: `Измерение максимальной глубины питтинга на ${r.n} участках, статистическая экстраполяция на всю поверхность`,
    actions,
  };
}

// --- vibration ----------------------------------------------------------------
export function vibrationSection(input, r, { theme = 'light', profile } = {}) {
  const PR = resolveProfile(profile);
  const P = PALETTE[theme];
  const L = r.iso.limits;
  const fmaxV = Math.min(r.fs / 2, 1000);
  const vx = [], vy = [];
  for (let i = 1; i < r.velocity.freq.length && r.velocity.freq[i] <= fmaxV; i++) { vx.push(r.velocity.freq[i]); vy.push(r.velocity.amp[i]); }
  const orderMarks = r.shaft ? r.shaft.orders.slice(0, 4).map((o) => ({ x: o.f, label: `${o.h}×`, color: P.mute })) : [];
  const charts = [{
    title: 'Спектр виброскорости (СКЗ)',
    svg: lineChart({ theme, h: 230, xLabel: 'частота, Гц', yLabel: 'мм/с', yZero: true, series: [{ x: vx, y: vy, color: P.b, width: 1.2, fill: P.fillB }], markers: orderMarks }),
  }];
  const ex = [], ey = [];
  for (let i = 1; i < r.envelope.freq.length; i++) { ex.push(r.envelope.freq[i]); ey.push(r.envelope.amp[i] / (r.unit === 'mms' ? 1 : 9.80665)); }
  const marks = [];
  if (r.bearing) {
    let row = 0;
    for (const [k, b] of Object.entries(r.bearing)) {
      const col = b.level === 'fail' ? P.bad : b.level === 'warn' ? P.warn : P.mute;
      for (let h = 1; h <= 3; h++) marks.push({ x: b.F * h, label: h === 1 ? `${k}${k === 'BSF' ? '×2' : ''}` : '', color: col, row: row % 4, opacity: h === 1 ? 0.9 : 0.5 });
      row++;
    }
  }
  charts.push({
    title: `Спектр огибающей, полоса ${num(r.band.lo, 0)}–${num(r.band.hi, 0)} Гц${r.band.auto ? ' (автовыбор по спектральному эксцессу)' : ''}`,
    svg: lineChart({ theme, h: 230, xLabel: 'частота, Гц', yLabel: r.unit === 'mms' ? 'мм/с' : 'g', yZero: true, series: [{ x: ex, y: ey, color: P.a, width: 1.2, fill: P.fillA }], markers: marks }),
  });
  const zoneBar = lineChart({
    theme, h: 90, mb: 26, mt: 8, yTicks: 1, xLabel: 'мм/с СКЗ', xRange: [0, Math.max(L[2] * 1.4, r.vrms * 1.15)], yRange: [0, 1], yFormat: () => '',
    series: [], markers: [{ x: L[0], label: 'A/B', color: P.ok }, { x: L[1], label: 'B/C', color: P.warn }, { x: L[2], label: 'C/D', color: P.bad }, { x: r.vrms, label: `${num(r.vrms)} мм/с`, color: P.a, dash: 'none', width: 3, row: 2 }],
  });
  charts.unshift({ title: `Оценка по ${PR.refs.vibrationShort} (группа ${input.group ?? 2}, ${input.foundation === 'flexible' ? 'податливый' : 'жёсткий'} фундамент)`, svg: zoneBar });
  const kpis = [
    { label: 'СКЗ виброскорости 10–1000 Гц', value: num(r.vrms), unit: 'мм/с', status: r.iso.status },
    { label: PR.id === 'ru' ? 'Зона по ГОСТ Р ИСО 20816-3' : 'Зона ISO', value: r.iso.zone, unit: '', status: r.iso.status },
    ...(r.unit !== 'mms' ? [{ label: 'Пик виброускорения', value: num(r.time.peakG, 2), unit: 'g' }, { label: 'СКЗ виброускорения', value: num(r.time.rmsG, 3), unit: 'g' }] : []),
    { label: 'Пик-фактор', value: num(r.time.crest, 1), unit: '', status: r.time.crest > 6 ? 'warn' : 'ok' },
    { label: 'Эксцесс', value: num(r.time.kurtosis, 1), unit: '', status: r.time.kurtosis > 4 ? 'warn' : 'ok' },
  ];
  const table = [
    ['Агрегат / точка', input.object || '—'],
    ['Запись', `${num(r.duration, 2)} с · ${num(r.fs, 0)} Гц · ${num(r.samples, 0)} отсчётов · ${r.unit === 'g' ? 'ускорение, g' : r.unit === 'ms2' ? 'ускорение, м/с²' : 'скорость, мм/с'}`],
    ...(input.rpm ? [['Частота вращения', `${num(input.rpm, 0)} об/мин (${num(input.rpm / 60, 2)} Гц)`]] : []),
    ...(input.bearingName || input.bearing ? [['Подшипник', `${input.bearingName ?? 'вручную'}${input.bearing ? ` — z = ${input.bearing.n}, d = ${num(input.bearing.d)} мм, D = ${num(input.bearing.D)} мм, α = ${num(input.bearing.angle ?? 0, 0)}°` : ''}`]] : []),
    ...(r.frequencies?.BPFO ? [['Частоты дефектов, Гц', `FTF ${num(r.frequencies.FTF)} · BSF ${num(r.frequencies.BSF)} · BPFO ${num(r.frequencies.BPFO)} · BPFI ${num(r.frequencies.BPFI)}`]] : []),
    ['Границы зон ISO (A/B, B/C, C/D)', `${L.map((v) => num(v, 1)).join(' / ')} мм/с`],
  ];
  if (r.bearing) for (const [k, b] of Object.entries(r.bearing)) table.push([`${DEFECTS[k]} (${k}${k === 'BSF' ? '×2' : ''})`, b.hits.map((h) => `${h.h}×: ${num(h.snr, 1)} дБ`).join(' · ') + (b.level === 'ok' ? ' — нет признаков' : b.level === 'warn' ? ' — подозрение' : ' — дефект вероятен')]);
  const findings = [{ level: r.iso.status, text: r.iso.text }, ...r.findings];
  const bad = r.findings.filter((f) => f.level === 'fail').map((f) => f.text.split(':')[0]);
  const verdict = `Общий уровень вибрации ${num(r.vrms)} мм/с СКЗ — ${r.iso.text.replace(/^Зона/, 'зона')}.` + (bad.length ? ` По спектру огибающей выявлены признаки дефекта: ${bad.join(', ').toLowerCase()}. Рекомендуется замена подшипника / повторное измерение через 2–4 недели.` : r.findings.length ? ' Есть отдельные признаки развивающихся дефектов — рекомендуется сократить интервал контроля.' : ' Признаков дефектов подшипников и вала не выявлено.');
  const actions = r.status === 'fail'
    ? [`Устранение выявленных дефектов ${q(input.object)}${bad.length ? ` (${bad.join(', ').toLowerCase()})` : ''} и повторный вибродиагностический контроль после ремонта`.replace('  ', ' ')]
    : r.status === 'warn' ? [`Сократить интервал вибродиагностического контроля ${q(input.object)} до 2–4 недель`.replace('  ', ' ')] : [];
  return {
    module: 'vibration', title: 'Вибродиагностика', object: input.object || '', status: r.status, verdict, kpis, table, findings, charts,
    life: null, refs: [PR.refs.vibration, PR.refs.envelope],
    work: 'Вибродиагностический контроль: СКЗ виброскорости 10–1000 Гц, спектр огибающей',
    actions,
  };
}

// --- fatigue ------------------------------------------------------------------
export function fatigueSection(input, r, series, { theme = 'light', profile } = {}) {
  const PR = resolveProfile(profile);
  const P = PALETTE[theme];
  const xs = Array.from(series, (_, i) => i);
  const charts = [
    { title: 'Нагружение (один расчётный блок)', svg: lineChart({ theme, h: 200, xLabel: 'отсчёт', yLabel: 'σ, МПа', series: [{ x: xs, y: Array.from(series), color: P.b, width: 1.1 }] }) },
    {
      title: 'Rainflow: число циклов по размахам',
      svg: barChart({ theme, h: 210, xLabel: 'размах Δσ, МПа', yLabel: 'циклы', bars: r.histogram.map((b) => ({ label: num(b.mid, 0), value: b.count, color: P.b })) }),
    },
    {
      title: 'Вклад в повреждение по Майнеру',
      svg: barChart({ theme, h: 210, xLabel: 'размах Δσ, МПа', yLabel: '% повреждения', bars: r.histogram.map((b) => ({ label: num(b.mid, 0), value: r.damagePerBlock ? (100 * b.damage) / r.damagePerBlock : 0, color: P.a })) }),
    },
  ];
  const kpis = [
    { label: 'Циклов за блок', value: num(r.totalCycles, 1), unit: '' },
    { label: 'Максимальный размах', value: num(r.maxRange, 1), unit: 'МПа' },
    { label: 'Повреждение за блок D', value: r.damagePerBlock ? r.damagePerBlock.toExponential(2).replace('.', ',') : '0', unit: '' },
    { label: 'Расчётный срок службы', value: years(r.lifeYears), unit: yearsUnit(r.lifeYears) },
    { label: 'Остаточный ресурс', value: years(r.remainingYears), unit: yearsUnit(r.remainingYears), status: r.status },
    r.gost
      ? { label: 'Не учитываются σa до', value: num(r.gost.sigmaAmin, 1), unit: 'МПа' }
      : { label: 'Эквивалентный размах Δσ_E,2', value: num(r.equivalentRange2e6, 1), unit: 'МПа' },
  ];
  const top = [...r.cycles].sort((a, b) => b.range - a.range).slice(0, 6);
  const table = [
    ['Элемент / узел', input.object || '—'],
    [r.gost ? 'Допускаемое число циклов' : 'Кривая усталости', r.curve],
    ...(r.gost ? [['Условие прочности', 'Σ N_j/[N_j] ≤ 1 — ГОСТ 34233.6-2017, ф. (3); число циклов N_j по схематизации методом «дождя»']] : []),
    ['Блок нагружения', `${num(series.length, 0)} отсчётов = ${num(input.blockHours ?? 24, 1)} ч`],
    ['Коэффициент к напряжениям', num(input.scale ?? 1, 2)],
    ['Наработка', `${num(r.servedYears, 1)} года (израсходовано ${num(r.consumed * 100, 1)} %)`],
    ['Допустимая сумма повреждений', num(r.damageLimit, 2)],
    ['Наибольшие циклы (Δσ / σm)', top.map((c) => `${num(c.range, 0)}/${num(c.mean, 0)}${c.count === 0.5 ? '½' : ''}`).join(' · ')],
  ];
  const verdict = r.status === 'fail'
    ? `Накопленное усталостное повреждение превысило допустимое (${num(r.damageLimit, 2)}): расчётный срок службы ${yearsText(r.lifeYears)} меньше фактической наработки ${num(r.servedYears, 1)} лет. Необходим контроль узла неразрушающими методами на трещины.`
    : `Расчётный срок службы по усталости ${yearsText(r.lifeYears)}; израсходовано ${num(r.consumed * 100, 1)} % ресурса; остаточный ресурс ${yearsText(r.remainingYears)}.`;
  const findings = [];
  if (r.gost) {
    const g = r.gost;
    if (r.maxRange <= r.cutoff) findings.push({ level: 'ok', text: `Все амплитуды σa ≤ B/n_σ = ${num(g.sigmaAmin, 1)} МПа — число циклов не ограничивается (ГОСТ 34233.6, п. 8.2)` });
    if (g.T > g.T0) findings.push({ level: 'warn', text: `t = ${num(g.T, 0)} °C выше ${g.T0} °C (${g.label}): возможна ползучесть, формулы ГОСТ 34233.6 неприменимы (раздел 1)` });
    if (r.damageBeyond1e6 > 0.01) findings.push({ level: 'warn', text: `${num(r.damageBeyond1e6 * 100, 0)} % повреждения дают циклы с [N] > 10⁶ — вне области ГОСТ 34233.6 (раздел 1, кривые до 10⁶ циклов); их вклад оценён продолжением ф. (13), многоцикловую усталость при необходимости оцените отдельно` });
    const perYear = (8760 / (input.blockHours ?? 24)) * r.damagingCycles;
    const lifeTotal = (r.servedYears || 0) + r.remainingYears;
    if (r.damagingCycles > 0 && Number.isFinite(lifeTotal) && perYear * lifeTotal <= 1e3) findings.push({ level: 'ok', text: `Циклов с σa > B/n_σ за срок службы ≈ ${num(perYear * lifeTotal, 0)} (не более 10³) — по п. 5.2 ГОСТ 34233.6 расчёт на малоцикловую прочность допускается не проводить при выполнении остальных условий` });
  } else if (r.cutoff && r.maxRange < r.cutoff) findings.push({ level: 'ok', text: 'Все размахи ниже предела отсечки Δσ_L — повреждение не накапливается' });
  if (r.knee && r.maxRange > r.knee) findings.push({ level: 'warn', text: `Есть циклы выше предела выносливости Δσ_D = ${num(r.knee, 1)} МПа — основной вклад в повреждение` });
  const actions = r.status === 'fail'
    ? [`Неразрушающий контроль узла ${q(input.object)} на наличие трещин (ВИК, МПД/ПВК, УЗК) до возобновления эксплуатации`.replace('  ', ' ')]
    : r.status === 'warn' ? [`Неразрушающий контроль узла ${q(input.object)} на трещины при каждом техническом диагностировании`.replace('  ', ' ')] : [];
  return {
    module: 'fatigue', title: r.gost ? 'Малоцикловая прочность: Rainflow и ГОСТ 34233.6' : 'Усталость: Rainflow и правило Майнера', object: input.object || '', status: r.status, verdict, kpis, table, findings, charts,
    life: fin(r.remainingYears), lifeLabel: 'по усталости',
    refs: [PR.refs.rainflow, r.gost ? PR.refs.fatigueGost : r.curve && !/EN 1993/.test(r.curve) ? 'кривая усталости задана экспертом (Баскин), правило Пальмгрена — Майнера' : PR.refs.fatigueCurve],
    work: r.gost ? 'Расчёт на малоцикловую прочность по истории нагружения (схематизация методом «дождя», ГОСТ 34233.6-2017)' : 'Расчёт усталостной долговечности по истории нагружения (Rainflow, правило Майнера)',
    actions,
  };
}
