// Synthetic camera simulator used by the tests (no real photos needed).
export function rng(seed) {
  let s = seed >>> 0 || 1;
  const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const g = () => { let a = u() || 1e-9; return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * u()); };
  return { u, g };
}

export function makeCamera(w, h, seed, strength = 0.015) {
  const r = rng(seed);
  const K = new Float32Array(w * h);
  for (let i = 0; i < K.length; i++) K[i] = strength * r.g();
  return { w, h, K, seed };
}

export function scene(w, h, seed) {
  const r = rng(seed);
  const waves = Array.from({ length: 6 }, () => ({ fx: r.u() * 0.03, fy: r.u() * 0.03, p: r.u() * 6.28, a: 4 + r.u() * 10 }));
  const base = 80 + r.u() * 80, gx = (r.u() - 0.5) * 60 / w, gy = (r.u() - 0.5) * 60 / h;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = base + gx * x + gy * y;
    for (const q of waves) v += q.a * Math.sin(q.fx * x + q.fy * y + q.p);
    out[y * w + x] = v;
  }
  return out;
}

/** A photo from camera `cam` of scene `seed`: I = S·(1+K) + noise, 8-bit quantised. */
export function shoot(cam, seed, { noise = 2, pattern = true } = {}) {
  const { w, h, K } = cam;
  const S = scene(w, h, seed);
  const r = rng(seed * 7 + 3);
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    // A periodic 8×8 artefact common to all cameras of the "model" (like JPEG blocking).
    const art = pattern && (x % 8 === 0 || y % 8 === 0) ? 0.004 : 0;
    const v = S[i] * (1 + K[i] + art) + noise * r.g();
    data[i] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return { width: w, height: h, data };
}
