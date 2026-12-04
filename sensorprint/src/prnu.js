// PRNU (photo-response non-uniformity) camera fingerprinting.
//
//  • Each photo I gives a noise residual W = I − denoise(I).
//  • The sensor fingerprint K is the maximum-likelihood estimate over N photos:
//        K = Σ Wᵢ·Iᵢ / Σ Iᵢ²
//    followed by zero-meaning of rows/columns per Bayer sub-lattice and Wiener
//    filtering in the Fourier domain (removes JPEG blocking / demosaicing artefacts
//    that are shared by all cameras of one model).
//  • A query photo Q matches when the cross-correlation of W_Q with Q·K has a sharp
//    peak, measured by the Peak-to-Correlation-Energy ratio (PCE). PCE ≥ 60 is the
//    widely used decision threshold (false-alarm rate ≈ 10⁻⁶ or lower).

import { centerSquare, crop, cropSizeFor, saturationMask, rotate90 } from './image.js';
import { noiseResidual, waveNoise } from './wavelet.js';
import { crossCorrelate, fft2 } from './fft.js';

export const PCE_THRESHOLD = 60;
export const PCE_WEAK = 30;

/** Subtract column and row means within each of the four 2×2 (CFA) sub-lattices. */
export function zeroMean(a, w, h) {
  for (let py = 0; py < 2; py++) {
    for (let px = 0; px < 2; px++) {
      const cols = w >> 1, rows = h >> 1;
      const colMean = new Float64Array(cols), rowMean = new Float64Array(rows);
      for (let y = py, r = 0; y < h; y += 2, r++) {
        for (let x = px, c = 0; x < w; x += 2, c++) colMean[c] += a[y * w + x];
      }
      for (let c = 0; c < cols; c++) colMean[c] /= rows;
      for (let y = py, r = 0; y < h; y += 2, r++) {
        let s = 0;
        for (let x = px, c = 0; x < w; x += 2, c++) {
          a[y * w + x] -= colMean[c];
          s += a[y * w + x];
        }
        rowMean[r] = s / cols;
      }
      for (let y = py, r = 0; y < h; y += 2, r++) {
        for (let x = px; x < w; x += 2) a[y * w + x] -= rowMean[r];
      }
    }
  }
  return a;
}

function std(a) {
  let s = 0, s2 = 0;
  for (let i = 0; i < a.length; i++) { s += a[i]; s2 += a[i] * a[i]; }
  const m = s / a.length;
  return Math.sqrt(Math.max(0, s2 / a.length - m * m));
}

/**
 * Wiener filtering in the DFT domain: suppresses periodic peaks in the spectrum
 * while keeping its flat (white, PRNU-like) part. Returns a new Float32Array.
 */
export function wienerDFT(a, w, h, sigma = std(a)) {
  const n = w * h;
  const re = Float64Array.from(a), im = new Float64Array(n);
  fft2(re, im, w, h);
  const norm = Math.sqrt(n);
  const mag = new Float64Array(n);
  for (let i = 0; i < n; i++) mag[i] = Math.abs(re[i] / norm);
  const filtered = Float64Array.from(mag);
  waveNoise(filtered, 0, w, w, h, sigma * sigma);
  for (let i = 0; i < n; i++) {
    const f = mag[i] === 0 ? 0 : filtered[i] / mag[i];
    re[i] *= f; im[i] *= f;
  }
  fft2(re, im, w, h, true);
  return Float32Array.from(re);
}

/**
 * Prepare one photo for analysis: centered square crop, noise residual, saturation mask.
 * @param {{width:number,height:number,data:Float32Array}} img full photo (luminance)
 * @param {number} size analysis window (power of two)
 */
export function analyzePhoto(img, size, { sigma = 3, rotation = 0 } = {}) {
  let I, rect;
  if (img.region && (img.fullWidth !== img.width || img.fullHeight !== img.height)) {
    // Pre-cropped input (e.g. JPEG decoded with { region: centerSquare(...) }).
    rect = centerSquare(img.fullWidth, img.fullHeight, size);
    const r = img.region;
    if (rotation || r.x !== rect.x || r.y !== rect.y || img.width !== size || img.height !== size) {
      throw new Error('Pre-cropped photo does not match the analysis window; decode the full photo instead');
    }
    I = img;
  } else {
    const im = rotation ? rotate90(img, rotation) : img;
    rect = centerSquare(im.width, im.height, size);
    I = im.width === size && im.height === size ? im : crop(im, rect.x, rect.y, size, size);
  }
  const W = noiseResidual(I, { sigma });
  const mask = saturationMask(I);
  let usable = 0, mean = 0;
  for (let i = 0; i < mask.length; i++) { usable += mask[i]; mean += I.data[i]; }
  return { I: I.data, W, mask, size, rect, usable: usable / mask.length, brightness: mean / mask.length };
}

/** Incrementally builds a camera fingerprint from photos of the same camera. */
export class FingerprintBuilder {
  /**
   * @param {object} [opts]
   * @param {number} [opts.size] analysis window; default = largest power of two ≤ min side, capped by maxSize
   * @param {number} [opts.maxSize=1024]
   * @param {number} [opts.sigma=3] noise std used by the denoiser
   */
  constructor({ size, maxSize = 1024, sigma = 3 } = {}) {
    this.size = size ?? null;
    this.maxSize = maxSize;
    this.sigma = sigma;
    this.count = 0;
    this.source = null;
    this.photos = [];
  }

  /** Add a photo (luminance image). Returns per-photo diagnostics. */
  add(img, info = {}) {
    const fw = img.fullWidth ?? img.width, fh = img.fullHeight ?? img.height;
    if (!this.source) {
      this.source = { width: fw, height: fh };
      this.size ??= cropSizeFor(fw, fh, this.maxSize);
      const n = this.size * this.size;
      this.num = new Float64Array(n);
      this.den = new Float64Array(n);
    } else if (fw !== this.source.width || fh !== this.source.height) {
      const t = fw === this.source.height && fh === this.source.width;
      throw new Error(
        `Photo is ${fw}×${fh}, fingerprint uses ${this.source.width}×${this.source.height}. ` +
          (t ? 'Use the photo in its original sensor orientation (do not rotate).' : 'All photos must come straight from the camera at full resolution.'),
      );
    }
    const p = analyzePhoto(img, this.size, { sigma: this.sigma });
    const { I, W, mask } = p;
    for (let i = 0; i < I.length; i++) {
      const m = mask[i];
      if (!m) continue;
      this.num[i] += W[i] * I[i];
      this.den[i] += I[i] * I[i];
    }
    this.count++;
    const diag = { name: info.name, usable: p.usable, brightness: p.brightness };
    this.photos.push(diag);
    this.rect = p.rect;
    return diag;
  }

  /** Finalise into a Fingerprint object. */
  finish(meta = {}) {
    if (!this.count) throw new Error('No photos added');
    const s = this.size;
    const K = new Float32Array(s * s);
    for (let i = 0; i < K.length; i++) K[i] = this.den[i] > 1 ? this.num[i] / this.den[i] : 0;
    zeroMean(K, s, s);
    const Kw = wienerDFT(K, s, s);
    return {
      v: 1,
      size: s,
      count: this.count,
      source: this.source,
      crop: { x: this.rect.x, y: this.rect.y },
      sigma: this.sigma,
      created: new Date().toISOString(),
      ...meta,
      K: Kw,
    };
  }
}

/** Build a fingerprint in one call from an array of luminance images. */
export function buildFingerprint(images, opts = {}, meta = {}) {
  const b = new FingerprintBuilder(opts);
  for (const img of images) b.add(img);
  return b.finish(meta);
}

/** Query residual with the same post-processing as the fingerprint. */
function queryNoise(p) {
  const W = Float32Array.from(p.W);
  zeroMean(W, p.size, p.size);
  return wienerDFT(W, p.size, p.size);
}

/**
 * Peak-to-correlation energy of a correlation surface.
 * @param {Float64Array} C  w×h circular correlation (shift 0 at index 0)
 * @param {object} o
 * @param {number} [o.searchRadius]  only look for the peak within ±r of zero shift (0 = exactly aligned); Infinity = everywhere
 * @param {number} [o.exclude=11]    size of the neighbourhood excluded from the energy estimate
 */
export function pce(C, w, h, { searchRadius = 0, exclude = 11 } = {}) {
  let best = -Infinity, bx = 0, by = 0;
  const r = Math.min(searchRadius, w, h);
  const span = r >= Math.min(w, h) / 2 ? null : r;
  for (let y = 0; y < h; y++) {
    const dy = y > h / 2 ? y - h : y;
    if (span !== null && Math.abs(dy) > span) continue;
    for (let x = 0; x < w; x++) {
      const dx = x > w / 2 ? x - w : x;
      if (span !== null && Math.abs(dx) > span) continue;
      const v = C[y * w + x];
      if (v > best) { best = v; bx = dx; by = dy; }
    }
  }
  const half = exclude >> 1;
  let energy = 0, cnt = 0;
  for (let y = 0; y < h; y++) {
    let dy = Math.abs((y > h / 2 ? y - h : y) - by);
    dy = Math.min(dy, h - dy);
    for (let x = 0; x < w; x++) {
      let dx = Math.abs((x > w / 2 ? x - w : x) - bx);
      dx = Math.min(dx, w - dx);
      if (dx <= half && dy <= half) continue;
      const v = C[y * w + x];
      energy += v * v;
      cnt++;
    }
  }
  energy /= cnt;
  const value = energy > 0 ? (Math.sign(best) * best * best) / energy : 0;
  return { pce: value, peak: { dx: bx, dy: by }, searched: span === null ? w * h : (2 * span + 1) ** 2 };
}

/** Upper-tail probability of the standard normal distribution. */
function normalTail(x) {
  // Abramowitz–Stegun 7.1.26 style erfc with good relative accuracy in the tail.
  const z = x / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const y = t * Math.exp(
    -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
      t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
  );
  return 0.5 * y;
}

/** Probability that an unrelated camera produces a PCE at least this high. */
export function falseAlarm(pceValue, searched = 1) {
  if (pceValue <= 0) return 1;
  const p = normalTail(Math.sqrt(pceValue));
  return Math.min(1, -Math.expm1(searched * Math.log1p(-p)) || searched * p);
}

export function verdictFor(pceValue) {
  if (pceValue >= PCE_THRESHOLD) return 'match';
  if (pceValue >= PCE_WEAK) return 'inconclusive';
  return 'no-match';
}

function ncc(a, b) {
  let sa = 0, sb = 0;
  const n = a.length;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/**
 * Test whether a photo was taken by the camera of `fp`.
 * @param {object} fp  fingerprint (from FingerprintBuilder.finish or readFingerprint)
 * @param {{width:number,height:number,data:Float32Array}} img  query photo (luminance)
 * @param {object} [opts]
 * @param {boolean|number} [opts.search]  search for a shifted/cropped alignment (radius in px or true = everywhere).
 *        Default: aligned only if the photo has the camera's native size, everywhere otherwise.
 * @param {boolean} [opts.rotations=false]  also try 90/180/270° rotated versions
 */
export function matchPhoto(fp, img, opts = {}) {
  const size = fp.size;
  const fw = img.fullWidth ?? img.width, fh = img.fullHeight ?? img.height;
  const native = fp.source && fw === fp.source.width && fh === fp.source.height;
  const radius = opts.search === true ? Infinity : typeof opts.search === 'number' ? opts.search : native ? 0 : Infinity;
  const rots = opts.rotations ? [0, 1, 2, 3] : [0];
  let best = null;
  for (const rotation of rots) {
    const w = rotation % 2 ? fh : fw;
    const h = rotation % 2 ? fw : fh;
    if (w < size || h < size) {
      if (!best && rotation === rots[rots.length - 1]) throw new Error(`Photo is smaller than the ${size}px fingerprint window`);
      continue;
    }
    const p = analyzePhoto(img, size, { sigma: fp.sigma ?? 3, rotation });
    const Wq = queryNoise(p);
    const A = new Float32Array(size * size);
    for (let i = 0; i < A.length; i++) A[i] = p.I[i] * fp.K[i] * p.mask[i];
    for (let i = 0; i < A.length; i++) Wq[i] *= p.mask[i];
    const C = crossCorrelate(Wq, A, size, size);
    const r = pce(C, size, size, { searchRadius: radius });
    const res = {
      pce: r.pce,
      // Offset of the photo's analysis window relative to the fingerprint's (pixels).
      offset: { dx: -r.peak.dx || 0, dy: -r.peak.dy || 0 },
      rotation: rotation * 90,
      correlation: ncc(Wq, A),
      usable: p.usable,
      brightness: p.brightness,
      searched: r.searched,
    };
    if (!best || res.pce > best.pce) best = res;
  }
  best.falseAlarm = falseAlarm(best.pce, best.searched * rots.length);
  best.verdict = verdictFor(best.pce);
  best.native = Boolean(native);
  return best;
}

/** Are two fingerprints from the same sensor? (PCE between the two K patterns.) */
export function compareFingerprints(a, b) {
  if (a.size !== b.size) throw new Error(`Fingerprint sizes differ (${a.size} vs ${b.size}); rebuild with the same --size`);
  const s = a.size;
  const C = crossCorrelate(a.K, b.K, s, s);
  const r = pce(C, s, s, { searchRadius: 0 });
  return { pce: r.pce, correlation: ncc(a.K, b.K), verdict: verdictFor(r.pce), falseAlarm: falseAlarm(r.pce, 1) };
}
