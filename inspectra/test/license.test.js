import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, issueLicense } from '../server/keysmith/index.js';
import { checkLicense, licenseSummary, extractLicenseKey, SELLER_PUBLIC_KEY } from '../src/license.js';

const kp = generateKeyPair();
const issue = (o = {}) => issueLicense({ privateKey: kp.privateKey, product: 'inspectra', id: 'ABCD-EFGH-JKLM', issuedAt: Date.parse('2026-12-01'), licensee: 'ООО «Тест»', email: 'a@b.ru', features: ['lab', 'updates:1y'], seats: 5, data: { version: '1.5.0' }, ...o });

test('store-issued key verifies offline and is summarised', () => {
  const r = checkLicense(issue(), { publicKey: kp.publicKey, now: Date.parse('2027-03-01') });
  assert.equal(r.valid, true);
  assert.equal(r.license.planLabel, 'Лаборатория');
  assert.equal(r.license.seats, 5);
  assert.equal(r.license.licensee, 'ООО «Тест»');
  assert.equal(r.updates.until, '2027-12-01');
  assert.equal(r.updates.covered, true);
  assert.ok(licenseSummary(r).some(([a, b]) => a === 'Тариф' && /до 5/.test(b)));
});

test('armored, wrapped or file-embedded keys are accepted', () => {
  const k = issue();
  const text = `Ваша лицензия:\n-----BEGIN LICENSE KEY-----\n${k.match(/.{1,64}/g).join('\n')}\n-----END LICENSE KEY-----\n`;
  assert.equal(extractLicenseKey(text), k);
  assert.equal(checkLicense(text, { publicKey: kp.publicKey }).valid, true);
});

test('tampered, foreign, wrong-product and expired keys are rejected', () => {
  const k = issue();
  const [h, body, sig] = k.split('.');
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  claims.s = 50;
  const forged = `${h}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${sig}`;
  assert.equal(checkLicense(forged, { publicKey: kp.publicKey }).reason, 'BAD_SIGNATURE');
  assert.equal(checkLicense(k).reason, 'UNKNOWN_KEY'); // signed by a different seller than the embedded key
  assert.equal(checkLicense(issue({ product: 'sensorprint' }), { publicKey: kp.publicKey }).reason, 'WRONG_PRODUCT');
  assert.equal(checkLicense(issue({ expiresAt: Date.parse('2027-01-01') }), { publicKey: kp.publicKey, now: Date.parse('2027-02-01') }).reason, 'EXPIRED');
  assert.equal(checkLicense('', {}).reason, 'EMPTY');
  assert.equal(checkLicense('hello', {}).reason, 'MALFORMED');
});

test('updates window: later releases are flagged but the key stays valid', () => {
  const r = checkLicense(issue(), { publicKey: kp.publicKey, release: '2028-06-01' });
  assert.equal(r.valid, true);
  assert.equal(r.updates.covered, false);
});

test('embedded seller key is a 32-byte Ed25519 public key', () => {
  assert.equal(Buffer.from(SELLER_PUBLIC_KEY, 'base64url').length, 32);
});

test('the key the store issues after payment is accepted by the app', async () => {
  process.env.INSPECTRA_PRIVATE_KEY = kp.privateKey;
  const { licenseForPayment } = await import('../server/store.js');
  const key = licenseForPayment({ tier: 'expert', email: 'x@y.ru', name: 'Иванов И. И.', usd: 190 }, { hash: 'abc123', utime: 1796400000, currency: 'usdt', value: 190000000n });
  const r = checkLicense(key, { publicKey: kp.publicKey });
  assert.equal(r.valid, true);
  assert.equal(r.license.planLabel, 'Эксперт');
  assert.equal(r.license.licensee, 'Иванов И. И.');
  assert.ok(r.updates.until);
});
