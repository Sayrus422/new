// Orthogonal Daubechies-4 (8-tap) wavelet transform with periodic extension and
// the Mihcak locally-adaptive Wiener denoiser used for PRNU noise extraction
// (Lukáš, Fridrich, Goljan: "Digital camera identification from sensor pattern noise").

// db4 reconstruction low-pass filter (orthonormal, sums to √2).
const H = Float64Array.from([
  0.23037781330885523, 0.7148465705525415, 0.6308807679295904, -0.02798376941698385,
  -0.18703481171888114, 0.030841381835986965, 0.032883011666982945, -0.010597401784997278,
]);
const L = H.length;
// Quadrature-mirror high-pass filter.
const G = Float64Array.from(H, (_, k) => (k % 2 ? -1 : 1) * H[L - 1 - k]);

/** One analysis step on a strided 1-D signal of length n (n even). */
function analyze1d(src, off, stride, n, lo, hi) {
  const half = n >> 1;
  for (let i = 0; i < half; i++) {
    let a = 0, d = 0;
    for (let k = 0; k < L; k++) {
      const v = src[off + ((2 * i + k) % n) * stride];
      a += H[k] * v;
      d += G[k] * v;
    }
    lo[i] = a;
    hi[i] = d;
  }
}

/** Inverse of analyze1d, writing the signal back with stride. */
function synthesize1d(lo, hi, dst, off, stride, n, tmp) {
  tmp.fill(0, 0, n);
  const half = n >> 1;
  for (let i = 0; i < half; i++) {
    const a = lo[i], d = hi[i];
    for (let k = 0; k < L; k++) tmp[(2 * i + k) % n] += H[k] * a + G[k] * d;
  }
  for (let j = 0; j < n; j++) dst[off + j * stride] = tmp[j];
}

/**
 * In-place multi-level 2-D DWT on a w×h Float64Array (row-major).
 * After the call, level ℓ (0-based) occupies the top-left (w>>ℓ)×(h>>ℓ) block with
 * the usual [LL HL; LH HH] quadrant layout.
 */
export function dwt2(buf, w, h, levels) {
  const n = Math.max(w, h);
  const lo = new Float64Array(n), hi = new Float64Array(n), line = new Float64Array(n);
  for (let lv = 0, cw = w, ch = h; lv < levels; lv++, cw >>= 1, ch >>= 1) {
    if (cw % 2 || ch % 2 || cw < L || ch < L) throw new Error('dwt2: size must be divisible by 2^levels and large enough');
    for (let y = 0; y < ch; y++) {
      analyze1d(buf, y * w, 1, cw, lo, hi);
      for (let i = 0; i < cw >> 1; i++) { buf[y * w + i] = lo[i]; buf[y * w + (cw >> 1) + i] = hi[i]; }
    }
    for (let x = 0; x < cw; x++) {
      for (let y = 0; y < ch; y++) line[y] = buf[y * w + x];
      analyze1d(line, 0, 1, ch, lo, hi);
      for (let i = 0; i < ch >> 1; i++) { buf[i * w + x] = lo[i]; buf[((ch >> 1) + i) * w + x] = hi[i]; }
    }
  }
}

/** In-place inverse of dwt2. */
export function idwt2(buf, w, h, levels) {
  const n = Math.max(w, h);
  const lo = new Float64Array(n), hi = new Float64Array(n), line = new Float64Array(n), tmp = new Float64Array(n);
  for (let lv = levels - 1; lv >= 0; lv--) {
    const cw = w >> lv, ch = h >> lv;
    for (let x = 0; x < cw; x++) {
      for (let i = 0; i < ch >> 1; i++) { lo[i] = buf[i * w + x]; hi[i] = buf[((ch >> 1) + i) * w + x]; }
      synthesize1d(lo, hi, line, 0, 1, ch, tmp);
      for (let y = 0; y < ch; y++) buf[y * w + x] = line[y];
    }
    for (let y = 0; y < ch; y++) {
      for (let i = 0; i < cw >> 1; i++) { lo[i] = buf[y * w + i]; hi[i] = buf[y * w + (cw >> 1) + i]; }
      synthesize1d(lo, hi, buf, y * w, 1, cw, tmp);
    }
  }
}

/**
 * Mihcak noise estimate on a sub-band (or any array):
 *   σ̂²(i) = min over windows {3,5,7,9} of max(0, mean(c²) − σ0²)
 *   noise(i) = c(i) · σ0² / (σ̂²(i) + σ0²)
 * The band is a bw×bh window of a buffer with row stride `stride`, starting at `off`.
 * Writes the noise component back in place.
 */
export function waveNoise(buf, off, stride, bw, bh, noiseVar, windows = [3, 5, 7, 9]) {
  // Integral image of squared coefficients (clamped borders).
  const iw = bw + 1;
  const integ = new Float64Array(iw * (bh + 1));
  for (let y = 0; y < bh; y++) {
    let row = 0;
    for (let x = 0; x < bw; x++) {
      const v = buf[off + y * stride + x];
      row += v * v;
      integ[(y + 1) * iw + x + 1] = integ[y * iw + x + 1] + row;
    }
  }
  const est = new Float64Array(bw * bh).fill(Infinity);
  for (const win of windows) {
    const r = win >> 1;
    for (let y = 0; y < bh; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(bh, y + r + 1);
      for (let x = 0; x < bw; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(bw, x + r + 1);
        const sum = integ[y1 * iw + x1] - integ[y0 * iw + x1] - integ[y1 * iw + x0] + integ[y0 * iw + x0];
        const v = Math.max(0, sum / ((y1 - y0) * (x1 - x0)) - noiseVar);
        const k = y * bw + x;
        if (v < est[k]) est[k] = v;
      }
    }
  }
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = off + y * stride + x;
      buf[i] = (buf[i] * noiseVar) / (est[y * bw + x] + noiseVar);
    }
  }
}

/**
 * Noise residual W = I − F(I), where F is wavelet-domain Mihcak denoising.
 * @param {{width:number,height:number,data:Float32Array}} img  size divisible by 2^levels
 * @returns {Float32Array}
 */
export function noiseResidual(img, { sigma = 3, levels = 4 } = {}) {
  const { width: w, height: h } = img;
  const buf = Float64Array.from(img.data);
  dwt2(buf, w, h, levels);
  const nv = sigma * sigma;
  for (let lv = 0; lv < levels; lv++) {
    const cw = w >> lv, ch = h >> lv, hw = cw >> 1, hh = ch >> 1;
    waveNoise(buf, hw, w, hw, hh, nv); // HL (top-right)
    waveNoise(buf, hh * w, w, hw, hh, nv); // LH (bottom-left)
    waveNoise(buf, hh * w + hw, w, hw, hh, nv); // HH (bottom-right)
  }
  // The low-pass band holds scene content, not noise.
  const lw = w >> levels, lh = h >> levels;
  for (let y = 0; y < lh; y++) buf.fill(0, y * w, y * w + lw);
  idwt2(buf, w, h, levels);
  return Float32Array.from(buf);
}
