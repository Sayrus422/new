// Node.js helpers: load photos (JPEG, PNG, PGM/PPM) and fingerprint files from disk.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeJpegLuma, readJpegInfo } from './jpeg.js';
import { gray } from './image.js';
import { readFingerprint, writeFingerprint } from './format.js';

export * from './index.js';

/** Decode a non-interlaced PNG (8/16-bit grey, grey+alpha, RGB, RGBA, palette) to luminance. */
export function decodePngLuma(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (sig.some((v, i) => buf[i] !== v)) throw new Error('Not a PNG file');
  let p = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0, palette = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('latin1', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12];
    } else if (kind === 'PLTE') palette = data;
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  if (interlace) throw new Error('Interlaced PNG is not supported');
  if (depth < 8 && type !== 3) throw new Error(`${depth}-bit PNG is not supported`);
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!ch) throw new Error('Unsupported PNG colour type');
  const bps = depth === 16 ? 2 : 1;
  const bpp = Math.max(1, ch * bps);
  const stride = type === 3 ? Math.ceil((w * depth) / 8) : w * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0;
      const b = y ? px[o - stride + x] : 0;
      const c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      let v = src[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[o + x] = v;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * stride;
      if (type === 3) {
        const idx = depth === 8 ? px[o + x] : (px[o + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        out[y * w + x] = 0.299 * palette[idx * 3] + 0.587 * palette[idx * 3 + 1] + 0.114 * palette[idx * 3 + 2];
        continue;
      }
      const s = (i) => (bps === 2 ? (px[o + (x * ch + i) * 2] * 256 + px[o + (x * ch + i) * 2 + 1]) / 257 : px[o + x * ch + i]);
      out[y * w + x] = ch >= 3 ? 0.299 * s(0) + 0.587 * s(1) + 0.114 * s(2) : s(0);
    }
  }
  return gray(w, h, out);
}

/** Decode binary PGM (P5) or PPM (P6). */
export function decodePnm(buf) {
  const head = buf.toString('latin1', 0, Math.min(buf.length, 200)).replace(/#[^\n]*\n/g, ' ');
  const m = /^(P[56])\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(head);
  if (!m) throw new Error('Unsupported PNM file (only binary P5/P6)');
  const [, kind, ws, hs, maxs] = m;
  const w = +ws, h = +hs, max = +maxs;
  // Locate the data start in the original buffer (comments removed above can shift offsets).
  let p = 0, fields = 0;
  while (fields < 4) {
    while (/\s/.test(String.fromCharCode(buf[p]))) p++;
    if (buf[p] === 35) { while (buf[p] !== 10) p++; continue; }
    while (!/\s/.test(String.fromCharCode(buf[p]))) p++;
    fields++;
  }
  p++;
  const ch = kind === 'P6' ? 3 : 1, bps = max > 255 ? 2 : 1;
  const k = 255 / max;
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const s = (c) => (bps === 2 ? buf.readUInt16BE(p + (i * ch + c) * 2) : buf[p + i * ch + c]) * k;
    out[i] = ch === 3 ? 0.299 * s(0) + 0.587 * s(1) + 0.114 * s(2) : s(0);
  }
  return gray(w, h, out);
}

/**
 * Load a photo as a luminance image.
 * @param {string} file
 * @param {object} [opts] { region } — for JPEG, decode only this rectangle (faster)
 * @returns {{width,height,data,exif,fullWidth,fullHeight,format}}
 */
export function loadPhoto(file, opts = {}) {
  const buf = fs.readFileSync(file);
  if (buf[0] === 0xff && buf[1] === 0xd8) return { format: 'jpeg', ...decodeJpegLuma(buf, opts) };
  let img;
  let format;
  if (buf[0] === 0x89 && buf[1] === 0x50) { img = decodePngLuma(buf); format = 'png'; }
  else if (buf[0] === 0x50 && (buf[1] === 0x35 || buf[1] === 0x36)) { img = decodePnm(buf); format = 'pnm'; }
  else throw new Error(`${file}: unsupported format (use camera JPEG, PNG or PGM/PPM)`);
  return { ...img, exif: {}, fullWidth: img.width, fullHeight: img.height, format };
}

/** Width/height/EXIF without decoding pixels (JPEG); falls back to a full load. */
export function probePhoto(file) {
  const buf = fs.readFileSync(file);
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    const i = readJpegInfo(buf);
    return { width: i.width, height: i.height, exif: i.exif, progressive: i.progressive, format: 'jpeg' };
  }
  const img = loadPhoto(file);
  return { width: img.width, height: img.height, exif: {}, format: img.format };
}

export const loadFingerprint = (file) => readFingerprint(fs.readFileSync(file));
export const saveFingerprint = (file, fp) => fs.writeFileSync(file, writeFingerprint(fp));


const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Encode an 8-bit greyscale image as PNG (used for report visualisations). */
export function encodePngGray(width, height, pixels) {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = pixels[y * width + x];
  }
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'latin1');
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
