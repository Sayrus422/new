// Pure-JS Ed25519 (RFC 8032): key generation, signing and verification.
// Dependency-free and synchronous; works in every browser (no WebCrypto Ed25519 needed) and in Node.

import { sha512 } from './sha512.js';

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };
function pow(b, e, m = P) {
  let r = 1n; b = mod(b, m);
  while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; }
  return r;
}
const inv = (a) => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const D2 = mod(2n * D);
const SQRT_M1 = pow(2n, (P - 1n) / 4n);
const BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;
const BASE = [BX, BY, 1n, mod(BX * BY)];
const ZERO = [0n, 1n, 1n, 0n];

function add([X1, Y1, Z1, T1], [X2, Y2, Z2, T2]) {
  const A = mod((Y1 - X1) * (Y2 - X2)), B = mod((Y1 + X1) * (Y2 + X2));
  const C = mod(T1 * D2 * T2), Dd = mod(Z1 * 2n * Z2);
  const E = B - A, F = Dd - C, G = Dd + C, H = B + A;
  return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
}
function dbl([X1, Y1, Z1]) {
  const A = mod(X1 * X1), B = mod(Y1 * Y1), C = mod(2n * Z1 * Z1);
  const H = A + B, E = mod(H - (X1 + Y1) ** 2n), G = A - B, F = C + G;
  return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
}
const neg = ([X, Y, Z, T]) => [mod(-X), Y, Z, mod(-T)];
function mul(p, s) {
  let r = ZERO, a = p;
  while (s > 0n) { if (s & 1n) r = add(r, a); a = dbl(a); s >>= 1n; }
  return r;
}
const leNum = (b) => { let n = 0n; for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]); return n; };
const numLe = (n, len = 32) => { const o = new Uint8Array(len); for (let i = 0; i < len; i++) { o[i] = Number(n & 0xffn); n >>= 8n; } return o; };
function encode([X, Y, Z]) {
  const zi = inv(Z), x = mod(X * zi), y = mod(Y * zi);
  const o = numLe(y);
  if (x & 1n) o[31] |= 0x80;
  return o;
}
function decode(bytes) {
  if (bytes.length !== 32) return null;
  const c = Uint8Array.from(bytes);
  const sign = (c[31] & 0x80) !== 0;
  c[31] &= 0x7f;
  const y = leNum(c);
  if (y >= P) return null;
  const y2 = mod(y * y), u = mod(y2 - 1n), v = mod(D * y2 + 1n), v3 = mod(v * v * v);
  let x = mod(u * v3 * pow(mod(u * v3 * v3 * v), (P - 5n) / 8n));
  const vx2 = mod(v * x * x);
  if (vx2 !== u) { if (vx2 === mod(-u)) x = mod(x * SQRT_M1); else return null; }
  if (x === 0n && sign) return null;
  if ((x & 1n) !== (sign ? 1n : 0n)) x = mod(-x);
  return [x, y, 1n, mod(x * y)];
}
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
function expand(seed) {
  if (seed.length !== 32) throw new RangeError('Ed25519 seed must be 32 bytes');
  const h = sha512(seed);
  const a = Uint8Array.from(h.subarray(0, 32));
  a[0] &= 248; a[31] &= 127; a[31] |= 64;
  return { scalar: leNum(a), prefix: h.subarray(32) };
}

export function getPublicKey(seed) {
  return encode(mul(BASE, expand(seed).scalar));
}

export function sign(message, seed) {
  const { scalar, prefix } = expand(seed);
  const A = encode(mul(BASE, scalar));
  const r = mod(leNum(sha512(cat(prefix, message))), L);
  const R = encode(mul(BASE, r));
  const k = mod(leNum(sha512(cat(R, A, message))), L);
  return cat(R, numLe(mod(r + k * scalar, L)));
}

export function verify(signature, message, publicKey) {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  const A = decode(publicKey);
  const Rb = signature.subarray(0, 32);
  if (!A || !decode(Rb)) return false;
  const S = leNum(signature.subarray(32));
  if (S >= L) return false;
  const k = mod(leNum(sha512(cat(Rb, publicKey, message))), L);
  const check = encode(add(mul(BASE, S), neg(mul(A, k))));
  for (let i = 0; i < 32; i++) if (check[i] !== Rb[i]) return false;
  return true;
}

export function randomSeed() {
  const s = new Uint8Array(32);
  globalThis.crypto.getRandomValues(s);
  return s;
}
