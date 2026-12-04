// Wall thickness, allowable pressure and residual life of pressure equipment.
//
//  • Required thickness / allowable pressure — ГОСТ 34233.2-2017 under internal pressure:
//    cylindrical shells (5.3.1), elliptical and hemispherical heads (6.3.1), flat round heads
//    (7.2, K/K₀/Kp), smooth conical shells (8.3.1, Dк by 8.1.2).
//  • Pipes (outer diameter D) — ГОСТ 32388-2013 ф. (7.1), (7.2): t_R = pD/(2φ[σ] + p),
//    [p] = 2φ[σ](t − c)/(D − (t − c)); or ASME B31.3 eq. (3a) with g.code = 'b31.3'.
//  • Residual life — linear corrosion-wear model  T = (s_f − s_R) / a,  a = (s_0 − s_f) / τ,
//    as used in Russian industrial-safety expertise practice (РД 03-421-01 and similar).
//  • Statistical lower bound of the actual thickness — one-sided prediction limit
//    x̄ − t(γ, n−1)·S·√(1 + 1/n), so a thin spot between measurement points is not missed.

import { mean, std, minMax, tQuantile, linearFit } from './stats.js';

import { allowableStress } from './materials.js';

export const SHELLS = {
  cylinder: { label: 'Цилиндрическая обечайка', ref: 'ГОСТ 34233.2-2017, п. 5.3.1' },
  sphere: { label: 'Сферическая оболочка / полусферическое днище', ref: 'ГОСТ 34233.2-2017, п. 6.3.1 (R = 0,5D)' },
  ellipticalHead: { label: 'Эллиптическое днище', ref: 'ГОСТ 34233.2-2017, п. 6.3.1' },
  cone: { label: 'Коническая обечайка (гладкая часть)', ref: 'ГОСТ 34233.2-2017, п. 8.3.1' },
  flatHead: { label: 'Плоское круглое днище (крышка)', ref: 'ГОСТ 34233.2-2017, п. 7.2' },
  pipe: { label: 'Трубопровод (по наружному D)', ref: 'ASME B31.3, ф. (3a)' },
};

/** Pipe design codes: g.code of a 'pipe' geometry. */
export const PIPE_CODES = {
  gost32388: { label: 'ГОСТ 32388-2013', ref: 'ГОСТ 32388-2013, п. 7.1, ф. (7.1), (7.2)', limit: 'отношение (t − c)/D не более 0,25 (раздел 7 ГОСТ 32388)' },
  'b31.3': { label: 'ASME B31.3', ref: 'ASME B31.3, ф. (3a)' },
};
export const pipeCode = (g) => (g?.code === 'gost32388' ? 'gost32388' : 'b31.3');
/** Normative reference of the thickness formula for a geometry. */
export const shellRef = (g) => (g?.kind === 'pipe' ? PIPE_CODES[pipeCode(g)].ref : SHELLS[g?.kind]?.ref);

/**
 * Coefficient K of flat heads, ГОСТ 34233.2-2017 табл. 4 (by joint type). Where the table gives
 * two values the larger one applies at small ratios (s − c)/(s₁ − c) — pick per the table.
 */
export const FLAT_HEAD_K = [
  ['0.53', 'тип 1 — 0,53'],
  ['0.50', 'типы 2, 6 — 0,50'],
  ['0.45', 'типы 3, 5 — 0,45'],
  ['0.41', 'типы 3, 5 — 0,41 · типы 4, 7, 8, 10 — 0,41 · тип 12 — 0,41'],
  ['0.38', 'типы 4, 7, 8, 10 — 0,38'],
  ['0.40', 'тип 11 — 0,40 (Dp = D₃)'],
  ['0.30', 'тип 9 — 0,30 (Dp = D − 2r)'],
];

const rad = (deg) => (deg * Math.PI) / 180;
/** Weakening factor K₀ of a flat head: x = Σd/Dp, sum of hole chords in the weakest diametral section (ф. 73, 74). */
export function flatHeadK0(sumD = 0, Dp) {
  const x = sumD > 0 ? sumD / Dp : 0;
  if (x >= 1) throw new RangeError('Сумма диаметров отверстий не меньше расчётного диаметра днища');
  return Math.sqrt(1 + x + x * x); // = √((1 − x³)/(1 − x))
}
/** Correction Kp for thick flat heads, (s₁ − c)/Dp > 0,11 (ф. 70). */
export const flatHeadKp = (sEff, Dp) => (sEff / Dp > 0.11 ? 2.2 / (1 + Math.sqrt(1 + (6 * sEff / Dp) ** 2)) : 1);
/** Design diameter of a smooth cone Dк = D − 1,4·a₁·sin α₁, a₁ = 0,7·√(D(s − c)/cos α₁) (п. 8.1.2). */
export function coneDk(g, sEff) {
  if (Number.isFinite(g.Dk) && g.Dk > 0) return g.Dk;
  const a = rad(g.alpha ?? 0);
  if (!(sEff > 0) || a === 0) return g.D;
  const a1 = 0.7 * Math.sqrt((g.D * sEff) / Math.cos(a));
  return g.D - 1.4 * a1 * Math.sin(a);
}

function need(o, ...keys) {
  for (const k of keys) {
    if (!Number.isFinite(o[k]) || o[k] <= 0) throw new RangeError(`Parameter "${k}" must be a positive number`);
  }
}

/**
 * Design (required) thickness without allowances, mm.
 * @param {{kind:'cylinder'|'sphere'|'ellipticalHead'|'pipe', p:number, D:number, sigma:number, phi?:number, H?:number, Y?:number, W?:number, code?:'gost32388'|'b31.3'}} g
 *   p — design pressure, MPa; D — inner diameter (outer for 'pipe'), mm; sigma — allowable stress [σ] (S for pipe), MPa;
 *   phi — weld joint strength factor φ (E for pipe); H — head height of the convex part, mm (default D/4); Y — B31.3 coefficient (0.4); W — weld strength reduction (1);
 *   code — pipe formula: 'gost32388' (ГОСТ 32388-2013) or 'b31.3' (default).
 */
export function requiredThickness(g) {
  const { kind = 'cylinder', p, D, sigma } = g;
  const phi = g.phi ?? 1;
  need(g, 'p', 'D', 'sigma');
  switch (kind) {
    case 'cylinder': {
      const den = 2 * sigma * phi - p;
      if (den <= 0) throw new RangeError('Pressure too high for this material');
      return (p * D) / den;
    }
    case 'sphere': {
      const den = 4 * sigma * phi - p;
      if (den <= 0) throw new RangeError('Pressure too high for this material');
      return (p * D) / den;
    }
    case 'ellipticalHead': {
      const H = g.H ?? D / 4;
      const R = (D * D) / (4 * H);
      const den = 2 * sigma * phi - 0.5 * p;
      if (den <= 0) throw new RangeError('Pressure too high for this material');
      return (p * R) / den;
    }
    case 'pipe': {
      if (pipeCode(g) === 'gost32388') return (p * D) / (2 * phi * sigma + p); // ф. (7.1)
      const Y = g.Y ?? 0.4, W = g.W ?? 1;
      return (p * D) / (2 * (sigma * phi * W + p * Y));
    }
    case 'cone': {
      const a = rad(g.alpha ?? 0);
      if (!(a >= 0 && a < Math.PI / 2)) throw new RangeError('Half apex angle α must be within 0…90°');
      const den = 2 * sigma * phi - p;
      if (den <= 0) throw new RangeError('Pressure too high for this material');
      let s = (p * D) / den / Math.cos(a); // Dк = D as a first guess, then iterate Dк(s)
      for (let i = 0; i < 30; i++) s = (p * coneDk(g, s)) / den / Math.cos(a);
      return s;
    }
    case 'flatHead': {
      const Dp = g.Dp ?? D, K = g.K ?? 0.53, K0 = flatHeadK0(g.holes ?? 0, Dp);
      let s = K * K0 * Dp * Math.sqrt(p / (phi * sigma));
      if (s / Dp > 0.11) { // thick head: find s with Kp·[p](s) = p
        let lo = s, hi = s * 3;
        for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (allowablePressure(g, m) >= p) hi = m; else lo = m; }
        s = hi;
      }
      return s;
    }
    default:
      throw new RangeError(`Unknown shell kind "${kind}"`);
  }
}

/** Allowable pressure [p], MPa, for an effective thickness sEff = s − c, mm. */
export function allowablePressure(g, sEff) {
  const { kind = 'cylinder', D, sigma } = g;
  const phi = g.phi ?? 1;
  if (!(sEff > 0)) return 0;
  switch (kind) {
    case 'cylinder': return (2 * sigma * phi * sEff) / (D + sEff);
    case 'sphere': return (4 * sigma * phi * sEff) / (D + sEff);
    case 'ellipticalHead': {
      const H = g.H ?? D / 4;
      const R = (D * D) / (4 * H);
      return (2 * sigma * phi * sEff) / (R + 0.5 * sEff);
    }
    case 'pipe': {
      if (pipeCode(g) === 'gost32388') return sEff < D ? (2 * phi * sigma * sEff) / (D - sEff) : 0; // ф. (7.2)
      const Y = g.Y ?? 0.4, W = g.W ?? 1;
      return (2 * sigma * phi * W * sEff) / (D - 2 * Y * sEff);
    }
    case 'cone': {
      const a = rad(g.alpha ?? 0);
      return (2 * sigma * phi * sEff) / (coneDk(g, sEff) / Math.cos(a) + sEff);
    }
    case 'flatHead': {
      const Dp = g.Dp ?? D, K = g.K ?? 0.53, K0 = flatHeadK0(g.holes ?? 0, Dp);
      return ((sEff / (K * K0 * Dp)) ** 2) * phi * sigma * flatHeadKp(sEff, Dp);
    }
    default: throw new RangeError(`Unknown shell kind "${kind}"`);
  }
}

/** Applicability limits of the formulas (warnings, not errors). */
export function applicability(g, sEff) {
  const w = [];
  const { kind = 'cylinder', D } = g;
  const r = sEff / D;
  if (kind === 'cylinder' && r > (D >= 200 ? 0.1 : 0.3)) w.push(`(s−c)/D = ${r.toFixed(3)} > ${D >= 200 ? 0.1 : 0.3}: формула ГОСТ 34233.2 неприменима`);
  if (kind === 'sphere' && r > 0.1) w.push(`(s−c)/D = ${r.toFixed(3)} > 0.1: формула ГОСТ 34233.2 неприменима`);
  if (kind === 'ellipticalHead') {
    const H = g.H ?? D / 4;
    if (r < 0.002 || r > 0.1) w.push(`(s−c)/D = ${r.toFixed(4)} вне диапазона 0.002…0.1`);
    if (H / D < 0.2 || H / D > 0.5) w.push(`H/D = ${(H / D).toFixed(2)} вне диапазона 0.2…0.5`);
  }
  if (kind === 'pipe' && pipeCode(g) === 'gost32388' && r > 0.25) w.push(`(t−c)/D = ${r.toFixed(3)} > 0,25: формулы ГОСТ 32388 неприменимы`);
  if (kind === 'pipe' && pipeCode(g) === 'gost32388' && g.p > 10) w.push('p > 10 МПа: трубопровод высокого давления — расчёт по разделу 10 ГОСТ 32388');
  if (kind === 'pipe' && pipeCode(g) !== 'gost32388' && sEff >= D / 6) w.push('t ≥ D/6: требуется расчёт толстостенной трубы (ASME B31.3 304.1.2(b))');
  if (kind === 'cone') {
    const a = g.alpha ?? 0, k = (sEff * Math.cos(rad(a))) / D;
    if (a > 70) w.push(`α₁ = ${a}° > 70°: пологое коническое днище — расчёт по п. 8.3.7–8.3.9 ГОСТ 34233.2`);
    else if (k < 0.001 || k > 0.05) w.push(`(s−c)·cos α₁/D = ${k.toFixed(4)} вне диапазона 0,001…0,050 (п. 8.2.1)`);
    w.push('Рассчитана гладкая часть конуса; узлы сопряжения с обечайками проверяются отдельно (п. 8.3.2–8.3.5 ГОСТ 34233.2)');
  }
  if (kind === 'flatHead') {
    const Dp = g.Dp ?? D;
    if (sEff / Dp > 0.11) w.push(`(s₁−c)/Dp = ${(sEff / Dp).toFixed(3)} > 0,11: допускаемое давление умножено на Kp = ${flatHeadKp(sEff, Dp).toFixed(3)} (ф. 70)`);
    w.push('Толщина плоского днища должна быть не менее расчётной толщины обечайки (п. 7.2.6 ГОСТ 34233.2)');
  }
  return w;
}

/**
 * Statistics of thickness readings with a one-sided lower prediction limit.
 * @param {number[]} readings mm
 * @param {number} [confidence=0.95]
 */
export function thicknessStats(readings, confidence = 0.95) {
  const v = readings.filter(Number.isFinite);
  const n = v.length;
  if (!n) throw new RangeError('No thickness readings');
  const [lo, hi] = minMax(v);
  const m = mean(v), s = std(v);
  let lowerBound = lo, t = null;
  if (n >= 3) {
    t = tQuantile(confidence, n - 1);
    lowerBound = m - t * s * Math.sqrt(1 + 1 / n);
  }
  return { n, min: lo, max: hi, mean: m, std: s, cov: m ? s / m : 0, t, confidence, lowerBound, design: Math.min(lo, lowerBound) };
}

/**
 * Full residual-life assessment of a wall.
 * @param {object} o
 * @param {number[]} o.readings         actual thickness readings, mm
 * @param {number}   o.sInitial         initial (as-built / passport) thickness s₀, mm
 * @param {number}   o.years            service time τ between s₀ and the readings, years
 * @param {object}   [o.geometry]       {kind,p,D,sigma,phi,H} → required thickness by formula
 * @param {number}   [o.sRequired]      or a given rejection thickness s_R, mm
 * @param {number}   [o.c]              extra allowance kept on top of s_R (e.g. c2+c3), mm
 * @param {number}   [o.minRate]        floor for the corrosion rate, mm/year
 * @param {number}   [o.confidence=0.95]
 * @param {number}   [o.maxInterval=8]  cap for the next inspection interval, years
 * @param {Array<{years:number, thickness:number}>} [o.history] earlier surveys: years from the start of operation and
 *   the minimum thickness found then, mm → regression rate
 * @param {'stat'|'rd'} [o.method='stat']  'stat' — s_ф = min(measured min, lower confidence bound), rate from s₀ or a
 *   regression; 'rd' — РД 03-421-01, п. 6.1: s_ф = measured minimum, rate by ф. (6.2)–(6.4) with K₁, K₂
 * @param {number|'auto'} [o.K1='auto'] [o.K2='auto']  РД 03-421-01, п. 6.1.2.2 (0,5–0,75 and 0,75–1,0)
 * @param {number}   [o.plusTol=0]      плюсовой допуск C₀ on the as-built thickness, mm (ф. 6.2)
 * @param {number}   [o.cDesign=2]      проектная прибавка на коррозию, mm — used by the automatic choice of K₁, K₂
 * @param {number}   [o.lifeCap]        accepted residual life is capped (РД 03-421-01, раздел 6: 10 years)
 */
export function assessWall(o) {
  const st = thicknessStats(o.readings, o.confidence ?? 0.95);
  const c = o.c ?? 0;
  let sR = o.sRequired, formula = null;
  const geometry = o.geometry ? resolveGeometry(o.geometry, o.sInitial) : null;
  if (geometry) o = { ...o, geometry };
  if (o.geometry) {
    formula = requiredThickness(o.geometry);
    sR = formula;
  }
  if (!Number.isFinite(sR) || sR <= 0) throw new RangeError('Set a rejection thickness or the vessel geometry');
  const sReject = sR + c;
  if (o.method === 'rd') return assessWallRD(o, st, { sR, formula, c, sReject });
  const sF = st.design;

  let rate = null, rateSource = 'none';
  if (o.history?.length) {
    const pts = [...o.history, { years: o.years, thickness: sF }].filter((h) => Number.isFinite(h.years) && Number.isFinite(h.thickness));
    if (pts.length >= 2) {
      const fit = linearFit(pts.map((h) => h.years), pts.map((h) => h.thickness));
      rate = -fit.b;
      rateSource = 'regression';
    }
  }
  if (rate == null && Number.isFinite(o.sInitial) && o.years > 0) {
    rate = (o.sInitial - sF) / o.years;
    rateSource = 'initial';
  }
  if (rate == null) rate = 0;
  if (Number.isFinite(o.minRate) && rate < o.minRate) { rate = o.minRate; rateSource += '+floor'; }

  const margin = sF - sReject;
  const lifeCalc = margin < 0 ? 0 : rate > 0 ? margin / rate : Infinity;
  const life = Number.isFinite(o.lifeCap) && o.lifeCap > 0 ? Math.min(lifeCalc, o.lifeCap) : lifeCalc;
  const maxInterval = o.maxInterval ?? 8;
  const nextInspection = margin < 0 ? 0 : Math.min(maxInterval, life / 2);

  let pAllowed = null, warnings = [];
  if (o.geometry) {
    pAllowed = allowablePressure(o.geometry, sF - c);
    warnings = [...(o.geometry.mat?.warnings ?? []), ...applicability(o.geometry, sF - c)];
  }
  if (st.n < 5) warnings.push(`Мало замеров (n = ${st.n}); рекомендуется не менее 5 на элемент`);
  if (st.cov > 0.08) warnings.push(`Большой разброс толщин (V = ${(st.cov * 100).toFixed(1)}%): возможна локальная коррозия, проверьте питтинг`);

  const status = margin < 0 ? 'fail' : life < 2 * (o.minInterval ?? 1) ? 'warn' : 'ok';
  return {
    stats: st,
    sRequired: sR,
    sRequiredByFormula: formula,
    allowance: c,
    sReject,
    sActual: sF,
    margin,
    rate,
    rateSource,
    method: 'stat',
    life,
    lifeCalc,
    lifeCap: Number.isFinite(o.lifeCap) && o.lifeCap > 0 ? o.lifeCap : null,
    nextInspection,
    pAllowed,
    pDesign: o.geometry?.p ?? null,
    geometry: o.geometry ?? null,
    status,
    warnings,
    /** thickness forecast s(t) for charts, t in years from now */
    forecast: (t) => sF - rate * t,
  };
}

/**
 * K₁, K₂ by РД 03-421-01, п. 6.1.2.2 when no data on similar equipment exist: the upper values
 * (0,75 / 1,0) for a low rate (< 0,1 mm/year) and total corrosion within the design allowance, the lower
 * values (0,5 / 0,75) for a high rate and corrosion beyond the allowance, mid-range otherwise.
 */
export function rdCoefficients(rawRate, loss, cDesign = 2) {
  const low = rawRate < 0.1, small = loss <= cDesign;
  if (low && small) return { K1: 0.75, K2: 1, case: 'малая скорость коррозии, износ в пределах прибавки' };
  if (!low && !small) return { K1: 0.5, K2: 0.75, case: 'значительная скорость коррозии, износ больше прибавки' };
  return { K1: 0.625, K2: 0.875, case: 'промежуточный случай — середина диапазонов' };
}

/** Residual life by РД 03-421-01, п. 6.1 (ф. 6.1–6.4). */
function assessWallRD(o, st, { sR, formula, c, sReject }) {
  const sF = st.min; // «фактическая минимальная толщина стенки элемента»
  const tNow = o.years;
  const hist = (o.history ?? []).filter((h) => Number.isFinite(h.years) && Number.isFinite(h.thickness) && h.years < tNow).sort((a, b) => a.years - b.years);
  const pts = [...hist, { years: tNow, thickness: sF }];
  const N = pts.length;
  const warnings = [];
  let rawRate, eq;
  if (N === 1) {
    if (!(Number.isFinite(o.sInitial) && tNow > 0)) throw new RangeError('Для ф. (6.2) РД 03-421-01 нужны исполнительная толщина s₀ и время эксплуатации t₁');
    rawRate = (o.sInitial + (o.plusTol ?? 0) - sF) / tNow; // (6.2)
    eq = '6.2';
  } else if (N === 2) {
    rawRate = (pts[0].thickness - pts[1].thickness) / (pts[1].years - pts[0].years); // (6.3) without K₁K₂
    eq = '6.3';
  } else {
    const n = N, S1 = pts.reduce((a, p) => a + p.thickness, 0), S2 = pts.reduce((a, p) => a + p.thickness * p.years, 0);
    const X1 = pts.reduce((a, p) => a + p.years, 0), X2 = pts.reduce((a, p) => a + p.years * p.years, 0);
    rawRate = (S1 * X1 - n * S2) / (n * X2 - X1 * X1); // (6.4), generalised to n points
    eq = N === 3 ? '6.4' : '6.4*';
    if (N >= 4) warnings.push(`N = ${N} обследований: п. 6.1.3 РД 03-421-01 отсылает к Методике прогнозирования остаточного ресурса по изменению параметров технического состояния; применено обобщение ф. (6.4) методом наименьших квадратов`);
  }
  const loss = (o.sInitial ?? pts[0].thickness) - sF;
  const auto = rdCoefficients(rawRate, loss, o.cDesign ?? 2);
  const useK = eq !== '6.2';
  const K1 = useK ? (Number.isFinite(Number(o.K1)) && o.K1 !== '' && o.K1 !== 'auto' ? Number(o.K1) : auto.K1) : 1;
  const K2 = useK ? (Number.isFinite(Number(o.K2)) && o.K2 !== '' && o.K2 !== 'auto' ? Number(o.K2) : auto.K2) : 1;
  const kAuto = useK && (o.K1 == null || o.K1 === 'auto' || o.K1 === '') && (o.K2 == null || o.K2 === 'auto' || o.K2 === '');
  if (useK && (K1 < 0.5 || K1 > 0.75 || K2 < 0.75 || K2 > 1)) warnings.push(`K₁ = ${K1}, K₂ = ${K2} вне рекомендуемых пределов п. 6.1.2.2 (K₁ = 0,5–0,75; K₂ = 0,75–1,0)`);
  let rate = rawRate / (K1 * K2);
  if (!(rate > 0)) { warnings.push('Утонение по результатам обследований не выявлено: скорость коррозии принята равной нулю'); rate = 0; }
  if (Number.isFinite(o.minRate) && rate < o.minRate) rate = o.minRate;

  const margin = sF - sReject;
  const lifeCalc = margin < 0 ? 0 : rate > 0 ? margin / rate : Infinity; // (6.1)
  const lifeCap = Number.isFinite(o.lifeCap) && o.lifeCap > 0 ? o.lifeCap : null;
  const life = lifeCap ? Math.min(lifeCalc, lifeCap) : lifeCalc;
  const nextInspection = margin < 0 ? 0 : Math.min(o.maxInterval ?? 8, life / 2);

  let pAllowed = null;
  if (o.geometry) {
    pAllowed = allowablePressure(o.geometry, sF - c);
    warnings.unshift(...(o.geometry.mat?.warnings ?? []), ...applicability(o.geometry, sF - c));
  }
  if (st.n < 5) warnings.push(`Мало замеров (n = ${st.n}); рекомендуется не менее 5 на элемент`);
  if (st.cov > 0.08) warnings.push(`Большой разброс толщин (V = ${(st.cov * 100).toFixed(1)}%): возможна локальная коррозия, проверьте питтинг`);
  if (Number.isFinite(st.lowerBound) && st.lowerBound < sF - 1e-9) warnings.push(`Нижняя доверительная граница толщины ${st.lowerBound.toFixed(2).replace('.', ',')} мм меньше измеренного минимума: возможны более тонкие места между точками замеров — рассмотрите увеличение объёма толщинометрии`);
  if (lifeCap && lifeCalc > lifeCap) warnings.push(`Расчётный ресурс ${lifeCalc === Infinity ? '> 100 лет' : lifeCalc.toFixed(1).replace('.', ',') + ' года'} принят равным ${lifeCap} годам (РД 03-421-01, раздел 6)`);
  if (margin >= 0 && margin <= c + 1e-9 && c > 0) warnings.push('Минимальная толщина не превышает расчётную с учётом прибавки: возможность дальнейшей эксплуатации устанавливается при условии изменения рабочих параметров (РД 03-421-01, п. 4.1.3.2)');

  const status = margin < 0 ? 'fail' : life < 2 * (o.minInterval ?? 1) ? 'warn' : 'ok';
  return {
    stats: st, sRequired: sR, sRequiredByFormula: formula, allowance: c, sReject,
    sActual: sF, margin, rate, rawRate, rateSource: `rd${eq}`, method: 'rd', equation: eq, surveys: pts,
    K1, K2, kAuto, kCase: useK ? auto.case : null, plusTol: o.plusTol ?? 0,
    life, lifeCalc, lifeCap, nextInspection,
    pAllowed, pDesign: o.geometry?.p ?? null, geometry: o.geometry ?? null, status, warnings,
    forecast: (t) => sF - rate * t,
  };
}

/**
 * Fill [σ] from ГОСТ 34233.1 when the geometry names a material:
 * `material: { steel: '09g2s', T: 150, product?, resource?, thickness? }` (thickness defaults to s₀).
 * An explicit `sigma` wins; the table lookup is still kept in `mat` for the report.
 */
export function resolveGeometry(g, s0) {
  if (!g || g.mat || !g.material) return g;
  const m = g.material;
  const mat = allowableStress(m.steel, m.T ?? 20, { product: m.product, resource: m.resource, thickness: m.thickness ?? s0, yield20: m.yield20, eta: m.eta });
  const out = { ...g, mat };
  if (!Number.isFinite(g.sigma)) out.sigma = mat.sigma;
  else if (g.sigma !== mat.sigma) mat.notes.push(`принято ${g.sigma} МПа (табличное ${mat.sigma} МПа)`);
  return out;
}

/**
 * Analyse a 2-D thickness map (rows × cols). Cells may be NaN (not measured).
 * Returns per-cell classes and the thinnest spot.
 */
export function thicknessMap(grid, sReject, sNominal) {
  let thinnest = { v: Infinity, r: -1, c: -1 };
  const flat = [];
  const classes = grid.map((row, r) =>
    row.map((v, c) => {
      if (!Number.isFinite(v)) return 'none';
      flat.push(v);
      if (v < thinnest.v) thinnest = { v, r, c };
      if (v < sReject) return 'fail';
      if (Number.isFinite(sNominal) && v < sReject + 0.5 * (sNominal - sReject)) return 'warn';
      return 'ok';
    }),
  );
  const count = (k) => classes.flat().filter((x) => x === k).length;
  return { classes, thinnest, readings: flat, fail: count('fail'), warn: count('warn'), ok: count('ok') };
}
