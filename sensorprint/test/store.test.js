import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { USDT_MASTER, addressFromBoc, addressSliceBoc, rawAddress, encodeInternalTransfer, computeUsdtWallet } from '../server/usdt.js';
import { generateKeyPair, verifyLicense } from '../server/keysmith/index.js';

// --- fake environment -------------------------------------------------------
const seller = generateKeyPair();
const demo = generateKeyPair();
const WALLET = 'UQCbeUCDVSBUJxLX7F6i18OTDCczUeNPsdMh_MA6loUiV0Mc';
Object.assign(process.env, {
  SENSORPRINT_PRIVATE_KEY: seller.privateKey,
  ORDER_SECRET: 'test-secret',
  TON_WALLET: WALLET,
  TON_USD_RATE: '2.5',
});

// --- mock toncenter (v2 + v3) ---------------------------------------------
let chainTxs = [];
let usdtTxs = [];
let JW; // our USDT jetton wallet (computed offline from TON_WALLET)
const chain = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('content-type', 'application/json');
  if (url.pathname.endsWith('/runGetMethod')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const q = JSON.parse(raw);
    assert.equal(q.address, USDT_MASTER);
    assert.equal(q.method, 'get_wallet_address');
    assert.equal(addressFromBoc(q.stack[0][1]), rawAddress(WALLET));
    return res.end(JSON.stringify({ ok: true, result: { exit_code: 0, stack: [['cell', { bytes: addressSliceBoc(JW) }]] } }));
  }
  if (url.pathname.startsWith('/v3/transactions')) {
    assert.equal(url.searchParams.get('account'), JW);
    return res.end(JSON.stringify({ transactions: usdtTxs }));
  }
  assert.equal(url.searchParams.get('address'), WALLET);
  res.end(JSON.stringify({ ok: true, result: chainTxs }));
});

// --- store server (same routing as Vercel) ----------------------------------
const routes = {};
const store = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://x').pathname.replace('/api/', '');
  routes[name] ??= (await import(`../api/${name}.js`)).default;
  routes[name](req, res);
});

let base;
before(async () => {
  await new Promise((ok) => chain.listen(0, '127.0.0.1', ok));
  process.env.TONCENTER_URL = `http://127.0.0.1:${chain.address().port}`;
  JW = computeUsdtWallet(WALLET);
  process.env.TONCENTER_V3_URL = `http://127.0.0.1:${chain.address().port}/v3`;
  await new Promise((ok) => store.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${store.address().port}`;
});
after(() => { chain.close(); store.close(); });

const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('config exposes prices in TON and public keys', async () => {
  const c = await (await fetch(base + '/api/config')).json();
  assert.equal(c.wallet, WALLET);
  assert.equal(c.sellerPublicKey, seller.publicKey);
  assert.equal(c.tiers.personal.ton, 31.6); // 79 / 2.5
  assert.equal(c.product, 'sensorprint');
});

test('order validation', async () => {
  assert.equal((await post('/api/order', { tier: 'gold', email: 'a@b.co' })).status, 400);
  assert.equal((await post('/api/order', { tier: 'personal', email: 'nope' })).status, 400);
  assert.equal((await post('/api/claim', { token: 'forged.token' })).status, 400);
  assert.equal((await fetch(base + '/api/order')).status, 405);
});

test('full purchase: order → pay on-chain → claim license → download', async () => {
  const order = await (await post('/api/order', { tier: 'pro', email: 'buyer@acme.io', name: 'Acme' })).json();
  assert.match(order.code, /^SP-[0-9A-Z]{8}$/);
  assert.equal(order.amountTon, '99.60');
  assert.equal(order.amountNano, '99600000000');
  assert.match(order.links.tonkeeper, new RegExp(`^https://app.tonkeeper.com/transfer/${WALLET}\\?amount=99600000000&text=SP-`));

  // tampered token is rejected
  const [p, s] = order.token.split('.');
  assert.equal((await post('/api/claim', { token: `${p}x.${s}` })).status, 400);

  // not paid yet
  let r = await (await post('/api/claim', { token: order.token })).json();
  assert.equal(r.paid, false);

  const now = Math.floor(Date.now() / 1000);
  // noise: wrong comment, external msg, underpaid
  chainTxs = [
    { utime: now, transaction_id: { lt: '1', hash: 'h1' }, in_msg: { source: 'EQx', value: '99600000000', message: 'SP-WRONG000' } },
    { utime: now, transaction_id: { lt: '2', hash: 'h2' }, in_msg: { source: '', value: '0', message: '' } },
    { utime: now, transaction_id: { lt: '3', hash: 'h3' }, in_msg: { source: 'EQy', value: '1000000000', message: order.code } },
  ];
  r = await (await post('/api/claim', { token: order.token })).json();
  assert.equal(r.paid, false);
  assert.equal(r.underpaid, true);

  // the real payment (comment in lowercase, slight overpay, base64 msg_data form)
  chainTxs.unshift({
    utime: now + 5, transaction_id: { lt: '4', hash: 'realhash==' },
    in_msg: { source: 'EQbuyer', value: '100000000000', message: '', msg_data: { '@type': 'msg.dataText', text: Buffer.from(order.code.toLowerCase()).toString('base64') } },
  });
  r = await (await post('/api/claim', { token: order.token })).json();
  assert.equal(r.paid, true);
  const v = await verifyLicense(r.key, { publicKey: seller.publicKey, product: 'sensorprint', requireFeatures: ['pro'] });
  assert.equal(v.valid, true);
  assert.equal(v.license.email, 'buyer@acme.io');
  assert.equal(v.license.licensee, 'Acme');
  assert.equal(v.license.seats, 5);
  assert.equal(v.license.data.tx, 'realhash==');

  // idempotent: same tx → identical key
  const r2 = await (await post('/api/claim', { token: order.token })).json();
  assert.equal(r2.key, r.key);

  // gated download
  const dl = await fetch(base + r.download);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('content-type'), 'application/gzip');
  const bytes = new Uint8Array(await dl.arrayBuffer());
  assert.equal(bytes[0], 0x1f); assert.equal(bytes[1], 0x8b); // gzip magic
  assert.equal((await fetch(base + '/api/download?key=garbage')).status, 403);
  // a key signed by someone else is rejected
  const { issueLicense } = await import('../server/keysmith/index.js');
  const forged = issueLicense({ privateKey: demo.privateKey, product: 'sensorprint', features: ['pro'] });
  assert.equal((await fetch(base + '/api/download?key=' + encodeURIComponent(forged))).status, 403, 'foreign keys cannot download');

  // "already a customer" check
  const ok = await (await post('/api/verify', { key: r.key })).json();
  assert.equal(ok.valid, true);
  assert.equal(ok.plan, 'pro');
  assert.equal((await (await post('/api/verify', { key: forged })).json()).valid, false);
});

test('payment made before the order was created is ignored', async () => {
  const order = await (await post('/api/order', { tier: 'personal', email: 'x@y.io' })).json();
  chainTxs = [{ utime: order.createdAt - 3600, transaction_id: { lt: '9', hash: 'old' }, in_msg: { source: 'EQo', value: '9999000000000', message: order.code } }];
  const r = await (await post('/api/claim', { token: order.token })).json();
  assert.equal(r.paid, false);
});

test('USDT payment (Tether on TON): fake and underpaid transfers are ignored', async () => {
  chainTxs = [];
  const order = await (await post('/api/order', { tier: 'personal', email: 'usdt@buyer.io' })).json();
  assert.equal(order.usdtUnits, String(order.usd * 1e6));
  assert.equal(order.amountUsdt, `${order.usd}.00`);
  assert.match(order.links.usdt.tonkeeper, new RegExp(`^https://app.tonkeeper.com/transfer/${WALLET}\\?jetton=${USDT_MASTER}&amount=${order.usdtUnits}&text=SP-`));

  const now = Math.floor(Date.now() / 1000);
  const buyer = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
  const tx = (hash, amount, comment, extra = {}) => ({
    hash, lt: '1', now,
    description: { aborted: false, compute_ph: { success: true } },
    in_msg: { source: '0:' + 'cd'.repeat(32), destination: JW, message_content: { body: encodeInternalTransfer({ amount, from: buyer, comment }) } },
    ...extra,
  });
  usdtTxs = [
    // a fake jetton wallet: the genuine wallet rejected it (aborted) — must not count
    tx('fake', order.usdtUnits, order.code, { description: { aborted: true, compute_ph: { success: false } } }),
    tx('other', order.usdtUnits, 'SP-WRONG000'),
    tx('under', '1000000', order.code),
  ];
  let r = await (await post('/api/claim', { token: order.token })).json();
  assert.equal(r.paid, false);
  assert.equal(r.underpaid, true);
  assert.equal(r.currency, 'usdt');
  assert.equal(r.received, '1000000');

  usdtTxs.unshift(tx('usdtHash=', String(BigInt(order.usdtUnits) + 10000n), order.code.toLowerCase()));
  r = await (await post('/api/claim', { token: order.token })).json();
  assert.equal(r.paid, true);
  assert.equal(r.currency, 'usdt');
  const v = await verifyLicense(r.key, { publicKey: seller.publicKey, product: 'sensorprint', requireFeatures: ['personal'] });
  assert.equal(v.valid, true);
  assert.equal(v.license.data.tx, 'usdtHash=');
  assert.equal(v.license.data.usdt, `${order.usd}.01`);
  usdtTxs = [];
});

test('order works without a TON price (USDT only)', async () => {
  const saved = process.env.TON_USD_RATE;
  delete process.env.TON_USD_RATE; // price sources are tried and fail (offline)
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes('127.0.0.1') ? realFetch(url, init) : Promise.reject(new Error('offline')));
  try {
    const { createOrder } = await import('../server/store.js');
    const o = await createOrder({ tier: 'personal', email: 'nopric@e.io' });
    assert.equal(o.amountTon, null);
    assert.equal(o.amountUsdt, `${o.usd}.00`);
    assert.match(o.links.tonkeeper, /jetton=/);
  } finally {
    globalThis.fetch = realFetch;
    process.env.TON_USD_RATE = saved;
  }
});
