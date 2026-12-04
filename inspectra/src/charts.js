// Tiny SVG chart engine shared by the web app, the HTML reports and the CLI.
// Returns SVG markup strings — crisp at any zoom, printable, no canvas, no dependencies.

export const THEMES = {
  dark: { bg: 'transparent', grid: 'rgba(148,163,184,.10)', axis: 'rgba(148,163,184,.35)', text: '#8a94a7', strong: '#e6eaf2', font: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  light: { bg: '#ffffff', grid: '#e9edf3', axis: '#b8c0cc', text: '#5b6472', strong: '#111827', font: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
};

let uid = 0;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f2 = (v) => (Math.round(v * 100) / 100).toString();

export function niceTicks(lo, hi, count = 5) {
  if (!(hi > lo)) { hi = lo + 1; }
  const span = hi - lo;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return { ticks, step };
}

export function fmtNum(v, step = null) {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(1).replace('e+', 'e');
  const d = step != null ? Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9))) : a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toFixed(d);
}

/** Min/max decimation so long signals stay light. */
function decimate(x, y, buckets) {
  const n = y.length;
  if (n <= buckets * 2) return { x: Array.from(x), y: Array.from(y) };
  const ox = [], oy = [];
  const per = n / buckets;
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor(b * per), e = Math.min(n, Math.floor((b + 1) * per));
    let mi = s, ma = s;
    for (let i = s; i < e; i++) { if (y[i] < y[mi]) mi = i; if (y[i] > y[ma]) ma = i; }
    const [a, c] = mi < ma ? [mi, ma] : [ma, mi];
    ox.push(x[a], x[c]); oy.push(y[a], y[c]);
  }
  return { x: ox, y: oy };
}

function frame(o) {
  const t = THEMES[o.theme ?? 'dark'];
  const w = o.w ?? 720, h = o.h ?? 260;
  const m = { l: o.ml ?? 54, r: o.mr ?? 14, t: o.mt ?? 14, b: o.mb ?? 38 };
  return { t, w, h, m, pw: w - m.l - m.r, ph: h - m.t - m.b };
}

function axes(F, xs, ys, o) {
  const { t, w, h, m, pw, ph } = F;
  let g = '';
  for (const v of ys.ticks) {
    const y = m.t + ph - ((v - ys.lo) / (ys.hi - ys.lo)) * ph;
    g += `<line x1="${m.l}" x2="${m.l + pw}" y1="${f2(y)}" y2="${f2(y)}" stroke="${t.grid}"/>`;
    g += `<text x="${m.l - 7}" y="${f2(y + 3.5)}" text-anchor="end" fill="${t.text}" font-size="10.5">${esc(o.yFormat ? o.yFormat(v) : fmtNum(v, ys.step))}</text>`;
  }
  for (const v of xs.ticks) {
    const x = m.l + ((v - xs.lo) / (xs.hi - xs.lo)) * pw;
    g += `<line x1="${f2(x)}" x2="${f2(x)}" y1="${m.t}" y2="${m.t + ph}" stroke="${t.grid}"/>`;
    g += `<text x="${f2(x)}" y="${m.t + ph + 15}" text-anchor="middle" fill="${t.text}" font-size="10.5">${esc(o.xFormat ? o.xFormat(v) : fmtNum(v, xs.step))}</text>`;
  }
  g += `<rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="none" stroke="${t.axis}"/>`;
  if (o.xLabel) g += `<text x="${m.l + pw}" y="${h - 6}" text-anchor="end" fill="${t.text}" font-size="10.5">${esc(o.xLabel)}</text>`;
  if (o.yLabel) g += `<text transform="translate(12 ${m.t + ph / 2}) rotate(-90)" text-anchor="middle" fill="${t.text}" font-size="10.5">${esc(o.yLabel)}</text>`;
  return g;
}

const open = (F, o) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${F.w} ${F.h}" width="100%" role="img"${o.title ? ` aria-label="${esc(o.title)}"` : ''} style="display:block;font-family:${F.t.font}"><rect width="${F.w}" height="${F.h}" fill="${F.t.bg}"/>`;

/**
 * Line chart.
 * series: [{x, y, color, width, fill, dash, name}] · markers: [{x, label, color, dash}] · hlines: [{y, label, color, dash}]
 * bands: [{y0, y1, color}] · points: [{x, y, color, r, label}]
 */
export function lineChart(o) {
  const F = frame(o);
  const { t, m, pw, ph } = F;
  let xlo = Infinity, xhi = -Infinity, ylo = Infinity, yhi = -Infinity;
  for (const s of o.series ?? []) {
    for (let i = 0; i < s.y.length; i++) {
      const xv = s.x[i], yv = s.y[i];
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
      if (xv < xlo) xlo = xv; if (xv > xhi) xhi = xv;
      if (yv < ylo) ylo = yv; if (yv > yhi) yhi = yv;
    }
  }
  for (const p of o.points ?? []) { xlo = Math.min(xlo, p.x); xhi = Math.max(xhi, p.x); ylo = Math.min(ylo, p.y); yhi = Math.max(yhi, p.y); }
  for (const l of o.hlines ?? []) if (o.includeH !== false) { ylo = Math.min(ylo, l.y); yhi = Math.max(yhi, l.y); }
  if (o.xRange) [xlo, xhi] = o.xRange;
  if (o.yRange) [ylo, yhi] = o.yRange.map((v, i) => (v == null ? (i ? yhi : ylo) : v));
  if (o.yZero && ylo > 0) ylo = 0;
  if (!Number.isFinite(xlo)) { xlo = 0; xhi = 1; }
  if (!Number.isFinite(ylo)) { ylo = 0; yhi = 1; }
  if (yhi === ylo) { yhi += 1; ylo -= o.yZero ? 0 : 1; }
  if (!o.yRange) { const pad = (yhi - ylo) * 0.06; yhi += pad; if (!o.yZero) ylo -= pad; }
  const xt = niceTicks(xlo, xhi, o.xTicks ?? 6), yt = niceTicks(ylo, yhi, o.yTicks ?? 5);
  const xs = { lo: xlo, hi: xhi, ...xt }, ys = { lo: ylo, hi: yhi, ...yt };
  ys.ticks = ys.ticks.filter((v) => v >= ylo - 1e-12 && v <= yhi + 1e-12);
  xs.ticks = xs.ticks.filter((v) => v >= xlo - 1e-12 && v <= xhi + 1e-12);
  const X = (v) => m.l + ((v - xlo) / (xhi - xlo)) * pw;
  const Y = (v) => m.t + ph - ((Math.max(ylo, Math.min(yhi, v)) - ylo) / (yhi - ylo)) * ph;
  const id = `clip${++uid}`;
  let s = open(F, o) + `<defs><clipPath id="${id}"><rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}"/></clipPath></defs>`;
  for (const b of o.bands ?? []) {
    const y0 = Y(Math.min(b.y1, yhi)), y1 = Y(Math.max(b.y0, ylo));
    if (y1 > y0) s += `<rect x="${m.l}" y="${f2(y0)}" width="${pw}" height="${f2(y1 - y0)}" fill="${b.color}"/>`;
    if (b.label && y1 > y0 + 10) s += `<text x="${m.l + pw - 6}" y="${f2(y0 + 12)}" text-anchor="end" font-size="10" fill="${b.text ?? t.text}">${esc(b.label)}</text>`;
  }
  s += axes(F, xs, ys, o);
  s += `<g clip-path="url(#${id})">`;
  for (const mk of o.markers ?? []) {
    if (mk.x < xlo || mk.x > xhi) continue;
    const x = X(mk.x);
    s += `<line x1="${f2(x)}" x2="${f2(x)}" y1="${m.t}" y2="${m.t + ph}" stroke="${mk.color ?? t.strong}" stroke-width="${mk.width ?? 1}" stroke-dasharray="${mk.dash ?? '3 3'}" opacity="${mk.opacity ?? 0.85}"/>`;
  }
  for (const se of o.series ?? []) {
    const d = decimate(se.x, se.y, Math.round(pw));
    let p = '';
    for (let i = 0; i < d.y.length; i++) {
      if (!Number.isFinite(d.y[i]) || !Number.isFinite(d.x[i])) continue;
      p += `${p ? 'L' : 'M'}${f2(X(d.x[i]))} ${f2(Y(d.y[i]))}`;
    }
    if (!p) continue;
    if (se.fill) {
      const first = d.x.find(Number.isFinite), last = d.x[d.x.length - 1];
      s += `<path d="${p}L${f2(X(last))} ${m.t + ph}L${f2(X(first))} ${m.t + ph}Z" fill="${se.fill}" stroke="none"/>`;
    }
    s += `<path d="${p}" fill="none" stroke="${se.color ?? t.strong}" stroke-width="${se.width ?? 1.4}" stroke-linejoin="round"${se.dash ? ` stroke-dasharray="${se.dash}"` : ''}/>`;
  }
  for (const l of o.hlines ?? []) {
    if (l.y < ylo || l.y > yhi) continue;
    const y = Y(l.y);
    s += `<line x1="${m.l}" x2="${m.l + pw}" y1="${f2(y)}" y2="${f2(y)}" stroke="${l.color ?? t.strong}" stroke-width="${l.width ?? 1.2}" stroke-dasharray="${l.dash ?? '5 4'}"/>`;
    if (l.label) s += `<text x="${m.l + 6}" y="${f2(y - m.t < 16 ? y + 14 : y - 5)}" font-size="10.5" fill="${l.color ?? t.strong}">${esc(l.label)}</text>`;
  }
  for (const p of o.points ?? []) {
    s += `<circle cx="${f2(X(p.x))}" cy="${f2(Y(p.y))}" r="${p.r ?? 3.2}" fill="${p.color ?? t.strong}" stroke="${p.stroke ?? 'none'}"/>`;
  }
  s += '</g>';
  for (const mk of o.markers ?? []) {
    if (!mk.label || mk.x < xlo || mk.x > xhi) continue;
    const x = X(mk.x);
    s += `<text x="${f2(x + 3)}" y="${m.t + 11 + (mk.row ?? 0) * 12}" font-size="10" fill="${mk.color ?? t.strong}">${esc(mk.label)}</text>`;
  }
  if (o.legend?.length) {
    let lx = m.l + 8;
    for (const L of o.legend) {
      s += `<rect x="${lx}" y="${m.t + ph - 16}" width="10" height="3" fill="${L.color}"/><text x="${lx + 14}" y="${m.t + ph - 12}" font-size="10" fill="${t.text}">${esc(L.label)}</text>`;
      lx += 22 + L.label.length * 6.2;
    }
  }
  return s + '</svg>';
}

/** Vertical bar chart. bars: [{label, value, color, sub}] */
export function barChart(o) {
  const F = frame({ mb: 44, ...o });
  const { t, m, pw, ph } = F;
  const bars = o.bars ?? [];
  const max = Math.max(1e-12, ...bars.map((b) => b.value)) * 1.08;
  const yt = niceTicks(0, max, 4);
  const ys = { lo: 0, hi: max, ...yt, ticks: yt.ticks.filter((v) => v <= max) };
  let s = open(F, o);
  for (const v of ys.ticks) {
    const y = m.t + ph - (v / max) * ph;
    s += `<line x1="${m.l}" x2="${m.l + pw}" y1="${f2(y)}" y2="${f2(y)}" stroke="${t.grid}"/><text x="${m.l - 7}" y="${f2(y + 3.5)}" text-anchor="end" fill="${t.text}" font-size="10.5">${esc(o.yFormat ? o.yFormat(v) : fmtNum(v, ys.step))}</text>`;
  }
  const bw = pw / Math.max(1, bars.length);
  const every = Math.ceil(bars.length / Math.max(1, Math.floor(pw / 46)));
  bars.forEach((b, i) => {
    const hgt = (b.value / max) * ph;
    const x = m.l + i * bw + bw * 0.14;
    s += `<rect x="${f2(x)}" y="${f2(m.t + ph - hgt)}" width="${f2(bw * 0.72)}" height="${f2(Math.max(0, hgt))}" rx="2" fill="${b.color ?? t.strong}"><title>${esc(`${b.label}: ${b.value}`)}</title></rect>`;
    if (i % every === 0) s += `<text x="${f2(m.l + i * bw + bw / 2)}" y="${m.t + ph + 15}" text-anchor="middle" fill="${t.text}" font-size="10">${esc(b.label)}</text>`;
  });
  s += `<line x1="${m.l}" x2="${m.l + pw}" y1="${m.t + ph}" y2="${m.t + ph}" stroke="${t.axis}"/>`;
  if (o.xLabel) s += `<text x="${m.l + pw}" y="${F.h - 6}" text-anchor="end" fill="${t.text}" font-size="10.5">${esc(o.xLabel)}</text>`;
  if (o.yLabel) s += `<text transform="translate(12 ${m.t + ph / 2}) rotate(-90)" text-anchor="middle" fill="${t.text}" font-size="10.5">${esc(o.yLabel)}</text>`;
  return s + '</svg>';
}

/** Colour for a value on a red→amber→teal ramp between lo (bad) and hi (good). */
export function rampColor(v, lo, hi) {
  const stops = [[0, [244, 63, 94]], [0.5, [251, 191, 36]], [1, [45, 212, 191]]];
  const u = Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1)));
  let i = 0;
  while (i < stops.length - 2 && u > stops[i + 1][0]) i++;
  const [u0, c0] = stops[i], [u1, c1] = stops[i + 1];
  const k = (u - u0) / (u1 - u0);
  return `rgb(${c0.map((c, j) => Math.round(c + (c1[j] - c) * k)).join(',')})`;
}

/** Thickness map heatmap. grid: number[][] (NaN = not measured). */
export function heatmap(o) {
  const t = THEMES[o.theme ?? 'dark'];
  const grid = o.grid;
  const rows = grid.length, cols = Math.max(...grid.map((r) => r.length));
  const cell = Math.max(18, Math.min(48, Math.floor((o.w ?? 720) / (cols + 1.5))));
  const lw = 26, th = 18;
  const w = lw + cols * cell + 4, h = th + rows * cell + 4;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" style="display:block;max-width:${w * 1.15}px;font-family:${t.font}">`;
  for (let c = 0; c < cols; c++) s += `<text x="${lw + c * cell + cell / 2}" y="12" text-anchor="middle" font-size="10" fill="${t.text}">${c + 1}</text>`;
  for (let r = 0; r < rows; r++) {
    s += `<text x="${lw - 6}" y="${th + r * cell + cell / 2 + 3.5}" text-anchor="end" font-size="10" fill="${t.text}">${String.fromCharCode(65 + (r % 26))}${r >= 26 ? Math.floor(r / 26) : ''}</text>`;
    for (let c = 0; c < cols; c++) {
      const v = grid[r][c];
      const x = lw + c * cell, y = th + r * cell;
      const ok = Number.isFinite(v);
      const fill = ok ? rampColor(v, o.lo, o.hi) : 'transparent';
      const hot = o.mark && o.mark.r === r && o.mark.c === c;
      s += `<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="3" fill="${fill}" fill-opacity="${ok ? 0.9 : 0}" stroke="${hot ? t.strong : ok ? 'none' : t.grid}" stroke-width="${hot ? 2 : 1}"><title>${String.fromCharCode(65 + (r % 26))}${c + 1}: ${ok ? v : '—'}</title></rect>`;
      if (ok && cell >= 30) s += `<text x="${x + cell / 2}" y="${y + cell / 2 + 3.5}" text-anchor="middle" font-size="${cell >= 40 ? 11 : 9.5}" fill="#0b0d12" font-weight="600">${esc(fmtNum(v, 0.1))}</text>`;
    }
  }
  return s + '</svg>';
}
