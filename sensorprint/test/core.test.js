import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  dwt2, idwt2, fft, crossCorrelate, decodeJpegLuma, readJpegInfo, buildFingerprint, FingerprintBuilder,
  matchPhoto, compareFingerprints, writeFingerprint, readFingerprint, rotate90, centerSquare, falseAlarm,
  decodePngLuma, decodePnm, encodePngGray, loadPhoto,
} from '../src/node.js';
import { makeCamera, shoot, rng } from './sim.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (f) => fs.readFileSync(path.join(here, 'fixtures', f));

test('wavelet transform reconstructs perfectly', () => {
  const r = rng(1);
  const w = 64, h = 32;
  const x = Float64Array.from({ length: w * h }, () => r.g() * 50);
  const y = Float64Array.from(x);
  dwt2(y, w, h, 2);
  idwt2(y, w, h, 2);
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(x[i] - y[i]) < 1e-9);
  // Orthogonal → energy preserving
  const z = Float64Array.from(x);
  dwt2(z, w, h, 2);
  const e = (a) => a.reduce((s, v) => s + v * v, 0);
  assert.ok(Math.abs(e(x) - e(z)) / e(x) < 1e-9);
});

test('FFT matches a naive DFT and cross-correlation finds shifts', () => {
  const r = rng(2);
  const n = 16;
  const re = Float64Array.from({ length: n }, () => r.g()), im = new Float64Array(n);
  const ref = Array.from({ length: n }, (_, k) => {
    let a = 0, b = 0;
    for (let t = 0; t < n; t++) { a += re[t] * Math.cos((-2 * Math.PI * k * t) / n); b += re[t] * Math.sin((-2 * Math.PI * k * t) / n); }
    return [a, b];
  });
  fft(re, im);
  ref.forEach(([a, b], k) => { assert.ok(Math.abs(re[k] - a) < 1e-9); assert.ok(Math.abs(im[k] - b) < 1e-9); });

  const w = 32, h = 32;
  const base = Float64Array.from({ length: w * h }, () => r.g());
  const shifted = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) shifted[((y + 3) % h) * w + ((x + 5) % w)] = base[y * w + x];
  const C = crossCorrelate(shifted, base, w, h);
  let best = 0;
  for (let i = 1; i < C.length; i++) if (C[i] > C[best]) best = i;
  assert.deepEqual([best % w, Math.floor(best / w)], [5, 3]);
});

test('JPEG decoder reproduces libjpeg luminance (4:2:0 + restart markers, greyscale)', () => {
  for (const name of ['color', 'gray']) {
    const img = decodeJpegLuma(fx(`${name}.jpg`));
    const ref = fx(`${name}.y`);
    assert.equal(img.width, 120);
    assert.equal(img.height, 88);
    let max = 0;
    for (let i = 0; i < ref.length; i++) max = Math.max(max, Math.abs(img.data[i] - ref[i]));
    assert.ok(max <= 1, `${name}: max error ${max}`);
  }
});

test('JPEG region decode equals full decode; EXIF is parsed', () => {
  const full = decodeJpegLuma(fx('color.jpg'));
  const reg = decodeJpegLuma(fx('color.jpg'), { region: { x: 9, y: 5, w: 64, h: 48 } });
  assert.equal(reg.fullWidth, 120);
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) assert.equal(reg.data[y * 64 + x], full.data[(y + 5) * 120 + x + 9]);
  assert.deepEqual(full.exif, { make: 'TestCam', model: 'TC-1 Mark II', orientation: 6, serialNumber: 'SN123456' });
});

test('progressive JPEG is rejected with a helpful message', () => {
  assert.equal(readJpegInfo(fx('prog.jpg')).progressive, true);
  assert.throws(() => decodeJpegLuma(fx('prog.jpg')), /Progressive JPEG/);
});

// --- PRNU on simulated cameras --------------------------------------------
const W = 640, H = 540;
const camA = makeCamera(W, H, 101, 0.006);
const camB = makeCamera(W, H, 202, 0.006);
const fpA = buildFingerprint([1, 2, 3, 4, 5, 6, 7, 8].map((s) => shoot(camA, s, { noise: 2.5 })), { maxSize: 512 }, { label: 'A' });

test('photos from the enrolled camera match, others do not', () => {
  assert.equal(fpA.size, 512);
  for (const s of [50, 51]) {
    const own = matchPhoto(fpA, shoot(camA, s, { noise: 2.5 }));
    assert.equal(own.verdict, 'match', `own PCE ${own.pce}`);
    assert.ok(own.falseAlarm < 1e-6);
    const other = matchPhoto(fpA, shoot(camB, s, { noise: 2.5 }));
    assert.equal(other.verdict, 'no-match', `other PCE ${other.pce}`);
  }
});

test('cropped photos are found with the right offset', () => {
  const q = shoot(camA, 60, { noise: 2.5 });
  const cw = 600, ch = 520, ox = 21, oy = 9;
  const d = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) d[y * cw + x] = q.data[(y + oy) * W + x + ox];
  const r = matchPhoto(fpA, { width: cw, height: ch, data: d });
  assert.equal(r.verdict, 'match');
  const a = centerSquare(W, H, 512), b = centerSquare(cw, ch, 512);
  assert.deepEqual(r.offset, { dx: b.x + ox - a.x, dy: b.y + oy - a.y });
});

test('rotated photos are found with rotations option', () => {
  const q = rotate90(shoot(camA, 70, { noise: 2.5 }), 1);
  const r = matchPhoto(fpA, q, { rotations: true });
  assert.equal(r.verdict, 'match');
  assert.equal(r.rotation, 270);
});

test('fingerprint comparison distinguishes sensors', () => {
  const fpA2 = buildFingerprint([31, 32, 33, 34].map((s) => shoot(camA, s, { noise: 2.5 })), { maxSize: 512 });
  const fpB = buildFingerprint([41, 42, 43, 44].map((s) => shoot(camB, s, { noise: 2.5 })), { maxSize: 512 });
  assert.equal(compareFingerprints(fpA, fpA2).verdict, 'match');
  assert.equal(compareFingerprints(fpA, fpB).verdict, 'no-match');
});

test('builder rejects photos with a different resolution', () => {
  const b = new FingerprintBuilder({ maxSize: 256 });
  b.add(shoot(makeCamera(300, 280, 5), 1));
  assert.throws(() => b.add(shoot(makeCamera(280, 300, 5), 1)), /orientation/);
});

test('.spf round trip preserves matching and detects damage', () => {
  const bytes = writeFingerprint(fpA);
  const back = readFingerprint(bytes);
  assert.equal(back.label, 'A');
  assert.equal(back.size, 512);
  assert.equal(back.count, 8);
  const r = matchPhoto(back, shoot(camA, 80, { noise: 2.5 }));
  assert.equal(r.verdict, 'match');
  const bad = Uint8Array.from(bytes);
  bad[bad.length - 3] ^= 0x55;
  assert.throws(() => readFingerprint(bad), /checksum/);
  assert.throws(() => readFingerprint(new Uint8Array(20)), /Not a SensorPrint/);
});

test('false-alarm probability behaves', () => {
  assert.ok(falseAlarm(60) < 1e-13);
  assert.ok(falseAlarm(60, 1e6) < 1e-7);
  assert.equal(falseAlarm(-5), 1);
  assert.ok(falseAlarm(1) > 0.1);
});

test('PNG and PNM decoders', () => {
  const px = Uint8Array.from({ length: 35 * 7 }, (_, i) => (i * 37) % 256);
  const png = decodePngLuma(encodePngGray(35, 7, px));
  assert.deepEqual(Array.from(png.data), Array.from(px));
  const pgm = Buffer.concat([Buffer.from('P5\n# comment\n35 7\n255\n'), Buffer.from(px)]);
  assert.deepEqual(Array.from(decodePnm(pgm).data), Array.from(px));
});

test('CLI: enroll, match, compare, report, info', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-'));
  const cam = makeCamera(560, 520, 909, 0.008);
  const other = makeCamera(560, 520, 910, 0.008);
  const save = (name, img) => fs.writeFileSync(path.join(dir, name), encodePngGray(img.width, img.height, Uint8Array.from(img.data)));
  fs.mkdirSync(path.join(dir, 'enroll'));
  for (let s = 0; s < 6; s++) save(`enroll/p${s}.png`, shoot(cam, 500 + s));
  save('own.png', shoot(cam, 600));
  save('other.png', shoot(other, 601));
  const cli = path.join(here, '..', 'bin', 'sensorprint.js');
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], { cwd: dir, encoding: 'utf8' });

  let r = run('enroll', 'enroll', '-o', 'cam.spf', '--label', 'Studio');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'cam.spf')));
  r = run('match', 'cam.spf', 'own.png', 'other.png', '--json');
  const out = JSON.parse(r.stdout);
  assert.equal(out.label, 'Studio');
  assert.equal(out.results[0].verdict, 'match');
  assert.equal(out.results[1].verdict, 'no-match');
  r = run('report', 'cam.spf', 'own.png', '-o', 'r.html', '--case', 'X-1');
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, 'r.html'), 'utf8');
  assert.match(html, /MATCH/);
  assert.match(html, /X-1/);
  r = run('compare', 'cam.spf', 'cam.spf');
  assert.match(r.stdout, /SAME sensor/);
  r = run('info', 'cam.spf');
  assert.equal(JSON.parse(r.stdout).count, 6);
  assert.equal(loadPhoto(path.join(dir, 'own.png')).width, 560);
  fs.rmSync(dir, { recursive: true, force: true });
});
