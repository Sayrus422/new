// Pure-JS SHA-512 (FIPS 180-4). Used by the Ed25519 signer; originally a fallback when WebCrypto is
// unavailable or when a synchronous API is required.
//
// Round constants are *derived* at load time (fractional parts of square and
// cube roots of the first primes) instead of being hard-coded, so there is no
// table to mistype.

const MASK = (1n << 64n) - 1n;

function firstPrimes(n) {
  const primes = [];
  for (let c = 2; primes.length < n; c++) {
    if (primes.every((p) => c % p !== 0)) primes.push(c);
  }
  return primes;
}

function iroot(n, k) {
  // integer k-th root via Newton's method
  if (n < 2n) return n;
  const kb = BigInt(k);
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / k) + 1);
  for (;;) {
    const y = ((kb - 1n) * x + n / x ** (kb - 1n)) / kb;
    if (y >= x) return x;
    x = y;
  }
}

const PRIMES = firstPrimes(80);
const K = PRIMES.map((p) => iroot(BigInt(p) << 192n, 3) & MASK);
const H0 = PRIMES.slice(0, 8).map((p) => iroot(BigInt(p) << 128n, 2) & MASK);

const rotr = (x, n) => ((x >> n) | (x << (64n - n))) & MASK;

/**
 * @param {Uint8Array} message
 * @returns {Uint8Array} 64-byte digest
 */
export function sha512(message) {
  const len = message.length;
  const padded = new Uint8Array(Math.ceil((len + 17) / 128) * 128);
  padded.set(message);
  padded[len] = 0x80;
  const bitLen = BigInt(len) * 8n;
  for (let i = 0; i < 16; i++) {
    padded[padded.length - 1 - i] = Number((bitLen >> BigInt(i * 8)) & 0xffn);
  }

  const H = H0.slice();
  const W = new Array(80);
  const view = new DataView(padded.buffer);

  for (let off = 0; off < padded.length; off += 128) {
    for (let t = 0; t < 16; t++) W[t] = view.getBigUint64(off + t * 8);
    for (let t = 16; t < 80; t++) {
      const s0 = rotr(W[t - 15], 1n) ^ rotr(W[t - 15], 8n) ^ (W[t - 15] >> 7n);
      const s1 = rotr(W[t - 2], 19n) ^ rotr(W[t - 2], 61n) ^ (W[t - 2] >> 6n);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) & MASK;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 80; t++) {
      const S1 = rotr(e, 14n) ^ rotr(e, 18n) ^ rotr(e, 41n);
      const ch = (e & f) ^ (~e & MASK & g);
      const t1 = (h + S1 + ch + K[t] + W[t]) & MASK;
      const S0 = rotr(a, 28n) ^ rotr(a, 34n) ^ rotr(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) & MASK;
      h = g; g = f; f = e; e = (d + t1) & MASK;
      d = c; c = b; b = a; a = (t1 + t2) & MASK;
    }
    H[0] = (H[0] + a) & MASK; H[1] = (H[1] + b) & MASK;
    H[2] = (H[2] + c) & MASK; H[3] = (H[3] + d) & MASK;
    H[4] = (H[4] + e) & MASK; H[5] = (H[5] + f) & MASK;
    H[6] = (H[6] + g) & MASK; H[7] = (H[7] + h) & MASK;
  }

  const out = new Uint8Array(64);
  const outView = new DataView(out.buffer);
  H.forEach((v, i) => outView.setBigUint64(i * 8, v));
  return out;
}
