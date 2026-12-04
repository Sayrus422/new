// Expert report: document model, conclusion logic and printable HTML rendering.
//
// Structure follows the Russian federal rules for industrial-safety expertise
// (ФНП «Правила проведения экспертизы промышленной безопасности», приказ Ростехнадзора
// № 420 от 20.10.2020, пп. 34–36): title page, introduction (legal acts, expert
// organisation, experts), object, customer, purpose, reviewed documents, object
// description, diagnostics performed, results with references, conclusions with the
// term of further safe operation and its conditions, appendices.
//
// One outline (reportOutline) feeds both the HTML renderer here and the DOCX writer
// (docx.js), so the two documents always say exactly the same thing.

import { STATUS_TEXT, num } from './sections.js';
import { profileRecord } from './profiles.js';

export const REPORT_FORMAT = 'inspectra-report/2';
export const VERSION = '1.3.0';

export const DEFAULT_TITLE = 'на техническое устройство, применяемое на опасном производственном объекте';
export const DEFAULT_PURPOSE = 'Оценка соответствия технического устройства требованиям промышленной безопасности, определение остаточного ресурса и возможности его дальнейшей безопасной эксплуатации.';
export const DEFAULT_BASIS = [
  'Федеральный закон от 21.07.1997 № 116-ФЗ «О промышленной безопасности опасных производственных объектов», ст. 7, 13',
  'ФНП «Правила проведения экспертизы промышленной безопасности» (приказ Ростехнадзора от 20.10.2020 № 420), пп. 34–36',
  'ФНП «Правила промышленной безопасности при использовании оборудования, работающего под избыточным давлением» (приказ Ростехнадзора от 15.12.2020 № 536)',
].join('\n');

/** Report fields: [key, label, kind]. kind: 'line' | 'text' (multi-line) | 'date'. Used by the app form and the CLI. */
export const META_FIELDS = [
  ['number', 'Регистрационный номер заключения', 'line'],
  ['date', 'Дата', 'date'],
  ['city', 'Город', 'line'],
  ['title', 'Наименование заключения (после слов «Заключение экспертизы промышленной безопасности»)', 'line'],
  ['organization', 'Экспертная организация (наименование, организационно-правовая форма)', 'line'],
  ['license', 'Лицензия на проведение ЭПБ (номер, дата выдачи)', 'line'],
  ['head', 'Руководитель экспертной организации (должность, Ф.И.О.)', 'line'],
  ['expert', 'Эксперт (Ф.И.О.)', 'line'],
  ['expertId', 'Рег. № квалификационного удостоверения эксперта', 'line'],
  ['experts', 'Другие эксперты — по одному в строке: «Ф.И.О. — рег. №»', 'text'],
  ['customer', 'Заказчик (наименование, организационно-правовая форма)', 'line'],
  ['opo', 'Опасный производственный объект (наименование, рег. № в реестре)', 'line'],
  ['object', 'Наименование объекта экспертизы', 'line'],
  ['objectInfo', 'Краткая характеристика и назначение объекта (по строкам)', 'text'],
  ['purpose', 'Цель экспертизы', 'text'],
  ['basis', 'Нормативные правовые акты и их пункты (по одному в строке)', 'text'],
  ['documents', 'Рассмотренные документы с шифрами и номерами (по одному в строке)', 'text'],
  ['works', 'Проведённые мероприятия и диагностирование (пусто — по разделам)', 'text'],
  ['term', 'Срок дальнейшей безопасной эксплуатации, лет (пусто — по остаточному ресурсу)', 'line'],
  ['appendices', 'Приложения (по одному в строке)', 'text'],
];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const lines = (s) => String(s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

// ---------------------------------------------------------------------------- model

/** Assemble the (unsealed) report document. */
export function buildReport(meta = {}, sections = [], conclusion = '', { profile } = {}) {
  const worst = sections.some((s) => s.status === 'fail') ? 'fail' : sections.some((s) => s.status === 'warn') ? 'warn' : 'ok';
  const m = {
    number: meta.number || '',
    date: meta.date || new Date().toISOString().slice(0, 10),
    city: meta.city || '',
    title: meta.title ?? DEFAULT_TITLE,
    organization: meta.organization || '',
    license: meta.license || '',
    head: meta.head || '',
    expert: meta.expert || '',
    expertId: meta.expertId || '',
    experts: meta.experts || '',
    customer: meta.customer || '',
    opo: meta.opo || '',
    object: meta.object || '',
    objectInfo: meta.objectInfo || '',
    purpose: meta.purpose || DEFAULT_PURPOSE,
    basis: meta.basis || DEFAULT_BASIS,
    documents: meta.documents || '',
    works: meta.works || '',
    term: meta.term == null ? '' : String(meta.term),
    appendices: meta.appendices || '',
  };
  const prof = profile ? profileRecord(profile) : null;
  const a = assessConclusion(sections, m, { lifeCap: prof?.wall?.lifeCap ?? null, capRef: prof?.id === 'ru' ? 'РД 03-421-01, раздел 6' : '' });
  return {
    format: REPORT_FORMAT,
    generator: `Inspectra ${VERSION}`,
    ...(prof ? { profile: prof } : {}),
    meta: m,
    status: worst,
    sections,
    verdict: { status: a.status, text: a.verdict, term: a.term, until: a.until, termText: a.termText, conditions: a.conditions },
    conclusion: conclusion || a.text,
  };
}

const addYears = (iso, years) => {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCMonth(d.getUTCMonth() + Math.round(years * 12));
  return d.toISOString().slice(0, 10);
};
export const ruDate = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? iso.split('-').reverse().join('.') : iso ?? '');
const yearsWord = (n) => {
  if (!Number.isInteger(n)) return 'года';
  const a = n % 100, b = n % 10;
  return a >= 11 && a <= 14 ? 'лет' : b === 1 ? 'год' : b >= 2 && b <= 4 ? 'года' : 'лет';
};

/**
 * Conclusion per пп. 35–36: one of the two wordings, the term of further safe
 * operation (minimum residual life across sections unless set by the expert) and the
 * conditions of further operation collected from the sections.
 */
export function assessConclusion(sections, meta = {}, { lifeCap = null, capRef = '' } = {}) {
  const status = sections.some((s) => s.status === 'fail') ? 'fail' : sections.some((s) => s.status === 'warn') ? 'warn' : 'ok';
  const lifes = sections.filter((s) => typeof s.life === 'number').map((s) => ({ life: s.life, s }));
  const min = lifes.length ? lifes.reduce((a, b) => (b.life < a.life ? b : a)) : null;
  const manual = String(meta.term ?? '').replace(',', '.').trim();
  let term = null;
  if (manual && Number.isFinite(Number(manual)) && Number(manual) > 0) term = Number(manual);
  else if (status !== 'fail' && min && min.life > 0) term = min.life >= 1 ? Math.floor(min.life) : Math.floor(min.life * 10) / 10;
  const capped = !manual && term != null && lifeCap > 0 && term > lifeCap;
  if (capped) term = lifeCap;
  const until = term != null && meta.date ? addYears(meta.date, term) : null;
  const conditions = [...new Set(sections.flatMap((s) => s.actions ?? []))];
  const subject = meta.object ? `Объект экспертизы — ${meta.object} —` : 'Объект экспертизы';
  let verdict, termText = '';
  if (status === 'fail') {
    const bad = sections.filter((s) => s.status === 'fail').map((s) => `${s.title}${s.object ? ` (${s.object})` : ''}`);
    verdict = `${subject} не соответствует требованиям промышленной безопасности. Несоответствия выявлены по разделам: ${bad.join('; ')}. Эксплуатация объекта до выполнения указанных ниже мероприятий и проведения повторной экспертизы не допускается.`;
  } else if (status === 'warn') {
    const marg = sections.filter((s) => s.status === 'warn').map((s) => `${s.title}${s.object ? ` (${s.object})` : ''}`);
    verdict = `${subject} не в полной мере соответствует требованиям промышленной безопасности (замечания по разделам: ${marg.join('; ')}) и может быть применён при эксплуатации опасного производственного объекта при условии выполнения мероприятий, указанных ниже.`;
  } else {
    verdict = `${subject} соответствует требованиям промышленной безопасности и может быть применён при эксплуатации опасного производственного объекта.`;
  }
  if (status !== 'fail') {
    termText = term != null
      ? `Установленный срок дальнейшей безопасной эксплуатации — ${num(term, Number.isInteger(term) ? 0 : 1)} ${yearsWord(term)}${until ? `, до ${ruDate(until)}` : ''}${capped ? ` (минимальный остаточный ресурс превышает ${lifeCap} лет и принят равным ${lifeCap} годам${capRef ? ` — ${capRef}` : ''})` : !manual && min ? ` (принят по минимальному остаточному ресурсу: ${min.s.lifeLabel ?? min.s.title}${min.s.object ? `, ${min.s.object}` : ''})` : ''}, при соблюдении следующих условий:`
      : 'Срок дальнейшей безопасной эксплуатации устанавливается экспертом с учётом результатов технического диагностирования, при соблюдении следующих условий:';
  }
  const baseConditions = status === 'fail' ? conditions : [
    'эксплуатация на параметрах, не превышающих принятые в расчётах настоящего заключения',
    ...conditions,
    'проведение технического освидетельствования и диагностирования в сроки, установленные руководством (инструкцией) по эксплуатации и ФНП',
  ];
  const text = [verdict, termText, ...baseConditions.map((c, i) => `${i + 1}) ${c}`)].filter(Boolean).join('\n');
  return { status, verdict, term, until, termText, conditions: baseConditions, text, minLife: min?.life ?? null };
}

/** Back-compat helper used by older callers. */
export function autoConclusion(sections) {
  return assessConclusion(sections).text;
}

const experts = (m) => {
  const out = [];
  if (m.expert || m.expertId) out.push([m.expert || '—', m.expertId || '—']);
  for (const l of lines(m.experts)) {
    const [n, id] = l.split(/\s+[—–-]\s+|;\s*/);
    out.push([n?.trim() || l, id?.trim() || '—']);
  }
  return out.length ? out : [['—', '—']];
};

/**
 * Normalised outline of the conclusion: an array of blocks shared by the HTML and DOCX
 * renderers. Block types: title, h1, h2, p, list, kv, table, kpis, findings, chart, sign, seal.
 */
export function reportOutline(doc) {
  const m = { ...doc.meta };
  const legacy = !doc.format || doc.format === 'inspectra-report/1';
  const S = doc.sections ?? [];
  const out = [];
  out.push({ type: 'title', meta: m, legacy });
  out.push({ type: 'h1', text: '1. Вводная часть' });
  out.push({ type: 'h2', text: '1.1. Нормативные правовые акты, на соответствие которым проводится оценка' });
  out.push({ type: 'list', items: lines(m.basis).length ? lines(m.basis) : ['—'] });
  out.push({ type: 'h2', text: '1.2. Сведения об экспертной организации' });
  out.push({ type: 'kv', rows: [['Наименование, организационно-правовая форма', m.organization || '—'], ['Лицензия на деятельность по проведению экспертизы промышленной безопасности', m.license || '—'], ...(m.head ? [['Руководитель', m.head]] : [])] });
  out.push({ type: 'h2', text: '1.3. Сведения об экспертах, принимавших участие в экспертизе' });
  out.push({ type: 'table', head: ['Фамилия, имя, отчество', 'Рег. № квалификационного удостоверения'], rows: experts(m) });
  out.push({ type: 'h1', text: '2. Наименование объекта экспертизы' });
  out.push({ type: 'p', text: m.object || '—' });
  if (m.opo) out.push({ type: 'p', text: `Опасный производственный объект: ${m.opo}` });
  out.push({ type: 'h1', text: '3. Данные о заказчике' });
  out.push({ type: 'p', text: m.customer || '—' });
  out.push({ type: 'h1', text: '4. Цель экспертизы' });
  out.push({ type: 'p', text: m.purpose || '—' });
  out.push({ type: 'h1', text: '5. Сведения о рассмотренных документах' });
  out.push(lines(m.documents).length ? { type: 'list', items: lines(m.documents), numbered: true } : { type: 'p', text: 'Перечень рассмотренных документов не указан.' });
  out.push({ type: 'h1', text: '6. Краткая характеристика и назначение объекта экспертизы' });
  if (lines(m.objectInfo).length) lines(m.objectInfo).forEach((t) => out.push({ type: 'p', text: t }));
  else out.push({ type: 'p', text: '—' });
  out.push({ type: 'h1', text: '7. Сведения о проведённых мероприятиях и результатах технического диагностирования' });
  const works = lines(m.works).length ? lines(m.works) : [...new Set(S.map((s) => s.work).filter(Boolean))];
  if (works.length) out.push({ type: 'list', items: works });
  out.push({ type: 'table', head: ['№', 'Вид оценки', 'Элемент', 'Результат'], rows: S.map((s, i) => [`8.${i + 1}`, s.title, s.object || '—', STATUS_TEXT[s.status] ?? s.status]), status: S.map((s) => s.status) });
  out.push({ type: 'h1', text: '8. Результаты экспертизы' });
  out.push({ type: 'p', text: 'Расчётные и аналитические процедуры оценки и прогнозирования технического состояния объекта экспертизы, включая определение остаточного ресурса (п. 36 ФНП № 420).', muted: true });
  if (doc.profile?.summary?.length) {
    out.push({ type: 'p', text: 'Нормативная база расчётов:', muted: true });
    out.push({ type: 'kv', rows: doc.profile.summary, small: true });
  }
  S.forEach((s, i) => {
    out.push({ type: 'h2', text: `8.${i + 1}. ${s.title}${s.object ? ` — ${s.object}` : ''}`, status: s.status });
    out.push({ type: 'p', text: s.verdict });
    if (s.kpis?.length) out.push({ type: 'kpis', items: s.kpis });
    if (s.findings?.length) out.push({ type: 'findings', items: s.findings });
    if (s.table?.length) out.push({ type: 'kv', rows: s.table, small: true });
    if (s.refs?.length) out.push({ type: 'p', text: `Методика: ${s.refs.join('; ')}.`, muted: true });
    for (const c of s.charts ?? []) out.push({ type: 'chart', title: c.title, svg: c.svg });
  });
  const lifeRows = S.filter((s) => s.life !== undefined && s.module !== 'vibration').map((s) => [s.title, s.object || '—', typeof s.life === 'number' ? (s.life > 100 ? '> 100 лет' : `${num(s.life, 1)} года`) : 'не ограничен']);
  if (lifeRows.length) {
    out.push({ type: 'h2', text: `8.${S.length + 1}. Остаточный ресурс` });
    out.push({ type: 'table', head: ['Вид оценки', 'Элемент', 'Остаточный ресурс'], rows: lifeRows });
  }
  out.push({ type: 'h1', text: '9. Выводы' });
  const v = doc.verdict;
  const custom = !v || (doc.conclusion && doc.conclusion.trim() !== assessText(v));
  if (custom || legacy) lines(doc.conclusion).forEach((t) => out.push({ type: 'p', text: t }));
  else {
    out.push({ type: 'p', text: v.text, strong: true, status: v.status });
    if (v.termText) out.push({ type: 'p', text: v.termText });
    if (v.conditions?.length) out.push({ type: 'list', items: v.conditions, numbered: true });
  }
  out.push({ type: 'h1', text: '10. Приложения' });
  const apps = [...lines(m.appendices), ...(doc.seal ? ['Сведения о печати целостности документа (код, SHA-256, электронная подпись эксперта Ed25519)'] : [])];
  out.push(apps.length ? { type: 'list', items: apps, numbered: true } : { type: 'p', text: 'Приложения отсутствуют.' });
  out.push({ type: 'sign', meta: m });
  if (doc.seal) out.push({ type: 'seal', seal: doc.seal });
  return out;
}
const assessText = (v) => [v.text, v.termText, ...(v.conditions ?? []).map((c, i) => `${i + 1}) ${c}`)].filter(Boolean).join('\n');

// ---------------------------------------------------------------------------- HTML

const pill = (st) => `<span class="pill ${esc(st)}">${esc(STATUS_TEXT[st] ?? st)}</span>`;

function titleHtml(m, legacy, o) {
  if (legacy) {
    return `<header class="top"><div><div class="org">${esc(m.organization || 'Организация')}</div><div class="mute">Экспертиза промышленной безопасности</div></div><div class="doc">${m.number ? `№ ${esc(m.number)}<br>` : ''}${esc(m.date)}</div></header>
    <h1 class="legacy">${m.number ? 'Заключение экспертизы' : 'Технический отчёт'}</h1>`;
  }
  return `<div class="titlepage">
    <div class="tp-org">${esc(m.organization || 'Наименование экспертной организации')}${m.license ? `<div class="tp-lic">Лицензия ${esc(m.license)}</div>` : ''}</div>
    ${m.head ? `<div class="tp-approve"><b>УТВЕРЖДАЮ</b><br>${esc(m.head)}<br><span class="line"></span><br>«___» ____________ 20__ г.</div>` : '<div></div>'}
    <div class="tp-center">
      <div class="tp-kind">ЗАКЛЮЧЕНИЕ<br>ЭКСПЕРТИЗЫ ПРОМЫШЛЕННОЙ БЕЗОПАСНОСТИ</div>
      ${m.title ? `<div class="tp-title">${esc(m.title)}</div>` : ''}
      <div class="tp-obj">${esc(m.object || 'Объект экспертизы')}</div>
      ${m.opo ? `<div class="tp-sub">${esc(m.opo)}</div>` : ''}
      ${m.customer ? `<div class="tp-sub">Заказчик: ${esc(m.customer)}</div>` : ''}
      <div class="tp-num">Рег. № ${esc(m.number || '_____________')}</div>
    </div>
    ${o.demo ? '<div class="tp-demo">ДЕМО-ВЕРСИЯ · НЕ ДЛЯ ОФИЦИАЛЬНОГО ИСПОЛЬЗОВАНИЯ</div>' : ''}
    <div class="tp-foot">${esc([m.city, (m.date || '').slice(0, 4)].filter(Boolean).join(' · '))}</div>
  </div>`;
}

function blockHtml(b, o) {
  switch (b.type) {
    case 'title': return titleHtml(b.meta, b.legacy, o);
    case 'h1': return `<h2 class="h1">${esc(b.text)}</h2>`;
    case 'h2': return `<h3 class="h2"><span>${esc(b.text)}</span>${b.status ? pill(b.status) : ''}</h3>`;
    case 'p': return `<p class="${b.muted ? 'mute' : ''}${b.strong ? ' strong' : ''}">${esc(b.text)}</p>`;
    case 'list': return `<${b.numbered ? 'ol' : 'ul'} class="lst">${b.items.map((t) => `<li>${esc(t)}</li>`).join('')}</${b.numbered ? 'ol' : 'ul'}>`;
    case 'kv': return `<table class="params${b.small ? ' small' : ''}">${b.rows.map(([a, c]) => `<tr><th>${esc(a)}</th><td>${esc(c)}</td></tr>`).join('')}</table>`;
    case 'table': return `<table class="grid"><thead><tr>${b.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r, i) => `<tr>${r.map((c, j) => `<td>${j === r.length - 1 && b.status ? pill(b.status[i]) : esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    case 'kpis': return `<div class="kpis">${b.items.map((k) => `<div class="kpi ${esc(k.status ?? '')}"><div class="kl">${esc(k.label)}</div><div class="kv">${esc(k.value)}<small>${esc(k.unit)}</small></div></div>`).join('')}</div>`;
    case 'findings': return `<ul class="findings">${b.items.map((f) => `<li class="${esc(f.level)}">${esc(f.text)}</li>`).join('')}</ul>`;
    case 'chart': return `<figure><figcaption>${esc(b.title)}</figcaption>${b.svg}</figure>`;
    case 'sign': {
      const m = b.meta;
      return `<div class="sign"><div><span class="who">Эксперт${m.expertId ? ` (рег. № ${esc(m.expertId)})` : ''}</span><span class="line"></span><span class="name">${esc(m.expert || '')}</span></div>
        <div><span class="who">Руководитель экспертной организации</span><span class="line"></span><span class="name">${esc(m.head || '')}</span></div></div>`;
    }
    case 'seal': {
      const seal = b.seal;
      return `<div class="seal"><div class="badge">INSPECTRA<br>SEAL<br>SHA-256</div><div>
        <div class="mute">Код целостности документа</div><div class="code">${esc(seal.code)}</div>
        <div class="hash">SHA-256: ${esc(seal.hash)}</div>
        <div class="mute">Опечатано ${esc(new Date(seal.at).toLocaleString('ru-RU', { timeZone: 'UTC' }))} UTC${seal.sig ? ` · ЭП эксперта Ed25519${seal.sig.signer ? `: ${esc(seal.sig.signer)}` : ''} · отпечаток ключа ${esc(seal.sig.fingerprint)}` : ''}</div>
        <div class="mute">Проверка подлинности: откройте этот файл на ${esc(o.verifyUrl)} — любое изменение цифр будет обнаружено. Печать Inspectra подтверждает целостность расчётов и не заменяет квалифицированную электронную подпись.</div>
      </div></div>`;
    }
    default: return '';
  }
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
  const opts = { ...o, verifyUrl: o.verifyUrl ?? 'https://inspectra-ivory.vercel.app/#verify' };
  const blocks = reportOutline(doc);
  const [title, ...body] = blocks;
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.number ? `Заключение ЭПБ № ${m.number}` : 'Заключение экспертизы')} — ${esc(m.object)}</title>
<style>
  @page { size: A4; margin: 18mm 14mm 18mm 22mm; }
  :root { --ink:#111827; --mute:#5b6472; --line:#d9dee6; --acc:#d9480f; --ok:#047857; --warn:#b45309; --bad:#be123c; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #eef1f5; color: var(--ink); font: 13px/1.55 "Segoe UI", Inter, Roboto, system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { max-width: 210mm; margin: 24px auto; background: #fff; padding: 18mm 15mm 18mm 20mm; box-shadow: 0 10px 40px rgba(15,23,42,.12); position: relative; overflow: hidden; }
  ${o.demo ? `body::after { content: "ДЕМО-ВЕРСИЯ\\AНЕ ДЛЯ ОФИЦИАЛЬНОГО ИСПОЛЬЗОВАНИЯ"; position: fixed; inset: 0; display: grid; place-items: center; font: 800 40px/1.25 system-ui, sans-serif; color: rgba(217,72,15,.10); transform: rotate(-30deg); white-space: pre; text-align: center; pointer-events: none; z-index: 10; }` : ''}
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; padding: 0; max-width: none; } .noprint { display: none !important; } .titlepage { min-height: 250mm; } }
  .mute { color: var(--mute); } p { margin: 6px 0; } p.strong { font-weight: 700; } p.mute { font-size: 12px; }
  .titlepage { min-height: 262mm; display: grid; grid-template-rows: auto auto 1fr auto auto; gap: 18px; break-after: page; text-align: center; }
  .tp-org { font-weight: 700; font-size: 15px; text-transform: uppercase; letter-spacing: .02em; border-bottom: 2px solid var(--ink); padding-bottom: 10px; }
  .tp-lic { font-weight: 400; font-size: 12px; line-height: 1.4; text-transform: none; color: var(--mute); margin-top: 4px; }
  .tp-approve { justify-self: end; text-align: left; font-size: 13px; line-height: 1.8; min-width: 62mm; }
  .tp-approve .line, .sign .line { display: inline-block; width: 46mm; border-bottom: 1px solid var(--ink); height: 1.2em; }
  .tp-center { align-self: center; display: grid; gap: 14px; }
  .tp-kind { font-weight: 800; font-size: 22px; line-height: 1.3; letter-spacing: .04em; }
  .tp-title { font-size: 15px; } .tp-obj { font-weight: 700; font-size: 17px; line-height: 1.35; } .tp-sub { color: var(--mute); }
  .tp-num { font: 700 14px ui-monospace, Menlo, monospace; margin-top: 6px; }
  .tp-demo { color: var(--acc); font-weight: 800; letter-spacing: .08em; }
  .tp-foot { font-size: 13px; }
  header.top { display: flex; justify-content: space-between; gap: 20px; border-bottom: 3px solid var(--ink); padding-bottom: 12px; margin-bottom: 18px; }
  .org { font-weight: 700; font-size: 14px; } .doc { text-align: right; color: var(--mute); font-size: 12px; }
  h1.legacy { font-size: 22px; margin: 0 0 4px; }
  h2.h1 { font-size: 15.5px; margin: 22px 0 8px; padding-top: 10px; border-top: 1.5px solid var(--ink); break-after: avoid; }
  h3.h2 { font-size: 13.5px; margin: 16px 0 6px; display: flex; gap: 10px; align-items: center; justify-content: space-between; break-after: avoid; }
  .lst { margin: 4px 0 8px; padding-left: 22px; } .lst li { margin: 2px 0; }
  .pill { display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px; white-space: nowrap; }
  .pill.ok { background: #d1fae5; color: var(--ok); } .pill.warn { background: #fef3c7; color: var(--warn); } .pill.fail { background: #ffe4e6; color: var(--bad); }
  .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 8px 0 10px; }
  .kpi { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; border-left: 3px solid var(--line); break-inside: avoid; }
  .kpi.ok { border-left-color: var(--ok); } .kpi.warn { border-left-color: var(--warn); } .kpi.fail { border-left-color: var(--bad); }
  .kl { color: var(--mute); font-size: 11px; } .kv { font: 700 17px ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; } .kv small { font: 500 11px system-ui; color: var(--mute); margin-left: 4px; }
  .findings { margin: 0 0 10px; padding: 0; list-style: none; }
  .findings li { padding: 3px 0 3px 18px; position: relative; font-size: 12.5px; }
  .findings li::before { content: ""; position: absolute; left: 2px; top: 9px; width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
  .findings li.warn::before { background: var(--warn); } .findings li.fail::before { background: var(--bad); }
  table { width: 100%; border-collapse: collapse; margin: 6px 0 10px; }
  .params th { text-align: left; font-weight: 500; color: var(--mute); width: 42%; padding: 4px 8px 4px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
  .params td { padding: 4px 0; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
  .params.small { font-size: 12px; }
  .grid th, .grid td { border: 1px solid var(--line); padding: 5px 8px; text-align: left; vertical-align: top; font-size: 12.5px; }
  .grid th { background: #f4f6f9; font-weight: 600; }
  figure { margin: 10px 0 0; break-inside: avoid; } figcaption { font-size: 11.5px; color: var(--mute); margin-bottom: 4px; font-weight: 600; }
  .sign { display: grid; gap: 18px; margin-top: 28px; font-size: 13px; break-inside: avoid; }
  .sign > div { display: grid; grid-template-columns: 1fr 50mm 1fr; gap: 10px; align-items: end; }
  .sign .who { color: var(--mute); } .sign .line { width: 100%; }
  .seal { margin-top: 26px; display: grid; grid-template-columns: 92px 1fr; gap: 14px; align-items: center; border: 1px dashed #9aa4b2; border-radius: 12px; padding: 12px 14px; break-inside: avoid; position: relative; z-index: 1; }
  .seal .badge { width: 92px; height: 92px; border-radius: 50%; border: 3px double var(--acc); display: grid; place-items: center; text-align: center; color: var(--acc); font: 800 10px/1.15 system-ui; letter-spacing: .06em; }
  .seal .code { font: 800 19px ui-monospace, Menlo, monospace; letter-spacing: .06em; }
  .seal .hash { font: 10px ui-monospace, Menlo, monospace; color: var(--mute); word-break: break-all; }
  .seal .mute { font-size: 11.5px; }
  .bar { position: sticky; top: 0; z-index: 5; background: #111827; color: #fff; padding: 10px 16px; display: flex; gap: 12px; align-items: center; justify-content: center; font-size: 13px; }
  .bar button { background: #ffb020; color: #111; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 700; cursor: pointer; }
</style></head>
<body>
${o.bar === false ? '' : `<div class="bar noprint">Inspectra · ${seal ? `печать ${esc(seal.code)}` : 'без печати'} <button onclick="print()">Печать / PDF</button></div>`}
<div class="page">
${blockHtml(title, opts)}
${body.map((b) => blockHtml(b, opts)).join('\n')}
</div>
<script type="application/json" id="inspectra-data">${json}</script>
</body></html>`;
}
