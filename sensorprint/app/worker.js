// SensorPrint Web Worker: decoding + PRNU maths off the UI thread.
// Photos never leave the device — everything happens here.
import {
  FingerprintBuilder, matchPhoto, compareFingerprints, decodeJpegLuma, readJpegInfo, centerSquare, cropSizeFor,
  fromRGBA, writeFingerprint, readFingerprint, visualise,
} from '../src/index.js';

async function browserDecode(file) {
  // Fallback for PNG/WebP/HEIC/progressive JPEG: the browser's decoder, without EXIF rotation.
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    throw new Error('This browser cannot decode this format here — use the original JPEG');
  }
  const bmp = await createImageBitmap(file, { imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
  const img = fromRGBA(data, bmp.width, bmp.height, 4);
  bmp.close?.();
  return { ...img, exif: {}, fullWidth: img.width, fullHeight: img.height };
}

/** Decode only the analysis window of a photo when possible. */
async function load(file, size, maxSize) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const info = readJpegInfo(bytes);
    if (!info.progressive && info.width) {
      const s = size ?? cropSizeFor(info.width, info.height, maxSize);
      if (info.width >= s && info.height >= s) {
        return { size: s, img: decodeJpegLuma(bytes, { region: centerSquare(info.width, info.height, s) }) };
      }
    }
    const img = await browserDecode(file);
    img.exif = info.exif;
    return { size: size ?? cropSizeFor(img.width, img.height, maxSize), img };
  }
  const img = await browserDecode(file);
  return { size: size ?? cropSizeFor(img.width, img.height, maxSize), img };
}

const model = (exif) => [exif?.make, exif?.model].filter(Boolean).join(' ');

function preview(K, size, view = 256) {
  const n = Math.min(view, size);
  const full = visualise(K, size);
  const out = new Uint8ClampedArray(n * n * 4);
  const o = ((size - n) >> 1);
  for (let y = 0; y < n; y++) out.set(full.subarray(((y + o) * size + o) * 4, ((y + o) * size + o + n) * 4), y * n * 4);
  return { rgba: out, n };
}

async function enroll({ files, maxSize = 1024, label }, post) {
  let b = null;
  const models = new Map();
  let serial;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const t = performance.now();
    try {
      const { size, img } = await load(f, b?.size, maxSize);
      b ??= new FingerprintBuilder({ size });
      const d = b.add(img, { name: f.name });
      const m = model(img.exif);
      if (m) models.set(m, (models.get(m) ?? 0) + 1);
      serial ??= img.exif?.serialNumber;
      post({ type: 'progress', i, name: f.name, ok: true, ms: Math.round(performance.now() - t), w: img.fullWidth, h: img.fullHeight, model: m, usable: d.usable, brightness: d.brightness });
    } catch (e) {
      post({ type: 'progress', i, name: f.name, ok: false, error: e.message });
    }
  }
  if (!b?.count) throw new Error('None of the photos could be used');
  const top = [...models.entries()].sort((a, c) => c[1] - a[1])[0]?.[0] ?? '';
  const [make, ...rest] = top.split(' ');
  const fp = b.finish({ label: label || undefined, make: make || undefined, model: rest.join(' ') || undefined, serial });
  const bytes = writeFingerprint(fp);
  const header = readFingerprint(bytes);
  delete header.K;
  const pv = preview(fp.K, fp.size);
  return { type: 'done', spf: bytes.buffer, header, preview: pv.rgba.buffer, previewSize: pv.n, models: [...models.keys()] };
}

async function match({ spf, files, search, rotations }, post) {
  const fp = readFingerprint(new Uint8Array(spf));
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const t = performance.now();
    try {
      const { img } = rotations ? { img: await browserDecodeFull(f) } : await load(f, fp.size);
      const r = matchPhoto(fp, img, { search: search || undefined, rotations });
      post({ type: 'progress', i, name: f.name, ok: true, ms: Math.round(performance.now() - t), model: model(img.exif), ...r });
    } catch (e) {
      post({ type: 'progress', i, name: f.name, ok: false, error: e.message });
    }
  }
  return { type: 'done' };
}

async function browserDecodeFull(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && !readJpegInfo(bytes).progressive) return decodeJpegLuma(bytes);
  return browserDecode(file);
}

function info({ spf }) {
  const h = readFingerprint(new Uint8Array(spf));
  const pv = preview(h.K, h.size);
  delete h.K;
  return { type: 'done', header: h, preview: pv.rgba.buffer, previewSize: pv.n };
}

function compare({ a, b }) {
  return { type: 'done', ...compareFingerprints(readFingerprint(new Uint8Array(a)), readFingerprint(new Uint8Array(b))) };
}

self.onmessage = async ({ data }) => {
  const { id, cmd } = data;
  const post = (m) => self.postMessage({ id, ...m });
  try {
    const fn = { enroll, match, info, compare }[cmd];
    if (!fn) throw new Error(`Unknown command ${cmd}`);
    const res = await fn(data, post);
    const transfer = [res.spf, res.preview].filter(Boolean);
    self.postMessage({ id, ...res }, transfer);
  } catch (e) {
    post({ type: 'error', error: e.message });
  }
};
