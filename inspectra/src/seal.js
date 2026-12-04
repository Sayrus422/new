// Tamper-evident expert conclusions.
// A report document is canonicalised (sorted keys), hashed with SHA-256 and optionally
// signed by the expert with Ed25519 (RFC 8032). Pure JavaScript — works in every browser,
// offline, over file:// or plain http://, and in Node.js. Anyone can later check that
// not a single number in the conclusion was changed.

import { sha256 } from './sha256.js';
import { sign, verify, getPublicKey, randomSeed } from './ed25519.js';

const enc = new TextEncoder();

export function canonical(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) return JSON.stringify(String(value));
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonical(v))).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined && typeof value[k] !== 'function').sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

const b64u = (bytes) => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (str) => {
  const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text) {
  return hex(sha256(enc.encode(text)));
}

const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Human-friendly seal code from the hash: XXXX-XXXX-XXXX-XXXX (80 bits). */
export function sealCode(hashHex) {
  let bits = '';
  for (let i = 0; i < 20; i++) bits += parseInt(hashHex[i], 16).toString(2).padStart(4, '0');
  let s = '';
  for (let i = 0; i < 80; i += 5) s += B32[parseInt(bits.slice(i, i + 5), 2)];
  return s.match(/.{4}/g).join('-');
}

// --- expert keys ------------------------------------------------------------
// Private key = 32-byte Ed25519 seed (base64url), public key = 32 bytes (base64url).
export async function generateExpertKey() {
  const seed = randomSeed();
  return { privateKey: b64u(seed), publicKey: b64u(getPublicKey(seed)) };
}

export async function publicKeyOf(privateKeyB64) {
  const seed = unb64u(String(privateKeyB64).trim());
  if (seed.length !== 32) throw new Error('Not an Inspectra expert key');
  return b64u(getPublicKey(seed));
}

/** Short fingerprint of a public key for printing: first 16 hex of SHA-256. */
export async function keyFingerprint(publicKeyB64) {
  return (await sha256Hex(publicKeyB64)).slice(0, 16).toUpperCase().match(/.{4}/g).join(' ');
}

// --- sealing ----------------------------------------------------------------
/**
 * Seal a document. Returns a new object { ...doc, seal }.
 * @param {object} doc any JSON-like report
 * @param {{privateKey?:string, signer?:string}} [o] Ed25519 PKCS#8 (base64url) to sign the hash
 */
export async function sealDocument(doc, o = {}) {
  const body = JSON.parse(JSON.stringify({ ...doc, seal: undefined })); // JSON-safe form = what gets stored
  const hash = await sha256Hex(canonical(body));
  const seal = { alg: 'SHA-256', hash, code: sealCode(hash), at: new Date().toISOString() };
  if (o.privateKey) {
    const seed = unb64u(String(o.privateKey).trim());
    if (seed.length !== 32) throw new Error('Not an Inspectra expert key');
    seal.sig = { alg: 'Ed25519', publicKey: b64u(getPublicKey(seed)), value: b64u(sign(enc.encode(`inspectra-seal|${hash}`), seed)) };
    if (o.signer) seal.sig.signer = o.signer;
    seal.sig.fingerprint = await keyFingerprint(seal.sig.publicKey);
  }
  return { ...body, seal };
}

/**
 * Verify a sealed document.
 * @param {object} sealed
 * @param {{publicKey?:string}} [o] expected expert key (otherwise the embedded one is reported)
 */
export async function verifyDocument(sealed, o = {}) {
  if (!sealed?.seal?.hash) return { intact: false, reason: 'no-seal' };
  const body = { ...sealed };
  delete body.seal;
  const hash = await sha256Hex(canonical(body));
  const intact = hash === sealed.seal.hash && sealCode(hash) === sealed.seal.code;
  const res = { intact, hash, expected: sealed.seal.hash, code: sealed.seal.code, at: sealed.seal.at, signed: Boolean(sealed.seal.sig) };
  if (sealed.seal.sig) {
    const s = sealed.seal.sig;
    try {
      res.signatureValid = verify(unb64u(s.value), enc.encode(`inspectra-seal|${sealed.seal.hash}`), unb64u(s.publicKey));
    } catch {
      res.signatureValid = false;
    }
    res.signer = s.signer ?? null;
    res.publicKey = s.publicKey;
    res.fingerprint = await keyFingerprint(s.publicKey);
    if (o.publicKey) res.keyMatches = o.publicKey.trim() === s.publicKey;
  }
  res.ok = res.intact && (!res.signed || res.signatureValid) && res.keyMatches !== false;
  return res;
}

/** Extract the embedded JSON from an Inspectra HTML report (or accept raw JSON text). */
export function extractSealed(text) {
  const t = String(text ?? '').trim();
  if (t.startsWith('{')) return JSON.parse(t);
  const m = /<script[^>]+id="inspectra-data"[^>]*>([\s\S]*?)<\/script>/.exec(t);
  if (!m) throw new Error('This file is not an Inspectra report');
  return JSON.parse(m[1]);
}
