// Zero-dependency baseline JPEG decoder that returns only the luminance (Y)
// plane — exactly what PRNU analysis needs, without colour conversion losses —
// plus the EXIF fields that matter for camera forensics.
//
// Supports baseline / extended sequential Huffman JPEG (SOF0, SOF1), 8-bit,
// any chroma subsampling, restart intervals, interleaved and non-interleaved
// scans. Progressive (SOF2) and arithmetic-coded files raise a clear error.
// Pixels are returned in sensor orientation (EXIF rotation is NOT applied).

import { gray } from './image.js';

const ZIGZAG = Uint8Array.from([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
  28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
  54, 47, 55, 62, 63,
]);

// IDCT basis: COS[x*8+u] = C(u)/2 · cos((2x+1)uπ/16)
const COS = new Float64Array(64);
for (let x = 0; x < 8; x++) {
  for (let u = 0; u < 8; u++) COS[x * 8 + u] = (u === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
}

export class JpegError extends Error {}

function buildHuffman(counts, symbols) {
  const maxcode = new Int32Array(18).fill(-1);
  const mincode = new Int32Array(17);
  const valptr = new Int32Array(17);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k;
    mincode[l] = code;
    code += counts[l - 1];
    k += counts[l - 1];
    if (counts[l - 1]) maxcode[l] = code - 1;
    code <<= 1;
  }
  // Fast lookup for codes up to 9 bits: entry = (length << 8) | symbol, 0 = slow path.
  const LOOK = 9;
  const fast = new Uint16Array(1 << LOOK);
  code = 0; k = 0;
  for (let l = 1; l <= 16; l++) {
    for (let i = 0; i < counts[l - 1]; i++, k++, code++) {
      if (l <= LOOK) {
        const shift = LOOK - l;
        for (let j = 0; j < 1 << shift; j++) fast[(code << shift) | j] = (l << 8) | symbols[k];
      }
    }
    code <<= 1;
  }
  return { maxcode, mincode, valptr, symbols, fast, LOOK };
}

/** Parse EXIF (TIFF) data from an APP1 segment. */
function parseExif(d, start, end) {
  const out = {};
  if (end - start < 14 || String.fromCharCode(d[start], d[start + 1], d[start + 2], d[start + 3]) !== 'Exif') return out;
  const t = start + 6;
  const le = d[t] === 0x49;
  const u16 = (o) => (le ? d[o] | (d[o + 1] << 8) : (d[o] << 8) | d[o + 1]);
  const u32 = (o) => (le ? (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16)) + d[o + 3] * 2 ** 24 : d[o] * 2 ** 24 + ((d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]));
  const str = (o, n) => {
    let s = '';
    for (let i = 0; i < n && o + i < end; i++) { const c = d[o + i]; if (!c) break; s += String.fromCharCode(c); }
    return s.trim();
  };
  const TAGS = { 0x010f: 'make', 0x0110: 'model', 0x0112: 'orientation', 0x0132: 'dateTime', 0x0131: 'software', 0x9003: 'dateTimeOriginal', 0xa431: 'serialNumber', 0xa434: 'lensModel', 0xa002: 'exifWidth', 0xa003: 'exifHeight' };
  const readIfd = (off, depth) => {
    const p = t + off;
    if (depth > 2 || p + 2 > end) return;
    const n = u16(p);
    for (let i = 0; i < n; i++) {
      const e = p + 2 + i * 12;
      if (e + 12 > end) return;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      if (tag === 0x8769) { readIfd(u32(e + 8), depth + 1); continue; }
      const name = TAGS[tag];
      if (!name) continue;
      if (type === 2) out[name] = str(count <= 4 ? e + 8 : t + u32(e + 8), count);
      else if (type === 3) out[name] = u16(e + 8);
      else if (type === 4) out[name] = u32(e + 8);
    }
  };
  if (u16(t + 2) === 42) readIfd(u32(t + 4), 0);
  return out;
}

/**
 * Read markers only (dimensions, EXIF, progressive flag) without decoding pixels.
 * @param {Uint8Array} d
 */
export function readJpegInfo(d) {
  if (d[0] !== 0xff || d[1] !== 0xd8) throw new JpegError('Not a JPEG file');
  const info = { exif: {} };
  let p = 2;
  while (p < d.length) {
    if (d[p] !== 0xff) { p++; continue; }
    const m = d[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; }
    if (m === 0xd9 || m === 0xda) break;
    const len = (d[p + 2] << 8) | d[p + 3];
    const s = p + 4, e = p + 2 + len;
    if (m === 0xe1 && !Object.keys(info.exif).length) info.exif = parseExif(d, s, e);
    if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      info.sof = m;
      info.height = (d[s + 1] << 8) | d[s + 2];
      info.width = (d[s + 3] << 8) | d[s + 4];
      info.components = d[s + 5];
      info.progressive = m === 0xc2 || m === 0xc6 || m === 0xca || m === 0xce;
    }
    p = e;
  }
  return info;
}

/**
 * Decode the luminance plane of a JPEG.
 * @param {Uint8Array} d  file bytes
 * @param {object} [opts]
 * @param {{x:number,y:number,w:number,h:number}} [opts.region]  only reconstruct this rectangle
 *        (Huffman decoding still walks the whole file, but IDCT work is skipped elsewhere).
 * @returns {{width:number,height:number,data:Float32Array, exif:object, region:object|null, fullWidth:number, fullHeight:number}}
 */
export function decodeJpegLuma(d, opts = {}) {
  if (!(d instanceof Uint8Array)) d = new Uint8Array(d);
  if (d[0] !== 0xff || d[1] !== 0xd8) throw new JpegError('Not a JPEG file');
  const qt = [];
  const dcT = [], acT = [];
  let frame = null, restart = 0, exif = {}, out = null, region = null;
  let p = 2;

  const u16 = (o) => (d[o] << 8) | d[o + 1];

  while (p < d.length) {
    if (d[p] !== 0xff) { p++; continue; }
    const m = d[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    if (m === 0xd9) break;
    const len = u16(p + 2);
    const s = p + 4, e = p + 2 + len;
    switch (m) {
      case 0xdb: { // DQT
        let q = s;
        while (q < e) {
          const pq = d[q] >> 4, tq = d[q] & 15;
          q++;
          const tbl = new Float64Array(64);
          for (let i = 0; i < 64; i++) { tbl[i] = pq ? u16(q + 2 * i) : d[q + i]; }
          q += pq ? 128 : 64;
          qt[tq] = tbl;
        }
        break;
      }
      case 0xc4: { // DHT
        let q = s;
        while (q < e) {
          const tc = d[q] >> 4, th = d[q] & 15;
          const counts = d.subarray(q + 1, q + 17);
          let total = 0;
          for (let i = 0; i < 16; i++) total += counts[i];
          const syms = d.slice(q + 17, q + 17 + total);
          (tc ? acT : dcT)[th] = buildHuffman(counts, syms);
          q += 17 + total;
        }
        break;
      }
      case 0xdd: restart = u16(s); break;
      case 0xe1: if (!Object.keys(exif).length) exif = parseExif(d, s, e); break;
      case 0xc0: case 0xc1: {
        if (d[s] !== 8) throw new JpegError(`${d[s]}-bit JPEG is not supported`);
        const height = u16(s + 1), width = u16(s + 3), nc = d[s + 5];
        if (!height) throw new JpegError('JPEG with DNL height is not supported');
        const comps = [];
        for (let i = 0; i < nc; i++) {
          const o = s + 6 + i * 3;
          comps.push({ id: d[o], h: d[o + 1] >> 4, v: d[o + 1] & 15, tq: d[o + 2], pred: 0 });
        }
        const hmax = Math.max(...comps.map((c) => c.h)), vmax = Math.max(...comps.map((c) => c.v));
        const mcusX = Math.ceil(width / (8 * hmax)), mcusY = Math.ceil(height / (8 * vmax));
        for (const c of comps) {
          c.bw = Math.ceil(Math.ceil((width * c.h) / hmax) / 8); // blocks per line (non-interleaved)
          c.bh = Math.ceil(Math.ceil((height * c.v) / vmax) / 8);
        }
        frame = { width, height, comps, hmax, vmax, mcusX, mcusY };
        const y = comps[0];
        const rg = opts.region ?? { x: 0, y: 0, w: width, h: height };
        if (rg.x < 0 || rg.y < 0 || rg.x + rg.w > width || rg.y + rg.h > height) throw new JpegError('Region outside image');
        region = rg;
        // Luma plane covers the region; coordinates are in luma-sample units.
        y.sx = hmax / y.h; y.sy = vmax / y.v; // upsampling factors if luma is subsampled (rare)
        y.px0 = Math.floor(rg.x / y.sx); y.py0 = Math.floor(rg.y / y.sy);
        y.pw = Math.ceil((rg.x + rg.w) / y.sx) - y.px0;
        y.ph = Math.ceil((rg.y + rg.h) / y.sy) - y.py0;
        y.plane = new Float32Array(y.pw * y.ph);
        break;
      }
      case 0xc2: case 0xc6: case 0xca: case 0xce:
        throw new JpegError('Progressive JPEG is not supported — use the original file from the camera (cameras save baseline JPEG)');
      case 0xc3: case 0xc5: case 0xc7: case 0xc9: case 0xcb: case 0xcd: case 0xcf:
        throw new JpegError('Lossless / arithmetic-coded JPEG is not supported');
      case 0xda: { // SOS
        if (!frame) throw new JpegError('Scan before frame header');
        const ns = d[s];
        const sc = [];
        for (let i = 0; i < ns; i++) {
          const cid = d[s + 1 + i * 2], tbl = d[s + 2 + i * 2];
          const comp = frame.comps.find((c) => c.id === cid);
          if (!comp) throw new JpegError('Scan references unknown component');
          comp.dc = dcT[tbl >> 4]; comp.ac = acT[tbl & 15];
          if (!comp.dc || !comp.ac) throw new JpegError('Missing Huffman table');
          comp.q = qt[comp.tq];
          if (!comp.q) throw new JpegError('Missing quantisation table');
          sc.push(comp);
        }
        p = decodeScan(d, e, frame, sc, restart);
        continue;
      }
      default: break;
    }
    p = e;
  }
  if (!frame) throw new JpegError('No frame found (truncated or unsupported JPEG)');
  const Y = frame.comps[0];
  const { x: rx, y: ry, w: rw, h: rh } = region;
  if (Y.sx === 1 && Y.sy === 1) {
    out = Y.plane.length === rw * rh ? Y.plane : Y.plane.slice(0, rw * rh);
  } else {
    out = new Float32Array(rw * rh);
    for (let yy = 0; yy < rh; yy++) {
      const sy = Math.floor((ry + yy) / Y.sy) - Y.py0;
      for (let xx = 0; xx < rw; xx++) out[yy * rw + xx] = Y.plane[sy * Y.pw + Math.floor((rx + xx) / Y.sx) - Y.px0];
    }
  }
  const img = gray(rw, rh, out);
  return { ...img, exif, fullWidth: frame.width, fullHeight: frame.height, region: opts.region ? region : null };
}

function decodeScan(d, end, frame, sc, restart) {
  let pos = end;
  let buf = 0, bits = 0, eof = false;

  const fill = () => {
    while (bits <= 24) {
      let b = 0;
      if (!eof) {
        b = d[pos];
        if (b === 0xff) {
          const nb = d[pos + 1];
          if (nb === 0) pos += 2;
          else { eof = true; b = 0; } // marker: feed zeros
        } else if (pos >= d.length) { eof = true; b = 0; }
        else pos++;
      }
      buf = (buf << 8) | b;
      bits += 8;
    }
  };
  const getBits = (n) => {
    if (bits < n) fill();
    bits -= n;
    return (buf >>> bits) & ((1 << n) - 1);
  };
  const huff = (t) => {
    if (bits < 16) fill();
    const look = (buf >>> (bits - t.LOOK)) & ((1 << t.LOOK) - 1);
    const f = t.fast[look];
    if (f) { bits -= f >> 8; return f & 255; }
    let code = 0;
    for (let l = 1; l <= 16; l++) {
      code = (code << 1) | ((buf >>> --bits) & 1);
      if (code <= t.maxcode[l]) return t.symbols[t.valptr[l] + code - t.mincode[l]];
    }
    throw new JpegError('Corrupt JPEG data (bad Huffman code)');
  };
  const extend = (v, s) => (v < 1 << (s - 1) ? v - (1 << s) + 1 : v);

  const blk = new Float64Array(64);
  const tmp = new Float64Array(64);

  /** Decode one 8×8 block; reconstruct pixels only when `target` is set. */
  function block(c, target, bx, by) {
    const t = huff(c.dc);
    c.pred += t ? extend(getBits(t), t) : 0;
    if (!target) {
      for (let k = 1; k < 64;) {
        const rs = huff(c.ac), sz = rs & 15, r = rs >> 4;
        if (!sz) { if (r !== 15) break; k += 16; continue; }
        k += r; getBits(sz); k++;
      }
      return;
    }
    blk.fill(0);
    const q = c.q;
    blk[0] = c.pred * q[0];
    for (let k = 1; k < 64;) {
      const rs = huff(c.ac), sz = rs & 15, r = rs >> 4;
      if (!sz) { if (r !== 15) break; k += 16; continue; }
      k += r;
      if (k > 63) break;
      blk[ZIGZAG[k]] = extend(getBits(sz), sz) * q[k];
      k++;
    }
    // Separable float IDCT: rows (u→x) then columns (v→y).
    for (let v = 0; v < 8; v++) {
      for (let x = 0; x < 8; x++) {
        let sum = 0;
        for (let u = 0; u < 8; u++) sum += COS[x * 8 + u] * blk[v * 8 + u];
        tmp[v * 8 + x] = sum;
      }
    }
    const { plane, pw, ph, px0, py0 } = target;
    for (let y = 0; y < 8; y++) {
      const gy = by * 8 + y - py0;
      if (gy < 0 || gy >= ph) continue;
      for (let x = 0; x < 8; x++) {
        const gx = bx * 8 + x - px0;
        if (gx < 0 || gx >= pw) continue;
        let sum = 128;
        for (let v = 0; v < 8; v++) sum += COS[y * 8 + v] * tmp[v * 8 + x];
        plane[gy * pw + gx] = sum < 0 ? 0 : sum > 255 ? 255 : sum;
      }
    }
  }

  const Y = frame.comps[0];
  const wants = (c, bx, by) =>
    c === Y && bx * 8 + 8 > Y.px0 && bx * 8 < Y.px0 + Y.pw && by * 8 + 8 > Y.py0 && by * 8 < Y.py0 + Y.ph ? Y : null;

  const single = sc.length === 1;
  const c0 = sc[0];
  const total = single ? c0.bw * c0.bh : frame.mcusX * frame.mcusY;
  for (const c of sc) c.pred = 0;
  let n = 0;
  while (n < total) {
    const stop = restart ? Math.min(total, n + restart) : total;
    for (; n < stop; n++) {
      if (single) {
        const bx = n % c0.bw, by = (n / c0.bw) | 0;
        block(c0, wants(c0, bx, by), bx, by);
      } else {
        const mx = n % frame.mcusX, my = (n / frame.mcusX) | 0;
        for (const c of sc) {
          for (let v = 0; v < c.v; v++) {
            for (let h = 0; h < c.h; h++) {
              const bx = mx * c.h + h, by = my * c.v + v;
              block(c, wants(c, bx, by), bx, by);
            }
          }
        }
      }
    }
    if (n >= total) break;
    // Restart marker: discard remaining bits, skip to RSTn, reset predictors.
    bits = 0; buf = 0; eof = false;
    while (pos + 1 < d.length && !(d[pos] === 0xff && d[pos + 1] >= 0xd0 && d[pos + 1] <= 0xd7)) pos++;
    pos += 2;
    for (const c of sc) c.pred = 0;
  }
  // Seek to the next marker after the entropy-coded segment.
  bits = 0;
  while (pos + 1 < d.length && !(d[pos] === 0xff && d[pos + 1] !== 0 && !(d[pos + 1] >= 0xd0 && d[pos + 1] <= 0xd7))) pos++;
  return pos;
}
