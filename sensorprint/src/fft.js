// Iterative radix-2 complex FFT (in place) and 2-D helpers for power-of-two sizes.

const tables = new Map();

function twiddles(n) {
  let t = tables.get(n);
  if (!t) {
    const cos = new Float64Array(n >> 1), sin = new Float64Array(n >> 1);
    for (let i = 0; i < n >> 1; i++) {
      cos[i] = Math.cos((2 * Math.PI * i) / n);
      sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    const rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    t = { cos, sin, rev };
    tables.set(n, t);
  }
  return t;
}

export const isPow2 = (n) => n > 0 && (n & (n - 1)) === 0;

/** In-place FFT of (re, im) with length n = power of two. inverse → unscaled. */
export function fft(re, im, inverse = false) {
  const n = re.length;
  if (!isPow2(n)) throw new Error('fft: length must be a power of two');
  const { cos, sin, rev } = twiddles(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sgn = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = sgn * sin[k * step];
        const a = start + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

/** In-place 2-D FFT on w×h row-major arrays. inverse → scaled by 1/(w·h). */
export function fft2(re, im, w, h, inverse = false) {
  const rr = new Float64Array(w), ri = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) { rr[x] = re[o + x]; ri[x] = im[o + x]; }
    fft(rr, ri, inverse);
    for (let x = 0; x < w; x++) { re[o + x] = rr[x]; im[o + x] = ri[x]; }
  }
  const cr = new Float64Array(h), ci = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) { cr[y] = re[y * w + x]; ci[y] = im[y * w + x]; }
    fft(cr, ci, inverse);
    for (let y = 0; y < h; y++) { re[y * w + x] = cr[y]; im[y * w + x] = ci[y]; }
  }
  if (inverse) {
    const s = 1 / (w * h);
    for (let i = 0; i < re.length; i++) { re[i] *= s; im[i] *= s; }
  }
}

/**
 * Circular cross-correlation C[s] = Σ a[x] · b[x − s] of two real w×h arrays.
 * Returns Float64Array (w·h), peak at index 0 when a and b are aligned.
 */
export function crossCorrelate(a, b, w, h) {
  const n = w * h;
  const ar = Float64Array.from(a), ai = new Float64Array(n);
  const br = Float64Array.from(b), bi = new Float64Array(n);
  fft2(ar, ai, w, h);
  fft2(br, bi, w, h);
  for (let i = 0; i < n; i++) {
    // A · conj(B)
    const r = ar[i] * br[i] + ai[i] * bi[i];
    const im = ai[i] * br[i] - ar[i] * bi[i];
    ar[i] = r; ai[i] = im;
  }
  fft2(ar, ai, w, h, true);
  return ar;
}
