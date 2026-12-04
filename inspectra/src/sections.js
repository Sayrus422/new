// Report sections: turn module results into a uniform, printable structure
// {module, title, object, status, verdict, kpis, table, findings, charts}.
// Shared by the web app (preview + sealed report) and the CLI.

import { lineChart, barChart, heatmap } from './charts.js';
import { SHELLS } from './thickness.js';
import { DEFECTS } from './vibration.js';

export const PALETTE = {
  dark: { a: '#ffb020', b: '#22d3ee', bad: '#fb7185', ok: '#34d399', warn: '#fbbf24', mute: '#64748b', fillA: 'rgba(255,176,32,.12)', fillB: 'rgba(34,211,238,.10)', zA: 'rgba(52,211,153,.07)', zB: 'rgba(52,211,153,.03)', zC: 'rgba(251,191,36,.07)', zD: 'rgba(251,113,133,.08)' },
  light: { a: '#d9480f', b: '#0e7490', bad: '#e11d48', ok: '#059669', warn: '#b45309', mute: '#94a3b8', fillA: 'rgba(217,72,15,.08)', fillB: 'rgba(14,116,144,.08)', zA: 'rgba(5,150,105,.08)', zB: 'rgba(5,150,105,.03)', zC: 'rgba(180,83,9,.08)', zD: 'rgba(225,29,72,.08)' },
};

/** Russian number format: decimal comma, ∞, thin-space thousands. */
export function num(v, d = 2) {
  if (v === Infinity) return '∞';
  if (v == null || Number.isNaN(v)) return '—';
  const s = Number(v).toFixed(d);
  const [i, f] = s.split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009') + (f ? `,${f}` : '');
}
const fin = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const q = (o) => (o ? `«${o}»` : '');
export const years = (v) => (v === Infinity || v > 100 ? '> 100' : num(v, 1));

export const STATUS_TEXT = { ok: 'Соответствует', warn: 'Требует внимания', fail: 'Не соответствует' };

// --- wall thickness / residual life -----------------------------------------
export function wallSection(input, r, { theme = 'light', grid = null } = {}) {
  const P = PALETTE[theme];
  const g = input.geometry;
  const horizon = Math.max(10, Math.min(60, Number.isFinite(r.life) ? Math.ceil(r.life * 1.25) : 20));
  const tx = [], ty = [];
  for (let i = 0; i <= 60; i++) { const t = (-input.years || 0) + ((horizon + (input.years || 0)) * i) / 60; tx.push(t); ty.push(r.forecast(t)); }
  const charts = [{
    title: 'Прогноз толщины стенки',
    svg: lineChart({
      theme, h: 240, xLabel: 'годы от текущего контроля', yLabel: 'толщина, мм',
      series: [{ x: tx, y: ty, color: P.a, width: 2 }],
      hlines: [{ y: r.sReject, label: `s отбр. = ${num(r.sReject)} мм`, color: P.bad }, ...(input.sInitial ? [{ y: input.sInitial, label: `s₀ = ${num(input.sInitial)} мм`, color: P.mute, dash: '2 3' }] : [])],
      markers: [{ x: 0, label: 'сейчас', color: P.b }, ...(Number.isFinite(r.life) && r.life <= horizon ? [{ x: r.life, label: `предел: ${num(r.life, 1)} г.`, color: P.bad, row: 1 }] : [])],
      points: [{ x: 0, y: r.sActual, color: P.a, r: 4 }],
    }),
  }];
  if (grid) {
    const spread = Math.max(0.2, r.stats.max - r.stats.min);
    const lo = Math.max(r.sReject, r.stats.min - 0.6 * spread), hi = r.stats.max;
    charts.push({ title: 'Карта толщин (развёртка)', svg: heatmap({ theme, grid, lo, hi, mark: r.map?.thinnest }) });
  }
  const table = [
    ['Элемент', input.object || '—'],
    ...(g ? [
      ['Тип / методика', `${SHELLS[g.kind]?.label} · ${SHELLS[g.kind]?.ref}`],
      [g.kind === 'pipe' ? 'Наружный диаметр D' : 'Внутренний диаметр D', `${num(g.D, 0)} мм`],
      ...(g.kind === 'ellipticalHead' ? [['Высота днища H', `${num(g.H ?? g.D / 4, 0)} мм`]] : []),
      ['Расчётное давление p', `${num(g.p, 3)} МПа`],
      ['Допускаемое напряжение [σ]', `${num(g.sigma, 1)} МПа`],
      ['Коэффициент прочности шва φ', num(g.phi ?? 1, 2)],
    ] : []),
    ['Исходная толщина s₀', input.sInitial ? `${num(input.sInitial)} мм` : '—'],
    ['Срок эксплуатации τ', input.years ? `${num(input.years, 1)} лет` : '—'],
    ['Число замеров n', String(r.stats.n)],
    ['min / среднее / max', `${num(r.stats.min)} / ${num(r.stats.mean)} / ${num(r.stats.max)} мм`],
    ['СКО S, коэф. вариации', `${num(r.stats.std, 3)} мм · ${num(r.stats.cov * 100, 1)} %`],
    ...(r.stats.t ? [[`Нижняя граница (γ = ${num(r.stats.confidence, 2)})`, `${num(r.stats.lowerBound)} мм (t = ${num(r.stats.t, 3)})`]] : []),
    ['Расчётная толщина s_R', `${num(r.sRequired)} мм${r.allowance ? ` + прибавка ${num(r.allowance)} мм` : ''}`],
  ];
  const kpis = [
    { label: 'Фактическая толщина (расч.)', value: num(r.sActual), unit: 'мм', status: r.margin < 0 ? 'fail' : 'ok' },
    { label: 'Отбраковочная толщина', value: num(r.sReject), unit: 'мм' },
    { label: 'Скорость коррозии', value: num(r.rate, 3), unit: 'мм/год' },
    { label: 'Остаточный ресурс', value: years(r.life), unit: 'лет', status: r.status },
    ...(r.pAllowed != null ? [{ label: 'Допускаемое давление [p]', value: num(r.pAllowed, 3), unit: 'МПа', status: r.pAllowed >= r.pDesign ? 'ok' : 'fail' }] : []),
    { label: 'Следующий контроль', value: years(r.nextInspection), unit: 'лет' },
  ];
  const verdict = r.margin < 0
    ? `Фактическая толщина ${num(r.sActual)} мм меньше отбраковочной ${num(r.sReject)} мм. Элемент не соответствует требованиям прочности; эксплуатация при давлении ${num(r.pDesign ?? 0, 3)} МПа недопустима без ремонта или снижения параметров${r.pAllowed != null ? ` (допускаемое давление ${num(r.pAllowed, 3)} МПа)` : ''}.`
    : `Фактическая толщина ${num(r.sActual)} мм превышает отбраковочную ${num(r.sReject)} мм на ${num(r.margin)} мм. При скорости коррозии ${num(r.rate, 3)} мм/год остаточный ресурс составляет ${years(r.life)} лет; следующий контроль толщины — не позднее чем через ${years(r.nextInspection)} лет.`;
  const actions = r.margin < 0
    ? [`Ремонт (замена) элемента ${q(input.object)} либо снижение рабочего давления${r.pAllowed != null ? ` до ${num(r.pAllowed, 3)} МПа` : ''} до выполнения ремонта`.replace('  ', ' ')]
    : [`Контроль толщины стенки элемента ${q(input.object)} — не позднее чем через ${years(r.nextInspection)} лет`.replace('  ', ' ')];
  return {
    module: 'wall', title: 'Толщинометрия и остаточный ресурс', object: input.object || '', status: r.status,
    verdict, kpis, table, findings: r.warnings.map((text) => ({ level: 'warn', text })), charts,
    life: fin(r.life), lifeLabel: 'по коррозионному износу',
    refs: [g ? SHELLS[g.kind]?.ref : 'расчётная толщина задана в исходных данных', 'линейная модель коррозионного износа'].filter(Boolean),
    work: `Ультразвуковая толщинометрия (${r.stats.n} замеров), расчёт отбраковочной толщины и остаточного ресурса`,
    actions,
  };
}

// --- pitting (Gumbel) ---------------------------------------------------------
export function pittingSection(input, r, { theme = 'light' } = {}) {
  const P = PALETTE[theme];
  const yT = -Math.log(-Math.log(1 - 1 / r.T));
  const ymin = Math.min(...r.points.map((p) => p.y)) - 0.3;
  const ymax = Math.max(yT, ...r.points.map((p) => p.y)) + 0.3;
  const lx = [ymin, ymax], ly = lx.map((y) => r.lambda + r.alpha * y);
  const svg = lineChart({
    theme, h: 250, xLabel: 'приведённая переменная Гумбеля y = −ln(−ln F)', yLabel: 'глубина питтинга, мм',
    series: [{ x: lx, y: ly, color: P.a, width: 1.8 }],
    points: [...r.points.map((p) => ({ x: p.y, y: p.x, color: P.b, r: 3.5 })), { x: yT, y: r.predicted, color: P.bad, r: 5 }],
    hlines: [{ y: r.allowed, label: `допустимая глубина ${num(r.allowed)} мм`, color: P.bad }],
    markers: [{ x: yT, label: `T = ${num(r.T, 0)}`, color: P.mute }],
  });
  const kpis = [
    { label: 'Прогноз max глубины на всей поверхности', value: num(r.predicted), unit: 'мм', status: r.predicted >= r.allowed ? 'fail' : 'ok' },
    { label: 'Допустимая глубина', value: num(r.allowed), unit: 'мм' },
    { label: 'Вероятность превышения', value: num(r.pExceed * 100, r.pExceed < 0.01 ? 3 : 1), unit: '%', status: r.status },
    { label: 'Глубина с обеспеченностью 99 %', value: num(r.p99), unit: 'мм' },
    ...(r.rate != null ? [{ label: 'Скорость роста питтинга', value: num(r.rate, 3), unit: 'мм/год' }, { label: 'Ресурс по питтингу', value: years(r.life), unit: 'лет', status: r.status }] : []),
  ];
  const table = [
    ['Элемент', input.object || '—'],
    ['Число участков k', String(r.n)],
    ['Площадь участка / общая', `${num(input.sampleArea, 3)} / ${num(input.totalArea, 2)} м²`],
    ['Период повторяемости T', num(r.T, 1)],
    ['Параметры Гумбеля λ, α', `${num(r.lambda, 3)} мм, ${num(r.alpha, 3)} мм${r.r2 != null ? ` (R² = ${num(r.r2, 3)})` : ''}`],
    ['Толщина стенки / отбраковочная', `${num(input.wall)} / ${num(input.sReject ?? 0)} мм`],
    ['Метод', r.method === 'moments' ? 'метод моментов' : 'МНК по вероятностной бумаге Гумбеля (ASTM G46)'],
  ];
  const verdict = r.status === 'fail'
    ? `Прогнозируемая максимальная глубина питтинга на всей поверхности ${num(r.predicted)} мм достигает допустимой ${num(r.allowed)} мм (вероятность превышения ${num(r.pExceed * 100, 1)} %). Требуется дополнительный контроль и ремонт.`
    : `Прогнозируемая максимальная глубина питтинга на всей поверхности ${num(r.predicted)} мм при допустимой ${num(r.allowed)} мм; вероятность превышения ${num(r.pExceed * 100, r.pExceed < 0.01 ? 3 : 1)} %.${r.life != null ? ` Ресурс по питтинговой коррозии — ${years(r.life)} лет.` : ''}`;
  const findings = [];
  if (r.r2 != null && r.r2 < 0.85) findings.push({ level: 'warn', text: `Слабое соответствие распределению Гумбеля (R² = ${num(r.r2, 2)}): возможно несколько механизмов коррозии, увеличьте число участков` });
  if (r.n < 6) findings.push({ level: 'warn', text: `Мало участков (k = ${r.n}); для надёжной экстраполяции рекомендуется не менее 6–10` });
  const actions = r.status === 'fail'
    ? [`Ремонт участков с питтинговой коррозией ${q(input.object)} (наплавка, вварка заплат или замена) с последующим контролем`.replace('  ', ' ')]
    : r.status === 'warn' ? [`Дополнительный контроль глубины питтинга ${q(input.object)} при следующем техническом диагностировании`.replace('  ', ' ')] : [];
  return {
    module: 'pitting', title: 'Питтинговая коррозия: экстремальная статистика', object: input.object || '', status: r.status, verdict, kpis, table, findings, charts: [{ title: 'График Гумбеля', svg }],
    life: r.life != null ? fin(r.life) : null, lifeLabel: 'по питтинговой коррозии',
    refs: ['ASTM G46 (оценка питтинговой коррозии)', 'распределение экстремальных значений Гумбеля'],
    work: `Измерение максимальной глубины питтинга на ${r.n} участках, статистическая экстраполяция на всю поверхность`,
    actions,
  };
}

// --- vibration ----------------------------------------------------------------
export function vibrationSection(input, r, { theme = 'light' } = {}) {
  const P = PALETTE[theme];
  const L = r.iso.limits;
  const fmaxV = Math.min(r.fs / 2, 1000);
  const vx = [], vy = [];
  for (let i = 1; i < r.velocity.freq.length && r.velocity.freq[i] <= fmaxV; i++) { vx.push(r.velocity.freq[i]); vy.push(r.velocity.amp[i]); }
  const orderMarks = r.shaft ? r.shaft.orders.slice(0, 4).map((o) => ({ x: o.f, label: `${o.h}×`, color: P.mute })) : [];
  const charts = [{
    title: 'Спектр виброскорости (СКЗ)',
    svg: lineChart({ theme, h: 230, xLabel: 'частота, Гц', yLabel: 'мм/с', yZero: true, series: [{ x: vx, y: vy, color: P.b, width: 1.2, fill: P.fillB }], markers: orderMarks }),
  }];
  const ex = [], ey = [];
  for (let i = 1; i < r.envelope.freq.length; i++) { ex.push(r.envelope.freq[i]); ey.push(r.envelope.amp[i] / (r.unit === 'mms' ? 1 : 9.80665)); }
  const marks = [];
  if (r.bearing) {
    let row = 0;
    for (const [k, b] of Object.entries(r.bearing)) {
      const col = b.level === 'fail' ? P.bad : b.level === 'warn' ? P.warn : P.mute;
      for (let h = 1; h <= 3; h++) marks.push({ x: b.F * h, label: h === 1 ? `${k}${k === 'BSF' ? '×2' : ''}` : '', color: col, row: row % 4, opacity: h === 1 ? 0.9 : 0.5 });
      row++;
    }
  }
  charts.push({
    title: `Спектр огибающей, полоса ${num(r.band.lo, 0)}–${num(r.band.hi, 0)} Гц${r.band.auto ? ' (автовыбор по спектральному эксцессу)' : ''}`,
    svg: lineChart({ theme, h: 230, xLabel: 'частота, Гц', yLabel: r.unit === 'mms' ? 'мм/с' : 'g', yZero: true, series: [{ x: ex, y: ey, color: P.a, width: 1.2, fill: P.fillA }], markers: marks }),
  });
  const zoneBar = lineChart({
    theme, h: 90, mb: 26, mt: 8, yTicks: 1, xLabel: 'мм/с СКЗ', xRange: [0, Math.max(L[2] * 1.4, r.vrms * 1.15)], yRange: [0, 1], yFormat: () => '',
    series: [], markers: [{ x: L[0], label: 'A/B', color: P.ok }, { x: L[1], label: 'B/C', color: P.warn }, { x: L[2], label: 'C/D', color: P.bad }, { x: r.vrms, label: `${num(r.vrms)} мм/с`, color: P.a, dash: 'none', width: 3, row: 2 }],
  });
  charts.unshift({ title: `Оценка по ISO 10816-3 / 20816-3 (группа ${input.group ?? 2}, ${input.foundation === 'flexible' ? 'податливый' : 'жёсткий'} фундамент)`, svg: zoneBar });
  const kpis = [
    { label: 'СКЗ виброскорости 10–1000 Гц', value: num(r.vrms), unit: 'мм/с', status: r.iso.status },
    { label: 'Зона ISO', value: r.iso.zone, unit: '', status: r.iso.status },
    ...(r.unit !== 'mms' ? [{ label: 'Пик виброускорения', value: num(r.time.peakG, 2), unit: 'g' }, { label: 'СКЗ виброускорения', value: num(r.time.rmsG, 3), unit: 'g' }] : []),
    { label: 'Пик-фактор', value: num(r.time.crest, 1), unit: '', status: r.time.crest > 6 ? 'warn' : 'ok' },
    { label: 'Эксцесс', value: num(r.time.kurtosis, 1), unit: '', status: r.time.kurtosis > 4 ? 'warn' : 'ok' },
  ];
  const table = [
    ['Агрегат / точка', input.object || '—'],
    ['Запись', `${num(r.duration, 2)} с · ${num(r.fs, 0)} Гц · ${num(r.samples, 0)} отсчётов · ${r.unit === 'g' ? 'ускорение, g' : r.unit === 'ms2' ? 'ускорение, м/с²' : 'скорость, мм/с'}`],
    ...(input.rpm ? [['Частота вращения', `${num(input.rpm, 0)} об/мин (${num(input.rpm / 60, 2)} Гц)`]] : []),
    ...(input.bearingName || input.bearing ? [['Подшипник', `${input.bearingName ?? 'вручную'}${input.bearing ? ` — z = ${input.bearing.n}, d = ${num(input.bearing.d)} мм, D = ${num(input.bearing.D)} мм, α = ${num(input.bearing.angle ?? 0, 0)}°` : ''}`]] : []),
    ...(r.frequencies?.BPFO ? [['Частоты дефектов, Гц', `FTF ${num(r.frequencies.FTF)} · BSF ${num(r.frequencies.BSF)} · BPFO ${num(r.frequencies.BPFO)} · BPFI ${num(r.frequencies.BPFI)}`]] : []),
    ['Границы зон ISO (A/B, B/C, C/D)', `${L.map((v) => num(v, 1)).join(' / ')} мм/с`],
  ];
  if (r.bearing) for (const [k, b] of Object.entries(r.bearing)) table.push([`${DEFECTS[k]} (${k}${k === 'BSF' ? '×2' : ''})`, b.hits.map((h) => `${h.h}×: ${num(h.snr, 1)} дБ`).join(' · ') + (b.level === 'ok' ? ' — нет признаков' : b.level === 'warn' ? ' — подозрение' : ' — дефект вероятен')]);
  const findings = [{ level: r.iso.status, text: r.iso.text }, ...r.findings];
  const bad = r.findings.filter((f) => f.level === 'fail').map((f) => f.text.split(':')[0]);
  const verdict = `Общий уровень вибрации ${num(r.vrms)} мм/с СКЗ — ${r.iso.text.replace(/^Зона/, 'зона')}.` + (bad.length ? ` По спектру огибающей выявлены признаки дефекта: ${bad.join(', ').toLowerCase()}. Рекомендуется замена подшипника / повторное измерение через 2–4 недели.` : r.findings.length ? ' Есть отдельные признаки развивающихся дефектов — рекомендуется сократить интервал контроля.' : ' Признаков дефектов подшипников и вала не выявлено.');
  const actions = r.status === 'fail'
    ? [`Устранение выявленных дефектов ${q(input.object)}${bad.length ? ` (${bad.join(', ').toLowerCase()})` : ''} и повторный вибродиагностический контроль после ремонта`.replace('  ', ' ')]
    : r.status === 'warn' ? [`Сократить интервал вибродиагностического контроля ${q(input.object)} до 2–4 недель`.replace('  ', ' ')] : [];
  return {
    module: 'vibration', title: 'Вибродиагностика', object: input.object || '', status: r.status, verdict, kpis, table, findings, charts,
    life: null, refs: ['ISO 10816-3 / ISO 20816-3 (оценка вибрации по СКЗ виброскорости)', 'метод огибающей (диагностика подшипников качения)'],
    work: 'Вибродиагностический контроль: СКЗ виброскорости 10–1000 Гц, спектр огибающей',
    actions,
  };
}

// --- fatigue ------------------------------------------------------------------
export function fatigueSection(input, r, series, { theme = 'light' } = {}) {
  const P = PALETTE[theme];
  const xs = Array.from(series, (_, i) => i);
  const charts = [
    { title: 'Нагружение (один расчётный блок)', svg: lineChart({ theme, h: 200, xLabel: 'отсчёт', yLabel: 'σ, МПа', series: [{ x: xs, y: Array.from(series), color: P.b, width: 1.1 }] }) },
    {
      title: 'Rainflow: число циклов по размахам',
      svg: barChart({ theme, h: 210, xLabel: 'размах Δσ, МПа', yLabel: 'циклы', bars: r.histogram.map((b) => ({ label: num(b.mid, 0), value: b.count, color: P.b })) }),
    },
    {
      title: 'Вклад в повреждение по Майнеру',
      svg: barChart({ theme, h: 210, xLabel: 'размах Δσ, МПа', yLabel: '% повреждения', bars: r.histogram.map((b) => ({ label: num(b.mid, 0), value: r.damagePerBlock ? (100 * b.damage) / r.damagePerBlock : 0, color: P.a })) }),
    },
  ];
  const kpis = [
    { label: 'Циклов за блок', value: num(r.totalCycles, 1), unit: '' },
    { label: 'Максимальный размах', value: num(r.maxRange, 1), unit: 'МПа' },
    { label: 'Повреждение за блок D', value: r.damagePerBlock ? r.damagePerBlock.toExponential(2).replace('.', ',') : '0', unit: '' },
    { label: 'Расчётный срок службы', value: years(r.lifeYears), unit: 'лет' },
    { label: 'Остаточный ресурс', value: years(r.remainingYears), unit: 'лет', status: r.status },
    { label: 'Эквивалентный размах Δσ_E,2', value: num(r.equivalentRange2e6, 1), unit: 'МПа' },
  ];
  const top = [...r.cycles].sort((a, b) => b.range - a.range).slice(0, 6);
  const table = [
    ['Элемент / узел', input.object || '—'],
    ['Кривая усталости', r.curve],
    ['Блок нагружения', `${num(series.length, 0)} отсчётов = ${num(input.blockHours ?? 24, 1)} ч`],
    ['Коэффициент к напряжениям', num(input.scale ?? 1, 2)],
    ['Наработка', `${num(r.servedYears, 1)} лет (израсходовано ${num(r.consumed * 100, 1)} %)`],
    ['Допустимая сумма повреждений', num(r.damageLimit, 2)],
    ['Наибольшие циклы (Δσ / σm)', top.map((c) => `${num(c.range, 0)}/${num(c.mean, 0)}${c.count === 0.5 ? '½' : ''}`).join(' · ')],
  ];
  const verdict = r.status === 'fail'
    ? `Накопленное усталостное повреждение превысило допустимое (${num(r.damageLimit, 2)}): расчётный срок службы ${years(r.lifeYears)} лет меньше фактической наработки ${num(r.servedYears, 1)} лет. Необходим контроль узла неразрушающими методами на трещины.`
    : `Расчётный срок службы по усталости ${years(r.lifeYears)} лет; израсходовано ${num(r.consumed * 100, 1)} % ресурса; остаточный ресурс ${years(r.remainingYears)} лет.`;
  const findings = [];
  if (r.cutoff && r.maxRange < r.cutoff) findings.push({ level: 'ok', text: 'Все размахи ниже предела отсечки Δσ_L — повреждение не накапливается' });
  if (r.knee && r.maxRange > r.knee) findings.push({ level: 'warn', text: `Есть циклы выше предела выносливости Δσ_D = ${num(r.knee, 1)} МПа — основной вклад в повреждение` });
  const actions = r.status === 'fail'
    ? [`Неразрушающий контроль узла ${q(input.object)} на наличие трещин (ВИК, МПД/ПВК, УЗК) до возобновления эксплуатации`.replace('  ', ' ')]
    : r.status === 'warn' ? [`Неразрушающий контроль узла ${q(input.object)} на трещины при каждом техническом диагностировании`.replace('  ', ' ')] : [];
  return {
    module: 'fatigue', title: 'Усталость: Rainflow и правило Майнера', object: input.object || '', status: r.status, verdict, kpis, table, findings, charts,
    life: fin(r.remainingYears), lifeLabel: 'по усталости',
    refs: ['ASTM E1049 (схематизация методом «дождя»)', 'EN 1993-1-9 (кривые усталости, правило Пальмгрена — Майнера)'],
    work: 'Расчёт усталостной долговечности по истории нагружения (Rainflow, правило Майнера)',
    actions,
  };
}
