import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../src/index.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≉ ${b} (±${tol})`);

test('ГОСТ 34233.2: cylinder, sphere, elliptical head — thickness ↔ allowable pressure are inverse', () => {
  const g = { kind: 'cylinder', p: 1.6, D: 1600, sigma: 147, phi: 1 };
  close(I.requiredThickness(g), (1.6 * 1600) / (2 * 147 - 1.6), 1e-12);
  for (const kind of ['cylinder', 'sphere', 'ellipticalHead', 'pipe']) {
    const gg = { ...g, kind, phi: 0.9 };
    const s = I.requiredThickness(gg);
    close(I.allowablePressure(gg, s), gg.p, 1e-9, kind);
  }
  // standard 2:1 head equals R = D
  close(I.requiredThickness({ ...g, kind: 'ellipticalHead' }), (1.6 * 1600) / (2 * 147 - 0.8), 1e-12);
  assert.throws(() => I.requiredThickness({ ...g, p: 400 }));
  assert.ok(I.applicability({ ...g }, 200).length > 0, 'thick wall flagged');
});

test('Student-t quantiles match tables', () => {
  close(I.tQuantile(0.95, 10), 1.8125, 1e-3);
  close(I.tQuantile(0.975, 5), 2.5706, 1e-3);
  close(I.tQuantile(0.99, 30), 2.4573, 1e-3);
  close(I.normQuantile(0.975), 1.95996, 1e-4);
});

test('residual life: linear corrosion model and statistical lower bound', () => {
  const r = I.assessWall({ readings: [12, 12, 12, 12, 12], sInitial: 14, years: 10, sRequired: 9 });
  close(r.rate, 0.2, 1e-12);
  close(r.life, 15, 1e-9);
  close(r.nextInspection, 7.5, 1e-9);
  assert.equal(r.status, 'ok');
  const bad = I.assessWall({ readings: [8.5, 8.7, 8.6], sInitial: 12, years: 20, sRequired: 9 });
  assert.equal(bad.status, 'fail');
  assert.equal(bad.life, 0);
  const st = I.thicknessStats([11, 11.2, 11.4, 11.6, 11.8]);
  assert.ok(st.lowerBound < st.min, 'prediction bound is below the measured minimum for a wide scatter');
  const parsed = I.parseTable('# header\n11,2;11,4\n11,0\t10,9\n');
  assert.deepEqual(parsed, [[11.2, 11.4], [11, 10.9]]);
});

test('Gumbel pitting extrapolation', () => {
  const maxima = [0.62, 0.85, 0.74, 1.02, 0.55, 0.81, 0.93, 0.7, 0.78, 1.08];
  const r = I.assessPitting({ maxima, sampleArea: 0.01, totalArea: 6, wall: 11.1, sReject: 8.76, years: 18 });
  close(r.T, 600, 1e-9);
  assert.ok(r.predicted > Math.max(...maxima), 'extrapolated depth exceeds the sample maximum');
  close(r.depthForReturn(r.T), r.lambda + r.alpha * -Math.log(-Math.log(1 - 1 / 600)), 1e-12);
  assert.ok(r.r2 > 0.9);
  assert.ok(r.pExceed > 0 && r.pExceed < 1);
  close(r.exceedance(r.p99, r.T), 0.01, 1e-9);
});

test('rainflow — ASTM E1049 worked example', () => {
  const c = I.rainflow([-2, 1, -3, 5, -1, 3, -4, 4, -2]);
  const byRange = {};
  for (const x of c) byRange[x.range] = (byRange[x.range] ?? 0) + x.count;
  assert.deepEqual(byRange, { 3: 0.5, 4: 1.5, 6: 0.5, 8: 1, 9: 0.5 });
});

test('EN 1993-1-9 S-N curve knee points and Miner damage', () => {
  const sn = I.snCurve({ type: 'ec3', category: 80 });
  close(sn.cycles(80), 2e6, 1e-3);
  close(sn.cycles(0.737 * 80), 5e6, 5e3);
  assert.equal(sn.cycles(0.549 * 0.737 * 80 - 0.01), Infinity);
  const series = Array.from({ length: 201 }, (_, i) => (i % 2 ? 100 : 0)); // 100 cycles of 100 MPa
  const r = I.fatigueLife(series, { curve: { type: 'ec3', category: 80 }, blockHours: 1 });
  close(r.totalCycles, 100, 1e-9);
  close(r.damagePerBlock, 100 / (2e6 * (80 / 100) ** 3), 1e-12);
});

test('bearing frequencies (SKF 6205, 1797 rpm — CWRU reference values)', () => {
  const f = I.bearingFrequencies({ rpm: 1797, ...I.BEARINGS['6205-2RS (SKF)'] });
  close(f.BPFO, 107.36, 0.05);
  close(f.BPFI, 162.19, 0.05);
  close(f.BSF, 70.58, 0.05);
  close(f.FTF, 11.93, 0.02);
});

test('vibration: ISO velocity of a pure sine is exact, defects are found, healthy bearing is clean', () => {
  const fs = 8192, n = fs * 4, f0 = 50, vrms = 4; // mm/s RMS
  const a = new Float64Array(n);
  const A = ((vrms * Math.SQRT2) / 1000) * 2 * Math.PI * f0; // m/s² peak
  for (let i = 0; i < n; i++) a[i] = A * Math.sin((2 * Math.PI * f0 * i) / fs);
  const r = I.analyzeVibration(a, { fs, unit: 'ms2' });
  close(r.vrms, vrms, 0.04);
  assert.equal(r.iso.zone, 'C');
  for (const [defect, key] of [['outer', 'BPFO'], ['inner', 'BPFI'], ['ball', 'BSF']]) {
    const d = I.demoSignal({ defect, seconds: 3 });
    const v = I.analyzeVibration(d.samples, { fs: d.fs, rpm: d.rpm, bearing: d.bearing });
    assert.equal(v.bearing[key].level, 'fail', `${defect} detected`);
  }
  for (let seed = 1; seed <= 6; seed++) {
    const d = I.demoSignal({ defect: 'none', seed, seconds: 3 });
    const v = I.analyzeVibration(d.samples, { fs: d.fs, rpm: d.rpm, bearing: d.bearing });
    for (const [k, b] of Object.entries(v.bearing)) assert.equal(b.level, 'ok', `no false alarm on ${k} (seed ${seed})`);
  }
});

test('WAV encode/decode round trip', () => {
  const x = Float64Array.from({ length: 1000 }, (_, i) => Math.sin(i / 10) * 0.8);
  const w = I.decodeWav(I.encodeWav(x, 12000));
  assert.equal(w.fs, 12000);
  assert.equal(w.channels[0].length, 1000);
  close(w.channels[0][123], x[123], 1e-4);
});

test('report seal: intact, tamper-evident, signed', async () => {
  const wall = I.assessWall({ readings: [11.6, 11.4, 11.2, 11.5, 11.3], sInitial: 14, years: 18, geometry: { kind: 'cylinder', p: 1.6, D: 1600, sigma: 147 } });
  const doc = I.buildReport({ object: 'Сосуд', expert: 'Иванов' }, [I.wallSection({ object: 'Обечайка', sInitial: 14, years: 18, geometry: { kind: 'cylinder', p: 1.6, D: 1600, sigma: 147 } }, wall)]);
  const key = await I.generateExpertKey();
  const sealed = await I.sealDocument(doc, { privateKey: key.privateKey, signer: 'Иванов' });
  assert.match(sealed.seal.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const ok = await I.verifyDocument(I.extractSealed(I.renderReportHtml(sealed)), { publicKey: key.publicKey });
  assert.equal(ok.ok, true);
  assert.equal(ok.signatureValid, true);
  assert.equal(ok.keyMatches, true);
  const tampered = structuredClone(sealed);
  tampered.sections[0].kpis[3].value = '99,9';
  const bad = await I.verifyDocument(tampered);
  assert.equal(bad.intact, false);
  assert.equal(bad.ok, false);
  const other = await I.generateExpertKey();
  assert.equal((await I.verifyDocument(sealed, { publicKey: other.publicKey })).ok, false);
  const forged = structuredClone(sealed);
  forged.seal.sig.value = forged.seal.sig.value.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
  assert.equal((await I.verifyDocument(forged)).signatureValid, false);
});

test('charts produce valid SVG', () => {
  const svg = I.lineChart({ series: [{ x: [0, 1, 2], y: [1, 3, 2] }], hlines: [{ y: 2, label: 'a<b' }] });
  assert.match(svg, /^<svg[\s\S]*<\/svg>$/);
  assert.ok(svg.includes('a&lt;b'));
  assert.match(I.barChart({ bars: [{ label: '1', value: 2 }] }), /<rect/);
  assert.match(I.heatmap({ grid: [[1, 2], [3, NaN]], lo: 0, hi: 3 }), /<svg/);
});

test('pure-JS SHA-256 and Ed25519 match FIPS / RFC 8032 vectors', async () => {
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const { createHash } = await import('node:crypto');
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(64), 'Экспертиза'.repeat(50)]) {
    assert.equal(hex(I.sha256(new TextEncoder().encode(s))), createHash('sha256').update(s).digest('hex'));
  }
  const seed = Uint8Array.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'.match(/../g), (h) => parseInt(h, 16));
  assert.equal(hex(I.ed25519.getPublicKey(seed)), 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  const sig = I.ed25519.sign(new Uint8Array(0), seed);
  assert.equal(hex(sig), 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
  assert.equal(I.ed25519.verify(sig, new Uint8Array(0), I.ed25519.getPublicKey(seed)), true);
  assert.equal(I.ed25519.verify(sig, new Uint8Array([1]), I.ed25519.getPublicKey(seed)), false);
});

// ---------------------------------------------------------------- conclusion per ФНП № 420
const GEOM = { kind: 'cylinder', p: 1.6, D: 1600, sigma: 147 };
const wallSec = (readings = [11.6, 11.4, 11.2, 11.5, 11.3], object = 'Обечайка') => {
  const input = { object, readings, sInitial: 14, years: 18, geometry: GEOM };
  return I.wallSection(input, I.assessWall(input));
};

test('report outline follows п. 34 ФНП № 420 (sections 1–10)', () => {
  const doc = I.buildReport({ object: 'Сосуд В-1', organization: 'ООО «Э»', license: 'ДЭ-00-1', head: 'Директор Петров', expert: 'Иванов И. И.', expertId: 'АЭ.21.00001.001', customer: 'АО «З»', documents: 'Паспорт\nРЭ' }, [wallSec()]);
  assert.equal(doc.format, 'inspectra-report/2');
  const h1 = I.reportOutline(doc).filter((b) => b.type === 'h1').map((b) => b.text);
  assert.equal(h1.length, 10);
  h1.forEach((t, i) => assert.ok(t.startsWith(`${i + 1}. `), t));
  assert.match(h1.join('|'), /Вводная[\s\S]*объекта экспертизы[\s\S]*заказчик[\s\S]*Цель[\s\S]*документ[\s\S]*характеристика[\s\S]*мероприятиях[\s\S]*Результаты[\s\S]*Выводы[\s\S]*Приложения/i);
  const html = I.renderReportHtml(doc);
  for (const s of ['АЭ.21.00001.001', 'ДЭ-00-1', 'АО «З»', 'Паспорт', '116-ФЗ', 'УТВЕРЖДАЮ']) assert.ok(html.includes(s), s);
});

test('conclusion: term = floor(min residual life), п. 35 wording by status', () => {
  const s = wallSec();
  assert.equal(typeof s.life, 'number');
  const ok = I.assessConclusion([s], { date: '2026-12-04', object: 'Сосуд' });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.term, Math.floor(s.life));
  assert.equal(ok.until, `${2026 + ok.term}-12-04`);
  assert.match(ok.verdict, /соответствует требованиям промышленной безопасности и может быть применён/);
  assert.match(ok.termText, /срок дальнейшей безопасной эксплуатации/);
  assert.equal(I.assessConclusion([s], { date: '2026-12-04', term: '4' }).term, 4);
  const warn = I.assessConclusion([{ ...s, status: 'warn' }], {});
  assert.match(warn.verdict, /не в полной мере соответствует[\s\S]*при условии выполнения мероприятий/);
  const fail = I.assessConclusion([s, { ...s, status: 'fail', title: 'Вибродиагностика', life: null }], {});
  assert.match(fail.verdict, /не соответствует[\s\S]*Вибродиагностика[\s\S]*не допускается/);
  assert.equal(fail.term, null);
});

test('DOCX export: valid zip, CRC, Word parts, charts, seal', async () => {
  const doc = I.buildReport({ object: 'Сосуд <В-1> & Ко', number: '42-ТУ-1', date: '2026-12-04' }, [wallSec()]);
  const sealed = await I.sealDocument(doc);
  const bytes = await I.buildDocx(sealed, { rasterize: async () => new Uint8Array([137, 80, 78, 71]) });
  assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const files = I.unzip(bytes); // throws on CRC mismatch
  for (const f of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml']) assert.ok(files[f], f);
  const xml = new TextDecoder().decode(files['word/document.xml']);
  assert.ok(xml.includes('Сосуд &lt;В-1&gt; &amp; Ко'));
  assert.ok(xml.includes(sealed.seal.code));
  assert.ok(xml.includes('9. Выводы'));
  assert.ok(Object.keys(files).some((f) => /^word\/media\/chart\d+\.svg$/.test(f)));
  assert.deepEqual([...files['word/media/chart1.png']], [137, 80, 78, 71]);
  assert.equal(I.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('legacy inspectra-report/1 documents still render and verify', async () => {
  const doc = I.buildReport({ object: 'Сосуд' }, [wallSec()]);
  const legacy = { ...doc, format: 'inspectra-report/1', verdict: undefined };
  const sealed = await I.sealDocument(legacy);
  const html = I.renderReportHtml(sealed);
  assert.ok(html.includes('Сосуд'));
  assert.equal((await I.verifyDocument(I.extractSealed(html))).ok, true);
  assert.ok((await I.buildDocx(sealed)).length > 1000);
});

test('ГОСТ 34233.1 [σ]: table values, interpolation ↓0,5, thickness/product columns, creep resource', () => {
  const S = (id, T, o) => I.allowableStress(id, T, o).sigma;
  assert.equal(S('20', 20), 147);
  assert.equal(S('20', 10), 147, 'below 20 °C → 20 °C value');
  assert.equal(S('09g2s', 200, { thickness: 20 }), 165);
  assert.equal(S('09g2s', 200, { thickness: 40 }), 148);
  assert.equal(S('09g2s', 200), 148, 'unknown thickness → conservative column');
  assert.equal(S('09g2s', 120, { thickness: 20 }), 174.5, '177 − 6·20/50 = 174,6 → 174,5');
  assert.equal(S('09g2s', 20, { product: 'pipe', thickness: 10 }), 183, 'pipes use the > 32 mm column');
  assert.equal(S('20', 400, { resource: 1e5 }), 92);
  assert.equal(S('20', 400, { resource: 2e5 }), 74);
  assert.equal(S('20', 400), 74, 'default resource 2·10⁵ h');
  assert.equal(S('st3', 425, { thickness: 10, resource: 1e5 }), 71);
  assert.throws(() => S('st3', 430), /425/);
  assert.equal(S('12x18h10t', 20, { product: 'forging' }), 152.7, '184 × 0,83');
  assert.equal(S('20', 300, { yield20: 200 }), Math.floor(119 * 200 / 220 * 10) / 10);
  assert.equal(S('15xm', 20), 155);
  assert.equal(S('08x18h10t', 100), 156);
  const hot = I.allowableStress('20', 400);
  assert.ok(hot.warnings.some((w) => /380/.test(w)), 'creep warning for carbon steel above 380 °C');
  assert.equal(I.allowableStress('12x18h10t', 500).warnings.length, 0, 'austenitic below 525 °C');
  assert.ok(I.steelGroups().flatMap((g) => g.items).length >= 16);
  // wall assessment picks [σ] from the table and reports the reference
  const r = I.assessWall({ readings: [11, 11.2, 11.1, 11.3, 11.15], sInitial: 14, years: 18, geometry: { kind: 'cylinder', p: 1.6, D: 1600, phi: 1, material: { steel: '09g2s', T: 150 } } });
  assert.equal(r.geometry.sigma, 171);
  const sec = I.wallSection({ readings: [], geometry: r.geometry }, r);
  assert.ok(sec.refs.some((x) => /34233\.1/.test(x)) && sec.table.some(([k]) => k === 'Материал'));
});

test('ГОСТ 34233.2: cone (8.3.1) and flat head (7.2) — inverse relations and hand values', () => {
  const g = { kind: 'cylinder', p: 1.6, D: 1600, sigma: 147, phi: 1 };
  close(I.requiredThickness({ ...g, kind: 'cone', alpha: 0 }), I.requiredThickness(g), 1e-9, 'α = 0 → cylinder');
  const cone = { ...g, kind: 'cone', alpha: 30 };
  const sc = I.requiredThickness(cone);
  close(I.allowablePressure(cone, sc), 1.6, 1e-6, 'cone inverse');
  const a1 = 0.7 * Math.sqrt((1600 * sc) / Math.cos(Math.PI / 6));
  close(I.coneDk(cone, sc), 1600 - 1.4 * a1 * 0.5, 1e-9, 'Dк = D − 1,4 a₁ sin α');
  close(sc, (1.6 * I.coneDk(cone, sc)) / (2 * 147 - 1.6) / Math.cos(Math.PI / 6), 1e-6, 'fixed point');
  assert.ok(I.applicability({ ...cone, alpha: 75 }, 10).some((w) => /70°/.test(w)));
  const flat = { kind: 'flatHead', p: 1, D: 600, sigma: 147, phi: 1, K: 0.45 };
  close(I.requiredThickness(flat), 0.45 * 600 * Math.sqrt(1 / 147), 1e-9, 'K·Dp·√(p/φ[σ])');
  close(I.flatHeadK0(0, 600), 1, 0);
  close(I.flatHeadK0(120, 600), Math.sqrt((1 - 0.2 ** 3) / (1 - 0.2)), 1e-12, 'K₀ (74)');
  const holed = { ...flat, holes: 120 };
  close(I.allowablePressure(holed, I.requiredThickness(holed)), 1, 1e-9);
  const thick = { kind: 'flatHead', p: 20, D: 300, sigma: 147, phi: 1, K: 0.53 };
  const st = I.requiredThickness(thick);
  assert.ok(st / 300 > 0.11);
  close(I.allowablePressure(thick, st), 20, 1e-6, 'Kp branch inverse');
  assert.ok(I.flatHeadKp(st, 300) < 1, 'thick head: [p] reduced');
  close(I.flatHeadKp(0.1101 * 300, 300), 1, 2e-3, 'Kp continuous at 0,11');
});

test('ГОСТ 34233.3: single nozzle — d₀, area balance, [p] with opening, pad and corrosion life', () => {
  const base = { p: 1.6, shell: { kind: 'cylinder', D: 1600, s: 11.2, c: 0, sigma: 147 }, nozzle: { d: 250, s1: 8, cs: 0, l1: 200, l3: 0 } };
  const r = I.assessNozzle(base);
  const sp = (1.6 * 1600) / (2 * 147 - 1.6), L0 = Math.sqrt(1600 * 11.2);
  close(r.sp, sp, 1e-12);
  close(r.d0p, 0.4 * L0, 1e-9, '(24)');
  close(r.d0, 2 * (11.2 / sp - 0.8) * L0, 1e-9, '(26)');
  close(r.l1p, 1.25 * Math.sqrt(250 * 8), 1e-9, '(17)');
  close(r.Areq, 0.5 * (250 - 0.4 * L0) * sp, 1e-9, '(34)');
  assert.equal(r.noReinforcement, false);
  assert.equal(r.ok, false, 'Ду250 without pad fails');
  assert.ok(r.A2need > 0);
  // area method and V-method agree on the verdict
  assert.equal(r.areaOk, r.pAllowed >= 1.6);
  const withPad = I.assessNozzle({ ...base, pad: { s2: 10, l2: 100 } });
  assert.ok(withPad.ok && withPad.pAllowed > r.pAllowed && withPad.A2 === 1000);
  const small = I.assessNozzle({ ...base, nozzle: { ...base.nozzle, d: 80 } });
  assert.ok(small.noReinforcement && small.ok);
  // head: K1 = 2, central nozzle Dp = D²/(2H)
  const head = I.assessNozzle({ ...base, shell: { ...base.shell, kind: 'ellipticalHead', H: 400 } });
  close(head.Dp, 3200, 1e-9);
  close(head.sp, (1.6 * 3200) / (4 * 147 - 1.6), 1e-9, '(15)');
  // corrosion life: monotone, and the joint fails right after it
  const lifeIn = { ...base, pad: { s2: 10, l2: 100 }, rate: 0.15, rate1: 0.1 };
  const L = I.assessNozzle(lifeIn).life;
  assert.ok(L > 1 && L < 100);
  const at = (t) => I.assessNozzle({ ...lifeIn, rate: undefined, rate1: undefined, shell: { ...lifeIn.shell, s: 11.2 - 0.15 * t }, nozzle: { ...lifeIn.nozzle, s1: 8 - 0.1 * t } }).ok;
  assert.ok(at(L - 0.01) && !at(L + 0.05));
  const sec = I.nozzleSection(lifeIn, I.assessNozzle(lifeIn));
  assert.equal(sec.module, 'nozzle');
  assert.equal(sec.charts.length, 2);
  assert.ok(sec.charts.every((c) => c.svg.startsWith('<svg')));
  assert.equal(typeof sec.life, 'number');
});

test('РД 03-421-01, п. 6.1: ф. (6.2)–(6.4), K₁/K₂ auto, 10-year cap', () => {
  const readings = [11.6, 11.5, 10.98, 11.4, 11.3, 11.45];
  const base = { readings, sInitial: 14, years: 18, geometry: { kind: 'cylinder', p: 1.6, D: 1600, sigma: 147, phi: 1 }, method: 'rd', lifeCap: 10 };
  // (6.2): a = (s₀ + C₀ − s_ф) / t₁, s_ф = measured minimum, no K₁K₂
  const a = I.assessWall(base);
  close(a.rate, (14 - 10.98) / 18, 1e-12);
  assert.equal(a.equation, '6.2'); assert.equal(a.K1, 1);
  close(a.lifeCalc, (10.98 - a.sReject) / a.rate, 1e-9);
  assert.equal(a.life, 10);
  // (6.3): two surveys, rate 0.1775 > 0.1 and loss 3.02 > 2 → lower K₁ = 0.5, K₂ = 0.75
  const b = I.assessWall({ ...base, history: [{ years: 10, thickness: 12.4 }] });
  close(b.rawRate, (12.4 - 10.98) / 8, 1e-12);
  assert.deepEqual([b.K1, b.K2], [0.5, 0.75]);
  close(b.rate, b.rawRate / 0.375, 1e-12);
  // (6.4): three surveys — least squares slope
  const c = I.assessWall({ ...base, history: [{ years: 6, thickness: 13.1 }, { years: 12, thickness: 12.0 }] });
  assert.equal(c.equation, '6.4');
  const t = [6, 12, 18], s = [13.1, 12.0, 10.98];
  const S1 = s.reduce((x, y) => x + y), S2 = s.reduce((x, v, i) => x + v * t[i], 0), X1 = 36, X2 = 504;
  close(c.rawRate, (S1 * X1 - 3 * S2) / (3 * X2 - X1 * X1), 1e-12);
  // slow corrosion within allowance → upper K₁ = 0.75, K₂ = 1; explicit K overrides auto
  const d = I.assessWall({ ...base, sInitial: 12, history: [{ years: 10, thickness: 11.3 }] });
  assert.deepEqual([d.K1, d.K2], [0.75, 1]);
  const e = I.assessWall({ ...base, history: [{ years: 10, thickness: 12.4 }], K1: 0.7, K2: 0.9 });
  assert.deepEqual([e.K1, e.K2, e.kAuto], [0.7, 0.9, false]);
  // statistical method also honours a cap; no cap → unchanged
  const st = I.assessWall({ ...base, method: 'stat', lifeCap: undefined });
  assert.equal(st.method, 'stat'); assert.equal(st.life, st.lifeCalc);
});

test('profiles: references, org overrides, digest, report seal covers the profile', async () => {
  const ru = I.resolveProfile('ru'), intl = I.resolveProfile('intl');
  assert.equal(I.resolveProfile().id, 'ru');
  assert.match(ru.refs.vibration, /ГОСТ Р ИСО 20816-3-2023/);
  assert.match(intl.refs.rainflow, /ASTM E1049/);
  const org = I.importProfile({ format: 'inspectra-profile/1', base: 'ru', label: 'ООО «Тест»', wall: { K1: 0.6, lifeCap: 8 } });
  assert.equal(org.custom, true); assert.equal(org.wall.K1, 0.6); assert.equal(org.wall.K2, 'auto'); assert.equal(org.wall.lifeCap, 8);
  assert.deepEqual(I.importProfile(I.exportProfile(org)).wall, org.wall);
  assert.notEqual(I.profileDigest(org), I.profileDigest(ru));
  assert.equal(I.profileDigest('ru'), I.profileDigest(I.resolveProfile('ru')));
  assert.throws(() => I.importProfile({ base: 'xx' }), /базовый профиль/);
  assert.throws(() => I.importProfile({ wall: { K1: 3 } }), /K1/);

  const input = { object: 'Обечайка', readings: [11.6, 11.5, 10.98, 11.4, 11.3, 11.45], sInitial: 14, years: 18, geometry: { kind: 'cylinder', p: 1.6, D: 1600, sigma: 147, phi: 1 }, method: 'rd', lifeCap: 10 };
  const sec = I.wallSection(input, I.assessWall(input), { profile: 'ru' });
  assert.ok(sec.refs.some((r) => /РД 03-421-01/.test(r)));
  assert.match(sec.verdict, /принимается равным 10 годам/);
  const doc = I.buildReport({ object: 'Сосуд', date: '2026-12-04' }, [sec], undefined, { profile: org });
  assert.equal(doc.profile.label, 'ООО «Тест»'); assert.equal(doc.profile.digest, I.profileDigest(org));
  assert.equal(doc.verdict.term, 8); // org cap 8 < computed 10
  const outline = I.reportOutline(doc);
  assert.ok(JSON.stringify(outline).includes('ООО «Тест»'));
  const sealed = await I.sealDocument(doc);
  assert.equal((await I.verifyDocument(sealed)).ok, true);
  sealed.profile.wall.lifeCap = 20;
  assert.equal((await I.verifyDocument(sealed)).ok, false);
});

test('pitting: power growth h = C·t^(1/3) gives a longer life than linear', () => {
  const base = { maxima: [0.62, 0.85, 0.74, 1.02, 0.55, 0.81, 0.93, 0.7, 0.78, 1.08], sampleArea: 0.01, totalArea: 6, wall: 11.1, sReject: 8.76, years: 18 };
  const lin = I.assessPitting(base), pow = I.assessPitting({ ...base, growth: 'power' });
  close(pow.life, 18 * ((lin.allowed / lin.predicted) ** 3 - 1), 1e-9);
  assert.ok(pow.life > lin.life);
});

test('ГОСТ 32388-2013: pipe ф. (7.1) / (7.2) by outer diameter, profile-driven', () => {
  const g = { kind: 'pipe', code: 'gost32388', p: 4, D: 219, sigma: 140, phi: 1 };
  close(I.requiredThickness(g), (4 * 219) / (2 * 140 + 4), 1e-12);
  close(I.allowablePressure(g, 6), (2 * 140 * 6) / (219 - 6), 1e-12);
  close(I.allowablePressure(g, I.requiredThickness(g)), 4, 1e-9, 'inverse');
  // B31.3 stays available and differs (Y = 0.4)
  close(I.requiredThickness({ ...g, code: 'b31.3' }), (4 * 219) / (2 * (140 + 4 * 0.4)), 1e-12);
  assert.ok(I.applicability(g, 60).some((w) => /0,25/.test(w)), 's/D > 0,25 flagged');
  assert.equal(I.PROFILES.ru.wall.pipe, 'gost32388');
  assert.equal(I.PROFILES.intl.wall.pipe, 'b31.3');
  const input = { object: 'Труба', readings: [7.6, 7.8, 7.7, 7.9], sInitial: 8, years: 10, geometry: g, method: 'stat' };
  const r = I.assessWall(input);
  const sec = I.wallSection(input, r, { profile: 'ru' });
  assert.ok(sec.refs[0].startsWith('ГОСТ 32388-2013'), sec.refs[0]);
  assert.ok(sec.table.some(([k, v]) => k === 'Тип / методика' && /32388/.test(v)));
  assert.throws(() => I.importProfile({ base: 'ru', wall: { pipe: 'din' } }), /wall\.pipe/);
});

test('ГОСТ 34233.6-2017: allowable cycles ф. (13), threshold B/nσ, Miner sum ф. (3)', () => {
  const sn = I.snCurve({ type: 'gost34233', steel: 'carbon', Rm: 375, T: 380 });
  const Ct = (2300 - 380) / 2300, B = 150;
  // σa = 200 MPa → Δσ = 400
  close(sn.cycles(400), (1 / 10) * ((0.6e5 * Ct) / (200 - B / 2)) ** 2, 1e-6);
  assert.equal(sn.cycles(2 * 75), Infinity, 'σa ≤ B/nσ is unlimited');
  // a point of the inverse ф. (12): [σa] = A·Ct/√(nN·N) + B/nσ
  const sa = (0.6e5 * Ct) / Math.sqrt(10 * 1e4) + 75;
  close(sn.cycles(2 * sa), 1e4, 1e-6);
  const low = I.snCurve({ type: 'gost34233', steel: 'lowalloy', Rm: 425 });
  close(low.cycles(2 * 185), 0.1 * ((0.45e5 * (2280 / 2300)) / (185 - 85)) ** 2, 1e-6);
  const series = Array.from({ length: 201 }, (_, i) => (i % 2 ? 400 : 0)); // 100 cycles, Δσ = 400
  const r = I.fatigueLife(series, { curve: { type: 'gost34233', Rm: 375, T: 380 }, blockHours: 24 });
  close(r.damagePerBlock, 100 / sn.cycles(400), 1e-12);
  assert.ok(r.gost && r.curve.includes('ф. (13)'));
  const sec = I.fatigueSection({ object: 'Штуцер', blockHours: 24 }, r, series, { profile: 'ru' });
  assert.ok(sec.refs.some((x) => x.startsWith('ГОСТ 34233.6-2017')));
  assert.equal(I.PROFILES.ru.fatigue.curve, 'gost34233');
  assert.throws(() => I.importProfile({ base: 'ru', fatigue: { curve: 'asme' } }), /fatigue\.curve/);
  const exp = I.exportProfile('ru');
  assert.equal(exp.fatigue.curve, 'gost34233');
  assert.equal(exp.wall.pipe, 'gost32388');
});
