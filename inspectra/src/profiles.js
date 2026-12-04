// Normative profiles: which methodology each module follows and which references go into the
// conclusion. `ru` (Russian standards) is the default; `intl` keeps the international set.
// A profile is plain JSON, so an organisation can save its own variant (custom overrides) and
// share it; its digest is recorded in the sealed report.

import { sha256 } from './sha256.js';
import { canonical } from './seal.js';

export const PROFILES = {
  ru: {
    id: 'ru',
    label: 'РФ — ГОСТ, ГОСТ Р, РД',
    short: 'РФ',
    wall: {
      method: 'rd', // РД 03-421-01, п. 6.1
      K1: 'auto', K2: 'auto',
      lifeCap: 10, // РД 03-421-01, раздел 6: ресурс свыше 10 лет принимается равным 10 годам
      maxInterval: 8,
      pipe: 'gost32388', // трубопроводы — ГОСТ 32388-2013
    },
    pitting: { growth: 'linear' },
    fatigue: { curve: 'gost34233' }, // малоцикловая прочность — ГОСТ 34233.6-2017
    refs: {
      residual: 'РД 03-421-01, п. 6.1 (применяется как справочный документ — письмо Ростехнадзора от 22.08.2023 № 09-00-06/5938)',
      residualStat: 'нижняя доверительная граница толщины по выборке замеров (t-распределение Стьюдента), линейная модель износа (РД 03-421-01, п. 4.3.2)',
      lifeCap: 'РД 03-421-01, раздел 6',
      pitting: 'метод экстремальных значений (распределение Гумбеля, ASTM G46); показатели коррозии — ГОСТ 9.908-85',
      pittingPower: 'РД 03-421-01, п. 4.3.2 (степенная модель роста питтинга h = C·t^m, m = 1/3)',
      vibration: 'ГОСТ Р ИСО 20816-3-2023, приложение А (оценка вибрации на невращающихся частях по СКЗ виброскорости)',
      vibrationShort: 'ГОСТ Р ИСО 20816-3',
      envelope: 'метод огибающей (диагностика подшипников качения, ГОСТ Р ИСО 13373-3-2016)',
      rainflow: 'ГОСТ 25.101-83 (схематизация случайных процессов нагружения; метод «дождя», равноценный методу полных циклов)',
      fatigueCurve: 'EN 1993-1-9 (кривые усталости), правило линейного суммирования повреждений Пальмгрена — Майнера',
      fatigueGost: 'ГОСТ 34233.6-2017, разделы 6 и 8: допускаемое число циклов по ф. (13) и табл. 3, условие Σ N_j/[N_j] ≤ 1 по ф. (3)',
      pipe: 'ASME B31.3, ф. (3a)',
      pipeGost: 'ГОСТ 32388-2013, п. 7.1, ф. (7.1), (7.2)',
    },
  },
  intl: {
    id: 'intl',
    label: 'Международный — ISO, ASTM, EN, ASME',
    short: 'INT',
    wall: { method: 'stat', K1: 1, K2: 1, lifeCap: null, maxInterval: 8, pipe: 'b31.3' },
    pitting: { growth: 'linear' },
    fatigue: { curve: 'ec3' },
    refs: {
      residual: 'линейная модель коррозионного износа',
      residualStat: 'нижняя доверительная граница толщины по выборке замеров (t-распределение Стьюдента), линейная модель износа',
      lifeCap: '',
      pitting: 'ASTM G46 (оценка питтинговой коррозии), распределение экстремальных значений Гумбеля',
      pittingPower: 'степенная модель роста питтинга h = C·t^m, m = 1/3',
      vibration: 'ISO 20816-3:2022, Annex A (оценка вибрации по СКЗ виброскорости; ранее ISO 10816-3)',
      vibrationShort: 'ISO 20816-3',
      envelope: 'метод огибающей (диагностика подшипников качения, ISO 13373-3:2015)',
      rainflow: 'ASTM E1049 (схематизация методом «дождя»)',
      fatigueCurve: 'EN 1993-1-9 (кривые усталости, правило Пальмгрена — Майнера)',
      fatigueGost: 'ГОСТ 34233.6-2017, ф. (13), табл. 3; Σ N_j/[N_j] ≤ 1',
      pipe: 'ASME B31.3, ф. (3a)',
      pipeGost: 'ГОСТ 32388-2013, ф. (7.1), (7.2)',
    },
  },
};

export const DEFAULT_PROFILE = 'ru';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) out[k] = isObj(v) && isObj(a?.[k]) ? merge(a[k], v) : v;
  return out;
}

/**
 * Resolve a profile: an id ('ru' | 'intl'), or a custom object `{ base: 'ru', label?, wall?: {...}, refs?: {...} }`
 * whose fields override the base profile.
 */
export function resolveProfile(p = DEFAULT_PROFILE) {
  if (typeof p === 'string') return PROFILES[p] ?? PROFILES[DEFAULT_PROFILE];
  if (!isObj(p)) return PROFILES[DEFAULT_PROFILE];
  if (p.resolved || Object.values(PROFILES).includes(p)) return p;
  const base = PROFILES[p.base] ?? PROFILES[p.id] ?? PROFILES[DEFAULT_PROFILE];
  const { base: _b, id: _i, label, short, ...over } = p;
  const custom = Object.keys(over).length > 0;
  return { ...merge(base, over), id: base.id, label: label ?? base.label, short: short ?? base.short, custom, resolved: true };
}

/** Short summary of a profile for the report: [[label, value], …]. */
export function profileSummary(p) {
  const P = resolveProfile(p);
  const w = P.wall ?? {};
  const life = w.method === 'rd'
    ? `${P.refs.residual}; K₁ = ${w.K1 === 'auto' ? 'по п. 6.1.2.2 (авто)' : String(w.K1).replace('.', ',')}, K₂ = ${w.K2 === 'auto' ? 'по п. 6.1.2.2 (авто)' : String(w.K2).replace('.', ',')}`
    : P.refs.residualStat;
  return [
    ['Профиль норм', P.label + (P.custom && P.label === PROFILES[P.id]?.label ? ' (с изменениями организации)' : P.custom ? ` (на базе профиля «${PROFILES[P.id]?.short ?? P.id}»)` : '')],
    ['Остаточный ресурс по коррозии', life],
    ...(w.lifeCap ? [['Ограничение прогноза', `не более ${w.lifeCap} лет (${P.refs.lifeCap})`]] : []),
    ['Трубопроводы', w.pipe === 'gost32388' ? P.refs.pipeGost : P.refs.pipe],
    ['Вибрация', P.refs.vibration],
    ['Усталость', `${P.refs.rainflow}; ${P.fatigue?.curve === 'gost34233' ? P.refs.fatigueGost : P.refs.fatigueCurve}`],
    ['Питтинг', P.pitting?.growth === 'power' ? `${P.refs.pitting}; ${P.refs.pittingPower}` : P.refs.pitting],
  ];
}

/** Compact, JSON-safe record of the profile stored in the report (so it is covered by the seal). */
export function profileRecord(p) {
  const P = resolveProfile(p);
  return { id: P.id, label: P.label, custom: Boolean(P.custom), digest: profileDigest(P), wall: P.wall, pitting: P.pitting, fatigue: P.fatigue, summary: profileSummary(P) };
}

/** Short SHA-256 digest of the resolved profile: two reports with the same digest used identical settings. */
export function profileDigest(p) {
  const { resolved: _r, custom: _c, ...P } = resolveProfile(p);
  const h = sha256(new TextEncoder().encode(canonical(P)));
  return Array.from(h.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** JSON for «Профиль организации → экспорт»: only the differences from the base profile plus its name. */
export function exportProfile(p) {
  const P = resolveProfile(p);
  const base = PROFILES[P.id];
  const diff = (a, b) => {
    const out = {};
    for (const [k, v] of Object.entries(a ?? {})) {
      if (isObj(v) && isObj(b?.[k])) { const d = diff(v, b[k]); if (Object.keys(d).length) out[k] = d; }
      else if (JSON.stringify(v) !== JSON.stringify(b?.[k])) out[k] = v;
    }
    return out;
  };
  const { id: _i, label: _l, short: _s, custom: _c, resolved: _r, ...rest } = P;
  const { id: _bi, label: _bl, short: _bs, ...baseRest } = base;
  // wall, pitting and fatigue are always written in full so the file doubles as an editable template
  return { format: 'inspectra-profile/1', base: P.id, label: P.label, wall: { ...P.wall }, pitting: { ...P.pitting }, fatigue: { ...P.fatigue }, ...diff({ refs: rest.refs }, { refs: baseRest.refs }) };
}

/** Validate and resolve a profile JSON loaded from a file. Throws a readable error. */
export function importProfile(json) {
  const o = typeof json === 'string' ? JSON.parse(json) : json;
  if (!isObj(o)) throw new Error('Файл профиля должен содержать JSON-объект');
  if (o.base && !PROFILES[o.base]) throw new Error(`Неизвестный базовый профиль «${o.base}» (допустимо: ${Object.keys(PROFILES).join(', ')})`);
  const w = o.wall ?? {};
  if (w.method && !['rd', 'stat'].includes(w.method)) throw new Error('wall.method: допустимо «rd» или «stat»');
  for (const k of ['K1', 'K2']) if (w[k] != null && w[k] !== 'auto' && !(Number(w[k]) > 0 && Number(w[k]) <= 1)) throw new Error(`wall.${k}: число от 0 до 1 или «auto»`);
  for (const k of ['lifeCap', 'maxInterval']) if (w[k] != null && !(Number(w[k]) > 0)) throw new Error(`wall.${k}: положительное число или null`);
  if (w.pipe && !['gost32388', 'b31.3'].includes(w.pipe)) throw new Error('wall.pipe: «gost32388» или «b31.3»');
  if (o.pitting?.growth && !['linear', 'power'].includes(o.pitting.growth)) throw new Error('pitting.growth: «linear» или «power»');
  if (o.fatigue?.curve && !['gost34233', 'ec3'].includes(o.fatigue.curve)) throw new Error('fatigue.curve: «gost34233» или «ec3»');
  if (o.refs && !isObj(o.refs)) throw new Error('refs: объект «ключ → ссылка на документ»');
  const { format: _f, ...rest } = o;
  return resolveProfile({ base: o.base ?? DEFAULT_PROFILE, ...rest });
}
