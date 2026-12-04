// Node.js entry point: everything from the universal verifier plus issuing,
// key generation, revocation lists and machine fingerprints.

import crypto from 'node:crypto';
import os from 'node:os';
import { canonicalJson, fromBase64Url, toBase64Url, utf8 } from './encoding.js';
import { LICENSE_PREFIX, REVOCATION_PREFIX, keyIdOf, parseDuration } from './verify.js';

export * from './verify.js';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32

function privateKeyObject(privateKey) {
  if (privateKey && typeof privateKey === 'object' && privateKey.type === 'private') return privateKey;
  let seed;
  try {
    seed = fromBase64Url(String(privateKey ?? '').trim());
  } catch {
    seed = new Uint8Array(0);
  }
  if (seed.length !== 32) throw new Error('Keysmith: privateKey must be a 32-byte base64url Ed25519 seed');
  return crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seed)]),
    format: 'der',
    type: 'pkcs8',
  });
}

/** Derive the public key (base64url) from a private key. */
export function derivePublicKey(privateKey) {
  return crypto.createPublicKey(privateKeyObject(privateKey)).export({ format: 'jwk' }).x;
}

/**
 * Generate a new signing key pair. Keep `privateKey` secret (server / CI only);
 * ship `publicKey` inside your app.
 * @returns {{ publicKey: string, privateKey: string, keyId: string }}
 */
export function generateKeyPair() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' });
  return { publicKey: jwk.x, privateKey: jwk.d, keyId: keyIdOf(jwk.x) };
}

/** Random, human-friendly license id, e.g. "7KQ2-M9XD-PA3V". */
export function generateLicenseId() {
  const bytes = crypto.randomBytes(12);
  let id = '';
  for (let i = 0; i < 12; i++) id += ID_ALPHABET[bytes[i] % 32];
  return `${id.slice(0, 4)}-${id.slice(4, 8)}-${id.slice(8)}`;
}

function sign(prefix, claims, privateKey) {
  const payload = toBase64Url(utf8.encode(canonicalJson(claims)));
  const signed = `${prefix}.${payload}`;
  const signature = crypto.sign(null, Buffer.from(signed), privateKeyObject(privateKey));
  return `${signed}.${toBase64Url(signature)}`;
}

const unix = (d) => Math.floor((d instanceof Date ? d.getTime() : d) / 1000);

/**
 * Issue a signed, offline-verifiable license key.
 *
 * @param {Object} o
 * @param {string} o.privateKey             base64url seed from generateKeyPair()
 * @param {string} o.product                Product identifier, e.g. "my-app"
 * @param {string} [o.licensee]             Customer name / company
 * @param {string} [o.email]                Customer e-mail
 * @param {string|number} [o.expiresIn]     "30d", "1y", seconds…  (omit = perpetual)
 * @param {Date|number} [o.expiresAt]       Absolute expiry
 * @param {Date|number} [o.notBefore]       Activation date
 * @param {string[]} [o.features]           Feature flags, supports "*" and "scope:*"
 * @param {number} [o.seats]                Seat count (informational / enforced by you)
 * @param {string[]} [o.machines]           Node-lock to machine fingerprints
 * @param {boolean} [o.trial]               Mark as trial
 * @param {Object} [o.data]                 Any extra JSON you want signed
 * @param {string} [o.id]                   Custom license id
 * @param {Date|number} [o.issuedAt]        Override issue time
 * @returns {string}
 */
export function issueLicense(o) {
  if (!o || !o.privateKey) throw new Error('Keysmith: privateKey is required');
  if (!o.product || typeof o.product !== 'string') throw new Error('Keysmith: product is required');
  const iat = unix(o.issuedAt ?? Date.now());
  let exp;
  if (o.expiresAt != null) exp = unix(o.expiresAt);
  else if (o.expiresIn != null) exp = iat + parseDuration(o.expiresIn);

  const claims = {
    v: 1,
    id: o.id ?? generateLicenseId(),
    kid: keyIdOf(derivePublicKey(o.privateKey)),
    p: o.product,
    sub: o.licensee || undefined,
    em: o.email || undefined,
    iat,
    nbf: o.notBefore != null ? unix(o.notBefore) : undefined,
    exp,
    f: o.features?.length ? [...new Set(o.features)] : undefined,
    s: o.seats != null && o.seats !== 1 ? Number(o.seats) : undefined,
    m: o.machines?.length ? [...new Set(o.machines)] : undefined,
    t: o.trial ? 1 : undefined,
    d: o.data && Object.keys(o.data).length ? o.data : undefined,
  };
  return sign(LICENSE_PREFIX, claims, o.privateKey);
}

/**
 * Create a signed revocation list. Publish it anywhere (CDN, GitHub, S3);
 * clients verify it with the same public key, so it cannot be forged.
 * @param {{ privateKey: string, ids: string[], issuedAt?: Date|number }} o
 */
export function createRevocationList(o) {
  return sign(
    REVOCATION_PREFIX,
    {
      v: 1,
      kid: keyIdOf(derivePublicKey(o.privateKey)),
      iat: unix(o.issuedAt ?? Date.now()),
      ids: [...new Set(o.ids ?? [])].sort(),
    },
    o.privateKey,
  );
}

/**
 * Stable, privacy-preserving machine fingerprint. Salted with the product so
 * fingerprints cannot be correlated across vendors.
 * @param {string} [product]
 * @returns {string} 24 hex chars
 */
export function machineFingerprint(product = '') {
  const macs = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && !i.internal && i.mac && i.mac !== '00:00:00:00:00:00')
    .map((i) => i.mac)
    .sort();
  const cpu = os.cpus()[0]?.model ?? '';
  const raw = [
    'keysmith-fp-v1',
    product,
    os.platform(),
    os.arch(),
    cpu,
    os.cpus().length,
    Math.round(os.totalmem() / 2 ** 30),
    macs[0] ?? os.hostname(),
  ].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
}
