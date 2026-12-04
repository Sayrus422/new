// Offline check of the Inspectra commercial license (a Keysmith "KS1" key signed with Ed25519).
// Only the seller's PUBLIC key is embedded here; keys can be verified without any network access.
import { verify } from './ed25519.js';

/** Public key of the Inspectra store (the private half lives only on the store server). */
export const SELLER_PUBLIC_KEY = '9xk4iPqkxktg31kkiwwkNRYELW0CiqmbeZvA_qnqmH4';
/** Release date of this build: used to tell whether the license's 12 months of updates cover it. */
export const RELEASE_DATE = '2026-12-04';
export const LICENSE_PRODUCT = 'inspectra';

export const PLAN_LABELS = { expert: 'Эксперт', lab: 'Лаборатория', org: 'Организация' };

const REASON_TEXT = {
  EMPTY: 'Лицензионный ключ не введён',
  MALFORMED: 'Это не лицензионный ключ Inspectra: проверьте, что ключ скопирован целиком',
  UNKNOWN_KEY: 'Ключ подписан другим продавцом',
  BAD_SIGNATURE: 'Подпись ключа не сходится: ключ изменён или повреждён',
  WRONG_PRODUCT: 'Ключ выдан для другого продукта',
  NOT_YET_VALID: 'Срок действия ключа ещё не начался (проверьте дату на компьютере)',
  EXPIRED: 'Срок действия ключа истёк',
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function unb64u(str) {
  const s = String(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error('base64url');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let bits = 0, acc = 0, j = 0;
  for (const ch of s) {
    acc = (acc << 6) | B64.indexOf(ch); bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 255; }
  }
  return out.subarray(0, j);
}

/** Strip armor lines, whitespace and line breaks a user may have pasted around the key. */
export function normalizeLicenseKey(input) {
  return String(input ?? '').replace(/-----(BEGIN|END) [A-Z ]+-----/g, '').replace(/\s+/g, '');
}

/** Extract a key from a pasted text or a license file (first "KS1.…" token wins). */
export function extractLicenseKey(text) {
  const m = /KS1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.exec(normalizeLicenseKey(text));
  return m ? m[0] : normalizeLicenseKey(text);
}

const day = (unix) => (unix == null ? null : new Date(unix * 1000).toISOString().slice(0, 10));

/**
 * Verify an Inspectra license key offline.
 * @param {string} input key or text containing it
 * @param {{publicKey?:string, now?:number|Date, release?:string, product?:string}} [o]
 * @returns {{valid:boolean, reason:string|null, message:string, license:object|null, updates:{until:string|null, covered:boolean}|null}}
 */
export function checkLicense(input, o = {}) {
  const publicKey = o.publicKey ?? SELLER_PUBLIC_KEY;
  const product = o.product ?? LICENSE_PRODUCT;
  const now = Math.floor((o.now instanceof Date ? o.now.getTime() : o.now ?? Date.now()) / 1000);
  const fail = (reason, license = null) => ({ valid: false, reason, message: REASON_TEXT[reason] ?? reason, license, updates: null });

  const key = extractLicenseKey(input);
  if (!key) return fail('EMPTY');
  const parts = key.split('.');
  if (parts.length !== 3 || parts[0] !== 'KS1') return fail('MALFORMED');
  let claims, sig, pub;
  try {
    claims = JSON.parse(new TextDecoder().decode(unb64u(parts[1])));
    sig = unb64u(parts[2]);
    pub = unb64u(publicKey);
  } catch { return fail('MALFORMED'); }
  if (!claims || typeof claims !== 'object' || typeof claims.id !== 'string' || typeof claims.p !== 'string' || sig.length !== 64) return fail('MALFORMED');
  if (claims.kid && claims.kid !== String(publicKey).slice(0, 8)) return fail('UNKNOWN_KEY');
  if (!verify(sig, new TextEncoder().encode(`${parts[0]}.${parts[1]}`), pub)) return fail('BAD_SIGNATURE');

  const features = Array.isArray(claims.f) ? claims.f : [];
  const plan = features.find((f) => PLAN_LABELS[f]) ?? null;
  const upd = features.map((f) => /^updates:(\d+)y$/.exec(f)).find(Boolean);
  const updatesUntil = upd && typeof claims.iat === 'number' ? day(claims.iat + Number(upd[1]) * 365 * 86400) : null;
  const license = {
    key,
    id: claims.id,
    product: claims.p,
    licensee: claims.sub ?? claims.em ?? null,
    email: claims.em ?? null,
    plan,
    planLabel: plan ? PLAN_LABELS[plan] : null,
    seats: claims.s ?? 1,
    issued: day(claims.iat),
    expires: day(claims.exp),
    version: claims.d?.version ?? null,
  };
  if (claims.p !== product) return fail('WRONG_PRODUCT', license);
  const tol = 300;
  if (typeof claims.nbf === 'number' && now + tol < claims.nbf) return fail('NOT_YET_VALID', license);
  if (typeof claims.exp === 'number' && now - tol > claims.exp) return fail('EXPIRED', license);

  const release = o.release ?? RELEASE_DATE;
  const updates = { until: updatesUntil, covered: !updatesUntil || release <= updatesUntil };
  const who = license.licensee ? `${license.licensee}` : 'владелец ключа';
  return { valid: true, reason: null, message: `Лицензия ${license.planLabel ?? ''} · ${who}`.replace('  ', ' '), license, updates };
}

/** Short human summary used in the app and the CLI. */
export function licenseSummary(r) {
  if (!r?.valid) return r?.message ?? REASON_TEXT.EMPTY;
  const l = r.license;
  const rows = [
    ['Владелец', l.licensee ?? '—'],
    ['Тариф', `${l.planLabel ?? '—'}${l.seats > 1 ? ` · до ${l.seats} рабочих мест` : ' · 1 рабочее место'}`],
    ['Номер лицензии', l.id],
    ['Выдана', l.issued ?? '—'],
    ['Обновления', r.updates.until ? `до ${r.updates.until}${r.updates.covered ? '' : ' (эта версия вышла позже — продолжайте пользоваться прежней или продлите обновления)'}` : 'без ограничения'],
  ];
  return rows;
}
