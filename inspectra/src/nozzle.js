// Reinforcement of a single opening (nozzle) under internal pressure — ГОСТ 34233.3-2017, раздел 5:
// модифицированный метод замещения площадей. Covers a radial round nozzle (outer + inner part)
// with an optional pad (накладное кольцо) in a cylindrical or conical shell, an elliptical or
// hemispherical head. Formulas numbered as in the standard.
//
// Not covered (reported as warnings): mutually influencing openings (5.4), oblique / oval / offset
// nozzles (5.2.2.2–5.2.2.6), flanged openings and weld-in rings, external pressure (5.3.3),
// external loads on the nozzle (раздел 6).

const rad = (deg) => (deg * Math.PI) / 180;

export const NOZZLE_SHELLS = {
  cylinder: 'Цилиндрическая обечайка',
  cone: 'Коническая обечайка',
  ellipticalHead: 'Эллиптическое днище',
  sphere: 'Полусферическое днище',
};

/** Design diameter Dp of the reinforced element (ф. 3–7). x — distance of the nozzle axis from the head axis. */
export function nozzleDp(sh) {
  const D = sh.D;
  switch (sh.kind) {
    case 'cylinder': return D;
    case 'cone': return (sh.Dk ?? D) / Math.cos(rad(sh.alpha ?? 0));
    case 'ellipticalHead': {
      const H = sh.H ?? D / 4, x = sh.x ?? 0;
      const k = 1 - (4 * (D * D - 4 * H * H) * x * x) / D ** 4;
      if (k <= 0) throw new RangeError('Смещение штуцера x выходит за пределы днища');
      return ((D * D) / (2 * H)) * Math.sqrt(k);
    }
    case 'sphere': return D; // Dp = 2R, R = 0,5D
    default: throw new RangeError(`Unknown shell kind "${sh.kind}"`);
  }
}

/**
 * @param {object} o
 * @param {number} o.p                          design internal pressure, MPa
 * @param {object} o.shell  { kind, D, H?, x?, alpha?, Dk?, s, c, sigma, phi=1 } — s: actual (measured) wall, c: allowances
 * @param {object} o.nozzle { d, s1, cs=0, cs1=0, l1, l3=0, s3=s1, sigma1=shell.sigma, sigma3=sigma1, phi1=1 } — d: inner diameter
 * @param {object} [o.pad]  { s2, l2, sigma2=shell.sigma }
 * @param {number} [o.Lk]   distance to the nearest structural element (5.2.6.5), mm
 * @param {number} [o.rate]  shell corrosion rate, mm/year → residual life `life`
 * @param {number} [o.rate1] nozzle corrosion rate, mm/year (default = rate)
 */
export function assessNozzle(o) {
  const p = o.p, sh = o.shell, nz = o.nozzle, pad = o.pad && o.pad.s2 > 0 && o.pad.l2 > 0 ? o.pad : null;
  for (const [k, v] of [['p', p], ['D', sh?.D], ['s', sh?.s], ['[σ]', sh?.sigma], ['d', nz?.d], ['s1', nz?.s1]]) {
    if (!(v > 0)) throw new RangeError(`Не задан параметр ${k}`);
  }
  const head = sh.kind === 'ellipticalHead' || sh.kind === 'sphere';
  const K1 = head ? 2 : 1;
  const c = sh.c ?? 0, phi = sh.phi ?? 1, sigma = sh.sigma;
  const se = sh.s - c;
  if (!(se > 0)) throw new RangeError('Толщина стенки за вычетом прибавок s − c ≤ 0');
  const cs = nz.cs ?? 0, cs1 = nz.cs1 ?? 0, phi1 = nz.phi1 ?? 1;
  const sigma1 = nz.sigma1 ?? sigma, sigma3 = nz.sigma3 ?? sigma1;
  const s3 = nz.s3 ?? nz.s1, l1 = nz.l1 ?? Infinity, l3 = nz.l3 ?? 0;

  const Dp = nozzleDp(sh);
  const dp = nz.d + 2 * cs; // (8)
  // (15) / ГОСТ 34233.2: design wall of the shell at p (φ per 5.2.3)
  const den = 2 * K1 * phi * sigma - p;
  if (den <= 0) throw new RangeError('Давление слишком велико для материала обечайки');
  const sp = (p * Dp) / den;
  const s1p = (p * (nz.d + 2 * cs)) / (2 * phi1 * sigma1 - p); // (16)

  const l1p = Math.min(l1, 1.25 * Math.sqrt((nz.d + 2 * cs) * Math.max(0, nz.s1 - cs))); // (17)
  const l3p = l3 > 0 ? Math.min(l3, 0.5 * Math.sqrt((nz.d + 2 * cs) * Math.max(0, s3 - cs - cs1))) : 0; // (18)
  const L0 = Math.sqrt(Dp * se); // (19)
  let lp = L0; // (20)
  let l2p = pad ? Math.min(pad.l2, Math.sqrt(Dp * (pad.s2 + se))) : 0; // (22)
  if (Number.isFinite(o.Lk) && o.Lk < L0) { lp = o.Lk; if (pad) l2p = Math.min(pad.l2, o.Lk); } // (23)
  const chi1 = Math.min(1, sigma1 / sigma), chi3 = Math.min(1, sigma3 / sigma);
  const chi2 = pad ? Math.min(1, (pad.sigma2 ?? sigma) / sigma) : 0;

  const d0p = 0.4 * Math.sqrt(Dp * se); // (24)
  const dmax = sh.kind === 'cylinder' ? sh.D : sh.kind === 'cone' ? (sh.Dk ?? sh.D) : 0.6 * sh.D; // (27)
  const spn = sp; // (28), internal pressure
  const d0 = Math.min(2 * (se / spn - 0.8) * Math.sqrt(Dp * se), dmax + 2 * cs); // (26)
  const noReinforcement = dp <= d0; // (30)

  // (35) area replacement
  const A1 = l1p * Math.max(0, nz.s1 - s1p - cs) * chi1;
  const A2 = pad ? l2p * pad.s2 * chi2 : 0;
  const A3 = l3p * Math.max(0, s3 - cs - cs1) * chi3;
  const As = lp * Math.max(0, sh.s - sp - c);
  const Areq = Math.max(0, 0.5 * (dp - d0p) * sp);
  const Aprov = A1 + A2 + A3 + As;
  const areaOk = Aprov >= Areq;
  // (36) pad area needed
  const A2need = Math.max(0, (Areq - As - A1 - A3) / (chi2 || 1));

  // (32), s0 = s, χ4 = 1 (no weld-in ring): strength reduction V and (31) [p]
  const Vnum = 1 + (l1p * Math.max(0, nz.s1 - cs) * chi1 + l2p * (pad?.s2 ?? 0) * chi2 + l3p * Math.max(0, s3 - cs - cs1) * chi3) / (lp * se);
  const Vden = 1 + (0.5 * (dp - d0p)) / lp + K1 * ((nz.d + 2 * cs) / Dp) * (phi / phi1) * (l1p / lp);
  const V = Math.min(1, Vnum / Vden);
  const pAllowed = (2 * K1 * phi * sigma * se * V) / (Dp + se * V); // (31)
  const ok = noReinforcement || (areaOk && pAllowed >= p);

  const warnings = [];
  const ratioLim = head ? 0.6 : 1;
  const base = sh.kind === 'cone' ? (sh.Dk ?? sh.D) : sh.D;
  if ((dp - 2 * cs) / base > ratioLim) warnings.push(`(dp − 2cs)/D = ${((dp - 2 * cs) / base).toFixed(2)} > ${String(ratioLim).replace('.', ',')}: вне пределов применения (табл. 1 ГОСТ 34233.3)`);
  if (se / base > 0.1) warnings.push(`(s − c)/D = ${(se / base).toFixed(3)} > 0,1: вне пределов применения (табл. 1)`);
  if (nz.s1 - cs < s1p) warnings.push(`Толщина стенки штуцера ${nz.s1} мм меньше расчётной s1p + cs = ${(s1p + cs).toFixed(2)} мм (ф. 16)`);
  if (sh.s < sp + c) warnings.push(`Толщина стенки ${sh.s} мм меньше расчётной sp + c = ${(sp + c).toFixed(2)} мм — расчёт укрепления действителен только при прочной стенке (п. 1 ГОСТ 34233.3)`);
  if (Number.isFinite(o.Lk) && o.Lk < L0) warnings.push(`Lк = ${o.Lk} мм < L0 = ${L0.toFixed(1)} мм: ширина зоны укрепления ограничена (п. 5.2.6.5)`);
  if (sh.kind === 'ellipticalHead' && (sh.x ?? 0) > 0.4 * sh.D) warnings.push('Отверстие вне центральной зоны днища (x > 0,4D): проверьте ограничения п. 5.1.3');
  warnings.push('Принято: одиночное отверстие (условие 25 проверяется по расстоянию до соседних штуцеров), штуцер радиальный, внешние нагрузки на штуцер не учтены');

  const res = {
    p, K1, Dp, dp, sp, s1p, l1p, l3p, l2p, L0, lp, chi1, chi2, chi3, d0p, d0, dmax, noReinforcement,
    A1, A2, A3, As, Areq, Aprov, areaOk, A2need, V, pAllowed, ok,
    status: ok ? (pAllowed < 1.1 * p && !noReinforcement ? 'warn' : 'ok') : 'fail',
    warnings,
  };
  if (Number.isFinite(o.rate) || Number.isFinite(o.rate1)) {
    res.life = nozzleLife(o, o.rate ?? 0, o.rate1 ?? o.rate ?? 0);
    if (res.status === 'ok' && res.life < 2) res.status = 'warn';
  }
  return res;
}

/**
 * Residual life of the nozzle joint: years until the reinforcement check fails when the shell
 * and nozzle walls thin at the given corrosion rates (mm/year). Returns Infinity if no thinning.
 */
export function nozzleLife(o, rate = 0, rate1 = rate, horizon = 100) {
  const at = (t) => {
    try {
      return assessNozzle({ ...o, rate: undefined, rate1: undefined, shell: { ...o.shell, s: o.shell.s - rate * t }, nozzle: { ...o.nozzle, s1: o.nozzle.s1 - rate1 * t, s3: (o.nozzle.s3 ?? o.nozzle.s1) - rate1 * t } }).ok;
    } catch { return false; }
  };
  if (!at(0)) return 0;
  if (!(rate > 0 || rate1 > 0) || at(horizon)) return Infinity;
  let lo = 0, hi = horizon;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (at(m)) lo = m; else hi = m; }
  return lo;
}
