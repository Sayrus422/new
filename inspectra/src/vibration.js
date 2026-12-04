// Vibration diagnostics of rotating equipment:
//  • overall vibration velocity RMS 10–1000 Hz and ISO 10816-3 / ISO 20816-3 severity zones
//  • time-domain indicators (peak, crest factor, kurtosis)
//  • rolling-bearing defect frequencies (FTF, BSF, BPFO, BPFI)
//  • envelope (demodulation) spectrum with automatic band selection by spectral kurtosis
//  • harmonic matching of defect frequencies + shaft-order rules (unbalance / misalignment / looseness)

import { fft, welch, prevPow2, hann } from './fft.js';
import { median, prng } from './stats.js';

export const G = 9.80665;

/** ISO 10816-3 / 20816-3 zone limits, mm/s RMS: [A/B, B/C, C/D]. */
export const ISO_LIMITS = {
  1: { rigid: [2.3, 4.5, 7.1], flexible: [3.5, 7.1, 11.0] }, // group 1: 300 kW – 50 MW
  2: { rigid: [1.4, 2.8, 4.5], flexible: [2.3, 4.5, 7.1] }, // group 2: 15 – 300 kW
};

export const ZONES = {
  A: 'Зона A — новое оборудование, отличное состояние',
  B: 'Зона B — допустима длительная эксплуатация',
  C: 'Зона C — ограниченно допустима, планировать ремонт',
  D: 'Зона D — недопустима, опасность повреждения',
};

export function isoZone(vrms, group = 2, foundation = 'rigid') {
  const lim = ISO_LIMITS[group]?.[foundation];
  if (!lim) throw new RangeError('Unknown machine group / foundation');
  const zone = vrms < lim[0] ? 'A' : vrms < lim[1] ? 'B' : vrms < lim[2] ? 'C' : 'D';
  return { zone, limits: lim, text: ZONES[zone], status: zone === 'D' ? 'fail' : zone === 'C' ? 'warn' : 'ok' };
}

/** Common bearings with published geometry (balls, ball Ø, pitch Ø in mm, contact angle °). */
export const BEARINGS = {
  '6205-2RS (SKF)': { n: 9, d: 7.94, D: 39.04, angle: 0 },
  '6203-2RS (SKF)': { n: 8, d: 6.746, D: 28.5, angle: 0 },
};

/** Rolling-element bearing defect frequencies, Hz. */
export function bearingFrequencies({ rpm, n, d, D, angle = 0 }) {
  const fr = rpm / 60;
  const r = (d / D) * Math.cos((angle * Math.PI) / 180);
  return {
    fr,
    FTF: (fr / 2) * (1 - r),
    BSF: (D / (2 * d)) * fr * (1 - r * r),
    BPFO: ((n * fr) / 2) * (1 - r),
    BPFI: ((n * fr) / 2) * (1 + r),
  };
}

export const DEFECTS = {
  BPFO: 'Наружное кольцо',
  BPFI: 'Внутреннее кольцо',
  BSF: 'Тела качения',
  FTF: 'Сепаратор',
};

function stats(x) {
  const n = x.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= n;
  let s2 = 0, s4 = 0, pk = 0;
  for (let i = 0; i < n; i++) {
    const d = x[i] - m;
    s2 += d * d; s4 += d * d * d * d;
    if (Math.abs(d) > pk) pk = Math.abs(d);
  }
  const rms = Math.sqrt(s2 / n);
  return { mean: m, rms, peak: pk, crest: rms ? pk / rms : 0, kurtosis: s2 ? (n * s4) / (s2 * s2) : 0 };
}

/** Complex band-pass analytic signal via FFT. x length must be a power of two. Returns {re, im}. */
function analyticBand(spec, n, fs, lo, hi) {
  const re = new Float64Array(n), im = new Float64Array(n);
  const k0 = Math.max(1, Math.ceil((lo / fs) * n)), k1 = Math.min(n / 2 - 1, Math.floor((hi / fs) * n));
  for (let k = k0; k <= k1; k++) { re[k] = 2 * spec.re[k]; im[k] = 2 * spec.im[k]; }
  fft(re, im, true);
  for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  return { re, im };
}

function spectrumOf(x, n) {
  const re = new Float64Array(n), im = new Float64Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= n;
  for (let i = 0; i < n; i++) re[i] = x[i] - m;
  fft(re, im);
  return { re, im };
}

/**
 * Pick the demodulation band with the highest spectral kurtosis (a light "kurtogram").
 * @returns {{lo:number, hi:number, sk:number, map:Array<{lo,hi,sk}>}}
 */
export function autoBand(x, fs, { minFreq = 300, maxLen = 32768 } = {}) {
  const n = Math.min(prevPow2(x.length), maxLen);
  const spec = spectrumOf(x, n);
  const map = [];
  let best = null;
  for (const div of [8, 12, 16, 24]) {
    const bw = fs / div;
    for (let c = bw / 2; c + bw / 2 <= fs / 2 * 0.98; c += bw / 3) {
      const lo = c - bw / 2, hi = c + bw / 2;
      if (lo < minFreq) continue;
      const { re, im } = analyticBand(spec, n, fs, lo, hi);
      let s2 = 0, s4 = 0;
      for (let i = 0; i < n; i++) { const p = re[i] * re[i] + im[i] * im[i]; s2 += p; s4 += p * p; }
      const sk = s2 ? (n * s4) / (s2 * s2) - 2 : 0;
      const e = { lo, hi, sk };
      map.push(e);
      if (!best || sk > best.sk) best = e;
    }
  }
  return best ? { ...best, map } : { lo: fs / 8, hi: fs / 2.5, sk: 0, map };
}

/** Envelope spectrum (peak amplitude, same units as x) of band [lo, hi]. */
export function envelopeSpectrum(x, fs, lo, hi, { maxLen = 262144, fmax = 1000 } = {}) {
  const n = Math.min(prevPow2(x.length), maxLen);
  const spec = spectrumOf(x, n);
  const { re, im } = analyticBand(spec, n, fs, lo, hi);
  const env = new Float64Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) { env[i] = Math.hypot(re[i], im[i]); m += env[i]; }
  m /= n;
  const w = hann(n);
  let sw = 0;
  const er = new Float64Array(n), ei = new Float64Array(n);
  for (let i = 0; i < n; i++) { er[i] = (env[i] - m) * w[i]; sw += w[i]; }
  fft(er, ei);
  const df = fs / n;
  const kmax = Math.min(n / 2, Math.ceil(fmax / df));
  const freq = new Float64Array(kmax), amp = new Float64Array(kmax);
  for (let k = 0; k < kmax; k++) { freq[k] = k * df; amp[k] = (2 * Math.hypot(er[k], ei[k])) / sw; }
  return { freq, amp, df, n, envelope: env };
}

/**
 * Peak near f (± tol Hz) and SNR against the local median floor. `thr` is the detection
 * threshold in dB for a false-alarm probability pfa, accounting for how many bins were searched
 * (max of K Rayleigh-distributed noise bins vs. their median).
 */
export function peakNear(spec, f, tol, pfa = 1e-3) {
  const { freq, amp, df } = spec;
  const k0 = Math.max(1, Math.floor((f - tol) / df)), k1 = Math.min(amp.length - 1, Math.ceil((f + tol) / df));
  if (k0 >= amp.length || k1 < k0) return null;
  let kb = k0;
  for (let k = k0; k <= k1; k++) if (amp[k] > amp[kb]) kb = k;
  const span = Math.max(16, Math.round((0.15 * f) / df));
  const floor = [];
  for (let k = Math.max(1, kb - span); k <= Math.min(amp.length - 1, kb + span); k++) if (k < k0 - 1 || k > k1 + 1) floor.push(amp[k]);
  const noise = median(floor) || 1e-12;
  const K = k1 - k0 + 1;
  const thr = 20 * Math.log10(Math.sqrt(2 * Math.log(K / pfa)) / 1.1774);
  return { f: freq[kb], amp: amp[kb], noise, snr: 20 * Math.log10(amp[kb] / noise), thr };
}

/**
 * Match defect frequency harmonics in an envelope spectrum. The fundamental is searched within the
 * slip tolerance; higher harmonics are locked to the found fundamental (h·f₁), which keeps the
 * false-alarm rate low.
 */
export function matchDefect(spec, F, { harmonics = 3, slip = 0.015, margin = 1.5, fr = null, kind = '' } = {}) {
  const hits = [];
  let f1 = null;
  for (let h = 1; h <= harmonics; h++) {
    const target = h === 1 || f1 == null ? F * h : f1 * h;
    if (target > spec.freq[spec.freq.length - 1]) break;
    const tol = h === 1 ? Math.max(2 * spec.df, slip * F) : Math.max(2.5 * spec.df, 0.004 * target);
    const p = peakNear(spec, target, tol);
    if (!p) break;
    const hit = p.snr >= p.thr + margin;
    if (h === 1) f1 = hit ? p.f : null;
    hits.push({ h, target, ...p, hit });
  }
  // inner race / rolling elements are amplitude-modulated: look for sidebands around the fundamental
  let sidebands = 0;
  if (fr && f1 && (kind === 'BPFI' || kind === 'BSF')) {
    for (const s of [-1, 1]) {
      const p = peakNear(spec, f1 + s * fr, Math.max(2.5 * spec.df, 0.004 * f1));
      if (p && p.snr >= p.thr) sidebands++;
    }
  }
  const n = hits.filter((x) => x.hit).length;
  const first = hits[0]?.hit;
  const level = first && n >= 2 ? 'fail' : first || n >= 2 ? 'warn' : 'ok';
  const score = hits.reduce((s, x) => s + Math.max(0, x.snr - x.thr), 0) / Math.max(1, hits.length);
  return { F, f1, hits, harmonicsFound: n, sidebands, level, score };
}

const amplitudeNear = (spec, f, tol) => {
  const k0 = Math.max(1, Math.floor((f - tol) / spec.df)), k1 = Math.min(spec.amp.length - 1, Math.ceil((f + tol) / spec.df));
  let a = 0;
  for (let k = k0; k <= k1; k++) a = Math.max(a, spec.amp[k]);
  return a;
};

/**
 * Full analysis of one vibration record.
 * @param {ArrayLike<number>} samples
 * @param {object} o
 * @param {number} o.fs sample rate, Hz
 * @param {'g'|'ms2'|'mms'} [o.unit='g'] input unit (acceleration in g or m/s², or velocity mm/s)
 * @param {number} [o.rpm] shaft speed → shaft orders and bearing frequencies
 * @param {{n,d,D,angle}} [o.bearing]
 * @param {1|2} [o.group=2] ISO machine group
 * @param {'rigid'|'flexible'} [o.foundation='rigid']
 * @param {[number,number]} [o.band] demodulation band; omitted → automatic
 */
export function analyzeVibration(samples, o) {
  const fs = o.fs;
  if (!(fs > 0)) throw new RangeError('Sample rate must be positive');
  if (samples.length < 2048) throw new RangeError('Record too short: need at least 2048 samples');
  const unit = o.unit ?? 'g';
  const k = unit === 'g' ? G : unit === 'ms2' ? 1 : 1; // to m/s² (accel) — velocity kept in mm/s
  const x = new Float64Array(samples.length);
  for (let i = 0; i < x.length; i++) x[i] = samples[i] * k;
  const isVel = unit === 'mms';

  const time = stats(x);
  const seg = Math.min(16384, prevPow2(x.length));
  const w = welch(x, fs, seg);

  // velocity spectrum (mm/s RMS) and ISO overall 10–1000 Hz
  const velAmp = new Float64Array(w.freq.length);
  let v2 = 0;
  for (let i = 1; i < w.freq.length; i++) {
    const f = w.freq[i];
    const vPeak = isVel ? w.amp[i] : f >= 2 ? (w.amp[i] / (2 * Math.PI * f)) * 1000 : 0;
    velAmp[i] = vPeak / Math.SQRT2;
    if (f >= 10 && f <= 1000) {
      const psdV = isVel ? w.psd[i] : (w.psd[i] / (2 * Math.PI * f) ** 2) * 1e6;
      v2 += psdV * w.df;
    }
  }
  const vrms = Math.sqrt(v2);
  const iso = isoZone(vrms, o.group ?? 2, o.foundation ?? 'rigid');
  const velSpec = { freq: w.freq, amp: velAmp, df: w.df };

  // envelope analysis
  const band = o.band ?? null;
  const auto = band ? null : autoBand(x, fs);
  const lo = band ? band[0] : auto.lo, hi = band ? band[1] : auto.hi;
  let freqs = null, bearing = null, shaft = null;
  if (o.rpm > 0) freqs = { fr: o.rpm / 60 };
  if (o.rpm > 0 && o.bearing) freqs = bearingFrequencies({ rpm: o.rpm, ...o.bearing });
  const fmax = Math.min(fs / 2, Math.max(500, freqs?.BPFI ? freqs.BPFI * 4.5 : 0));
  const env = envelopeSpectrum(x, fs, lo, hi, { fmax });

  if (freqs?.BPFO) {
    bearing = {};
    for (const key of ['BPFO', 'BPFI', 'BSF', 'FTF']) {
      // ball defects typically show at 2×BSF
      const F = key === 'BSF' ? 2 * freqs.BSF : freqs[key];
      bearing[key] = { label: DEFECTS[key], ...matchDefect(env, F, { fr: key === 'BPFI' ? freqs.fr : key === 'BSF' ? freqs.FTF : null, kind: key }) };
      if (key === 'FTF' && bearing[key].level === 'fail') bearing[key].level = 'warn'; // cage alone is rarely conclusive
    }
  }

  if (freqs?.fr) {
    const fr = freqs.fr, tol = Math.max(2 * w.df, 0.02 * fr);
    const orders = [];
    for (let h = 1; h <= 8; h++) orders.push({ h, f: h * fr, amp: amplitudeNear(velSpec, h * fr, tol) });
    const a1 = orders[0].amp, a2 = orders[1].amp;
    const findings = [];
    if (a1 >= 0.5 * vrms && a2 < 0.5 * a1) findings.push({ key: 'unbalance', text: 'Преобладает 1× — признак дисбаланса ротора', level: iso.status === 'ok' ? 'warn' : iso.status });
    if (a2 >= 0.5 * a1 && a2 >= 0.25 * vrms) findings.push({ key: 'misalignment', text: 'Высокая 2× (≥ 50% от 1×) — признак расцентровки валов', level: 'warn' });
    const high = orders.slice(2).filter((x) => x.amp > 0.25 * a1 && x.amp > 0.1 * vrms).length;
    if (high >= 3) findings.push({ key: 'looseness', text: `Ряд гармоник оборотной частоты (${high} шт. выше 25% от 1×) — признак механического ослабления`, level: 'warn' });
    shaft = { fr, orders, findings };
  }

  const bearingFindings = bearing
    ? Object.entries(bearing).filter(([, b]) => b.level !== 'ok').map(([key, b]) => ({
        key, level: b.level,
        text: `${b.label}: ${b.level === 'fail' ? 'дефект вероятен' : 'подозрение'} — ${b.harmonicsFound} гарм. ${key}${key === 'BSF' ? '×2' : ''} ≈ ${b.F.toFixed(1).replace('.', ',')} Гц в огибающей${b.sidebands ? `, боковые полосы: ${b.sidebands}` : ''}`,
      }))
    : [];
  if (time.kurtosis > 4) bearingFindings.push({ key: 'impacts', level: 'warn', text: `Эксцесс ${time.kurtosis.toFixed(1).replace('.', ',')} > 4 — в сигнале есть ударные импульсы` });

  const findings = [...bearingFindings, ...(shaft?.findings ?? [])];
  const worst = [iso.status, ...findings.map((f) => f.level)].includes('fail') ? 'fail' : [iso.status, ...findings.map((f) => f.level)].includes('warn') ? 'warn' : 'ok';

  return {
    fs, unit, samples: x.length, duration: x.length / fs,
    time: isVel ? { ...time, unit: 'mm/s' } : { ...time, unit: 'm/s²', peakG: time.peak / G, rmsG: time.rms / G },
    vrms, iso, spectrum: w, velocity: velSpec,
    band: { lo, hi, auto: !band, sk: auto?.sk ?? null, map: auto?.map ?? null },
    envelope: env, frequencies: freqs, bearing, shaft, findings, status: worst,
  };
}

/** Reproducible demo record: unbalance + optional bearing defect impacts + noise, in g. */
export function demoSignal({ fs = 25600, seconds = 4, rpm = 1797, bearing = BEARINGS['6205-2RS (SKF)'], defect = 'outer', seed = 7, unbalance = 2.6, severity = 1 } = {}) {
  const n = Math.round(fs * seconds);
  const rnd = prng(seed);
  const x = new Float64Array(n);
  const f = bearingFrequencies({ rpm, ...bearing });
  const w1 = 2 * Math.PI * f.fr;
  const aUnb = ((unbalance * Math.SQRT2) / 1000) * w1 / G; // mm/s RMS → g peak at 1×
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    x[i] = aUnb * Math.sin(w1 * t + 0.3) + 0.25 * aUnb * Math.sin(2 * w1 * t + 1.1) + 0.06 * rnd.gauss();
  }
  const Fd = defect === 'outer' ? f.BPFO : defect === 'inner' ? f.BPFI : defect === 'ball' ? 2 * f.BSF : 0;
  if (Fd) {
    const fRes = 3700, tau = 0.0006;
    const kl = Math.ceil(5 * tau * fs);
    const kernel = new Float64Array(kl);
    for (let i = 0; i < kl; i++) kernel[i] = Math.exp(-i / fs / tau) * Math.sin((2 * Math.PI * fRes * i) / fs);
    let t = 0.01;
    while (t < seconds) {
      let a = 0.9 * severity * (0.85 + 0.3 * rnd());
      if (defect === 'inner') a *= 0.55 + 0.45 * Math.cos(w1 * t);
      if (defect === 'ball') a *= 0.55 + 0.45 * Math.cos(2 * Math.PI * f.FTF * t);
      const i0 = Math.round(t * fs);
      for (let j = 0; j < kl && i0 + j < n; j++) x[i0 + j] += a * kernel[j];
      t += (1 / Fd) * (1 + 0.01 * rnd.gauss()); // slip jitter
    }
  }
  return { samples: x, fs, rpm, bearing, defect, frequencies: f, unit: 'g' };
}
