// Expert report document + standalone printable HTML rendering (A4, light theme).
// The sealed JSON is embedded in the HTML so the report file itself can be verified later.

import { STATUS_TEXT } from './sections.js';

export const REPORT_FORMAT = 'inspectra-report/1';
export const VERSION = '1.0.0';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Assemble the (unsealed) report document. */
export function buildReport(meta = {}, sections = [], conclusion = '') {
  const worst = sections.some((s) => s.status === 'fail') ? 'fail' : sections.some((s) => s.status === 'warn') ? 'warn' : 'ok';
  return {
    format: REPORT_FORMAT,
    generator: `Inspectra ${VERSION}`,
    meta: {
      number: meta.number || '',
      date: meta.date || new Date().toISOString().slice(0, 10),
      organization: meta.organization || '',
      object: meta.object || '',
      customer: meta.customer || '',
      expert: meta.expert || '',
      basis: meta.basis || '',
    },
    status: worst,
    sections,
    conclusion: conclusion || autoConclusion(sections, worst),
  };
}

export function autoConclusion(sections, worst) {
  if (!sections.length) return '';
  const lines = sections.map((s) => `${s.title}${s.object ? ` (${s.object})` : ''}: ${s.verdict}`);
  const head = worst === 'fail'
    ? 'По результатам расчётов выявлены несоответствия требованиям промышленной безопасности. Объект в текущем состоянии не соответствует требованиям; необходимы ремонт или изменение параметров эксплуатации.'
    : worst === 'warn'
      ? 'Объект соответствует требованиям при условии выполнения рекомендаций и сокращения интервалов контроля.'
      : 'По результатам расчётов объект соответствует требованиям промышленной безопасности и может эксплуатироваться на установленных параметрах.';
  return `${head}\n\n${lines.join('\n')}`;
}

const pill = (st) => `<span class="pill ${esc(st)}">${esc(STATUS_TEXT[st] ?? st)}</span>`;

function sectionHtml(s, i) {
  return `<section class="sec">
  <div class="sec-h"><span class="idx">${String(i + 1).padStart(2, '0')}</span><div><h2>${esc(s.title)}</h2>${s.object ? `<div class="obj">${esc(s.object)}</div>` : ''}</div>${pill(s.status)}</div>
  <p class="verdict">${esc(s.verdict)}</p>
  <div class="kpis">${s.kpis.map((k) => `<div class="kpi ${esc(k.status ?? '')}"><div class="kl">${esc(k.label)}</div><div class="kv">${esc(k.value)}<small>${esc(k.unit)}</small></div></div>`).join('')}</div>
  ${s.findings?.length ? `<ul class="findings">${s.findings.map((f) => `<li class="${esc(f.level)}">${esc(f.text)}</li>`).join('')}</ul>` : ''}
  <table class="params">${s.table.map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</table>
  ${s.charts.map((c) => `<figure><figcaption>${esc(c.title)}</figcaption>${c.svg}</figure>`).join('')}
</section>`;
}

/**
 * Render a (sealed) report as a standalone HTML document.
 * @param {object} doc output of sealDocument(buildReport(...))
 * @param {{demo?:boolean, verifyUrl?:string, bar?:boolean}} [o]
 */
export function renderReportHtml(doc, o = {}) {
  const m = doc.meta ?? {};
  const seal = doc.seal;
  const json = JSON.stringify(doc).replace(/</g, '\\u003c');
  const verifyUrl = o.verifyUrl ?? 'https://inspectra-ivory.vercel.app/#verify';
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.number ? `Заключение № ${m.number}` : 'Технический отчёт')} — ${esc(m.object)}</title>
<style>
  @page { size: A4; margin: 14mm 13mm 16mm; }
  :root { --ink:#111827; --mute:#5b6472; --line:#e3e8ef; --acc:#d9480f; --ok:#047857; --warn:#b45309; --bad:#be123c; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #eef1f5; color: var(--ink); font: 13px/1.5 "Segoe UI", Inter, Roboto, system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { max-width: 210mm; margin: 24px auto; background: #fff; padding: 16mm 14mm; box-shadow: 0 10px 40px rgba(15,23,42,.12); position: relative; overflow: hidden; }
  ${o.demo ? `body::after { content: "ДЕМО-ВЕРСИЯ\\AНЕ ДЛЯ ОФИЦИАЛЬНОГО ИСПОЛЬЗОВАНИЯ"; position: fixed; inset: 0; display: grid; place-items: center; font: 800 40px/1.25 system-ui, sans-serif; color: rgba(217,72,15,.10); transform: rotate(-30deg); white-space: pre; text-align: center; pointer-events: none; z-index: 10; }` : ''}
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; padding: 0; max-width: none; } .noprint { display: none !important; } }
  header.top { display: flex; justify-content: space-between; gap: 20px; border-bottom: 3px solid var(--ink); padding-bottom: 12px; margin-bottom: 18px; position: relative; }
  header.top::after { content: ""; position: absolute; left: 0; bottom: -3px; width: 72px; height: 3px; background: var(--acc); }
  .org { font-weight: 700; font-size: 14px; } .doc { text-align: right; color: var(--mute); font-size: 12px; }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -.01em; } h2 { font-size: 16px; margin: 0; }
  .meta { width: 100%; border-collapse: collapse; margin: 10px 0 18px; }
  .meta th { text-align: left; color: var(--mute); font-weight: 500; width: 30%; padding: 4px 0; vertical-align: top; } .meta td { padding: 4px 0; }
  .summary { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  .summary td { border-top: 1px solid var(--line); padding: 7px 4px; } .summary td:last-child { text-align: right; }
  .pill { display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px; white-space: nowrap; }
  .pill.ok { background: #d1fae5; color: var(--ok); } .pill.warn { background: #fef3c7; color: var(--warn); } .pill.fail { background: #ffe4e6; color: var(--bad); }
  .sec { margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--line); position: relative; z-index: 1; break-inside: auto; }
  .sec-h { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; } .sec-h > div { flex: 1; }
  .idx { font: 700 12px ui-monospace, Menlo, monospace; color: #fff; background: var(--ink); border-radius: 6px; padding: 3px 7px; }
  .obj { color: var(--mute); font-size: 12px; }
  .verdict { margin: 6px 0 12px; font-size: 13.5px; }
  .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
  .kpi { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; border-left: 3px solid var(--line); break-inside: avoid; }
  .kpi.ok { border-left-color: var(--ok); } .kpi.warn { border-left-color: var(--warn); } .kpi.fail { border-left-color: var(--bad); }
  .kl { color: var(--mute); font-size: 11px; } .kv { font: 700 18px ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; } .kv small { font: 500 11px system-ui; color: var(--mute); margin-left: 4px; }
  .findings { margin: 0 0 12px; padding: 0; list-style: none; }
  .findings li { padding: 4px 0 4px 18px; position: relative; font-size: 12.5px; }
  .findings li::before { content: ""; position: absolute; left: 2px; top: 10px; width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
  .findings li.warn::before { background: var(--warn); } .findings li.fail::before { background: var(--bad); }
  .params { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 10px; }
  .params th { text-align: left; font-weight: 500; color: var(--mute); width: 38%; padding: 4px 8px 4px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
  .params td { padding: 4px 0; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
  figure { margin: 10px 0 0; break-inside: avoid; } figcaption { font-size: 11.5px; color: var(--mute); margin-bottom: 4px; font-weight: 600; }
  .concl { margin-top: 24px; padding: 14px 16px; border: 1.5px solid var(--ink); border-radius: 10px; white-space: pre-line; position: relative; z-index: 1; break-inside: avoid; }
  .concl h2 { margin-bottom: 6px; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 26px; font-size: 12px; color: var(--mute); }
  .sign div { border-top: 1px solid var(--ink); padding-top: 4px; }
  .seal { margin-top: 26px; display: grid; grid-template-columns: 92px 1fr; gap: 14px; align-items: center; border: 1px dashed #9aa4b2; border-radius: 12px; padding: 12px 14px; break-inside: avoid; position: relative; z-index: 1; }
  .seal .badge { width: 92px; height: 92px; border-radius: 50%; border: 3px double var(--acc); display: grid; place-items: center; text-align: center; color: var(--acc); font: 800 10px/1.15 system-ui; letter-spacing: .06em; }
  .seal .code { font: 800 19px ui-monospace, Menlo, monospace; letter-spacing: .06em; }
  .seal .hash { font: 10px ui-monospace, Menlo, monospace; color: var(--mute); word-break: break-all; }
  .seal .muted { color: var(--mute); font-size: 11.5px; }
  .bar { position: sticky; top: 0; z-index: 5; background: #111827; color: #fff; padding: 10px 16px; display: flex; gap: 12px; align-items: center; justify-content: center; font-size: 13px; }
  .bar button { background: #ffb020; color: #111; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 700; cursor: pointer; }
</style></head>
<body>
${o.bar === false ? '' : `<div class="bar noprint">Inspectra · ${seal ? `печать ${esc(seal.code)}` : 'без печати'} <button onclick="print()">Печать / PDF</button></div>`}
<div class="page">
  <header class="top"><div><div class="org">${esc(m.organization || 'Организация')}</div><div style="color:var(--mute);font-size:12px">Экспертиза промышленной безопасности</div></div>
  <div class="doc">${m.number ? `№ ${esc(m.number)}<br>` : ''}${esc(m.date)}</div></header>
  <h1>${m.number ? 'Заключение экспертизы' : 'Технический отчёт'}</h1>
  <table class="meta">
    <tr><th>Объект экспертизы</th><td>${esc(m.object || '—')}</td></tr>
    ${m.customer ? `<tr><th>Заказчик</th><td>${esc(m.customer)}</td></tr>` : ''}
    ${m.basis ? `<tr><th>Основание</th><td>${esc(m.basis)}</td></tr>` : ''}
    <tr><th>Эксперт</th><td>${esc(m.expert || '—')}</td></tr>
    <tr><th>Итог</th><td>${pill(doc.status)}</td></tr>
  </table>
  <table class="summary">${(doc.sections ?? []).map((s, i) => `<tr><td>${String(i + 1).padStart(2, '0')}. ${esc(s.title)}${s.object ? ` — ${esc(s.object)}` : ''}</td><td>${pill(s.status)}</td></tr>`).join('')}</table>
  ${(doc.sections ?? []).map(sectionHtml).join('\n')}
  ${doc.conclusion ? `<div class="concl"><h2>Выводы</h2>${esc(doc.conclusion)}</div>` : ''}
  <div class="sign"><div>Эксперт: ${esc(m.expert || '')}</div><div>Подпись, дата</div></div>
  ${seal ? `<div class="seal"><div class="badge">INSPECTRA<br>SEAL<br>SHA-256</div><div>
    <div class="muted">Код целостности документа</div><div class="code">${esc(seal.code)}</div>
    <div class="hash">SHA-256: ${esc(seal.hash)}</div>
    <div class="muted">Опечатано ${esc(new Date(seal.at).toLocaleString('ru-RU', { timeZone: 'UTC' }))} UTC${seal.sig ? ` · ЭП эксперта Ed25519${seal.sig.signer ? `: ${esc(seal.sig.signer)}` : ''} · отпечаток ключа ${esc(seal.sig.fingerprint)}` : ''}</div>
    <div class="muted">Проверка подлинности: откройте этот файл на ${esc(verifyUrl)} — любое изменение цифр будет обнаружено.</div>
  </div></div>` : ''}
</div>
<script type="application/json" id="inspectra-data">${json}</script>
</body></html>`;
}
