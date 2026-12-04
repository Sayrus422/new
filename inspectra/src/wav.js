// Minimal WAV (RIFF) reader: PCM 8/16/24/32-bit and IEEE float 32/64, any channel count.

export function decodeWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let off = 12, fmt = null, data = null;
  while (off + 8 <= bytes.length) {
    const id = tag(off), size = dv.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      let format = dv.getUint16(body, true);
      const channels = dv.getUint16(body + 2, true);
      const fs = dv.getUint32(body + 4, true);
      const bits = dv.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 26) format = dv.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels, fs, bits };
    } else if (id === 'data') {
      data = { start: body, size: Math.min(size, bytes.length - body) };
    }
    off = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV file has no fmt/data chunk');
  const { format, channels, bits, fs } = fmt;
  const bps = bits / 8;
  const frames = Math.floor(data.size / (bps * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const p = data.start + (i * channels + c) * bps;
      let v;
      if (format === 3) v = bits === 64 ? dv.getFloat64(p, true) : dv.getFloat32(p, true);
      else if (format === 1) {
        if (bits === 8) v = (bytes[p] - 128) / 128;
        else if (bits === 16) v = dv.getInt16(p, true) / 32768;
        else if (bits === 24) v = (((bytes[p + 2] << 24) | (bytes[p + 1] << 16) | (bytes[p] << 8)) >> 8) / 8388608;
        else if (bits === 32) v = dv.getInt32(p, true) / 2147483648;
        else throw new Error(`Unsupported PCM depth: ${bits}`);
      } else throw new Error(`Unsupported WAV format code ${format}`);
      out[c][i] = v;
    }
  }
  return { fs, channels: out, bits, format: format === 3 ? 'float' : 'pcm', duration: frames / fs };
}

/** Encode mono float samples (−1…1) as 16-bit PCM WAV — used for demo downloads. */
export function encodeWav(samples, fs, scale = 1) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < 4; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, fs, true); dv.setUint32(28, fs * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round((samples[i] / scale) * 32767))), true);
  return new Uint8Array(buf);
}
