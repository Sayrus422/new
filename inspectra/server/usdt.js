// USDT (Tether USD₮ on TON) payments — zero dependencies.
//
// How a payment is verified without trusting an indexer blindly:
//   1. Our own USDT jetton wallet J is computed locally from the USDT wallet code and
//      the owner address (no request; the master's get-method is only a fallback).
//   2. We read J's transactions. A genuine jetton wallet only accepts
//      `internal_transfer` messages from other genuine USDT wallets (otherwise the
//      transaction aborts), so a non-aborted incoming `internal_transfer` on J is a
//      real USDT credit. Amount and comment are parsed from the raw message body.

import { createHash } from 'node:crypto';

export const USDT_MASTER = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
export const USDT_DECIMALS = 6;
const OP_INTERNAL_TRANSFER = 0x178d4519;

/** USD price → USDT base units (6 decimals) as a decimal string. */
export const usdtUnits = (usd) => (BigInt(Math.round(Number(usd) * 100)) * 10_000n).toString();
export const formatUsdt = (units) => {
  const v = BigInt(units);
  return `${v / 1_000_000n}.${String((v % 1_000_000n) / 10_000n).padStart(2, '0')}`;
};

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

function crc16(data) {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Parse a raw ("0:abcd…") or user-friendly (EQ…/UQ…) address → { wc, hash }. */
export function parseAddress(s) {
  s = String(s ?? '').trim();
  let m = /^(-?\d+):([0-9a-fA-F]{64})$/.exec(s);
  if (m) return { wc: Number(m[1]), hash: fromHex(m[2].toLowerCase()) };
  if (!/^[A-Za-z0-9+/_-]{48}$/.test(s)) throw new Error(`bad TON address: ${s}`);
  const b = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (b.length !== 36) throw new Error(`bad TON address: ${s}`);
  if (crc16(b.subarray(0, 34)) !== b.readUInt16BE(34)) throw new Error(`bad TON address checksum: ${s}`);
  return { wc: b.readInt8(1), hash: new Uint8Array(b.subarray(2, 34)) };
}

export const rawAddress = (s) => {
  const a = parseAddress(s);
  return `${a.wc}:${hex(a.hash)}`;
};
export const sameAddress = (a, b) => {
  try {
    return rawAddress(a) === rawAddress(b);
  } catch {
    return false;
  }
};

/** User-friendly form (bounceable EQ… by default). */
export function friendlyAddress(s, { bounceable = true } = {}) {
  const a = parseAddress(s);
  const b = Buffer.alloc(36);
  b[0] = bounceable ? 0x11 : 0x51;
  b.writeInt8(a.wc, 1);
  Buffer.from(a.hash).copy(b, 2);
  b.writeUInt16BE(crc16(b.subarray(0, 34)), 34);
  return b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
}

// ---------------------------------------------------------------------------
// Minimal BOC (bag of cells) codec
// ---------------------------------------------------------------------------
class Bits {
  constructor() { this.bits = []; }
  push(v, n) { for (let i = n - 1; i >= 0; i--) this.bits.push(Number((BigInt(v) >> BigInt(i)) & 1n)); return this; }
  bytes() {
    const n = this.bits.length;
    const padded = [...this.bits];
    if (n % 8) { padded.push(1); while (padded.length % 8) padded.push(0); }
    const out = new Uint8Array(padded.length / 8);
    padded.forEach((bit, i) => { if (bit) out[i >> 3] |= 0x80 >> (i & 7); });
    return out;
  }
}

/** Serialize a cell tree { bits: number[], refs: cell[] } to base64 BOC (no index, no CRC). */
export function cellBoc(root) {
  const order = [];
  const walk = (c) => { order.push(c); c.refs.forEach(walk); };
  walk(root);
  const index = new Map(order.map((c, i) => [c, i]));
  const size = order.length < 256 ? 1 : 2;
  const cells = order.map((c) => {
    const b = new Bits(); b.bits = [...c.bits];
    const len = c.bits.length;
    const refs = [];
    for (const r of c.refs) { const i = index.get(r); for (let k = size - 1; k >= 0; k--) refs.push((i >> (8 * k)) & 0xff); }
    return [c.refs.length, Math.floor(len / 8) + Math.ceil(len / 8), ...b.bytes(), ...refs];
  });
  const total = cells.reduce((n, c) => n + c.length, 0);
  const off = total < 256 ? 1 : total < 65536 ? 2 : 4;
  const num = (v, n) => Array.from({ length: n }, (_, k) => (v >> (8 * (n - 1 - k))) & 0xff);
  const head = [0xb5, 0xee, 0x9c, 0x72, size, off, ...num(order.length, size), ...num(1, size), ...num(0, size), ...num(total, off), ...num(0, size)];
  return Buffer.from([...head, ...cells.flat()]).toString('base64');
}

const addressBits = (bits, addr) => {
  if (!addr) return bits.push(0, 2);
  const a = parseAddress(addr);
  bits.push(0b100, 3).push(a.wc & 0xff, 8);
  for (const byte of a.hash) bits.push(byte, 8);
  return bits;
};
const coinsBits = (bits, v) => {
  v = BigInt(v);
  const len = v === 0n ? 0 : Math.ceil(v.toString(16).length / 2);
  return bits.push(len, 4).push(v, len * 8);
};

/** BOC of a single cell holding an address (MsgAddressInt) — for get-method args. */
export const addressSliceBoc = (addr) => cellBoc({ bits: addressBits(new Bits(), addr).bits, refs: [] });

/** Build a jetton `internal_transfer` body (used by tests and for documentation). */
export function encodeInternalTransfer({ amount, from, comment = '', queryId = 0 }) {
  const text = [...Buffer.from(comment, 'utf8')];
  const payload = { bits: new Bits().push(0, 32).bits, refs: [] };
  let cur = payload;
  let room = Math.floor((1023 - 32) / 8);
  while (text.length) {
    const chunk = text.splice(0, room);
    chunk.forEach((byte) => cur.bits.push(...new Bits().push(byte, 8).bits));
    if (text.length) { const next = { bits: [], refs: [] }; cur.refs.push(next); cur = next; room = 127; }
  }
  const b = new Bits().push(OP_INTERNAL_TRANSFER, 32).push(queryId, 64);
  coinsBits(b, amount); addressBits(b, from); addressBits(b, from); coinsBits(b, 1); b.push(1, 1);
  return cellBoc({ bits: b.bits, refs: [payload] });
}

/** Parse a BOC → root cell { bits: number[], refs: cell[] }. */
export function parseBoc(b64) {
  const b = Buffer.from(String(b64), 'base64');
  if (b.readUInt32BE(0) !== 0xb5ee9c72) throw new Error('not a BOC');
  let p = 4;
  const flags = b[p++];
  const hasIdx = flags & 0x80, size = flags & 7;
  const offBytes = b[p++];
  const rd = (n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p++]; return v; };
  const cellCount = rd(size), rootCount = rd(size);
  rd(size); // absent
  rd(offBytes); // total size
  const roots = Array.from({ length: rootCount }, () => rd(size));
  if (hasIdx) p += cellCount * offBytes;
  const raw = [];
  for (let i = 0; i < cellCount; i++) {
    const d1 = b[p++], d2 = b[p++];
    const refCount = d1 & 7;
    const dataLen = Math.ceil(d2 / 2);
    const data = b.subarray(p, p + dataLen); p += dataLen;
    let bitLen = dataLen * 8;
    const bits = [];
    for (let k = 0; k < bitLen; k++) bits.push((data[k >> 3] >> (7 - (k & 7))) & 1);
    if (d2 & 1) { // padded: strip completion tag
      while (bits.length && bits[bits.length - 1] === 0) bits.pop();
      bits.pop();
    }
    const refs = Array.from({ length: refCount }, () => rd(size));
    raw.push({ bits, refs, exotic: Boolean(d1 & 8) });
  }
  const cells = raw.map((c) => ({ bits: c.bits, refs: [], exotic: c.exotic }));
  raw.forEach((c, i) => { cells[i].refs = c.refs.map((r) => cells[r]); });
  return cells[roots[0]];
}

class Slice {
  constructor(cell) { this.cell = cell; this.pos = 0; this.ref = 0; }
  get remaining() { return this.cell.bits.length - this.pos; }
  uint(n) {
    if (n > this.remaining) throw new Error('cell underflow');
    let v = 0n;
    for (let i = 0; i < n; i++) v = (v << 1n) | BigInt(this.cell.bits[this.pos++]);
    return v;
  }
  bit() { return this.uint(1) === 1n; }
  coins() { const len = Number(this.uint(4)); return this.uint(len * 8); }
  address() {
    const tag = Number(this.uint(2));
    if (tag === 0) return null; // addr_none
    if (tag !== 2) throw new Error('unsupported address');
    if (this.bit()) throw new Error('anycast not supported');
    const wc = Number(BigInt.asIntN(8, this.uint(8)));
    let h = '';
    for (let i = 0; i < 32; i++) h += Number(this.uint(8)).toString(16).padStart(2, '0');
    return `${wc}:${h}`;
  }
  loadRef() {
    const r = this.cell.refs[this.ref++];
    if (!r) throw new Error('no ref');
    return r;
  }
}

/** Text comment from a payload slice (op 0 + snake-encoded UTF-8), or '' if not a comment. */
function readComment(s) {
  if (s.remaining < 32 || s.uint(32) !== 0n) return '';
  const bytes = [];
  for (let cur = s; ; ) {
    while (cur.remaining >= 8) bytes.push(Number(cur.uint(8)));
    const next = cur.cell.refs[cur.ref];
    if (!next) break;
    cur = new Slice(next);
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Address stored in a BOC cell (get-method result). */
export const addressFromBoc = (b64) => new Slice(parseBoc(b64)).address();

/** Decode a jetton `internal_transfer` body → { amount, from, comment } or null. */
export function decodeInternalTransfer(bodyB64) {
  const s = new Slice(parseBoc(bodyB64));
  if (s.remaining < 32 || Number(s.uint(32)) !== OP_INTERNAL_TRANSFER) return null;
  s.uint(64); // query_id
  const amount = s.coins();
  const from = s.address();
  s.address(); // response_address
  s.coins(); // forward_ton_amount
  let comment = '';
  try {
    const payload = s.remaining > 0 && s.bit() ? new Slice(s.loadRef()) : s;
    comment = readComment(payload);
  } catch { /* no / malformed payload → no comment */ }
  return { amount: amount.toString(), from, comment };
}

// ---------------------------------------------------------------------------
// Offline USDT jetton-wallet address
// ---------------------------------------------------------------------------
// USDT on TON deploys every holder's wallet with the same code (a library cell) and
// initial data { status:0, balance:0, owner, master }, so the address is
// sha256(StateInit) — computable without any network request.
const USDT_WALLET_CODE_LIB = '028f452d7a4dfd74066b682365177259ed05734435be76b5fd4bd5d8af2b7c3d68';

function cellHash(cell) {
  if (cell._hash) return cell._hash;
  const len = cell.bits.length;
  const d1 = cell.refs.length + (cell.exotic ? 8 : 0);
  const d2 = Math.floor(len / 8) + Math.ceil(len / 8);
  const b = new Bits(); b.bits = [...cell.bits];
  const depths = [], hashes = [];
  for (const r of cell.refs) {
    cellHash(r);
    depths.push((r._depth >> 8) & 0xff, r._depth & 0xff);
    hashes.push(...r._hash);
  }
  cell._depth = cell.refs.length ? Math.max(...cell.refs.map((r) => r._depth)) + 1 : 0;
  cell._hash = createHash('sha256').update(Uint8Array.from([d1, d2, ...b.bytes(), ...depths, ...hashes])).digest();
  return cell._hash;
}

/** Address (raw form) of `owner`'s USDT jetton wallet, computed locally. */
export function computeUsdtWallet(owner) {
  const code = { bits: new Bits().push(BigInt('0x' + USDT_WALLET_CODE_LIB), 264).bits, refs: [], exotic: true };
  const data = new Bits().push(0, 4); coinsBits(data, 0); addressBits(data, owner); addressBits(data, USDT_MASTER);
  const stateInit = { bits: new Bits().push(0b00110, 5).bits, refs: [code, { bits: data.bits, refs: [] }] };
  return `0:${cellHash(stateInit).toString('hex')}`;
}

// ---------------------------------------------------------------------------
// toncenter access
// ---------------------------------------------------------------------------
const V2 = () => process.env.TONCENTER_URL ?? 'https://toncenter.com/api/v2';
const V3 = () => process.env.TONCENTER_V3_URL ?? 'https://toncenter.com/api/v3';

async function call(url, init = {}) {
  const headers = { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) };
  if (process.env.TONCENTER_API_KEY) headers['X-API-Key'] = process.env.TONCENTER_API_KEY;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { ...init, headers });
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 1100)); continue; }
    if (!r.ok) throw new Error(`${url} → ${r.status}`);
    return r.json();
  }
  throw new Error(`${url} → 429`);
}

const walletCache = new Map();

function stackAddress(item) {
  const boc = Array.isArray(item) ? (item[1]?.bytes ?? item[1]) : (item?.value ?? item?.cell);
  return addressFromBoc(boc);
}

/**
 * Our genuine USDT jetton wallet address (raw form). Asked from the USDT master contract
 * itself (toncenter v2, then v3 runGetMethod); the indexer is only a last resort.
 * Returns null if it cannot be determined (then no USDT can have arrived yet).
 */
export async function usdtWalletOf(owner) {
  const key = rawAddress(owner);
  if (walletCache.has(key)) return walletCache.get(key);
  const arg = addressSliceBoc(owner);
  let wallet = null;
  const attempts = [
    async () => computeUsdtWallet(owner),
    async () => {
      const data = await call(`${V2()}/runGetMethod`, {
        method: 'POST',
        body: JSON.stringify({ address: USDT_MASTER, method: 'get_wallet_address', stack: [['tvm.Slice', arg]] }),
      });
      const res = data.result ?? data;
      if (data.ok === false || (res.exit_code ?? 0) !== 0) throw new Error('get_wallet_address failed');
      return stackAddress(res.stack?.[0]);
    },
    async () => {
      const res = await call(`${V3()}/runGetMethod`, {
        method: 'POST',
        body: JSON.stringify({ address: USDT_MASTER, method: 'get_wallet_address', stack: [{ type: 'slice', value: arg }] }),
      });
      if ((res.exit_code ?? 0) !== 0) throw new Error('get_wallet_address failed');
      return stackAddress(res.stack?.[0]);
    },
    async () => {
      const res = await call(`${V3()}/jetton/wallets?owner_address=${encodeURIComponent(key)}&jetton_address=${USDT_MASTER}&limit=1`);
      const w = (res.jetton_wallets ?? []).find((j) => sameAddress(j.owner, key) && sameAddress(j.jetton, USDT_MASTER));
      return w ? rawAddress(w.address) : null;
    },
  ];
  for (const attempt of attempts) {
    try {
      wallet = await attempt();
      if (wallet) break;
    } catch (err) {
      console.error('USDT wallet lookup:', err.message);
    }
  }
  if (wallet) walletCache.set(key, wallet);
  return wallet;
}

/**
 * Find an incoming USDT transfer carrying `code` as its comment.
 * Returns { hash, lt, utime, value, from, currency:'usdt' }, { underpaid, received } or null.
 */
export async function findUsdtPayment({ wallet, code, createdAt, units }) {
  const jw = await usdtWalletOf(wallet);
  if (!jw) return null;
  const data = await call(`${V3()}/transactions?account=${encodeURIComponent(jw)}&limit=100&sort=desc`);
  const want = String(code).trim().toUpperCase();
  for (const tx of data.transactions ?? []) {
    if (tx.now < createdAt - 120) continue;
    const d = tx.description ?? {};
    if (d.aborted !== false || d.compute_ph?.success !== true) continue;
    const msg = tx.in_msg;
    if (!msg?.source || !msg.message_content?.body) continue;
    if (!sameAddress(msg.destination ?? jw, jw)) continue;
    let t;
    try {
      t = decodeInternalTransfer(msg.message_content.body);
    } catch {
      continue;
    }
    if (!t || t.comment.trim().toUpperCase() !== want) continue;
    if (BigInt(t.amount) < BigInt(units)) return { underpaid: true, received: t.amount, currency: 'usdt', hash: tx.hash };
    return { hash: tx.hash, lt: tx.lt, utime: tx.now, value: t.amount, from: t.from, currency: 'usdt' };
  }
  return null;
}
