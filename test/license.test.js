import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateKeyPair, issueLicense, verifyLicense, verifyLicenseSync, inspectLicense,
  createRevocationList, readRevocationList, armor, parseDuration, machineFingerprint,
  derivePublicKey, Reasons,
} from '../src/index.js';
import * as universal from '../src/verify.js';

const kp = generateKeyPair();
const base = { privateKey: kp.privateKey, product: 'acme' };
const DAY = 86400000;

test('generateKeyPair / derivePublicKey', () => {
  assert.equal(derivePublicKey(kp.privateKey), kp.publicKey);
  assert.equal(kp.keyId, kp.publicKey.slice(0, 8));
});

test('issue + verify (async, sync, universal module)', async () => {
  const key = issueLicense({ ...base, licensee: 'Ivan', email: 'i@x.io', features: ['pro'], seats: 3, data: { plan: 'team' } });
  for (const res of [
    await verifyLicense(key, { publicKey: kp.publicKey, product: 'acme' }),
    verifyLicenseSync(key, { publicKey: kp.publicKey, product: 'acme' }),
    await universal.verifyLicense(key, { publicKey: kp.publicKey }),
  ]) {
    assert.equal(res.valid, true);
    assert.equal(res.reason, null);
    assert.equal(res.license.licensee, 'Ivan');
    assert.equal(res.license.email, 'i@x.io');
    assert.equal(res.license.seats, 3);
    assert.deepEqual(res.license.data, { plan: 'team' });
    assert.equal(res.license.perpetual, true);
    assert.equal(res.license.has('pro'), true);
    assert.equal(res.license.has('enterprise'), false);
  }
});

test('license ids are human friendly and unique', () => {
  const ids = new Set(Array.from({ length: 200 }, () => inspectLicense(issueLicense(base)).id));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
});

test('tampered payload or signature → BAD_SIGNATURE', async () => {
  const key = issueLicense({ ...base, features: ['basic'] });
  const [pfx, payload, sig] = key.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  claims.f = ['*'];
  const forged = `${pfx}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${sig}`;
  assert.equal((await verifyLicense(forged, { publicKey: kp.publicKey })).reason, Reasons.BAD_SIGNATURE);
  const badSig = `${pfx}.${payload}.${sig.slice(0, -2)}${sig.endsWith('AA') ? 'BA' : 'AA'}`;
  assert.equal(verifyLicenseSync(badSig, { publicKey: kp.publicKey }).valid, false);
});

test('key signed by another vendor is rejected', async () => {
  const other = generateKeyPair();
  const key = issueLicense({ privateKey: other.privateKey, product: 'acme' });
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey })).reason, Reasons.UNKNOWN_KEY);
});

test('malformed input', async () => {
  for (const bad of ['', 'hello', 'KS1.x.y', 'KS1..', 'KSR1.a.b', null, undefined, 'KS1.e30.' + 'A'.repeat(86)]) {
    assert.equal((await verifyLicense(bad, { publicKey: kp.publicKey })).reason, Reasons.MALFORMED, String(bad));
  }
  assert.throws(() => verifyLicenseSync('x', {}), /publicKey/);
});

test('expiry, grace period and daysLeft', async () => {
  const now = Date.now();
  const key = issueLicense({ ...base, expiresIn: '30d', issuedAt: now });
  const lic = inspectLicense(key);
  assert.equal(lic.daysLeft(now), 30);
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey, now: now + 29 * DAY })).valid, true);
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey, now: now + 31 * DAY })).reason, Reasons.EXPIRED);
  const g = await verifyLicense(key, { publicKey: kp.publicKey, now: now + 33 * DAY, gracePeriod: '7d' });
  assert.equal(g.valid, true);
  assert.equal(g.inGrace, true);
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey, now: now + 40 * DAY, gracePeriod: '7d' })).valid, false);
});

test('expired keys still expose license details for UX', async () => {
  const key = issueLicense({ ...base, licensee: 'Old Customer', expiresAt: Date.now() - DAY, issuedAt: Date.now() - 2 * DAY });
  const res = await verifyLicense(key, { publicKey: kp.publicKey });
  assert.equal(res.reason, Reasons.EXPIRED);
  assert.equal(res.license.licensee, 'Old Customer');
});

test('notBefore and clock rollback detection', async () => {
  const now = Date.now();
  const future = issueLicense({ ...base, notBefore: now + 10 * DAY, issuedAt: now });
  assert.equal((await verifyLicense(future, { publicKey: kp.publicKey, now })).reason, Reasons.NOT_YET_VALID);
  assert.equal((await verifyLicense(future, { publicKey: kp.publicKey, now: now + 11 * DAY })).valid, true);

  const trial = issueLicense({ ...base, trial: true, expiresIn: '14d', issuedAt: now });
  assert.equal(inspectLicense(trial).trial, true);
  // user winds the clock back before the issue date
  assert.equal((await verifyLicense(trial, { publicKey: kp.publicKey, now: now - 3 * DAY })).reason, Reasons.CLOCK_ROLLBACK);
  // app remembers last run, clock is moved back after that
  assert.equal((await verifyLicense(trial, { publicKey: kp.publicKey, now: now + DAY, lastSeen: now + 5 * DAY })).reason, Reasons.CLOCK_ROLLBACK);
});

test('product binding', async () => {
  const key = issueLicense(base);
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey, product: 'other' })).reason, Reasons.WRONG_PRODUCT);
});

test('machine binding (node-lock)', async () => {
  const fp = machineFingerprint('acme');
  assert.match(fp, /^[0-9a-f]{24}$/);
  assert.equal(fp, machineFingerprint('acme'));
  assert.notEqual(fp, machineFingerprint('other-product'));
  const key = issueLicense({ ...base, machines: [fp, 'aaaa'] });
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey, machineId: fp })).valid, true);
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey, machineId: 'bbbb' })).reason, Reasons.MACHINE_MISMATCH);
  assert.equal((await verifyLicense(key, { publicKey: kp.publicKey })).reason, Reasons.MACHINE_MISMATCH);
});

test('feature flags with wildcards and requireFeatures', async () => {
  const key = issueLicense({ ...base, features: ['pro', 'export:*'] });
  const lic = inspectLicense(key);
  assert.equal(lic.has('export:pdf'), true);
  assert.equal(lic.has('exporter'), false);
  assert.equal(inspectLicense(issueLicense({ ...base, features: ['*'] })).has('anything'), true);
  const res = await verifyLicense(key, { publicKey: kp.publicKey, requireFeatures: ['pro', 'sso'] });
  assert.equal(res.reason, Reasons.MISSING_FEATURE);
  assert.deepEqual(res.missing, ['sso']);
});

test('signed revocation lists', async () => {
  const k1 = issueLicense(base);
  const k2 = issueLicense(base);
  const list = createRevocationList({ privateKey: kp.privateKey, ids: [inspectLicense(k1).id] });
  const parsed = await readRevocationList(list, { publicKey: kp.publicKey });
  assert.deepEqual(parsed.ids, [inspectLicense(k1).id]);
  assert.equal((await verifyLicense(k1, { publicKey: kp.publicKey, revocationList: list })).reason, Reasons.REVOKED);
  assert.equal((await verifyLicense(k2, { publicKey: kp.publicKey, revocationList: list })).valid, true);
  assert.equal(verifyLicenseSync(k1, { publicKey: kp.publicKey, revocationList: list }).reason, Reasons.REVOKED);
  assert.equal((await verifyLicense(k2, { publicKey: kp.publicKey, revokedIds: [inspectLicense(k2).id] })).reason, Reasons.REVOKED);

  // forged list from attacker key must throw (fail closed)
  const evil = generateKeyPair();
  const forged = createRevocationList({ privateKey: evil.privateKey, ids: [] });
  await assert.rejects(verifyLicense(k1, { publicKey: kp.publicKey, revocationList: forged }), /revocation list/);
});

test('key rotation: multiple public keys selected by key id', async () => {
  const kp2 = generateKeyPair();
  const oldKey = issueLicense(base);
  const newKey = issueLicense({ ...base, privateKey: kp2.privateKey });
  const publicKeys = [kp.publicKey, kp2.publicKey];
  assert.equal((await verifyLicense(oldKey, { publicKeys })).valid, true);
  assert.equal((await verifyLicense(newKey, { publicKeys })).valid, true);
});

test('armor + messy copy-paste is accepted', async () => {
  const key = issueLicense({ ...base, licensee: 'Пётр Иванов 🚀' });
  const pasted = '\n  ' + armor(key).replace(/\n/g, '\r\n   ') + '  \n';
  const res = await verifyLicense(pasted, { publicKey: kp.publicKey });
  assert.equal(res.valid, true);
  assert.equal(res.license.licensee, 'Пётр Иванов 🚀');
});

test('parseDuration', () => {
  assert.equal(parseDuration('90'), 90);
  assert.equal(parseDuration(90), 90);
  assert.equal(parseDuration('15m'), 900);
  assert.equal(parseDuration('12h'), 43200);
  assert.equal(parseDuration('30d'), 2592000);
  assert.equal(parseDuration('2w'), 1209600);
  assert.equal(parseDuration('6mo'), 15552000);
  assert.equal(parseDuration('1y'), 31536000);
  assert.throws(() => parseDuration('soon'));
});

test('input validation on issue', () => {
  assert.throws(() => issueLicense({ product: 'x' }), /privateKey/);
  assert.throws(() => issueLicense({ privateKey: kp.privateKey }), /product/);
  assert.throws(() => issueLicense({ privateKey: 'short', product: 'x' }), /32-byte/);
});
