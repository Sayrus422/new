// Shared logic for the Inspectra web store (Vercel serverless functions).
//
// Payment flow — fully stateless, no database:
//   1. POST /api/order  → server prices the tier in TON, returns an HMAC-signed
//      order token and a short payment comment (e.g. "IN-7KQ2M9XD").
//   2. Buyer pays from Tonkeeper (or any TON wallet) with that comment.
//   3. POST /api/claim  → server checks the blockchain (toncenter) for an
//      incoming transfer with that comment and amount, then issues a signed
//      Inspectra commercial license (a Keysmith Ed25519 key). The key is deterministic (derived from the
//      transaction), so re-claiming returns the very same key.

import crypto from 'node:crypto';
import { derivePublicKey, issueLicense } from './keysmith/index.js';
import { toBase64Url, fromBase64Url, utf8 } from './keysmith/encoding.js';
import { USDT_MASTER, usdtUnits, formatUsdt, findUsdtPayment } from './usdt.js';

export const PRODUCT = 'inspectra';
export const VERSION = '1.4.0';
export const PACKAGE_FILE = `inspectra-${VERSION}.tgz`;

export const TIERS = {
  expert: { label: 'Эксперт', usd: Number(process.env.PRICE_USD_EXPERT ?? 190), seats: 1 },
  lab: { label: 'Лаборатория', usd: Number(process.env.PRICE_USD_LAB ?? 590), seats: 5 },
  org: { label: 'Организация', usd: Number(process.env.PRICE_USD_ORG ?? 1900), seats: 50 },
};

const ORDER_TTL = 3 * 86400; // seconds an order stays payable

/** Price in TON cents (2 decimals), rounded up, immune to float noise. */
export const tonCents = (usd, rate) => Math.ceil(Number(((usd / rate) * 100).toFixed(6)));

export function env(name, required = true) {
  const v = process.env[name]?.trim();
  if (!v && required) throw new HttpError(500, `Магазин не настроен (нет ${name})`);
  return v;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) throw new HttpError(413, 'Слишком большой запрос');
  }
  try {
    return JSON.parse(raw || '{}');
  } catch {
    throw new HttpError(400, 'Некорректный JSON');
  }
}

/** Wrap a handler with method check + uniform error handling. */
export function handler(method, fn) {
  return async (req, res) => {
    try {
      if (req.method !== method) throw new HttpError(405, 'Метод не поддерживается');
      await fn(req, res);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      send(res, status, { error: err instanceof HttpError ? err.message : 'Внутренняя ошибка' });
    }
  };
}

export function sellerPublicKey() {
  return derivePublicKey(env('INSPECTRA_PRIVATE_KEY'));
}

// ---------------------------------------------------------------------------
// TON price
// ---------------------------------------------------------------------------
let rateCache = null;

async function fetchJson(url, ms = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`${url} → ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/** Current TON/USD price (cached 60 s). Override with TON_USD_RATE. */
export async function tonUsdRate() {
  if (process.env.TON_USD_RATE) return Number(process.env.TON_USD_RATE);
  if (rateCache && Date.now() - rateCache.at < 60_000) return rateCache.rate;
  const sources = [
    async () => (await fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=the-open-network&vs_currencies=usd'))['the-open-network'].usd,
    async () => Number((await fetchJson('https://www.okx.com/api/v5/market/ticker?instId=TON-USDT')).data[0].last),
    async () => Number((await fetchJson('https://api.kraken.com/0/public/Ticker?pair=TONUSD')).result?.TONUSD?.c?.[0]),
  ];
  for (const source of sources) {
    try {
      const rate = await source();
      if (Number.isFinite(rate) && rate > 0) {
        rateCache = { rate, at: Date.now() };
        return rate;
      }
    } catch {
      /* try next source */
    }
  }
  throw new HttpError(503, 'Не удалось получить курс TON, повторите через минуту');
}

// ---------------------------------------------------------------------------
// Orders (HMAC-signed tokens, no database)
// ---------------------------------------------------------------------------
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const hmac = (data) => crypto.createHmac('sha256', env('ORDER_SECRET')).update(data).digest();

function codeFor(payloadB64) {
  const h = hmac(`code|${payloadB64}`);
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[h[i] % 32];
  return `IN-${s}`;
}

export function paymentLinks(wallet, nano, code) {
  const q = `amount=${nano}&text=${encodeURIComponent(code)}`;
  return {
    tonkeeper: `https://app.tonkeeper.com/transfer/${wallet}?${q}`,
    ton: `ton://transfer/${wallet}?${q}`,
  };
}

/** Deep links for paying in USDT (Tether USD₮ jetton on TON). */
export function usdtLinks(wallet, units, code) {
  const q = `jetton=${USDT_MASTER}&amount=${units}&text=${encodeURIComponent(code)}`;
  return {
    tonkeeper: `https://app.tonkeeper.com/transfer/${wallet}?${q}`,
    ton: `ton://transfer/${wallet}?${q}`,
  };
}

function describe(payload, payloadB64) {
  const wallet = env('TON_WALLET');
  const code = codeFor(payloadB64);
  const nano = payload.a;
  const units = usdtUnits(payload.u);
  return {
    code,
    wallet,
    tier: payload.t,
    tierLabel: TIERS[payload.t]?.label,
    usd: payload.u,
    amountNano: nano ?? null,
    amountTon: nano ? (Number(BigInt(nano) / 10_000_000n) / 100).toFixed(2) : null,
    amountUsdt: formatUsdt(units),
    usdtUnits: units,
    usdtMaster: USDT_MASTER,
    email: payload.e,
    name: payload.n,
    createdAt: payload.c,
    expiresAt: payload.c + ORDER_TTL,
    links: { ...(nano ? paymentLinks(wallet, nano, code) : usdtLinks(wallet, units, code)), usdt: usdtLinks(wallet, units, code) },
  };
}

export async function createOrder({ tier, email, name }) {
  const t = TIERS[tier];
  if (!t) throw new HttpError(400, 'Неизвестный тариф');
  email = String(email ?? '').trim().slice(0, 120);
  name = String(name ?? '').trim().slice(0, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Введите корректный e-mail');

  // USDT needs no exchange rate; the TON amount is optional (TON is still accepted if the price is known).
  let rate = null;
  try { rate = await tonUsdRate(); } catch { /* USDT-only order */ }
  const payload = {
    v: 1,
    t: tier,
    u: t.usd,
    a: rate ? (BigInt(tonCents(t.usd, rate)) * 10_000_000n).toString() : undefined, // nanotons
    e: email,
    n: name || undefined,
    c: Math.floor(Date.now() / 1000),
    r: toBase64Url(crypto.randomBytes(6)),
  };
  const payloadB64 = toBase64Url(utf8.encode(JSON.stringify(payload)));
  const token = `${payloadB64}.${toBase64Url(hmac(`order|${payloadB64}`))}`;
  return { token, rate, ...describe(payload, payloadB64) };
}

export function readOrder(token) {
  const [payloadB64, sig] = String(token ?? '').split('.');
  if (!payloadB64 || !sig) throw new HttpError(400, 'Некорректный заказ');
  const expected = hmac(`order|${payloadB64}`);
  let given, payload;
  try {
    given = fromBase64Url(sig);
  } catch {
    throw new HttpError(400, 'Некорректный заказ');
  }
  if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), expected)) {
    throw new HttpError(400, 'Некорректный заказ');
  }
  try {
    payload = JSON.parse(utf8.decode(fromBase64Url(payloadB64)));
  } catch {
    throw new HttpError(400, 'Некорректный заказ');
  }
  return { payload, payloadB64, order: describe(payload, payloadB64) };
}

// ---------------------------------------------------------------------------
// Blockchain check (toncenter v2)
// ---------------------------------------------------------------------------
function commentOf(msg) {
  if (typeof msg?.message === 'string' && msg.message) return msg.message;
  const d = msg?.msg_data;
  if (d?.['@type'] === 'msg.dataText' && d.text) {
    try {
      return Buffer.from(d.text, 'base64').toString('utf8');
    } catch {
      return '';
    }
  }
  return '';
}

/** Find an incoming TON transfer that pays this order. Returns the tx or null. */
export async function findTonPayment(order) {
  if (!order.amountNano) return null; // USDT-only order (TON price was unavailable)
  const base = process.env.TONCENTER_URL ?? 'https://toncenter.com/api/v2';
  const url = `${base}/getTransactions?address=${encodeURIComponent(order.wallet)}&limit=100&archival=true`;
  const headers = { accept: 'application/json' };
  if (process.env.TONCENTER_API_KEY) headers['X-API-Key'] = process.env.TONCENTER_API_KEY;

  let data;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { headers });
    if (r.status === 429) {
      await new Promise((ok) => setTimeout(ok, 1100));
      continue;
    }
    if (!r.ok) throw new HttpError(502, 'API блокчейна недоступно, повторите позже');
    data = await r.json();
    break;
  }
  if (!data?.ok) throw new HttpError(502, 'API блокчейна занято, повторите позже');

  const need = BigInt(order.amountNano);
  const code = order.code.toUpperCase();
  for (const tx of data.result ?? []) {
    const msg = tx.in_msg;
    if (!msg?.source || !msg.value) continue; // external / empty
    if (tx.utime < order.createdAt - 120) continue;
    if (commentOf(msg).trim().toUpperCase() !== code) continue;
    if (BigInt(msg.value) < need) {
      return { underpaid: true, received: msg.value, currency: 'ton', hash: tx.transaction_id?.hash };
    }
    return { hash: tx.transaction_id.hash, lt: tx.transaction_id.lt, utime: tx.utime, value: msg.value, from: msg.source, currency: 'ton' };
  }
  return null;
}

/**
 * Find a payment for this order in TON or in USDT (same wallet, same comment).
 * A full payment in either currency wins over an underpayment in the other.
 */
export async function findPayment(order) {
  let ton = null, tonError = null, usdt = null;
  try {
    ton = await findTonPayment(order);
  } catch (err) {
    tonError = err;
  }
  if (ton && !ton.underpaid) return ton;
  if (process.env.USDT_PAYMENTS !== 'off') {
    try {
      usdt = await findUsdtPayment({ wallet: order.wallet, code: order.code, createdAt: order.createdAt, units: order.usdtUnits });
    } catch (err) {
      console.error('USDT check failed:', err.message);
    }
  }
  if (usdt && !usdt.underpaid) return usdt;
  if (ton) return ton;
  if (usdt) return usdt;
  if (tonError) {
    console.error('TON check failed:', tonError.message);
    throw new HttpError(503, 'Блокчейн-API временно перегружен, проверим ещё раз');
  }
  return null;
}

/** Deterministic license for a paid order: same tx → same key. */
export function licenseForPayment(order, tx) {
  const h = crypto.createHash('sha256').update(`lic|${tx.hash}`).digest();
  let id = '';
  for (let i = 0; i < 12; i++) id += CODE_ALPHABET[h[i] % 32];
  id = `${id.slice(0, 4)}-${id.slice(4, 8)}-${id.slice(8)}`;
  const tier = TIERS[order.tier];
  return issueLicense({
    privateKey: env('INSPECTRA_PRIVATE_KEY'),
    product: PRODUCT,
    id,
    issuedAt: tx.utime * 1000,
    licensee: order.name || order.email,
    email: order.email,
    features: [order.tier, 'updates:1y'],
    seats: tier.seats,
    data: { tx: tx.hash, ...(tx.currency === 'usdt' ? { usdt: formatUsdt(tx.value) } : { ton: order.amountTon }), usd: order.usd, version: VERSION },
  });
}
