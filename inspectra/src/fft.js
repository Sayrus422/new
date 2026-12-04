// Iterative radix-2 complex FFT (in place) + helpers. No dependencies.

export const nextPow2 = (n) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));
export const prevPow2 = (n) => 2 ** Math.floor(Math.log2(Math.max(1, n)));

const twiddles = new Map();
function table(n) {
  let t = twiddles.get(n);
  if (!t) {
    t = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2) };
    for (let i = 0; i < n / 2; i++) {
      t.cos[i] = Math.cos((2 * Math.PI * i) / n);
      t.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    twiddles.set(n, t);
  }
  return t;
}

/** In-place FFT. re/im: Float64Array of power-of-two length. inverse=true → unscaled inverse. */
export function fft(re, im, inverse = false) {
  const n = re.length;
  if (n & (n - 1)) throw new RangeError('FFT length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const { cos, sin } = table(n);
  const sgn = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cos[k], wi = sgn * sin[k];
        const a = i + j, b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

export function hann(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

/**
 * Welch averaged one-sided spectra.
 * @returns {{freq:Float64Array, amp:Float64Array, psd:Float64Array, df:number, segments:number}}
 *   amp — peak amplitude spectrum (sine of amplitude A shows as A), psd — units²/Hz
 */
export function welch(x, fs, segLen = 8192) {
  const n = Math.min(prevPow2(segLen), prevPow2(x.length));
  const w = hann(n);
  let sw = 0, sw2 = 0;
  for (let i = 0; i < n; i++) { sw += w[i]; sw2 += w[i] * w[i]; }
  const half = n / 2 + 1;
  const pow = new Float64Array(half);
  const re = new Float64Array(n), im = new Float64Array(n);
  const hop = n / 2;
  let segs = 0;
  for (let start = 0; start + n <= x.length; start += hop) {
    let m = 0;
    for (let i = 0; i < n; i++) m += x[start + i];
    m /= n;
    for (let i = 0; i < n; i++) { re[i] = (x[start + i] - m) * w[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < half; k++) pow[k] += re[k] * re[k] + im[k] * im[k];
    segs++;
  }
  const freq = new Float64Array(half), amp = new Float64Array(half), psd = new Float64Array(half);
  const df = fs / n;
  for (let k = 0; k < half; k++) {
    const p = pow[k] / segs;
    const one = k === 0 || k === n / 2 ? 1 : 2;
    freq[k] = k * df;
    amp[k] = (Math.sqrt(p) * (one === 2 ? 2 : 1)) / sw;
    psd[k] = (one * p) / (fs * sw2);
  }
  return { freq, amp, psd, df, segments: segs, n };
}
