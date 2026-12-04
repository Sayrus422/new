// Word (.docx) export of the expert conclusion — pure JavaScript, zero dependencies.
// Builds WordprocessingML from the same outline as the HTML report (reportOutline), packs
// it into a ZIP container and returns the bytes. Works in browsers and in Node.js.
//
// Charts are embedded as SVG (Word 2016+/365) with a PNG fallback. Pass
// `rasterize(svg, w, h) → Promise<Uint8Array|null>` to supply a real PNG (the web app
// renders it via <canvas>); without it a blank 1×1 PNG is used as the fallback image.

import { reportOutline, ruDate } from './report.js';
import { STATUS_TEXT } from './sections.js';

const enc = new TextEncoder();

// ---------------------------------------------------------------------------- ZIP (stored)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP writer (no compression). files: [{name, data: Uint8Array|string}] */
export function zip(files, date = new Date()) {
  const dosTime = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, 0, true);
    dv.setUint16(10, dosTime, true); dv.setUint16(12, dosDate, true); dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true); dv.setUint32(22, data.length, true); dv.setUint16(26, name.length, true); dv.setUint16(28, 0, true);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    chunks.push(local, data); central.push(cen);
    offset += local.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true); ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

/** Read a stored/uncompressed ZIP produced by zip() — used by tests and verification. */
export function unzip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), size = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    if (method !== 0) throw new Error(`${name}: compressed entries are not supported`);
    const lnlen = dv.getUint16(off + 26, true), lxlen = dv.getUint16(off + 28, true);
    const data = bytes.subarray(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + size);
    if (crc32(data) !== crc) throw new Error(`${name}: CRC mismatch`);
    files[name] = data;
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

// ---------------------------------------------------------------------------- XML helpers
// eslint-disable-next-line no-control-regex
const x = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const COLORS = { ok: '047857', warn: 'B45309', fail: 'BE123C', mute: '5B6472', acc: 'D9480F', line: 'C9D0DA', head: 'F1F4F8' };
const PAGE = { w: 11906, h: 16838, top: 1134, bottom: 1134, left: 1701, right: 850 }; // A4, ГОСТ-style margins
const CONTENT_TW = PAGE.w - PAGE.left - PAGE.right; // twips
const EMU_PER_TW = 635;

const run = (text, o = {}) => {
  const pr = [
    o.bold ? '<w:b/>' : '', o.italic ? '<w:i/>' : '', o.caps ? '<w:caps/>' : '',
    o.color ? `<w:color w:val="${o.color}"/>` : '', o.size ? `<w:sz w:val="${o.size}"/><w:szCs w:val="${o.size}"/>` : '',
    o.mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '',
  ].join('');
  const parts = String(text ?? '').split('\n');
  return parts.map((t, i) => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${x(t)}</w:t></w:r>`).join('');
};
const para = (runs, o = {}) => {
  const pr = [
    o.style ? `<w:pStyle w:val="${o.style}"/>` : '',
    o.keepNext ? '<w:keepNext/>' : '',
    o.pageBreakBefore ? '<w:pageBreakBefore/>' : '',
    o.tab ? `<w:tabs><w:tab w:val="left" w:pos="${o.tab}"/></w:tabs>` : '',
    o.spacing ? `<w:spacing ${o.spacing}/>` : '',
    o.ind ? `<w:ind ${o.ind}/>` : '',
    o.align ? `<w:jc w:val="${o.align}"/>` : '',
  ].join('');
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${runs}</w:p>`;
};
const P = (text, o = {}, r = {}) => para(run(text, r), o);

const border = (sz = 4, color = COLORS.line) => `w:val="single" w:sz="${sz}" w:space="0" w:color="${color}"`;
function table(rows, { widths, header = false, borders = true, fill = [], size = 21, colColors = [], boldFirstCol = false } = {}) {
  const total = widths.reduce((s, w) => s + w, 0);
  const tw = widths.map((w) => Math.round((w / total) * CONTENT_TW));
  const b = borders ? `<w:tblBorders><w:top ${border()}/><w:left ${border()}/><w:bottom ${border()}/><w:right ${border()}/><w:insideH ${border()}/><w:insideV ${border()}/></w:tblBorders>` : '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>';
  const grid = `<w:tblGrid>${tw.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  const body = rows.map((row, ri) => {
    const isHead = header && ri === 0;
    return `<w:tr>${isHead ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${row.map((cell, ci) => {
      const shade = isHead ? COLORS.head : fill[ri]?.[ci];
      const content = typeof cell === 'object' && cell?.xml ? cell.xml : P(cell, { spacing: 'w:before="20" w:after="20"', align: 'left' }, { size, bold: isHead, color: !isHead && colColors[ri]?.[ci] ? colColors[ri][ci] : (!isHead && boldFirstCol && ci === 0 ? COLORS.mute : undefined) });
      return `<w:tc><w:tcPr><w:tcW w:w="${tw[ci]}" w:type="dxa"/>${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}</w:tcPr>${content}</w:tc>`;
    }).join('')}</w:tr>`;
  }).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${CONTENT_TW}" w:type="dxa"/>${b}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="85" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar></w:tblPr>${grid}${body}</w:tbl>${P('', { spacing: 'w:before="0" w:after="60"' }, { size: 8 })}`;
}

const svgSize = (svg) => {
  const m = /viewBox="\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)"/.exec(svg);
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 720, h: 260 };
};
/** Make a standalone SVG file out of an inline chart: explicit size, no CSS width. */
export function standaloneSvg(svg) {
  const { w, h } = svgSize(svg);
  let s = svg.replace(/^<svg\b([^>]*)>/, (all, attrs) => {
    const a = attrs.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '').replace(/\sstyle="([^"]*)"/, (m0, st) => {
      const font = /font-family:([^;"]+)/.exec(st);
      return font ? ` font-family="${font[1].trim().replace(/"/g, "'")}"` : '';
    });
    return `<svg${a} width="${w}" height="${h}">`;
  });
  if (!/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(s)) s = s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${s}`;
}
const BLANK_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const b64bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

function picture(id, rPng, rSvg, cx, cy) {
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Рисунок ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="chart${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rPng}"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${rSvg}"/></a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

// ---------------------------------------------------------------------------- document
function titleXml(m, demo) {
  const out = [];
  out.push(P(m.organization || 'Наименование экспертной организации', { align: 'center', spacing: 'w:after="40"' }, { bold: true, caps: true, size: 26 }));
  if (m.license) out.push(P(`Лицензия ${m.license}`, { align: 'center', spacing: 'w:after="0"' }, { size: 22, color: COLORS.mute }));
  out.push(para('', { spacing: 'w:after="600"' }));
  if (m.head) {
    const ind = 'w:left="5103"', align = 'left';
    out.push(P('УТВЕРЖДАЮ', { ind, align, spacing: 'w:after="60"' }, { bold: true }));
    out.push(P(m.head, { ind, align, spacing: 'w:after="60"' }));
    out.push(P('_______________________', { ind, align, spacing: 'w:after="60"' }));
    out.push(P('«___» ____________ 20__ г.', { ind, align, spacing: 'w:after="0"' }));
  }
  out.push(para('', { spacing: 'w:after="2400"' }));
  out.push(P('ЗАКЛЮЧЕНИЕ', { align: 'center', spacing: 'w:after="60"' }, { bold: true, size: 36 }));
  out.push(P('ЭКСПЕРТИЗЫ ПРОМЫШЛЕННОЙ БЕЗОПАСНОСТИ', { align: 'center', spacing: 'w:after="240"' }, { bold: true, size: 30 }));
  if (m.title) out.push(P(m.title, { align: 'center', spacing: 'w:after="240"' }, { size: 26 }));
  out.push(P(m.object || 'Объект экспертизы', { align: 'center', spacing: 'w:after="160"' }, { bold: true, size: 28 }));
  if (m.opo) out.push(P(m.opo, { align: 'center', spacing: 'w:after="80"' }, { color: COLORS.mute }));
  if (m.customer) out.push(P(`Заказчик: ${m.customer}`, { align: 'center', spacing: 'w:after="240"' }, { color: COLORS.mute }));
  out.push(P(`Рег. № ${m.number || '_____________'}`, { align: 'center', spacing: 'w:after="0"' }, { bold: true, mono: true }));
  if (demo) out.push(P('ДЕМО-ВЕРСИЯ · НЕ ДЛЯ ОФИЦИАЛЬНОГО ИСПОЛЬЗОВАНИЯ', { align: 'center', spacing: 'w:before="480"' }, { bold: true, color: COLORS.acc }));
  out.push(para('', { spacing: 'w:after="2400"' }));
  out.push(P([m.city, (m.date || '').slice(0, 4)].filter(Boolean).join(' · ') || ruDate(m.date), { align: 'center' }));
  return out.join('');
}

/**
 * Build the .docx file for a (sealed) report document.
 * @param {object} doc report from buildReport()/sealDocument()
 * @param {{rasterize?:(svg:string,w:number,h:number)=>Promise<Uint8Array|null>, demo?:boolean, verifyUrl?:string}} [o]
 * @returns {Promise<Uint8Array>}
 */
export async function buildDocx(doc, o = {}) {
  const m = doc.meta ?? {};
  const blocks = reportOutline(doc);
  const media = []; // {name, data, type}
  const rels = [];
  let rid = 10, pic = 1;
  const body = [];
  let first = true;
  for (const b of blocks) {
    switch (b.type) {
      case 'title':
        if (b.legacy) body.push(P(`${m.organization || ''}`, {}, { bold: true }), P(m.number ? `Заключение экспертизы № ${m.number} от ${ruDate(m.date)}` : 'Технический отчёт', { style: 'Title' }));
        else body.push(titleXml(m, o.demo));
        break;
      case 'h1':
        body.push(P(b.text, { style: 'Heading1', keepNext: true, pageBreakBefore: first && !blocks[0].legacy }));
        first = false;
        break;
      case 'h2':
        body.push(para(run(b.text) + (b.status ? run(`   ${STATUS_TEXT[b.status] ?? b.status}`, { color: COLORS[b.status], size: 20 }) : ''), { style: 'Heading2', keepNext: true }));
        break;
      case 'p':
        body.push(P(b.text, {}, { color: b.muted ? COLORS.mute : b.strong && b.status ? COLORS[b.status] : undefined, bold: b.strong, size: b.muted ? 22 : undefined }));
        break;
      case 'list':
        b.items.forEach((t, i) => body.push(P(`${b.numbered ? `${i + 1})` : '•'}\t${t}`, { ind: 'w:left="567" w:hanging="397"', tab: 567, align: 'left', spacing: 'w:after="40"' })));
        break;
      case 'kv':
        body.push(table(b.rows.map(([a, c]) => [a, c]), { widths: [42, 58], size: b.small ? 20 : 22, boldFirstCol: true }));
        break;
      case 'table':
        body.push(table([b.head, ...b.rows], {
          widths: b.head.length === 4 ? [9, 37, 34, 20] : b.head.length === 3 ? [40, 35, 25] : b.head.map(() => 1),
          header: true, size: 21,
          colColors: b.status ? [[], ...b.status.map((st) => b.head.map((_, j) => (j === b.head.length - 1 ? COLORS[st] : undefined)))] : [],
        }));
        break;
      case 'kpis': {
        const cells = b.items.map((k) => ({ xml: P(k.label, { spacing: 'w:after="0"', align: 'left' }, { size: 18, color: COLORS.mute }) + para(run(k.value, { bold: true, size: 26, color: k.status && k.status !== 'ok' ? COLORS[k.status] : undefined }) + run(k.unit ? ` ${k.unit}` : '', { size: 18, color: COLORS.mute }), { spacing: 'w:after="20"' }) }));
        const rows = [];
        for (let i = 0; i < cells.length; i += 3) rows.push([0, 1, 2].map((j) => cells[i + j] ?? ''));
        body.push(table(rows, { widths: [1, 1, 1] }));
        break;
      }
      case 'findings':
        b.items.forEach((f) => body.push(para(run('● ', { color: COLORS[f.level] ?? COLORS.ok }) + run(f.text, { size: 22 }), { ind: 'w:left="284" w:hanging="284"', spacing: 'w:after="20"' })));
        break;
      case 'chart': {
        const svg = standaloneSvg(b.svg);
        const { w, h } = svgSize(b.svg);
        const cx = Math.round(CONTENT_TW * EMU_PER_TW * Math.min(1, w / 720));
        const cy = Math.round((cx * h) / w);
        let png = null;
        if (o.rasterize) { try { png = await o.rasterize(svg, w, h); } catch { png = null; } }
        const n = pic++;
        media.push({ name: `chart${n}.svg`, data: enc.encode(svg) }, { name: `chart${n}.png`, data: png ?? b64bytes(BLANK_PNG) });
        const rP = `rId${rid++}`, rS = `rId${rid++}`;
        rels.push(`<Relationship Id="${rP}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/chart${n}.png"/>`, `<Relationship Id="${rS}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/chart${n}.svg"/>`);
        body.push(P(b.title, { keepNext: true, spacing: 'w:before="120" w:after="40"' }, { size: 20, bold: true, color: COLORS.mute }));
        body.push(para(picture(n, rP, rS, cx, cy), { align: 'center', spacing: 'w:after="120"' }));
        break;
      }
      case 'sign': {
        const s = b.meta;
        body.push(para('', { spacing: 'w:before="360"' }));
        body.push(table([
          [`Эксперт${s.expertId ? ` (рег. № ${s.expertId})` : ''}`, '____________________', s.expert || ''],
          ['Руководитель экспертной организации', '____________________', s.head || ''],
        ], { widths: [45, 27, 28], borders: false, size: 22 }));
        break;
      }
      case 'seal': {
        const s = b.seal;
        const lines = [
          P('Печать целостности Inspectra', { spacing: 'w:after="20"' }, { bold: true, size: 20, color: COLORS.acc }),
          P(s.code, { spacing: 'w:after="20"' }, { bold: true, mono: true, size: 30 }),
          P(`SHA-256: ${s.hash}`, { spacing: 'w:after="20"' }, { mono: true, size: 16, color: COLORS.mute }),
          P(`Опечатано ${new Date(s.at).toLocaleString('ru-RU', { timeZone: 'UTC' })} UTC${s.sig ? ` · ЭП эксперта Ed25519${s.sig.signer ? `: ${s.sig.signer}` : ''} · отпечаток ключа ${s.sig.fingerprint}` : ''}`, { spacing: 'w:after="20"' }, { size: 18, color: COLORS.mute }),
          P(`Подлинник расчётов — опечатанный файл HTML/JSON с тем же кодом. Проверка: ${o.verifyUrl ?? 'https://inspectra-ivory.vercel.app/#verify'}. Печать Inspectra подтверждает целостность расчётов и не заменяет квалифицированную электронную подпись.`, { spacing: 'w:after="0"' }, { size: 18, color: COLORS.mute }),
        ].join('');
        body.push(para('', { spacing: 'w:before="240"' }));
        body.push(table([[{ xml: lines }]], { widths: [1] }));
        break;
      }
      default: break;
    }
  }

  const footerText = `Заключение ЭПБ${m.number ? ` № ${m.number}` : ''}${m.object ? ` · ${m.object}` : ''}`;
  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr ${NS}>${para(run(`${footerText} · стр. `, { size: 18, color: COLORS.mute }) + `<w:r><w:rPr><w:color w:val="${COLORS.mute}"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="${COLORS.mute}"/><w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:color w:val="${COLORS.mute}"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:color w:val="${COLORS.mute}"/><w:sz w:val="18"/></w:rPr><w:t>2</w:t></w:r><w:r><w:rPr><w:color w:val="${COLORS.mute}"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`, { align: 'right' })}</w:ftr>`;
  const header = o.demo ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr ${NS}>${P('ДЕМО-ВЕРСИЯ INSPECTRA · НЕ ДЛЯ ОФИЦИАЛЬНОГО ИСПОЛЬЗОВАНИЯ', { align: 'center' }, { bold: true, color: COLORS.acc, size: 18 })}</w:hdr>` : null;

  const sect = `<w:sectPr>${header ? '<w:headerReference w:type="default" r:id="rId3"/><w:headerReference w:type="first" r:id="rId3"/>' : ''}<w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="${PAGE.w}" w:h="${PAGE.h}"/><w:pgMar w:top="${PAGE.top}" w:right="${PAGE.right}" w:bottom="${PAGE.bottom}" w:left="${PAGE.left}" w:header="567" w:footer="567" w:gutter="0"/><w:titlePg/></w:sectPr>`;
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${body.join('')}${sect}</w:body></w:document>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="both"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="300" w:after="120"/><w:jc w:val="left"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:jc w:val="left"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
</w:styles>`;
  const settings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="397"/><w:updateFields w:val="false"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${header ? '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' : ''}<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${rels.join('')}</Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="svg" ContentType="image/svg+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>${header ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ''}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(`Заключение ЭПБ${m.number ? ` № ${m.number}` : ''} — ${m.object ?? ''}`)}</dc:title><dc:creator>${x(m.expert || 'Inspectra')}</dc:creator><cp:keywords>${x(doc.seal?.code ?? '')}</cp:keywords><dc:description>${x(doc.seal ? `Печать Inspectra ${doc.seal.code}, SHA-256 ${doc.seal.hash}` : 'Inspectra')}</dc:description><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;

  const files = [
    { name: '[Content_Types].xml', data: types },
    { name: '_rels/.rels', data: rootRels },
    { name: 'docProps/core.xml', data: core },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/settings.xml', data: settings },
    { name: 'word/footer1.xml', data: footer },
    ...(header ? [{ name: 'word/header1.xml', data: header }] : []),
    { name: 'word/_rels/document.xml.rels', data: docRels },
    ...media.map((f) => ({ name: `word/media/${f.name}`, data: f.data })),
  ];
  return zip(files);
}
