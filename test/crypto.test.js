import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { sha512 } from '../src/sha512.js';
import { ed25519Verify } from '../src/ed25519.js';
import { fromBase64Url, toBase64Url, fromHex, canonicalJson } from '../src/encoding.js';

test('sha512 matches node:crypto for many lengths', () => {
  for (const n of [0, 1, 55, 111, 112, 127, 128, 129, 255, 256, 1000, 4097]) {
    const m = crypto.randomBytes(n);
    assert.equal(Buffer.from(sha512(m)).toString('hex'), crypto.createHash('sha512').update(m).digest('hex'), `len ${n}`);
  }
});

test('sha512 known answer ("abc")', () => {
  assert.equal(
    Buffer.from(sha512(new TextEncoder().encode('abc'))).toString('hex'),
    'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
  );
});

test('ed25519: RFC 8032 test vector 1', () => {
  const pub = fromHex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  const sig = fromHex('e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
  assert.equal(ed25519Verify(sig, new Uint8Array(0), pub), true);
});

test('ed25519: agrees with OpenSSL on random keys and rejects tampering', () => {
  for (let i = 0; i < 25; i++) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pub = fromBase64Url(publicKey.export({ format: 'jwk' }).x);
    const msg = crypto.randomBytes(i * 7);
    const sig = new Uint8Array(crypto.sign(null, msg, privateKey));
    assert.equal(ed25519Verify(sig, msg, pub), true);
    const bad = sig.slice(); bad[i % 64] ^= 1;
    assert.equal(ed25519Verify(bad, msg, pub), false);
    if (msg.length) { const m2 = Buffer.from(msg); m2[0] ^= 1; assert.equal(ed25519Verify(sig, m2, pub), false); }
  }
});

test('ed25519: rejects non-canonical S and wrong lengths', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = fromBase64Url(publicKey.export({ format: 'jwk' }).x);
  const sig = new Uint8Array(crypto.sign(null, Buffer.from('x'), privateKey));
  const highS = sig.slice(); highS.fill(0xff, 32);
  assert.equal(ed25519Verify(highS, Buffer.from('x'), pub), false);
  assert.equal(ed25519Verify(sig.slice(0, 63), Buffer.from('x'), pub), false);
  assert.equal(ed25519Verify(sig, Buffer.from('x'), pub.slice(0, 31)), false);
});

test('base64url roundtrip and canonical JSON', () => {
  for (let n = 0; n < 40; n++) {
    const b = crypto.randomBytes(n);
    assert.equal(toBase64Url(b), b.toString('base64url'));
    assert.deepEqual(Buffer.from(fromBase64Url(toBase64Url(b))), b);
  }
  assert.equal(canonicalJson({ b: 1, a: [1, { d: 2, c: undefined }], z: undefined }), '{"a":[1,{"d":2}],"b":1}');
});
