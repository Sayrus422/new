#!/usr/bin/env node
// Inspectra CLI — industrial-safety expertise calculations from the command line.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as I from '../src/index.js';

const HELP = `Inspectra ${I.VERSION} — инструменты экспертизы промышленной безопасности

Использование:
  inspectra wall      --readings <файл|"11,2;11,4;…"> --s0 14 --years 18 [--kind cylinder|sphere|ellipticalHead|cone|flatHead|pipe
                      --p 1.6 --D 1600 (--sigma 147 | --steel 09g2s --T 150 [--product sheet|pipe|forging] [--resource 2e5])
                      --phi 1 --H 400 --alpha 30 --K 0.45 --Dp 600 --holes 100 | --sR 9.2] [--c 0] [--object "Обечайка"]
                      [--method rd|stat] [--history "6:13.1;12:12.0"] [--plus-tol 0] [--c-design 2] [--K1 0.75 --K2 1]
                      ресурс по РД 03-421-01, п. 6.1 (профиль ru) или статистический (intl)
                      [--pipe-code gost32388|b31.3]   формула трубы (--kind pipe): ru — ГОСТ 32388-2013, intl — ASME B31.3
  inspectra nozzle    --p 1.6 --D 1600 --s 11.2 (--sigma 147 | --steel 20 --T 150) --d 250 --s1 8 --l1 200 [--l3 0] [--cs 0]
                      [--kind cylinder|cone|ellipticalHead|sphere --H 400 --x 0 --alpha 30] [--c 0] [--sigma1 …]
                      [--s2 10 --l2 100 [--sigma2 …]] [--rate 0.15 --rate1 0.1] [--Lk …]   укрепление отверстия, ГОСТ 34233.3
  inspectra sigma     [--steel 09g2s --T 150 [--thickness 40] [--product …] [--resource 1e5]]  [σ] по ГОСТ 34233.1
  inspectra pitting   --maxima <файл|список> --sample-area 0.01 --total-area 24 --wall 11.2 [--reject 8.8] [--years 18] [--power]
  inspectra vibration <запись.wav|.csv> [--fs 25600] [--unit g|ms2|mms] [--scale 1] [--channel 0] [--column 0]
                      [--rpm 1797] [--bearing 6205 | --n 9 --d 7.94 --pitch 39.04 --angle 0] [--group 1|2] [--flexible]
  inspectra fatigue   <история.csv> (--gost --Rm 410 [--T 20] [--steel carbon|lowalloy|austenitic] | --category 71 [--gamma 1.15]
                      | --C 2e12 --m 3 [--limit 40]) [--scale 1]   без флагов кривой — по профилю (ru: ГОСТ 34233.6)
                      [--block-hours 24] [--served 15] [--dlim 1] [--column 0]
  inspectra report    <раздел.json …> [--meta заключение.json] [--number …] [--object …] [--expert …] [--expert-id …]
                      [--organization …] [--license …] [--head …] [--customer …] [--opo …] [--term 8]
                      [--key expert.key] [--signer "Ф.И.О."] [-o report.html] [--docx [report.docx]]
                      поля --meta: number, date, city, title, organization, license, head, expert, expertId,
                      experts, customer, opo, object, objectInfo, purpose, basis, documents, works, term, appendices
  inspectra profile   [ru|intl|файл.json] [-o профиль.json]   показать или сохранить профиль норм
  inspectra activate  [ключ|файл] [--remove]    активировать лицензию Inspectra (без аргументов — показать статус);
                      ключ сохраняется в ~/.inspectra/license.key и подхватывается приложением (npm run app)
  inspectra keygen    [-o expert.key]            ключ электронной подписи эксперта (Ed25519)
  inspectra verify    <report.html|report.json> [--pub <ключ>]
  inspectra demo-wav  [-o demo.wav] [--defect outer|inner|ball|none]

Общие флаги: --json <файл> сохранить раздел для отчёта · --quiet
             --profile ru|intl|файл.json   профиль норм (по умолчанию ru — ГОСТ, ГОСТ Р, РД; см. inspectra profile)
             --license-key <ключ|файл>     лицензия Inspectra для этого запуска (или переменная INSPECTRA_LICENSE_KEY)
Без лицензии все расчёты работают, а заключения (report) печатаются с водяным знаком «ДЕМО».
`;

const LICENSE_FILE = path.join(os.homedir(), '.inspectra', 'license.key');
const readKeyArg = (v) => (fs.existsSync(String(v)) && fs.statSync(String(v)).isFile() ? fs.readFileSync(String(v), 'utf8') : String(v));
/** Product license: --license-key, then INSPECTRA_LICENSE_KEY, then ~/.inspectra/license.key. */
function licenseFrom(flags) {
  const v = flags['license-key'] && flags['license-key'] !== true ? readKeyArg(flags['license-key'])
    : process.env.INSPECTRA_LICENSE_KEY ? readKeyArg(process.env.INSPECTRA_LICENSE_KEY)
    : fs.existsSync(LICENSE_FILE) ? fs.readFileSync(LICENSE_FILE, 'utf8') : '';
  return I.checkLicense(v);
}

function profileFrom(flags) {
  const v = flags.profile ?? process.env.INSPECTRA_PROFILE;
  if (!v || v === true) return I.resolveProfile(I.DEFAULT_PROFILE);
  if (I.PROFILES[v]) return I.resolveProfile(v);
  if (!fs.existsSync(String(v))) throw new Error(`--profile: нет профиля или файла «${v}» (ru, intl или путь к .json)`);
  return I.importProfile(fs.readFileSync(String(v), 'utf8'));
}
const parseHistory = (v) => (v ? String(v).split(/[;\n]+/).map((x) => x.trim()).filter(Boolean).map((x) => {
  const [t, s] = x.split(/[:\s]+/).map((n) => Number(n.replace(',', '.')));
  if (!Number.isFinite(t) || !Number.isFinite(s)) throw new Error(`--history: «${x}» — ожидается «годы:толщина»`);
  return { years: t, thickness: s };
}) : []);
const optK = (flags, k, def) => (flags[k] === undefined || flags[k] === 'auto' ? def : numF(flags, k));

function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') { flags.o = argv[++i]; continue; }
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) flags[k] = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

const numF = (flags, k, def) => {
  if (flags[k] === undefined) return def;
  const v = Number(String(flags[k]).replace(',', '.'));
  if (!Number.isFinite(v)) throw new Error(`--${k}: ожидается число`);
  return v;
};
const listOrFile = (v) => (fs.existsSync(String(v)) ? fs.readFileSync(String(v), 'utf8') : String(v));

const C = process.stdout.isTTY ? { r: '\x1b[31m', g: '\x1b[32m', y: '\x1b[33m', b: '\x1b[1m', d: '\x1b[2m', x: '\x1b[0m' } : { r: '', g: '', y: '', b: '', d: '', x: '' };
const stColor = (s) => (s === 'fail' ? C.r : s === 'warn' ? C.y : C.g);

function printSection(s) {
  console.log(`\n${C.b}${s.title}${C.x}${s.object ? ` — ${s.object}` : ''}  ${stColor(s.status)}[${I.STATUS_TEXT[s.status]}]${C.x}`);
  for (const k of s.kpis) console.log(`  ${k.label.padEnd(42)} ${k.status ? stColor(k.status) : ''}${k.value} ${k.unit}${C.x}`);
  for (const f of s.findings) console.log(`  ${stColor(f.level)}•${C.x} ${f.text}`);
  console.log(`\n  ${s.verdict}\n`);
}

function finish(section, flags) {
  if (!flags.quiet) printSection(section);
  if (flags.json) {
    fs.writeFileSync(flags.json, JSON.stringify(section, null, 1));
    console.log(`${C.d}раздел сохранён → ${flags.json}${C.x}`);
  }
  process.exitCode = section.status === 'fail' ? 2 : 0;
}

function geometryFrom(flags, P) {
  if (flags.p === undefined) return null;
  const g = { kind: flags.kind ?? 'cylinder', p: numF(flags, 'p'), D: numF(flags, 'D'), sigma: numF(flags, 'sigma'), phi: numF(flags, 'phi', 1), H: numF(flags, 'H') };
  if (g.kind === 'pipe') g.code = flags['pipe-code'] ?? P?.wall?.pipe ?? 'b31.3';
  if (g.kind === 'cone') g.alpha = numF(flags, 'alpha', 0);
  if (g.kind === 'flatHead') Object.assign(g, { K: numF(flags, 'K', 0.53), Dp: numF(flags, 'Dp'), holes: numF(flags, 'holes', 0) });
  if (flags.steel) g.material = materialFrom(flags);
  return g;
}

function materialFrom(flags) {
  return { steel: String(flags.steel).toLowerCase(), T: numF(flags, 'T', 20), product: flags.product, resource: numF(flags, 'resource'), thickness: numF(flags, 'thickness'), yield20: numF(flags, 'yield20') };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, flags } = parseArgs(rest);
  const P = profileFrom(flags);
  const prof = { profile: P };
  switch (cmd) {
    case 'wall': {
      if (!flags.readings) throw new Error('--readings обязателен');
      const readings = I.parseNumbers(listOrFile(flags.readings));
      const input = { object: flags.object ?? '', readings, sInitial: numF(flags, 's0'), years: numF(flags, 'years'), geometry: geometryFrom(flags, P), sRequired: numF(flags, 'sR'), c: numF(flags, 'c', 0), confidence: numF(flags, 'confidence', 0.95), minRate: numF(flags, 'min-rate'),
        method: flags.method ?? P.wall.method, history: parseHistory(flags.history), plusTol: numF(flags, 'plus-tol', 0), cDesign: numF(flags, 'c-design', 2),
        K1: optK(flags, 'K1', P.wall.K1), K2: optK(flags, 'K2', P.wall.K2), lifeCap: P.wall.lifeCap ?? undefined, maxInterval: P.wall.maxInterval ?? 8 };
      const r = I.assessWall(input);
      return finish(I.wallSection(input, r, prof), flags);
    }
    case 'nozzle': {
      const shell = { kind: flags.kind ?? 'cylinder', D: numF(flags, 'D'), H: numF(flags, 'H'), x: numF(flags, 'x', 0), alpha: numF(flags, 'alpha', 0), s: numF(flags, 's'), c: numF(flags, 'c', 0), sigma: numF(flags, 'sigma'), phi: numF(flags, 'phi', 1) };
      let sigmaRef;
      if (flags.steel) {
        const m = materialFrom({ thickness: shell.s, ...flags });
        const r = I.allowableStress(m.steel, m.T, { ...m, thickness: m.thickness ?? shell.s });
        if (!Number.isFinite(shell.sigma)) shell.sigma = r.sigma;
        sigmaRef = `[σ] = ${r.sigma} МПа: ${r.steel}, ${r.T} °C — ${r.ref}`;
      }
      const nozzle = { d: numF(flags, 'd'), s1: numF(flags, 's1'), cs: numF(flags, 'cs', 0), cs1: numF(flags, 'cs1', 0), l1: numF(flags, 'l1'), l3: numF(flags, 'l3', 0), sigma1: numF(flags, 'sigma1') };
      const pad = flags.s2 !== undefined ? { s2: numF(flags, 's2'), l2: numF(flags, 'l2'), sigma2: numF(flags, 'sigma2') } : null;
      const input = { object: flags.object ?? '', p: numF(flags, 'p'), shell, nozzle, pad, Lk: numF(flags, 'Lk'), rate: numF(flags, 'rate'), rate1: numF(flags, 'rate1'), sigmaRef };
      return finish(I.nozzleSection(input, I.assessNozzle(input)), flags);
    }
    case 'sigma': {
      if (!flags.steel) {
        for (const g of I.steelGroups()) { console.log(`${g.group}:`); for (const [id, l] of g.items) console.log(`  ${id.padEnd(14)} ${l}`); }
        return;
      }
      const m = materialFrom(flags);
      const r = I.allowableStress(m.steel, m.T, m);
      if (flags.json) { console.log(JSON.stringify(r, null, 2)); return; }
      console.log(`[σ] = ${r.sigma} МПа · ${r.steel}${r.column ? ` (${r.column})` : ''} · t = ${r.T} °C · ${r.ref}`);
      for (const n of r.notes) console.log(`  · ${n}`);
      for (const w of r.warnings) console.log(`  ! ${w}`);
      return;
    }
    case 'pitting': {
      const maxima = I.parseNumbers(listOrFile(flags.maxima ?? ''));
      const input = { object: flags.object ?? '', maxima, sampleArea: numF(flags, 'sample-area'), totalArea: numF(flags, 'total-area'), wall: numF(flags, 'wall'), sReject: numF(flags, 'reject', 0), years: numF(flags, 'years'), method: flags.moments ? 'moments' : 'lsq', growth: flags.power ? 'power' : P.pitting?.growth ?? 'linear' };
      return finish(I.pittingSection(input, I.assessPitting(input), prof), flags);
    }
    case 'vibration': {
      const file = pos[0];
      if (!file) throw new Error('укажите файл записи (.wav или .csv)');
      let samples, fs_ = numF(flags, 'fs');
      const scale = numF(flags, 'scale', 1);
      if (/\.wav$/i.test(file)) {
        const w = I.decodeWav(fs.readFileSync(file));
        samples = Array.from(w.channels[numF(flags, 'channel', 0)] ?? w.channels[0], (v) => v * scale);
        fs_ = fs_ ?? w.fs;
      } else {
        samples = I.parseNumbers(fs.readFileSync(file, 'utf8'), numF(flags, 'column', 0)).map((v) => v * scale);
      }
      if (!fs_) throw new Error('--fs (частота дискретизации) обязательна для CSV');
      let bearing = null, bearingName = null;
      if (flags.bearing) {
        const key = Object.keys(I.BEARINGS).find((k) => k.startsWith(String(flags.bearing)));
        if (!key) throw new Error(`Нет геометрии подшипника ${flags.bearing}; задайте --n --d --pitch`);
        bearing = I.BEARINGS[key]; bearingName = key;
      } else if (flags.n) bearing = { n: numF(flags, 'n'), d: numF(flags, 'd'), D: numF(flags, 'pitch'), angle: numF(flags, 'angle', 0) };
      const input = { object: flags.object ?? '', fs: fs_, unit: flags.unit ?? 'g', rpm: numF(flags, 'rpm'), bearing, bearingName, group: numF(flags, 'group', 2), foundation: flags.flexible ? 'flexible' : 'rigid' };
      const r = I.analyzeVibration(samples, input);
      return finish(I.vibrationSection(input, r, prof), flags);
    }
    case 'fatigue': {
      const file = pos[0];
      if (!file) throw new Error('укажите файл истории напряжений');
      const series = I.parseNumbers(fs.readFileSync(file, 'utf8'), numF(flags, 'column', 0));
      const useGost = flags.gost || flags.Rm !== undefined || (!flags.C && flags.category === undefined && P.fatigue?.curve === 'gost34233');
      const curve = flags.C ? { type: 'basquin', C: numF(flags, 'C'), m: numF(flags, 'm', 3), limit: numF(flags, 'limit', 0) }
        : useGost ? { type: 'gost34233', steel: flags.steel ?? 'carbon', Rm: numF(flags, 'Rm', 410), T: numF(flags, 'T', 20) }
        : { type: 'ec3', category: numF(flags, 'category', 71), gammaMf: numF(flags, 'gamma', 1) };
      const input = { object: flags.object ?? '', curve, scale: numF(flags, 'scale', 1), blockHours: numF(flags, 'block-hours', 24), servedYears: numF(flags, 'served', 0), damageLimit: numF(flags, 'dlim', 1) };
      const r = I.fatigueLife(series, input);
      return finish(I.fatigueSection(input, r, input.scale !== 1 ? series.map((v) => v * input.scale) : series, prof), flags);
    }
    case 'report': {
      if (!pos.length) throw new Error('укажите файлы разделов (*.json, см. --json у команд)');
      const sections = pos.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
      const meta = flags.meta ? JSON.parse(fs.readFileSync(flags.meta, 'utf8')) : {};
      for (const [k] of I.META_FIELDS) {
        const flag = k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
        if (flags[flag] !== undefined && flags[flag] !== true) meta[k] = String(flags[flag]).replace(/\\n/g, '\n');
      }
      const doc = I.buildReport(meta, sections, flags.conclusion, prof);
      const privateKey = flags.key ? fs.readFileSync(flags.key, 'utf8').trim().split(/\s+/)[0] : undefined;
      const sealed = await I.sealDocument(doc, { privateKey, signer: flags.signer ?? meta.expert });
      const lic = licenseFrom(flags);
      const demo = !lic.valid;
      const out = flags.o ?? 'inspectra-report.html';
      fs.writeFileSync(out, I.renderReportHtml(sealed, { demo }));
      console.log(`${C.g}✔${C.x} ${out} · печать ${C.b}${sealed.seal.code}${C.x}${sealed.seal.sig ? ` · ЭП ${sealed.seal.sig.fingerprint}` : ''}`);
      if (flags.docx) {
        const docxOut = flags.docx === true ? out.replace(/\.html?$/i, '') + '.docx' : flags.docx;
        fs.writeFileSync(docxOut, await I.buildDocx(sealed, { demo }));
        console.log(`${C.g}✔${C.x} ${docxOut} · Word (графики — SVG, Word 2016+/365)`);
      }
      if (demo) console.log(`${C.y}!${C.x} без лицензии — водяной знак «ДЕМО» (${lic.message}). Активация: inspectra activate <ключ>`);
      console.log(`  ${sealed.verdict.status === 'fail' ? C.r : ''}${sealed.verdict.text}${C.x}${sealed.verdict.term != null ? `\n  срок дальнейшей безопасной эксплуатации: ${sealed.verdict.term} лет${sealed.verdict.until ? ` (до ${I.ruDate(sealed.verdict.until)})` : ''}` : ''}`);
      return;
    }
    case 'keygen': {
      const k = await I.generateExpertKey();
      const out = flags.o ?? 'expert.key';
      fs.writeFileSync(out, `${k.privateKey}\n`, { mode: 0o600 });
      console.log(`${C.g}✔${C.x} закрытый ключ → ${out} (храните в секрете)\n  открытый ключ: ${C.b}${k.publicKey}${C.x}\n  отпечаток:     ${await I.keyFingerprint(k.publicKey)}`);
      return;
    }
    case 'verify': {
      const file = pos[0];
      if (!file) throw new Error('укажите файл отчёта');
      const r = await I.verifyDocument(I.extractSealed(fs.readFileSync(file, 'utf8')), { publicKey: flags.pub });
      if (r.reason === 'no-seal') { console.log(`${C.r}✖ в файле нет печати Inspectra${C.x}`); process.exitCode = 1; return; }
      console.log(r.intact ? `${C.g}✔ Документ не изменён${C.x} · печать ${r.code} · ${r.at}` : `${C.r}✖ ДОКУМЕНТ ИЗМЕНЁН после опечатывания${C.x} (печать ${r.code})`);
      if (r.signed) console.log(r.signatureValid ? `${C.g}✔ ЭП эксперта подтверждает печать${C.x}${r.signer ? ` · ${r.signer}` : ''} · отпечаток ${r.fingerprint}` : `${C.r}✖ ЭП эксперта недействительна${C.x}`);
      if (r.keyMatches === false) console.log(`${C.r}✖ Ключ подписи не совпадает с ожидаемым${C.x}`);
      process.exitCode = r.ok ? 0 : 1;
      return;
    }
    case 'demo-wav': {
      const d = I.demoSignal({ defect: flags.defect ?? 'outer' });
      const out = flags.o ?? 'demo.wav';
      fs.writeFileSync(out, I.encodeWav(d.samples, d.fs, 4));
      console.log(`${C.g}✔${C.x} ${out}: ${d.fs} Гц, 4 с, полная шкала = 4 g (используйте --scale 4), ${d.rpm} об/мин, подшипник 6205, дефект: ${d.defect}`);
      return;
    }
    case 'profile': {
      const src = pos[0] ? (I.PROFILES[pos[0]] ? I.resolveProfile(pos[0]) : I.importProfile(fs.readFileSync(pos[0], 'utf8'))) : P;
      if (flags.o) { fs.writeFileSync(flags.o, JSON.stringify(I.exportProfile(src), null, 2) + '\n'); console.log(`${C.g}✔${C.x} профиль сохранён → ${flags.o}`); return; }
      console.log(`${C.b}${src.label}${C.x}  ${C.d}отпечаток ${I.profileDigest(src)}${C.x}`);
      for (const [a, b] of I.profileSummary(src)) console.log(`  ${a}: ${b}`);
      console.log(`\n${C.d}JSON для профиля организации (inspectra profile ru -o org.json, правка, затем --profile org.json):${C.x}`);
      console.log(JSON.stringify(I.exportProfile(src), null, 2));
      return;
    }
    case 'activate': case 'license': {
      if (flags.remove) {
        if (fs.existsSync(LICENSE_FILE)) fs.unlinkSync(LICENSE_FILE);
        console.log(`${C.g}✔${C.x} лицензионный ключ удалён (${LICENSE_FILE})`); return;
      }
      if (pos.length) {
        const r = I.checkLicense(readKeyArg(pos.join(' ')));
        if (!r.valid) throw new Error(r.message);
        fs.mkdirSync(path.dirname(LICENSE_FILE), { recursive: true });
        fs.writeFileSync(LICENSE_FILE, r.license.key + '\n', { mode: 0o600 });
        console.log(`${C.g}✔${C.x} лицензия активирована → ${LICENSE_FILE}`);
        for (const [a, b] of I.licenseSummary(r)) console.log(`  ${a}: ${b}`);
        return;
      }
      const r = licenseFrom(flags);
      if (!r.valid) { console.log(`${C.r}нет действующей лицензии:${C.x} ${r.message}\n  inspectra activate <ключ или файл с ключом>`); process.exitCode = 2; return; }
      console.log(`${C.g}✔${C.x} лицензия действительна`);
      for (const [a, b] of I.licenseSummary(r)) console.log(`  ${a}: ${b}`);
      return;
    }
    case undefined: case 'help': case '--help': case '-h':
      console.log(HELP); return;
    case '--version': case '-v':
      console.log(I.VERSION); return;
    default:
      throw new Error(`неизвестная команда "${cmd}". inspectra --help`);
  }
}

main().catch((e) => {
  console.error(`${C.r}Ошибка:${C.x} ${e.message}`);
  process.exitCode = 1;
});
