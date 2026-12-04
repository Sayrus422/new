// Grayscale image helpers. A "Gray" image is { width, height, data: Float32Array }
// with intensities on the 0..255 scale (fractional values allowed).

/** Create an empty Gray image. */
export function gray(width, height, data = new Float32Array(width * height)) {
  if (data.length !== width * height) throw new Error('gray(): data length does not match size');
  return { width, height, data };
}

/**
 * Convert interleaved RGB(A) bytes (e.g. canvas ImageData) to luminance.
 * @param {Uint8Array|Uint8ClampedArray} px
 * @param {number} channels 3 or 4
 */
export function fromRGBA(px, width, height, channels = 4) {
  const out = new Float32Array(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += channels) {
    out[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
  }
  return gray(width, height, out);
}

/** Copy a rectangle out of an image. */
export function crop(img, x, y, w, h) {
  if (x < 0 || y < 0 || x + w > img.width || y + h > img.height) throw new Error('crop(): rectangle outside image');
  const out = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    const s = (y + r) * img.width + x;
    out.set(img.data.subarray(s, s + w), r * w);
  }
  return gray(w, h, out);
}

/** Largest power of two that fits both dimensions, capped at `max`. */
export function cropSizeFor(width, height, max = 1024) {
  let s = 1;
  while (s * 2 <= Math.min(width, height, max)) s *= 2;
  return s;
}

/** Rectangle of the centered square crop (the same sensor area for every photo of a camera). */
export function centerSquare(width, height, size) {
  if (size > width || size > height) throw new Error(`Image ${width}×${height} is smaller than the ${size}px analysis window`);
  // Keep the origin on even coordinates so the Bayer (CFA) phase is preserved.
  const x = ((width - size) >> 1) & ~1;
  const y = ((height - size) >> 1) & ~1;
  return { x, y, w: size, h: size };
}

export function centerCrop(img, size) {
  const r = centerSquare(img.width, img.height, size);
  return crop(img, r.x, r.y, r.w, r.h);
}

/** Rotate a square or rectangular image by k·90° clockwise. */
export function rotate90(img, k = 1) {
  k = ((k % 4) + 4) % 4;
  if (k === 0) return img;
  const { width: w, height: h, data } = img;
  const nw = k === 2 ? w : h;
  const nh = k === 2 ? h : w;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx, ny;
      if (k === 1) { nx = h - 1 - y; ny = x; }
      else if (k === 2) { nx = w - 1 - x; ny = h - 1 - y; }
      else { nx = y; ny = w - 1 - x; }
      out[ny * nw + nx] = data[y * w + x];
    }
  }
  return gray(nw, nh, out);
}

/**
 * Weight map that removes saturated / clipped pixels (they carry no PRNU).
 * Returns Float32Array of 0/1.
 */
export function saturationMask(img, level = 250) {
  const { width: w, height: h, data } = img;
  const m = new Float32Array(w * h).fill(1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[y * w + x] < level) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) m[yy * w + xx] = 0;
        }
      }
    }
  }
  return m;
}

/** Basic statistics of a Float32Array. */
export function stats(a) {
  let s = 0, s2 = 0, min = Infinity, max = -Infinity;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    s += v; s2 += v * v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = s / a.length;
  return { mean, std: Math.sqrt(Math.max(0, s2 / a.length - mean * mean)), min, max };
}
