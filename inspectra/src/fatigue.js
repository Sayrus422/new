// Fatigue of structures and pressure equipment under variable loading:
//  • rainflow cycle counting — ASTM E1049-85 (2017), §5.4.4 (three-point algorithm with half cycles)
//  • S-N curves — EN 1993-1-9 (Eurocode 3) detail categories with knee at 5·10⁶ and cut-off at 10⁸,
//    or a user Basquin curve N = C / Δσ^m with optional endurance limit
//  • Palmgren–Miner linear damage, equivalent stress range, residual life

import { prng } from './stats.js';

/** Turning points (peaks/valleys). `gate` drops reversals smaller than this range (hysteresis filter). */
export function reversals(series, gate = 0) {
  const out = [];
  const idx = [];
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (!Number.isFinite(v)) continue;
    if (!out.length) { out.push(v); idx.push(i); continue; }
    const last = out[out.length - 1];
    if (v === last) continue;
    if (out.length === 1) { out.push(v); idx.push(i); continue; }
    const prev = out[out.length - 2];
    if ((last - prev) * (v - last) > 0) { out[out.length - 1] = v; idx[idx.length - 1] = i; } // same direction → extend
    else { out.push(v); idx.push(i); }
  }
  if (gate > 0 && out.length > 2) {
    // hysteresis: merge reversals whose range is below the gate
    const r = [out[0]], ri = [idx[0]];
    for (let i = 1; i < out.length; i++) {
      const v = out[i];
      const last = r[r.length - 1];
      if (Math.abs(v - last) < gate) continue;
      if (r.length >= 2 && (last - r[r.length - 2]) * (v - last) > 0) { r[r.length - 1] = v; ri[ri.length - 1] = idx[i]; }
      else { r.push(v); ri.push(idx[i]); }
    }
    return { values: r, index: ri };
  }
  return { values: out, index: idx };
}

/**
 * Rainflow counting per ASTM E1049 §5.4.4.
 * @returns {Array<{range:number, mean:number, count:0.5|1, from:number, to:number}>}
 */
export function rainflow(series, { gate = 0 } = {}) {
  const { values, index } = reversals(series, gate);
  const cycles = [];
  const stack = [], sidx = [];
  for (let i = 0; i < values.length; i++) {
    stack.push(values[i]); sidx.push(index[i]);
    while (stack.length >= 3) {
      const n = stack.length;
      const X = Math.abs(stack[n - 1] - stack[n - 2]);
      const Y = Math.abs(stack[n - 2] - stack[n - 3]);
      if (X < Y) break;
      const a = stack[n - 3], b = stack[n - 2];
      if (n === 3) {
        cycles.push({ range: Y, mean: (a + b) / 2, count: 0.5, from: sidx[0], to: sidx[1] });
        stack.shift(); sidx.shift();
      } else {
        cycles.push({ range: Y, mean: (a + b) / 2, count: 1, from: sidx[n - 3], to: sidx[n - 2] });
        stack.splice(n - 3, 2); sidx.splice(n - 3, 2);
      }
    }
  }
  for (let i = 0; i + 1 < stack.length; i++) {
    cycles.push({ range: Math.abs(stack[i + 1] - stack[i]), mean: (stack[i] + stack[i + 1]) / 2, count: 0.5, from: sidx[i], to: sidx[i + 1] });
  }
  return cycles.filter((c) => c.range > 0);
}

/** Rainflow histogram over ranges: [{lo, hi, mid, count}]. */
export function rangeHistogram(cycles, bins = 16) {
  const max = Math.max(0, ...cycles.map((c) => c.range));
  const w = max / bins || 1;
  const h = Array.from({ length: bins }, (_, i) => ({ lo: i * w, hi: (i + 1) * w, mid: (i + 0.5) * w, count: 0 }));
  for (const c of cycles) h[Math.min(bins - 1, Math.floor(c.range / w))].count += c.count;
  return h;
}

export const EC3_CATEGORIES = [160, 140, 125, 112, 100, 90, 80, 71, 63, 56, 50, 45, 40, 36];

/**
 * ГОСТ 34233.6-2017, табл. 3: characteristic A (MPa), creep-free temperature limit (п. 1) and
 * margins n_N, n_σ (п. 8.4). B = 0,4·Rm/t, Ct = (2300 − t)/2300 for all steels listed here.
 */
export const GOST_LCF_STEELS = {
  carbon: { label: 'углеродистые стали', A: 0.6e5, T: 380 },
  lowalloy: { label: 'низколегированные и легированные стали', A: 0.45e5, T: 420 },
  austenitic: { label: 'аустенитные стали', A: 0.6e5, T: 525 },
};

/**
 * Allowable number of cycles by ГОСТ 34233.6-2017, ф. (13):
 *   [N] = (1/n_N) · (A·Ct / (σa − B/n_σ))²,  σa = Δσ/2;  σa ≤ B/n_σ → unlimited.
 * @param {{steel?:'carbon'|'lowalloy'|'austenitic', Rm:number, T?:number, nN?:number, nS?:number}} c
 */
export function gostLcfParams(c) {
  const st = GOST_LCF_STEELS[c.steel ?? 'carbon'];
  if (!st) throw new RangeError(`Unknown steel group "${c.steel}"`);
  if (!(c.Rm > 0)) throw new RangeError('ГОСТ 34233.6: укажите временное сопротивление Rm/t > 0');
  const T = c.T ?? 20, nN = c.nN ?? 10, nS = c.nS ?? 2;
  const Ct = (2300 - Math.max(20, T)) / 2300;
  const B = 0.4 * c.Rm;
  return { label: st.label, A: st.A, T0: st.T, steel: c.steel ?? 'carbon', Rm: c.Rm, T, nN, nS, Ct, B, sigmaAmin: B / nS };
}

/**
 * S-N curve factory.
 * @param {{type:'ec3', category:number, gammaMf?:number} | {type:'basquin', C:number, m:number, limit?:number} | {type:'gost34233', steel?:string, Rm:number, T?:number, nN?:number, nS?:number}} c
 * @returns {{cycles:(range:number)=>number, describe:string, knee?:number, cutoff?:number}}
 */
export function snCurve(c) {
  if (c.type === 'gost34233') {
    const g = gostLcfParams(c);
    const f = (v, d) => v.toFixed(d).replace('.', ',');
    return {
      gost: g, cutoff: 2 * g.sigmaAmin,
      describe: `ГОСТ 34233.6-2017, ф. (13): ${g.label}, A = ${f(g.A / 1e5, 2)}·10⁵ МПа, B = 0,4·Rm/t = ${f(g.B, 1)} МПа, Ct = ${f(g.Ct, 3)} (t = ${f(g.T, 0)} °C), n_N = ${g.nN}, n_σ = ${f(g.nS, 1)}; σa = Δσ/2, при σa ≤ B/n_σ = ${f(g.sigmaAmin, 1)} МПа циклы не учитываются`,
      cycles: (r) => { const sa = r / 2; return sa <= g.sigmaAmin ? Infinity : ((g.A * g.Ct) / (sa - g.sigmaAmin)) ** 2 / g.nN; },
    };
  }
  if (c.type === 'basquin') {
    const { C, m } = c;
    if (!(C > 0 && m > 0)) throw new RangeError('Basquin curve needs C > 0 and m > 0');
    const limit = c.limit ?? 0;
    return { describe: `N = ${C.toExponential(3)} / Δσ^${m}${limit ? `, Δσ_lim = ${limit} МПа` : ''}`, cutoff: limit, cycles: (r) => (r <= limit ? Infinity : C / r ** m) };
  }
  const cat = c.category;
  if (!(cat > 0)) throw new RangeError('Detail category must be positive');
  const g = c.gammaMf ?? 1;
  const dC = cat / g, dD = 0.737 * dC, dL = 0.549 * dD;
  return {
    describe: `EN 1993-1-9, категория ${cat}, γMf = ${g}: Δσ_C = ${dC.toFixed(1)}, Δσ_D = ${dD.toFixed(1)}, Δσ_L = ${dL.toFixed(1)} МПа`,
    knee: dD, cutoff: dL, dC,
    cycles: (r) => (r >= dD ? 2e6 * (dC / r) ** 3 : r >= dL ? 5e6 * (dD / r) ** 5 : Infinity),
  };
}

/**
 * Damage and residual life.
 * @param {number[]} series stress history, MPa (one representative block)
 * @param {object} o
 * @param {object} o.curve      see snCurve()
 * @param {number} [o.scale=1]  multiply the history (e.g. stress concentration / unit conversion)
 * @param {number} [o.blockHours=24] duration the block represents, hours
 * @param {number} [o.servedYears=0] service already done, years
 * @param {number} [o.damageLimit=1] allowed Miner sum
 * @param {number} [o.gate=0]
 */
export function fatigueLife(series, o) {
  const scaled = (o.scale ?? 1) !== 1 ? series.map((v) => v * o.scale) : series;
  const cycles = rainflow(scaled, { gate: o.gate ?? 0 });
  const curve = snCurve(o.curve);
  let D = 0, total = 0, m3 = 0, damaging = 0, beyond = 0;
  const contrib = [];
  for (const c of cycles) {
    const N = curve.cycles(c.range);
    const d = Number.isFinite(N) ? c.count / N : 0;
    D += d; total += c.count; m3 += c.count * c.range ** 3;
    if (Number.isFinite(N)) { damaging += c.count; if (N > 1e6) beyond += d; }
    contrib.push(d);
  }
  const hist = rangeHistogram(cycles, 16).map((b) => ({ ...b, damage: 0 }));
  const w = hist[0].hi - hist[0].lo;
  cycles.forEach((c, i) => { hist[Math.min(hist.length - 1, Math.floor(c.range / w))].damage += contrib[i]; });
  const blockHours = o.blockHours ?? 24;
  const limit = o.damageLimit ?? 1;
  const blocksToFailure = D > 0 ? limit / D : Infinity;
  const lifeYears = (blocksToFailure * blockHours) / 8760;
  const served = o.servedYears ?? 0;
  const consumed = Number.isFinite(lifeYears) ? Math.min(1, served / lifeYears) : 0;
  const remaining = Math.max(0, lifeYears - served);
  const maxRange = Math.max(0, ...cycles.map((c) => c.range));
  const status = remaining <= 0 ? 'fail' : Number.isFinite(lifeYears) && consumed > 0.8 ? 'warn' : 'ok';
  return {
    cycles, histogram: hist, curve: curve.describe, curveType: o.curve.type, gost: curve.gost ?? null, knee: curve.knee ?? null, cutoff: curve.cutoff ?? null,
    totalCycles: total, damagingCycles: damaging, damageBeyond1e6: D > 0 ? beyond / D : 0, maxRange, damagePerBlock: D, blocksToFailure, lifeYears, servedYears: served,
    consumed, remainingYears: remaining,
    equivalentRange2e6: Math.cbrt(m3 / 2e6), // m = 3 equivalent constant-amplitude range at 2·10⁶ cycles, per block
    damageLimit: limit, status,
  };
}

/** Demo: one day of a cyclically loaded vessel nozzle — start/stop + process fluctuations, MPa. */
export function demoStress({ points = 1440, seed = 3 } = {}) {
  const r = prng(seed);
  const out = new Float64Array(points);
  let level = 0, target = 0;
  for (let i = 0; i < points; i++) {
    if (i % 360 === 0) target = 140 + 25 * r(); // start-up
    if (i % 360 === 300) target = 8; // shutdown
    level += (target - level) * 0.08;
    out[i] = level + 9 * Math.sin(i / 7.3) + 5 * Math.sin(i / 2.1 + 1) + 3.5 * r.gauss();
  }
  return Array.from(out, (v) => Math.round(v * 10) / 10);
}
