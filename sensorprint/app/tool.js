// SensorPrint browser tool (UI). Usage:
//   import { mountTool } from './tool.js';
//   mountTool(document.getElementById('tool'), { maxPhotos: Infinity, maxSize: 1024 });

const CSS = `
.sp{--bg:#0f1218;--card:#161b24;--line:#263041;--fg:#e8edf5;--mut:#93a0b4;--acc:#5ee1a1;--warn:#ffb547;--bad:#8a94a6;
  color:var(--fg);font:15px/1.5 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;display:grid;gap:20px}
.sp *{box-sizing:border-box}
.sp-step{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px}
.sp-step h3{margin:0 0 4px;font-size:18px}.sp-step>p{margin:0 0 14px;color:var(--mut);font-size:14px}
.sp-step.off{opacity:.45;pointer-events:none}
.sp-drop{border:1.5px dashed #3a4760;border-radius:12px;padding:26px 16px;text-align:center;cursor:pointer;transition:.15s;color:var(--mut)}
.sp-drop:hover,.sp-drop.over{border-color:var(--acc);background:rgba(94,225,161,.06);color:var(--fg)}
.sp-drop b{color:var(--fg)}
.sp-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px}
.sp input[type=text]{background:#0d1117;border:1px solid var(--line);color:var(--fg);border-radius:8px;padding:8px 10px;min-width:220px;font:inherit}
.sp button,.sp .sp-btn{background:var(--acc);color:#04130b;border:0;border-radius:9px;padding:9px 14px;font-family:inherit;font-weight:600;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}
.sp button.ghost,.sp .sp-btn.ghost{background:transparent;color:var(--fg);border:1px solid var(--line)}
.sp button:disabled{opacity:.5;cursor:default}
.sp label.chk{color:var(--mut);font-size:13px;display:flex;gap:7px;align-items:center;text-transform:none;letter-spacing:0;margin:0;cursor:pointer}
.sp input[type=checkbox]{width:auto;margin:0;accent-color:var(--acc)}
.sp-row input[type=text]{flex:1;width:auto}
.sp-log{margin-top:12px;font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--mut);max-height:180px;overflow:auto}
.sp-log .ok{color:var(--acc)}.sp-log .err{color:#ff7b7b}
.sp-fp{display:flex;gap:18px;align-items:flex-start;margin-top:14px;flex-wrap:wrap}
.sp-fp canvas{width:160px;height:160px;border-radius:10px;border:1px solid var(--line);image-rendering:pixelated;background:#000}
.sp-fp dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:3px 14px;font-size:14px}.sp-fp dt{color:var(--mut)}.sp-fp dd{margin:0}
.sp-res{display:grid;gap:10px;margin-top:14px}
.sp-card{display:grid;grid-template-columns:1fr auto;gap:4px 14px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:#11161e}
.sp-card .n{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sp-card .m{color:var(--mut);font-size:12.5px}
.sp-badge{font-family:inherit;font-weight:700;font-size:12px;line-height:1;padding:6px 9px;border-radius:999px;align-self:start;letter-spacing:.03em}
.sp-badge.match{background:rgba(94,225,161,.16);color:var(--acc)}.sp-badge.inconclusive{background:rgba(255,181,71,.15);color:var(--warn)}
.sp-badge.no-match{background:rgba(138,148,166,.15);color:var(--bad)}.sp-badge.err{background:rgba(255,123,123,.15);color:#ff7b7b}
.sp-bar{grid-column:1/-1;height:6px;border-radius:6px;background:#222b3a;overflow:hidden;position:relative}
.sp-bar i{position:absolute;inset:0 auto 0 0;border-radius:6px}
.sp-bar s{position:absolute;top:-2px;bottom:-2px;width:2px;background:#fff7;text-decoration:none}
.sp-note{font-size:13px;color:var(--warn);margin-top:10px}
`;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}

function dropzone(text, { accept, multiple = true, onFiles }) {
  const input = el('input', { type: 'file', accept, multiple, hidden: true, onchange: () => { onFiles([...input.files]); input.value = ''; } });
  const body = el('div');
  body.innerHTML = text;
  const z = el('div', { class: 'sp-drop', role: 'button', tabindex: 0 }, input, body);
  z.addEventListener('click', () => input.click());
  z.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && input.click());
  z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('over'); });
  z.addEventListener('dragleave', () => z.classList.remove('over'));
  z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('over'); onFiles([...e.dataTransfer.files]); });
  return z;
}

const fmtPce = (v) => (Math.abs(v) >= 10000 ? Math.round(v).toLocaleString('en') : v.toFixed(1));
const fmtP = (p) => (p < 1e-300 ? '< 10⁻³⁰⁰' : p < 0.001 ? p.toExponential(1) : p.toFixed(3));
const VERDICT = { match: 'SAME CAMERA', inconclusive: 'INCONCLUSIVE', 'no-match': 'NOT THIS CAMERA' };

export function mountTool(root, opts = {}) {
  const { maxPhotos = Infinity, maxSize = 1024, limitNote = '' } = opts;
  if (!document.getElementById('sp-css')) document.head.append(el('style', { id: 'sp-css' }, CSS));
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let seq = 0;
  const pending = new Map();
  worker.onmessage = ({ data }) => {
    const p = pending.get(data.id);
    if (!p) return;
    if (data.type === 'progress') p.onProgress?.(data);
    else { pending.delete(data.id); data.type === 'error' ? p.reject(new Error(data.error)) : p.resolve(data); }
  };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'Worker failed')); pending.clear(); };
  const call = (msg, onProgress) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, ...msg });
  });

  let spf = null, header = null, busy = false;

  // ---- Step 1 --------------------------------------------------------------
  const label = el('input', { type: 'text', placeholder: 'Camera name (optional), e.g. "My Sony A7 IV"' });
  const log = el('div', { class: 'sp-log' });
  const note1 = el('div', { class: 'sp-note', hidden: true });
  const fpBox = el('div', { class: 'sp-fp', hidden: true });
  const canvas = el('canvas', { width: 256, height: 256, title: 'Your sensor noise pattern (contrast-enhanced)' });
  const dl = el('dl');
  const saveBtn = el('button', { class: 'ghost', onclick: () => download() }, 'Download fingerprint (.spf)');
  fpBox.append(canvas, el('div', {}, dl, el('div', { class: 'sp-row' }, saveBtn)));

  const spfInput = el('input', { type: 'file', accept: '.spf', hidden: true, onchange: async () => { const f = spfInput.files[0]; spfInput.value = ''; if (f) await loadSpf(f); } });

  const drop1 = dropzone('<b>Drop 10–30 original photos</b> from one camera<br><small>Straight from the camera or phone, not resized. Bright, smooth scenes (sky, walls) work best.</small>', {
    accept: 'image/jpeg,image/png,image/*',
    onFiles: (files) => enroll(files),
  });

  const step1 = el('section', { class: 'sp-step' },
    el('h3', {}, '1 · Fingerprint a camera'),
    el('p', {}, 'SensorPrint extracts the invisible noise pattern that every image sensor stamps into every photo.'),
    drop1,
    el('div', { class: 'sp-row' }, label, el('button', { class: 'ghost', onclick: () => spfInput.click() }, 'or open a saved .spf'), spfInput),
    note1, log, fpBox);

  // ---- Step 2 --------------------------------------------------------------
  const search = el('input', { type: 'checkbox' });
  const rot = el('input', { type: 'checkbox' });
  const res = el('div', { class: 'sp-res' });
  const drop2 = dropzone('<b>Drop photos to check</b><br><small>Was each one taken by this exact camera?</small>', {
    accept: 'image/jpeg,image/png,image/*',
    onFiles: (files) => check(files),
  });
  const step2 = el('section', { class: 'sp-step off' },
    el('h3', {}, '2 · Check photos'),
    el('p', {}, 'PCE ≥ 60 means the photo was taken by the fingerprinted camera (false-alarm rate below one in a million).'),
    drop2,
    el('div', { class: 'sp-row' },
      el('label', { class: 'chk' }, search, 'Photo may be cropped'),
      el('label', { class: 'chk' }, rot, 'Photo may be rotated')),
    res);

  root.classList.add('sp');
  root.append(step1, step2);

  function line(cls, text) {
    log.append(el('div', { class: cls }, text));
    log.scrollTop = log.scrollHeight;
  }

  function showFingerprint(h, preview, n) {
    header = h;
    canvas.width = canvas.height = n;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(preview), n, n), 0, 0);
    dl.replaceChildren(
      el('dt', {}, 'Fingerprint'), el('dd', {}, el('b', {}, h.id), h.label ? ` · ${h.label}` : ''),
      el('dt', {}, 'Camera'), el('dd', {}, [h.make, h.model].filter(Boolean).join(' ') || 'unknown (no EXIF)', h.serial ? ` · S/N ${h.serial}` : ''),
      el('dt', {}, 'Photos'), el('dd', {}, String(h.count), h.count < 10 ? ' — add more for reliable results' : ''),
      el('dt', {}, 'Sensor'), el('dd', {}, `${h.source?.width}×${h.source?.height} · window ${h.size}px`),
    );
    fpBox.hidden = false;
    step2.classList.remove('off');
  }

  async function enroll(files) {
    if (busy || !files.length) return;
    files = files.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png)$/i.test(f.name));
    note1.hidden = true;
    if (files.length > maxPhotos) {
      note1.textContent = `${limitNote || 'Limit reached.'} Using the first ${maxPhotos} of ${files.length} photos.`;
      note1.hidden = false;
      files = files.slice(0, maxPhotos);
    }
    busy = true;
    log.replaceChildren();
    line('', `Analysing ${files.length} photo(s) on this device…`);
    try {
      const r = await call({ cmd: 'enroll', files, maxSize, label: label.value.trim() }, (p) => {
        if (p.ok) line('ok', `✔ ${p.name}  ${p.w}×${p.h}  ${p.ms} ms${p.usable < 0.7 ? '  ⚠ clipped highlights' : ''}`);
        else line('err', `✖ ${p.name}: ${p.error}`);
      });
      spf = r.spf;
      if (r.models.length > 1) line('err', `⚠ Photos come from different camera models: ${r.models.join(', ')}`);
      line('ok', `Fingerprint ${r.header.id} ready.`);
      showFingerprint(r.header, r.preview, r.previewSize);
      res.replaceChildren();
    } catch (e) {
      line('err', `✖ ${e.message}`);
    } finally {
      busy = false;
    }
  }

  async function loadSpf(file) {
    try {
      const buf = await file.arrayBuffer();
      const r = await call({ cmd: 'info', spf: buf.slice(0) });
      if (r.header.size > maxSize) throw new Error(`${limitNote || 'This fingerprint is too large here.'} (window ${r.header.size}px > ${maxSize}px)`);
      spf = buf;
      log.replaceChildren();
      line('ok', `Loaded ${file.name}`);
      showFingerprint(r.header, r.preview, r.previewSize);
    } catch (e) {
      line('err', `✖ ${e.message}`);
    }
  }

  function download() {
    if (!spf) return;
    const name = `${(header?.label || [header?.make, header?.model].filter(Boolean).join('-') || 'camera').replace(/[^\w.-]+/g, '_')}-${header?.id}.spf`;
    const a = el('a', { href: URL.createObjectURL(new Blob([spf], { type: 'application/octet-stream' })), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  async function check(files) {
    if (busy || !spf || !files.length) return;
    files = files.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png)$/i.test(f.name));
    if (files.length > maxPhotos) files = files.slice(0, maxPhotos);
    busy = true;
    const cards = files.map((f) => el('div', { class: 'sp-card' }, el('div', { class: 'n' }, f.name), el('span', { class: 'sp-badge no-match' }, '…'), el('div', { class: 'm' }, 'queued')));
    res.prepend(...cards);
    try {
      await call({ cmd: 'match', spf: spf.slice(0), files, search: search.checked, rotations: rot.checked }, (p) => {
        const c = cards[p.i];
        if (!p.ok) {
          c.replaceChildren(el('div', { class: 'n' }, p.name), el('span', { class: 'sp-badge err' }, 'ERROR'), el('div', { class: 'm' }, p.error));
          return;
        }
        const pct = Math.max(2, Math.min(100, (Math.log10(Math.max(1, p.pce)) / 4) * 100));
        const colour = p.verdict === 'match' ? 'var(--acc)' : p.verdict === 'inconclusive' ? 'var(--warn)' : 'var(--bad)';
        const extra = [
          p.model,
          p.offset && (p.offset.dx || p.offset.dy) ? `offset ${p.offset.dx}, ${p.offset.dy}px` : '',
          p.rotation ? `rotated ${p.rotation}°` : '',
          p.native ? '' : 'different size than camera (cropped/resized?)',
          `${p.ms} ms`,
        ].filter(Boolean).join(' · ');
        c.replaceChildren(
          el('div', { class: 'n' }, p.name),
          el('span', { class: `sp-badge ${p.verdict}` }, VERDICT[p.verdict]),
          el('div', { class: 'm' }, `PCE ${fmtPce(p.pce)} · false-alarm ${fmtP(p.falseAlarm)}${extra ? ' · ' + extra : ''}`),
          el('div', { class: 'sp-bar', title: 'PCE on a log scale; mark = threshold 60' },
            el('i', { style: `width:${pct}%;background:${colour}` }), el('s', { style: `left:${(Math.log10(60) / 4) * 100}%` })),
        );
      });
    } catch (e) {
      res.prepend(el('div', { class: 'sp-note' }, e.message));
    } finally {
      busy = false;
    }
  }

  return { destroy: () => worker.terminate() };
}
