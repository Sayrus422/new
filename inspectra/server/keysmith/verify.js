// Universal, browser-safe part of Keysmith: parsing and verification of
// license keys and revocation lists. No Node.js built-ins are imported here,
// so this file can be bundled into any frontend, Electron app, Deno or Bun.

import { fromBase64Url, toBase64Url, utf8 } from './encoding.js';
import { ed25519Verify } from './ed25519.js';

export const LICENSE_PREFIX = 'KS1';
export const REVOCATION_PREFIX = 'KSR1';
const ARMOR_RE = /-----(BEGIN|END) [A-Z ]+-----/g;

export const Reasons = Object.freeze({
  MALFORMED: 'MALFORMED',
  UNKNOWN_KEY: 'UNKNOWN_KEY',
  BAD_SIGNATURE: 'BAD_SIGNATURE',
  WRONG_PRODUCT: 'WRONG_PRODUCT',
  NOT_YET_VALID: 'NOT_YET_VALID',
  CLOCK_ROLLBACK: 'CLOCK_ROLLBACK',
  EXPIRED: 'EXPIRED',
  MACHINE_MISMATCH: 'MACHINE_MISMATCH',
  REVOKED: 'REVOKED',
  MISSING_FEATURE: 'MISSING_FEATURE',
});

const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000 };

/**
 * Parse a human duration into seconds: 90, "45s", "15m", "12h", "30d", "2w", "6mo", "1y".
 * @param {number|string} input
 */
export function parseDuration(input) {
  if (typeof input === 'number' && Number.isFinite(input)) return Math.floor(input);
  const m = /^\s*(\d+(?:\.\d+)?)\s*(s|m|h|d|w|mo|y)?\s*$/i.exec(String(input));
  if (!m) throw new Error(`Invalid duration: ${input}`);
  return Math.floor(parseFloat(m[1]) * UNITS[(m[2] || 's').toLowerCase()]);
}

/** Short key id used for key rotation: first 8 chars of the public key. */
export const keyIdOf = (publicKey) => String(publicKey).trim().slice(0, 8);

const toUnix = (t) => Math.floor((t instanceof Date ? t.getTime() : t ?? Date.now()) / 1000);
const fromUnix = (s) => (s == null ? null : new Date(s * 1000));

/** Remove armor headers, whitespace and line breaks a user may have pasted. */
export function normalizeKey(input) {
  return String(input ?? '').replace(ARMOR_RE, '').replace(/\s+/g, '');
}

/** Wrap a key into a friendly, e-mail-safe block. */
export function armor(key, label = 'LICENSE KEY') {
  const body = normalizeKey(key).match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----`;
}

function split(token, prefix) {
  const parts = normalizeKey(token).split('.');
  if (parts.length !== 3 || parts[0] !== prefix || !parts[1] || !parts[2]) return null;
  try {
    const claims = JSON.parse(utf8.decode(fromBase64Url(parts[1])));
    if (!claims || typeof claims !== 'object' || Array.isArray(claims)) return null;
    const signature = fromBase64Url(parts[2]);
    if (signature.length !== 64) return null;
    return { claims, signature, signed: utf8.encode(`${parts[0]}.${parts[1]}`) };
  } catch {
    return null;
  }
}

/** A decoded license. Returned for every key with a valid signature. */
export class License {
  constructor(c) {
    this.id = c.id;
    this.product = c.p;
    this.licensee = c.sub ?? null;
    this.email = c.em ?? null;
    this.issuedAt = fromUnix(c.iat);
    this.notBefore = fromUnix(c.nbf);
    this.expiresAt = fromUnix(c.exp);
    this.features = Array.isArray(c.f) ? c.f.slice() : [];
    this.seats = c.s ?? 1;
    this.machines = Array.isArray(c.m) ? c.m.slice() : [];
    this.trial = c.t === 1;
    this.data = c.d ?? {};
    this.keyId = c.kid;
    Object.freeze(this);
  }

  /** True if the license unlocks `feature` ("*" unlocks everything, "export:*" unlocks "export:pdf"). */
  has(feature) {
    return this.features.some(
      (f) => f === '*' || f === feature || (f.endsWith(':*') && feature.startsWith(f.slice(0, -1))),
    );
  }

  get perpetual() {
    return this.expiresAt === null;
  }

  /** Whole days until expiry (negative when expired), or Infinity for perpetual keys. */
  daysLeft(now = Date.now()) {
    if (!this.expiresAt) return Infinity;
    const days = (this.expiresAt.getTime() - (now instanceof Date ? now.getTime() : now)) / 86400000;
    return days > 0 ? Math.ceil(days) : Math.floor(days);
  }
}

// ---------------------------------------------------------------------------
// Signature backends
// ---------------------------------------------------------------------------

let webCryptoEd25519 = undefined; // undefined = unknown, true/false after probe

async function verifySignatureAsync(signature, message, publicKeyBytes) {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && webCryptoEd25519 !== false) {
    try {
      const key = await subtle.importKey('raw', publicKeyBytes, { name: 'Ed25519' }, false, ['verify']);
      const ok = await subtle.verify({ name: 'Ed25519' }, key, signature, message);
      webCryptoEd25519 = true;
      return ok;
    } catch (err) {
      if (webCryptoEd25519 === true) return false; // supported, so the key itself is bad
      webCryptoEd25519 = false; // runtime has no native Ed25519, fall through
    }
  }
  return ed25519Verify(signature, message, publicKeyBytes);
}

function verifySignatureSync(signature, message, publicKeyBytes) {
  return ed25519Verify(signature, message, publicKeyBytes);
}

function resolveKeys(options) {
  const list = options.publicKeys ?? (options.publicKey ? [options.publicKey] : []);
  const keys = (Array.isArray(list) ? list : [list]).map((k) => String(k).trim()).filter(Boolean);
  if (!keys.length) throw new Error('Keysmith: publicKey (or publicKeys) is required');
  return keys;
}

function pickKey(keys, kid) {
  if (kid) return keys.find((k) => keyIdOf(k) === kid) ?? null;
  return keys.length === 1 ? keys[0] : null;
}

// ---------------------------------------------------------------------------
// Policy evaluation (shared by sync & async paths)
// ---------------------------------------------------------------------------

function evaluate(claims, options, revokedIds) {
  const license = new License(claims);
  const fail = (reason, extra = {}) => ({ valid: false, reason, license, inGrace: false, ...extra });
  const now = toUnix(options.now);
  const tolerance = options.clockTolerance == null ? 300 : parseDuration(options.clockTolerance);

  if (options.product != null && claims.p !== options.product) return fail(Reasons.WRONG_PRODUCT);
  if (revokedIds?.has(claims.id)) return fail(Reasons.REVOKED);
  if (typeof claims.iat === 'number' && now + tolerance < claims.iat) return fail(Reasons.CLOCK_ROLLBACK);
  if (options.lastSeen != null && now + tolerance < toUnix(options.lastSeen)) return fail(Reasons.CLOCK_ROLLBACK);
  if (typeof claims.nbf === 'number' && now + tolerance < claims.nbf) return fail(Reasons.NOT_YET_VALID);

  if (license.machines.length) {
    const ids = [].concat(options.machineId ?? []);
    if (!ids.some((id) => license.machines.includes(id))) return fail(Reasons.MACHINE_MISMATCH);
  }

  const required = [].concat(options.requireFeatures ?? []);
  const missing = required.filter((f) => !license.has(f));
  if (missing.length) return fail(Reasons.MISSING_FEATURE, { missing });

  let inGrace = false;
  if (typeof claims.exp === 'number' && now - tolerance > claims.exp) {
    const grace = options.gracePeriod == null ? 0 : parseDuration(options.gracePeriod);
    if (now - tolerance > claims.exp + grace) return fail(Reasons.EXPIRED);
    inGrace = true;
  }

  return { valid: true, reason: null, license, inGrace };
}

const malformed = () => ({ valid: false, reason: Reasons.MALFORMED, license: null, inGrace: false });

function prepare(key, options) {
  const keys = resolveKeys(options);
  const parsed = split(key, LICENSE_PREFIX);
  if (!parsed || typeof parsed.claims.id !== 'string' || typeof parsed.claims.p !== 'string') return { error: malformed() };
  const pub = pickKey(keys, parsed.claims.kid);
  if (!pub) return { error: { valid: false, reason: Reasons.UNKNOWN_KEY, license: null, inGrace: false } };
  let pubBytes;
  try {
    pubBytes = fromBase64Url(pub);
  } catch {
    throw new Error('Keysmith: publicKey is not valid base64url');
  }
  return { keys, parsed, pubBytes };
}

/**
 * Verify a license key. Uses native WebCrypto Ed25519 when available and a
 * pure-JS implementation otherwise — so it runs literally everywhere.
 *
 * @param {string} key
 * @param {VerifyOptions} options
 * @returns {Promise<VerifyResult>}
 */
export async function verifyLicense(key, options = {}) {
  const prep = prepare(key, options);
  if (prep.error) return prep.error;
  const { keys, parsed, pubBytes } = prep;
  const ok = await verifySignatureAsync(parsed.signature, parsed.signed, pubBytes);
  if (!ok) return { valid: false, reason: Reasons.BAD_SIGNATURE, license: null, inGrace: false };
  const revoked = options.revocationList
    ? await readRevocationList(options.revocationList, { publicKeys: keys })
    : null;
  return evaluate(parsed.claims, options, mergeRevoked(revoked, options.revokedIds));
}

/** Synchronous variant of {@link verifyLicense} (always uses the pure-JS backend). */
export function verifyLicenseSync(key, options = {}) {
  const prep = prepare(key, options);
  if (prep.error) return prep.error;
  const { keys, parsed, pubBytes } = prep;
  if (!verifySignatureSync(parsed.signature, parsed.signed, pubBytes)) {
    return { valid: false, reason: Reasons.BAD_SIGNATURE, license: null, inGrace: false };
  }
  const revoked = options.revocationList
    ? readRevocationListSync(options.revocationList, { publicKeys: keys })
    : null;
  return evaluate(parsed.claims, options, mergeRevoked(revoked, options.revokedIds));
}

function mergeRevoked(list, extra) {
  if (!list && !extra) return null;
  const set = new Set(list?.ids ?? []);
  for (const id of [].concat(extra ?? [])) set.add(id);
  return set;
}

/**
 * Decode a key WITHOUT checking the signature. Handy for support tooling and
 * for showing "licensed to ..." before verification finishes. Never use the
 * result to unlock features.
 */
export function inspectLicense(key) {
  const parsed = split(key, LICENSE_PREFIX);
  return parsed ? new License(parsed.claims) : null;
}

// ---------------------------------------------------------------------------
// Revocation lists
// ---------------------------------------------------------------------------

function revocationResult(parsed) {
  const c = parsed.claims;
  return { ids: Array.isArray(c.ids) ? c.ids.slice() : [], issuedAt: fromUnix(c.iat), keyId: c.kid };
}

/**
 * Verify a signed revocation list and return the revoked license ids.
 * Throws when the list is forged or malformed (fail closed).
 */
export async function readRevocationList(list, options) {
  const keys = resolveKeys(options);
  const parsed = split(list, REVOCATION_PREFIX);
  if (!parsed) throw new Error('Keysmith: malformed revocation list');
  const pub = pickKey(keys, parsed.claims.kid);
  if (!pub || !(await verifySignatureAsync(parsed.signature, parsed.signed, fromBase64Url(pub)))) {
    throw new Error('Keysmith: revocation list signature is invalid');
  }
  return revocationResult(parsed);
}

export function readRevocationListSync(list, options) {
  const keys = resolveKeys(options);
  const parsed = split(list, REVOCATION_PREFIX);
  if (!parsed) throw new Error('Keysmith: malformed revocation list');
  const pub = pickKey(keys, parsed.claims.kid);
  if (!pub || !verifySignatureSync(parsed.signature, parsed.signed, fromBase64Url(pub))) {
    throw new Error('Keysmith: revocation list signature is invalid');
  }
  return revocationResult(parsed);
}

export { toBase64Url, fromBase64Url };

/**
 * @typedef {Object} VerifyOptions
 * @property {string} [publicKey]            Your base64url Ed25519 public key.
 * @property {string[]} [publicKeys]         Several keys (key rotation). Picked by key id.
 * @property {string} [product]              Reject keys issued for another product.
 * @property {string|string[]} [machineId]   Required if the key is node-locked.
 * @property {Date|number} [now]             Override current time (ms).
 * @property {Date|number} [lastSeen]        Last time the app ran — detects clock rollback.
 * @property {number|string} [clockTolerance] Allowed clock skew. Default 300 s.
 * @property {number|string} [gracePeriod]   Keep expired keys valid for a while ("7d").
 * @property {string} [revocationList]       Signed list produced by `keysmith revoke`.
 * @property {string[]} [revokedIds]         Extra revoked ids.
 * @property {string[]} [requireFeatures]    Fail unless every feature is present.
 *
 * @typedef {Object} VerifyResult
 * @property {boolean} valid
 * @property {string|null} reason   One of {@link Reasons}, null when valid.
 * @property {License|null} license Present whenever the signature is genuine.
 * @property {boolean} inGrace      Expired but inside the grace period.
 * @property {string[]} [missing]   Missing features (MISSING_FEATURE).
 */
