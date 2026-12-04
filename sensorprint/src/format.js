// .spf — SensorPrint fingerprint file.
//
//   "SPF1" | u32 LE header length | header JSON (UTF-8) | size² × int16 LE samples
//
// Samples are the fingerprint K quantised with the `scale` stored in the header
// (PCE and correlation are scale-invariant, so 16 bits are plenty).

export const VERSION = '1.0.0';
const MAGIC = [0x53, 0x50, 0x46, 0x31]; // "SPF1"

const enc = new TextEncoder();
const dec = new TextDecoder();

/** FNV-1a 32-bit hash → 8 hex chars. */
function fnv(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function quantise(K) {
  let s2 = 0;
  for (let i = 0; i < K.length; i++) s2 += K[i] * K[i];
  const rms = Math.sqrt(s2 / K.length) || 1;
  const scale = 32767 / (8 * rms);
  const q = new Int16Array(K.length);
  for (let i = 0; i < K.length; i++) {
    const v = Math.round(K[i] * scale);
    q[i] = v > 32767 ? 32767 : v < -32767 ? -32767 : v;
  }
  return { q, scale };
}

const HEADER_KEYS = ['v', 'size', 'count', 'source', 'crop', 'sigma', 'created', 'label', 'make', 'model', 'serial', 'notes'];

/** Serialise a fingerprint to bytes. */
export function writeFingerprint(fp) {
  const { q, scale } = quantise(fp.K);
  const body = new Uint8Array(q.length * 2);
  const view = new DataView(body.buffer);
  for (let i = 0; i < q.length; i++) view.setInt16(i * 2, q[i], true);
  const header = { tool: `sensorprint ${VERSION}` };
  for (const k of HEADER_KEYS) if (fp[k] !== undefined && fp[k] !== null && fp[k] !== '') header[k] = fp[k];
  header.scale = scale;
  header.id = fnv(body);
  const hb = enc.encode(JSON.stringify(header));
  const out = new Uint8Array(8 + hb.length + body.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, hb.length, true);
  out.set(hb, 8);
  out.set(body, 8 + hb.length);
  return out;
}

/** Parse a .spf file. Throws on corruption. */
export function readFingerprint(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 8 || MAGIC.some((m, i) => b[i] !== m)) throw new Error('Not a SensorPrint fingerprint (.spf) file');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const hl = view.getUint32(4, true);
  if (8 + hl > b.length) throw new Error('Corrupt fingerprint header');
  const header = JSON.parse(dec.decode(b.subarray(8, 8 + hl)));
  const n = header.size * header.size;
  const body = b.subarray(8 + hl);
  if (body.length !== n * 2) throw new Error('Corrupt fingerprint data (size mismatch)');
  if (header.id && fnv(body) !== header.id) throw new Error('Fingerprint checksum mismatch (file damaged)');
  const K = new Float32Array(n);
  const bv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let i = 0; i < n; i++) K[i] = bv.getInt16(i * 2, true) / header.scale;
  return { ...header, K };
}

/** Short human-readable id of a fingerprint (stable across save/load). */
export function fingerprintId(fp) {
  if (fp.id) return fp.id;
  const { q } = quantise(fp.K);
  return fnv(new Uint8Array(q.buffer));
}

/**
 * Render a fingerprint (or any residual) as an 8-bit grey visualisation,
 * contrast-stretched to ±3σ. Returns Uint8ClampedArray RGBA for ImageData.
 */
export function visualise(K, size) {
  let s2 = 0;
  for (let i = 0; i < K.length; i++) s2 += K[i] * K[i];
  const k = 127 / (3 * (Math.sqrt(s2 / K.length) || 1));
  const px = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < K.length; i++) {
    const v = 128 + K[i] * k;
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
    px[i * 4 + 3] = 255;
  }
  return px;
}
