// Extreme-value (Gumbel, type I) analysis of pit depths — ASTM G46 / G16 approach.
// Measure the deepest pit on k small sample areas, fit a Gumbel distribution and
// extrapolate to the whole surface: the return period T = A_total / A_sample.

import { mean, std, linearFit } from './stats.js';

const EULER = 0.5772156649015329;

/** Gumbel reduced variate for a non-exceedance probability F. */
export const reducedVariate = (F) => -Math.log(-Math.log(F));

/**
 * Fit a Gumbel distribution to sample maxima.
 * @param {number[]} maxima deepest pit per sample area, mm
 * @param {'lsq'|'moments'} [method='lsq'] least squares on the Gumbel plot (median-rank plotting) or method of moments
 */
export function fitGumbel(maxima, method = 'lsq') {
  const x = maxima.filter(Number.isFinite).slice().sort((a, b) => a - b);
  const n = x.length;
  if (n < 3) throw new RangeError('Need at least 3 sample maxima');
  const F = x.map((_, i) => (i + 1) / (n + 1));
  const y = F.map(reducedVariate);
  let lambda, alpha, r2 = null;
  if (method === 'moments') {
    alpha = (std(x) * Math.sqrt(6)) / Math.PI;
    lambda = mean(x) - EULER * alpha;
  } else {
    const fit = linearFit(y, x); // x = λ + α·y
    lambda = fit.a; alpha = fit.b; r2 = fit.r2;
  }
  if (!(alpha > 0)) throw new RangeError('Degenerate sample (all maxima equal)');
  return {
    n, lambda, alpha, r2, method,
    points: x.map((v, i) => ({ x: v, F: F[i], y: y[i] })),
    /** CDF of the maximum on ONE sample area */
    cdf: (v) => Math.exp(-Math.exp(-(v - lambda) / alpha)),
    /** most probable maximum depth for return period T (areas) */
    depthForReturn: (T) => lambda + alpha * reducedVariate(1 - 1 / T),
    /** P(max over T areas exceeds depth) */
    exceedance: (depth, T) => 1 - Math.exp(-T * Math.exp(-(depth - lambda) / alpha)),
  };
}

/**
 * Pitting assessment of a whole component.
 * @param {object} o
 * @param {number[]} o.maxima      deepest pit on each inspected area, mm
 * @param {number}   o.sampleArea  area of one inspected sample, m² (or any unit)
 * @param {number}   o.totalArea   total exposed area, same unit
 * @param {number}   o.wall        actual wall thickness, mm
 * @param {number}   [o.sReject]   rejection thickness; allowed pit depth = wall − sReject (default: through-wall)
 * @param {number}   [o.years]     exposure time, years → pit growth rate & life
 * @param {'linear'|'power'} [o.growth='linear'] growth of the deepest pit: linear h ∝ t (conservative) or
 *   power h = C·t^m (РД 03-421-01, п. 4.3.2: m = 1/3 for the maximum pit depth)
 * @param {number}   [o.m=1/3]     exponent of the power model
 */
export function assessPitting(o) {
  const g = fitGumbel(o.maxima, o.method);
  const T = o.totalArea / o.sampleArea;
  if (!(T >= 1)) throw new RangeError('Total area must be ≥ sample area');
  const predicted = g.depthForReturn(T);
  const allowed = o.wall - (o.sReject ?? 0);
  const pExceed = g.exceedance(allowed, T);
  const p99 = g.lambda + g.alpha * (Math.log(T) - Math.log(-Math.log(0.99))); // depth not exceeded with 99%
  let rate = null, life = null;
  const growth = o.growth === 'power' ? 'power' : 'linear';
  const m = Number.isFinite(o.m) && o.m > 0 ? o.m : 1 / 3;
  if (o.years > 0) {
    if (growth === 'power') {
      rate = (m * predicted) / o.years; // current rate dh/dt of h = C·t^m
      life = predicted >= allowed ? 0 : predicted > 0 ? o.years * ((allowed / predicted) ** (1 / m) - 1) : Infinity;
    } else {
      rate = predicted / o.years;
      life = rate > 0 ? Math.max(0, (allowed - predicted) / rate) : Infinity;
    }
  }
  const status = pExceed > 0.5 || predicted >= allowed ? 'fail' : pExceed > 0.05 ? 'warn' : 'ok';
  return { ...g, T, predicted, p99, allowed, pExceed, rate, life, growth, m, status };
}
