// Wall thickness, allowable pressure and residual life of pressure equipment.
//
//  • Required thickness / allowable pressure — ГОСТ 34233.2-2017 (cylindrical & spherical
//    shells, elliptical heads under internal pressure) and ASME B31.3 eq. (3a) for pipes.
//  • Residual life — linear corrosion-wear model  T = (s_f − s_R) / a,  a = (s_0 − s_f) / τ,
//    as used in Russian industrial-safety expertise practice (РД 03-421-01 and similar).
//  • Statistical lower bound of the actual thickness — one-sided prediction limit
//    x̄ − t(γ, n−1)·S·√(1 + 1/n), so a thin spot between measurement points is not missed.

import { mean, std, minMax, tQuantile, linearFit } from './stats.js';

export const SHELLS = {
  cylinder: { label: 'Цилиндрическая обечайка', ref: 'ГОСТ 34233.2-2017, п. 5.3' },
  sphere: { label: 'Сферическая оболочка', ref: 'ГОСТ 34233.2-2017, п. 5.3' },
  ellipticalHead: { label: 'Эллиптическое днище', ref: 'ГОСТ 34233.2-2017, п. 6.2' },
  pipe: { label: 'Трубопровод (по наружному D)', ref: 'ASME B31.3, ф. (3a)' },
};

function need(o, ...keys) {
  for (const k of keys) {
    if (!Number.isFinite(o[k]) || o[k] <= 0) throw new RangeError(`Parameter "${k}" must be a positive number`);
  }
}

/**
 * Design (required) thickness without allowances, mm.
 * @param {{kind:'cylinder'|'sphere'|'ellipticalHead'|'pipe', p:number, D:number, sigma:number, phi?:number, H?:number, Y?:number, W?:number}} g
 *   p — design pressure, MPa; D — inner diameter (outer for 'pipe'), mm; sigma — allowable stress [σ] (S for pipe), MPa;
 *   phi — weld joint strength factor φ (E for pipe); H — head height of the convex part, mm (default D/4); Y — B31.3 coefficient (0.4); W — weld strength reduction (1).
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
      const Y = g.Y ?? 0.4, W = g.W ?? 1;
      return (p * D) / (2 * (sigma * phi * W + p * Y));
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
      const Y = g.Y ?? 0.4, W = g.W ?? 1;
      return (2 * sigma * phi * W * sEff) / (D - 2 * Y * sEff);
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
  if (kind === 'pipe' && sEff >= D / 6) w.push('t ≥ D/6: требуется расчёт толстостенной трубы (ASME B31.3 304.1.2(b))');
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
 * @param {Array<{years:number, thickness:number}>} [o.history] earlier mean/min thickness → regression rate
 */
export function assessWall(o) {
  const st = thicknessStats(o.readings, o.confidence ?? 0.95);
  const c = o.c ?? 0;
  let sR = o.sRequired, formula = null;
  if (o.geometry) {
    formula = requiredThickness(o.geometry);
    sR = formula;
  }
  if (!Number.isFinite(sR) || sR <= 0) throw new RangeError('Set a rejection thickness or the vessel geometry');
  const sReject = sR + c;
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
  const life = margin < 0 ? 0 : rate > 0 ? margin / rate : Infinity;
  const maxInterval = o.maxInterval ?? 8;
  const nextInspection = margin < 0 ? 0 : Math.min(maxInterval, life / 2);

  let pAllowed = null, warnings = [];
  if (o.geometry) {
    pAllowed = allowablePressure(o.geometry, sF - c);
    warnings = applicability(o.geometry, sF - c);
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
    life,
    nextInspection,
    pAllowed,
    pDesign: o.geometry?.p ?? null,
    status,
    warnings,
    /** thickness forecast s(t) for charts, t in years from now */
    forecast: (t) => sF - rate * t,
  };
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
