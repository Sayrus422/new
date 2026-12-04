// Minimal pure-JS Ed25519 *verification* (RFC 8032, cofactorless — same
// semantics as OpenSSL / Node.js crypto). Signing is never done in the client,
// so only verification is implemented here.

import { sha512 } from './sha512.js';
import { bytesEqual } from './encoding.js';

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;

const mod = (a, m = P) => {
  const r = a % m;
  return r >= 0n ? r : r + m;
};

function pow(base, exp, m = P) {
  let result = 1n;
  base = mod(base, m);
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % m;
    base = (base * base) % m;
    exp >>= 1n;
  }
  return result;
}

const inv = (a) => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const D2 = mod(2n * D);
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

// Extended coordinates: [X, Y, Z, T]
const BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;
const BASE = [BX, BY, 1n, mod(BX * BY)];
const ZERO = [0n, 1n, 1n, 0n];

function add([X1, Y1, Z1, T1], [X2, Y2, Z2, T2]) {
  const A = mod((Y1 - X1) * (Y2 - X2));
  const B = mod((Y1 + X1) * (Y2 + X2));
  const C = mod(T1 * D2 * T2);
  const Dd = mod(Z1 * 2n * Z2);
  const E = B - A, F = Dd - C, G = Dd + C, H = B + A;
  return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
}

function double([X1, Y1, Z1]) {
  const A = mod(X1 * X1);
  const B = mod(Y1 * Y1);
  const C = mod(2n * Z1 * Z1);
  const H = A + B;
  const E = mod(H - (X1 + Y1) ** 2n);
  const G = A - B;
  const F = C + G;
  return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
}

const negate = ([X, Y, Z, T]) => [mod(-X), Y, Z, mod(-T)];

function multiply(point, scalar) {
  let result = ZERO;
  let addend = point;
  while (scalar > 0n) {
    if (scalar & 1n) result = add(result, addend);
    addend = double(addend);
    scalar >>= 1n;
  }
  return result;
}

function bytesToNumberLE(bytes) {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

function encode([X, Y, Z]) {
  const zi = inv(Z);
  const x = mod(X * zi);
  const y = mod(Y * zi);
  const out = new Uint8Array(32);
  let v = y;
  for (let i = 0; i < 32; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
  if (x & 1n) out[31] |= 0x80;
  return out;
}

function decode(bytes) {
  if (bytes.length !== 32) return null;
  const copy = Uint8Array.from(bytes);
  const sign = (copy[31] & 0x80) !== 0;
  copy[31] &= 0x7f;
  const y = bytesToNumberLE(copy);
  if (y >= P) return null;
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const v3 = mod(v * v * v);
  let x = mod(u * v3 * pow(mod(u * v3 * v3 * v), (P - 5n) / 8n));
  const vx2 = mod(v * x * x);
  if (vx2 === u) {
    // ok
  } else if (vx2 === mod(-u)) {
    x = mod(x * SQRT_M1);
  } else {
    return null;
  }
  if (x === 0n && sign) return null;
  if ((x & 1n) !== (sign ? 1n : 0n)) x = mod(-x);
  return [x, y, 1n, mod(x * y)];
}

/**
 * Verify an Ed25519 signature synchronously.
 * @param {Uint8Array} signature 64 bytes
 * @param {Uint8Array} message
 * @param {Uint8Array} publicKey 32 bytes
 * @returns {boolean}
 */
export function ed25519Verify(signature, message, publicKey) {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  const A = decode(publicKey);
  if (!A) return false;
  const Rbytes = signature.subarray(0, 32);
  if (!decode(Rbytes)) return false;
  const S = bytesToNumberLE(signature.subarray(32));
  if (S >= L) return false;

  const hashInput = new Uint8Array(64 + message.length);
  hashInput.set(Rbytes, 0);
  hashInput.set(publicKey, 32);
  hashInput.set(message, 64);
  const k = mod(bytesToNumberLE(sha512(hashInput)), L);

  const check = add(multiply(BASE, S), negate(multiply(A, k)));
  return bytesEqual(encode(check), Rbytes);
}
