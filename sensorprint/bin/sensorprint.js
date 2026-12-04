#!/usr/bin/env node
// SensorPrint CLI — identify the exact camera that took a photo.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  FingerprintBuilder,
  matchPhoto,
  compareFingerprints,
  loadPhoto,
  probePhoto,
  loadFingerprint,
  saveFingerprint,
  readFingerprint,
  centerSquare,
  cropSizeFor,
  visualise,
  encodePngGray,
  PCE_THRESHOLD,
  VERSION,
} from '../src/node.js';

const HELP = `SensorPrint ${VERSION} — camera sensor fingerprinting (PRNU)

Usage:
  sensorprint enroll <photos|dirs...> -o camera.spf [--label NAME] [--size N]
      Build the fingerprint of one camera from 10–50 of its original photos
      (bright, smooth scenes such as sky or walls work best).

  sensorprint match <camera.spf> <photos|dirs...> [--json] [--search] [--rotations]
      Check whether photos were taken by that camera.

  sensorprint compare <a.spf> <b.spf>
      Do two fingerprints belong to the same physical sensor?

  sensorprint report <camera.spf> <photos|dirs...> -o report.html [--case TEXT]
      Self-contained HTML evidence report (verdicts, PCE, SHA-256 of every file).

  sensorprint info <file.spf|photo>
      Show fingerprint header or photo dimensions / EXIF.

Options:
  --size N        analysis window in px (power of two, default: up to 1024)
  --search        look for the camera pattern at any offset (cropped photos)
  --rotations     also try 90/180/270° rotated photos
  --threshold T   PCE decision threshold (default ${PCE_THRESHOLD})
  --json          machine-readable output

Decision rule: PCE ≥ 60 → photo was taken by this camera (false-alarm rate < 10⁻⁶).`;

const IMG_EXT = new Set(['.jpg', '.jpeg', '.png', '.pgm', '.ppm']);

function parseArgs(argv) {
  const pos = [], flags = {};
  const valued = new Set(['o', 'out', 'label', 'size', 'threshold', 'case', 'max-size']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') || (a.startsWith('-') && a.length === 2)) {
      const k = a.replace(/^-+/, '');
      if (valued.has(k)) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

function expand(inputs) {
  const out = [];
  for (const p of inputs) {
    if (!fs.existsSync(p)) throw new Error(`Not found: ${p}`);
    if (fs.statSync(p).isDirectory()) {
      for (const f of fs.readdirSync(p).sort()) if (IMG_EXT.has(path.extname(f).toLowerCase())) out.push(path.join(p, f));
    } else out.push(p);
  }
  if (!out.length) throw new Error('No photos given');
  return out;
}

const fmtPce = (v) => (Math.abs(v) >= 10000 ? v.toExponential(2) : v.toFixed(1));
const fmtP = (p) => (p < 1e-300 ? '<1e-300' : p < 0.001 ? p.toExponential(1) : p.toFixed(3));
const VERDICT = { match: 'MATCH', inconclusive: 'weak', 'no-match': 'no match' };

/** Load only the centered analysis window of a photo when possible (fast path for JPEG). */
function loadWindow(file, size) {
  const info = probePhoto(file);
  if (info.format === 'jpeg' && size && info.width >= size && info.height >= size) {
    return loadPhoto(file, { region: centerSquare(info.width, info.height, size) });
  }
  return loadPhoto(file);
}

function enroll(files, flags) {
  const out = flags.o ?? flags.out;
  if (!out) throw new Error('Missing -o <camera.spf>');
  let size = flags.size ? Number(flags.size) : undefined;
  if (size && (size & (size - 1))) throw new Error('--size must be a power of two (256, 512, 1024, 2048)');
  const first = probePhoto(files[0]);
  size ??= cropSizeFor(first.width, first.height, Number(flags['max-size'] ?? 1024));
  const b = new FingerprintBuilder({ size });
  const models = new Map();
  let serial;
  console.error(`Enrolling ${files.length} photo(s), window ${size}×${size}px …`);
  for (const f of files) {
    const t = Date.now();
    try {
      const img = loadWindow(f, size);
      const d = b.add(img, { name: path.basename(f) });
      const m = [img.exif?.make, img.exif?.model].filter(Boolean).join(' ');
      if (m) models.set(m, (models.get(m) ?? 0) + 1);
      serial ??= img.exif?.serialNumber;
      const warn = d.usable < 0.7 ? '  ⚠ many clipped pixels' : d.brightness < 40 ? '  ⚠ dark photo' : '';
      console.error(`  ✔ ${path.basename(f)}  ${img.fullWidth}×${img.fullHeight}  ${Date.now() - t} ms${warn}`);
    } catch (e) {
      console.error(`  ✖ ${path.basename(f)}: ${e.message}`);
    }
  }
  if (!b.count) throw new Error('No usable photos');
  if (models.size > 1) console.error(`  ⚠ photos come from different camera models: ${[...models.keys()].join(', ')}`);
  const top = [...models.entries()].sort((a, c) => c[1] - a[1])[0]?.[0];
  const [make, ...rest] = (top ?? '').split(' ');
  const fp = b.finish({ label: flags.label, make: make || undefined, model: rest.join(' ') || undefined, serial });
  saveFingerprint(out, fp);
  const saved = readFingerprint(fs.readFileSync(out));
  console.error(`\nFingerprint ${saved.id} → ${out}  (${b.count} photos${b.count < 10 ? ' — add more photos for reliable results' : ''})`);
}

function runMatch(fpFile, files, flags) {
  const fp = loadFingerprint(fpFile);
  const thr = Number(flags.threshold ?? PCE_THRESHOLD);
  const results = [];
  for (const f of files) {
    const t = Date.now();
    try {
      const img = flags.rotations ? loadPhoto(f) : loadWindow(f, fp.size);
      const r = matchPhoto(fp, img, { search: flags.search ? true : undefined, rotations: Boolean(flags.rotations) });
      r.verdict = r.pce >= thr ? 'match' : r.verdict === 'match' ? 'inconclusive' : r.verdict;
      results.push({ file: f, ...r, model: [img.exif?.make, img.exif?.model].filter(Boolean).join(' ') || null, ms: Date.now() - t });
    } catch (e) {
      results.push({ file: f, error: e.message });
    }
  }
  return { fp, results };
}

function match(fpFile, files, flags) {
  const { fp, results } = runMatch(fpFile, files, flags);
  if (flags.json) {
    console.log(JSON.stringify({ fingerprint: fp.id, label: fp.label, results }, null, 2));
    return results.some((r) => r.verdict === 'match') ? 0 : 1;
  }
  console.log(`Fingerprint ${fp.id}${fp.label ? ` "${fp.label}"` : ''} · ${[fp.make, fp.model].filter(Boolean).join(' ') || 'unknown model'} · ${fp.count} photos · ${fp.size}px\n`);
  const w = Math.min(40, Math.max(...results.map((r) => path.basename(r.file).length)));
  console.log(`${'photo'.padEnd(w)}  ${'PCE'.padStart(9)}  ${'verdict'.padEnd(8)}  false-alarm`);
  for (const r of results) {
    const name = path.basename(r.file).slice(0, w).padEnd(w);
    if (r.error) { console.log(`${name}  ${'—'.padStart(9)}  error     ${r.error}`); continue; }
    const extra = [r.offset.dx || r.offset.dy ? `offset ${r.offset.dx},${r.offset.dy}` : '', r.rotation ? `rot ${r.rotation}°` : '', r.native ? '' : 'resized/cropped?'].filter(Boolean).join(' ');
    console.log(`${name}  ${fmtPce(r.pce).padStart(9)}  ${VERDICT[r.verdict].padEnd(8)}  ${fmtP(r.falseAlarm)}  ${extra}`);
  }
  return results.some((r) => r.verdict === 'match') ? 0 : 1;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function report(fpFile, files, flags) {
  const out = flags.o ?? flags.out;
  if (!out) throw new Error('Missing -o <report.html>');
  const { fp, results } = runMatch(fpFile, files, flags);
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const vis = visualise(fp.K, fp.size);
  const g = new Uint8Array(fp.size * fp.size);
  for (let i = 0; i < g.length; i++) g[i] = vis[i * 4];
  const view = Math.min(256, fp.size);
  const crop = new Uint8Array(view * view);
  for (let y = 0; y < view; y++) for (let x = 0; x < view; x++) crop[y * view + x] = g[y * fp.size + x];
  const png = encodePngGray(view, view, crop).toString('base64');
  const colour = { match: '#0a7d32', inconclusive: '#a46900', 'no-match': '#555' };
  const rows = results.map((r) => r.error
    ? `<tr><td>${esc(path.basename(r.file))}</td><td colspan="4">error: ${esc(r.error)}</td><td><code>${sha(r.file)}</code></td></tr>`
    : `<tr><td>${esc(path.basename(r.file))}<br><small>${esc(r.model ?? '')}</small></td><td style="text-align:right">${fmtPce(r.pce)}</td>
<td style="color:${colour[r.verdict]};font-weight:600">${VERDICT[r.verdict].toUpperCase()}</td><td>${fmtP(r.falseAlarm)}</td>
<td>${r.offset.dx},${r.offset.dy}${r.rotation ? ` / ${r.rotation}°` : ''}</td><td><code>${sha(r.file)}</code></td></tr>`).join('\n');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>SensorPrint report</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:1000px;margin:32px auto;padding:0 16px;color:#111}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:6px 8px;vertical-align:top;text-align:left}
code{font-size:11px;word-break:break-all}.meta td{border:0;padding:2px 12px 2px 0}h1{margin-bottom:0}</style></head><body>
<h1>SensorPrint camera identification report</h1><p>Generated ${new Date().toISOString()} by SensorPrint ${VERSION}${flags.case ? ` · Case: <b>${esc(flags.case)}</b>` : ''}</p>
<h2>Reference camera</h2><table class="meta">
<tr><td>Fingerprint ID</td><td><b>${esc(fp.id)}</b> (${esc(path.basename(fpFile))}, SHA-256 <code>${sha(fpFile)}</code>)</td></tr>
<tr><td>Label</td><td>${esc(fp.label ?? '—')}</td></tr><tr><td>Camera (EXIF)</td><td>${esc([fp.make, fp.model].filter(Boolean).join(' ') || '—')}${fp.serial ? ` · S/N ${esc(fp.serial)}` : ''}</td></tr>
<tr><td>Built from</td><td>${fp.count} photos · native ${fp.source?.width}×${fp.source?.height} · window ${fp.size}×${fp.size} px · ${esc(fp.created)}</td></tr></table>
<p><img alt="fingerprint" width="256" height="256" style="image-rendering:pixelated;border:1px solid #ccc" src="data:image/png;base64,${png}"><br><small>Sensor noise pattern (top-left ${view}×${view} px, contrast ±3σ)</small></p>
<h2>Questioned photos</h2><table><tr><th>Photo</th><th>PCE</th><th>Verdict</th><th>False-alarm prob.</th><th>Offset / rot.</th><th>SHA-256</th></tr>
${rows}</table>
<h2>Method</h2><p>Photo-response non-uniformity (PRNU) is a fixed, unique noise pattern of each image sensor caused by microscopic manufacturing differences between pixels.
The reference fingerprint is the maximum-likelihood estimate K = ΣWᵢIᵢ/ΣIᵢ² over noise residuals Wᵢ extracted with wavelet-domain (Daubechies-4, 4 levels) locally adaptive Wiener denoising,
with row/column zero-meaning per Bayer sub-lattice and Wiener filtering in the Fourier domain. A questioned photo is compared with the peak-to-correlation-energy ratio (PCE) of the
cross-correlation between its residual and I·K. The decision threshold is PCE ≥ ${Number(flags.threshold ?? PCE_THRESHOLD)}. Results are reliable only for photos that were not resized or heavily re-compressed.</p>
</body></html>`;
  fs.writeFileSync(out, html);
  console.error(`Report → ${out}  (${results.filter((r) => r.verdict === 'match').length}/${results.length} matched)`);
  return 0;
}

function info(file) {
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, 4).toString('latin1') === 'SPF1') {
    const { K, ...h } = readFingerprint(buf);
    console.log(JSON.stringify(h, null, 2));
    return;
  }
  const p = probePhoto(file);
  console.log(JSON.stringify(p, null, 2));
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, flags } = parseArgs(rest);
  switch (cmd) {
    case 'enroll': return enroll(expand(pos), flags), 0;
    case 'match': if (pos.length < 2) throw new Error('Usage: sensorprint match <camera.spf> <photos...>'); return match(pos[0], expand(pos.slice(1)), flags);
    case 'report': if (pos.length < 2) throw new Error('Usage: sensorprint report <camera.spf> <photos...> -o report.html'); return report(pos[0], expand(pos.slice(1)), flags);
    case 'compare': {
      if (pos.length !== 2) throw new Error('Usage: sensorprint compare <a.spf> <b.spf>');
      const r = compareFingerprints(loadFingerprint(pos[0]), loadFingerprint(pos[1]));
      if (flags.json) console.log(JSON.stringify(r));
      else console.log(`PCE ${fmtPce(r.pce)} · ${r.verdict === 'match' ? 'SAME sensor' : r.verdict === 'inconclusive' ? 'inconclusive' : 'different sensors'}`);
      return r.verdict === 'match' ? 0 : 1;
    }
    case 'info': if (!pos[0]) throw new Error('Usage: sensorprint info <file>'); return info(pos[0]), 0;
    case '--version': case '-v': console.log(VERSION); return 0;
    default: console.log(HELP); return cmd && cmd !== 'help' && cmd !== '--help' && cmd !== '-h' ? 2 : 0;
  }
}

main().then((code) => { process.exitCode = code ?? 0; }).catch((e) => { console.error(`error: ${e.message}`); process.exitCode = 2; });
