// Inspectra web app: mountInspectra(element, { demo }) — all calculations run locally in the browser.
import * as I from '../src/index.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const LS = {
  get: (k, d = null) => { try { const v = localStorage.getItem(`inspectra.${k}`); return v ? JSON.parse(v) : d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(`inspectra.${k}`, JSON.stringify(v)); } catch { /* quota */ } },
};
const ICON_OK = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICON_BAD = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ST = { ok: 'НОРМА', warn: 'ВНИМАНИЕ', fail: 'НЕ НОРМА' };
const numIn = (v) => { const x = Number(String(v ?? '').trim().replace(',', '.')); return String(v ?? '').trim() === '' ? undefined : x; };

const PRODUCTS = [['sheet', 'лист'], ['pipe', 'трубы'], ['forging', 'поковки']];
/** Active normative profile (РФ by default); set by mountInspectra, read by the modules. */
function loadProfile() {
  const id = LS.get('profile', I.DEFAULT_PROFILE);
  if (id === 'org') { try { return I.importProfile(LS.get('profileOrg', null)); } catch { /* fall back */ } }
  return I.resolveProfile(id === 'org' ? I.DEFAULT_PROFILE : id);
}
let PROFILE = loadProfile();
const profileKey = () => (PROFILE.custom ? 'org' : PROFILE.id);
const PROF = () => ({ profile: PROFILE });
const steelOptions = (sel) => `<option value="" ${!sel ? 'selected' : ''}>вручную — [σ] задаю сам</option>${I.steelGroups().map((g) => `<optgroup label="${esc(g.group)}">${g.items.map(([id, l]) => `<option value="${id}" ${sel === id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</optgroup>`).join('')}`;
/** [σ] by ГОСТ 34233.1 for the wall form values; returns null for manual input, throws outside the table. */
function tableStress(v) {
  if (!v.steel || !I.STEELS[v.steel]) return null;
  return I.allowableStress(v.steel, numIn(v.T) ?? 20, { product: v.product || 'sheet', thickness: numIn(v.s0 ?? v.s), resource: Number(v.resource) || 2e5 });
}
const steelFields = (v) => `
        <label class="f"><span>Материал <em>ГОСТ 34233.1</em></span><select name="steel">${steelOptions(v.steel)}</select></label>
        <div data-show-not="steel=">
          <div class="row3"><label class="f"><span><span><i class="nt">t</i>, °C</span> <em>стенки</em></span><input name="T" class="num" value="${esc(v.T)}"></label>
          <label class="f"><span>Прокат</span><select name="product">${PRODUCTS.map(([k, l]) => `<option value="${k}" ${v.product === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="f"><span>Ресурс, ч</span><select name="resource"><option value="200000" ${v.resource !== '100000' ? 'selected' : ''}>2·10⁵</option><option value="100000" ${v.resource === '100000' ? 'selected' : ''}>10⁵</option></select></label></div>
        </div>`;
/** Table lookup + manual override note, for the report. */
function materialFor(v, sigma) {
  const mat = tableStress(v);
  if (!mat) return { sigma, mat: null };
  if (!Number.isFinite(sigma)) return { sigma: mat.sigma, mat };
  if (Math.abs(sigma - mat.sigma) > 1e-9) mat.notes.push(`принято вручную ${String(sigma).replace('.', ',')} МПа (табличное ${String(mat.sigma).replace('.', ',')} МПа)`);
  return { sigma, mat };
}
function sigmaHint(v) {
  if (!v.steel) return '[σ] при расчётной температуре — по ГОСТ 34233.1 (или выберите марку стали для автоподбора).';
  try {
    const m = tableStress(v);
    return `По ${m.ref.replace('ГОСТ 34233.1-2017, ', 'ГОСТ 34233.1, ')}: <b>${String(m.sigma).replace('.', ',')} МПа</b> при ${numIn(v.T) ?? 20} °C${m.column ? ` · ${m.column}` : ''}. Значение можно исправить вручную.`;
  } catch (e) { return `<span class="bad">${esc(e.message)}</span>`; }
}

const DEMO_GRID = `# пояса (строки) × образующие (столбцы), мм
11,62	11,58	11,64	11,55	11,60	11,66	11,59	11,63
11,57	11,49	11,38	11,31	11,42	11,55	11,61	11,58
11,52	11,36	11,12	10,98	11,21	11,47	11,56	11,60
11,59	11,44	11,27	11,19	11,35	11,52	11,62	11,57
11,63	11,58	11,51	11,48	11,56	11,61	11,65	11,62`;

// ---------------------------------------------------------------------------- modules
const MODULES = [
  {
    id: 'wall', n: '01', title: 'Толщинометрия и ресурс', short: 'Толщина и ресурс',
    sub: 'Отбраковочная толщина, допускаемое давление, скорость коррозии и остаточный ресурс по замерам УЗТ',
    chip: () => (PROFILE.wall.method === 'rd' ? 'ГОСТ 34233.2 · 32388 · РД 03-421-01' : 'ГОСТ 34233.2 · ASME B31.3'),
    defaults: { object: 'Обечайка корпуса сосуда В-1', kind: 'cylinder', D: '1600', H: '400', alpha: '30', K: '0.45', Dp: '', holes: '0', p: '1,6', sigma: '147', steel: '20', T: '20', product: 'sheet', resource: '200000', phi: '1', mode: 'formula', sR: '', s0: '14', years: '18', c: '0', conf: '0.95', lifeMethod: '', history: '', plusTol: '0', K1: '', K2: '', cDesign: '2', readings: DEMO_GRID },
    form: (v) => `
      <label class="f"><span>Элемент</span><input name="object" value="${esc(v.object)}"></label>
      <div class="seg" data-seg="mode"><button data-v="formula" class="${v.mode === 'formula' ? 'on' : ''}">s_R по формуле</button><button data-v="given" class="${v.mode === 'given' ? 'on' : ''}">s_R задана</button></div>
      <div data-show="mode=formula">
        <label class="f"><span>Тип элемента</span><select name="kind">${Object.entries(I.SHELLS).map(([k, s]) => `<option value="${k}" ${v.kind === k ? 'selected' : ''}>${s.label}</option>`).join('')}</select></label>
        <div class="row2"><label class="f"><span><span><i class="nt">D</i>, мм</span> <em data-dlabel>${v.kind === 'pipe' ? 'наружный' : 'внутренний'}</em></span><input name="D" class="num" value="${esc(v.D)}"></label>
        <label class="f"><span><span><i class="nt">p</i>, МПа</span></span><input name="p" class="num" value="${esc(v.p)}"></label></div>
        <div data-show="kind=pipe"><p class="hint">Труба: ${PROFILE.wall.pipe === 'gost32388' ? 'ГОСТ 32388-2013, ф. (7.1) t<sub>R</sub> = pD/(2φ[σ] + p) и ф. (7.2) для [p]' : 'ASME B31.3, ф. (3a) t = pD/(2(SEW + pY)), Y = 0,4'}. Формула задаётся профилем норм.</p></div>
        <div data-show="kind=ellipticalHead"><label class="f"><span><span><i class="nt">H</i>, мм</span> <em>высота выпуклой части</em></span><input name="H" class="num" value="${esc(v.H)}"></label></div>
        <div data-show="kind=cone"><label class="f"><span><span><i class="nt">α₁</i>, °</span> <em>половина угла раствора</em></span><input name="alpha" class="num" value="${esc(v.alpha)}"></label></div>
        <div data-show="kind=flatHead">
          <label class="f"><span><span><i class="nt">K</i></span> <em>тип соединения, табл. 4</em></span><select name="K">${I.FLAT_HEAD_K.map(([k, l]) => `<option value="${k}" ${v.K === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div class="row2"><label class="f"><span><span><i class="nt">Dp</i>, мм</span> <em>пусто = D</em></span><input name="Dp" class="num" value="${esc(v.Dp)}"></label>
          <label class="f"><span><span><i class="nt">Σd</i>, мм</span> <em>отверстия</em></span><input name="holes" class="num" value="${esc(v.holes)}"></label></div>
        </div>
${steelFields(v)}
        <div class="row2"><label class="f"><span><span><i class="nt">[σ]</i>, МПа</span></span><input name="sigma" class="num" value="${esc(v.sigma)}"></label>
        <label class="f"><span><span><i class="nt">φ</i></span> <em>шов</em></span><input name="phi" class="num" value="${esc(v.phi)}"></label></div>
        <p class="hint" data-sigmahint>${sigmaHint(v)}</p>
      </div>
      <div data-show="mode=given"><label class="f"><span>Расчётная толщина s_R, мм</span><input name="sR" class="num" value="${esc(v.sR)}"></label></div>
      <div class="row3"><label class="f"><span><span><i class="nt">s₀</i>, мм</span></span><input name="s0" class="num" value="${esc(v.s0)}"></label>
      <label class="f"><span><span><i class="nt">τ</i>, лет</span></span><input name="years" class="num" value="${esc(v.years)}"></label>
      <label class="f"><span><span><i class="nt">c</i>, мм</span></span><input name="c" class="num" value="${esc(v.c)}"></label></div>
      <label class="f"><span>Методика остаточного ресурса</span></label>
      <div class="seg" data-seg="lifeMethod"><button data-v="rd" class="${v.lifeMethod === 'rd' ? 'on' : ''}">РД 03-421-01</button><button data-v="stat" class="${v.lifeMethod === 'stat' ? 'on' : ''}">Статистическая</button></div>
      <div data-show="lifeMethod=rd">
        <label class="f"><span>Предыдущие обследования <em>t, лет от начала эксплуатации; s min, мм</em></span><textarea name="history" rows="3" placeholder="например:&#10;6; 13,1&#10;12; 12,0">${esc(v.history)}</textarea></label>
        <div class="row2"><label class="f"><span><span><i class="nt">C₀</i>, мм</span> <em>плюсовой допуск</em></span><input name="plusTol" class="num" value="${esc(v.plusTol)}"></label>
        <label class="f"><span><span>Прибавка, мм</span> <em>проектная</em></span><input name="cDesign" class="num" value="${esc(v.cDesign)}"></label></div>
        <div class="row2"><label class="f"><span><span><i class="nt">K₁</i></span> <em>0,5–0,75 · пусто = авто</em></span><input name="K1" class="num" placeholder="авто" value="${esc(v.K1)}"></label>
        <label class="f"><span><span><i class="nt">K₂</i></span> <em>0,75–1,0 · пусто = авто</em></span><input name="K2" class="num" placeholder="авто" value="${esc(v.K2)}"></label></div>
        <p class="hint">Без предыдущих обследований скорость коррозии считается по ф. (6.2) от s₀ (K₁, K₂ не применяются), с одним — по ф. (6.3), с двумя — по ф. (6.4). За s_ф берётся минимальный замер. Ресурс больше ${PROFILE.wall.lifeCap ?? 10} лет принимается равным ${PROFILE.wall.lifeCap ?? 10} годам${PROFILE.wall.lifeCap ? '' : ' (если ограничение включено в профиле)'}.</p>
      </div>
      <div data-show="lifeMethod=stat"><label class="f"><span>Доверительная вероятность</span><select name="conf">${['0.9', '0.95', '0.99'].map((c) => `<option ${v.conf === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
      <label class="f"><span>Замеры толщины, мм <em>вставьте из Excel</em></span><textarea name="readings" rows="8">${esc(v.readings)}</textarea></label>
      <p class="hint">Один столбец — список замеров. Таблица (строки × столбцы) — строится карта толщин.</p>`,
    run(v) {
      const rows = I.parseTable(v.readings);
      const readings = rows.flat().filter(Number.isFinite);
      let geometry = null;
      if (v.mode === 'formula') {
        geometry = { kind: v.kind, p: numIn(v.p), D: numIn(v.D), sigma: numIn(v.sigma), phi: numIn(v.phi) ?? 1 };
        if (v.kind === 'ellipticalHead') geometry.H = numIn(v.H);
        if (v.kind === 'pipe') geometry.code = PROFILE.wall.pipe ?? 'b31.3';
        if (v.kind === 'cone') geometry.alpha = numIn(v.alpha) ?? 0;
        if (v.kind === 'flatHead') Object.assign(geometry, { K: Number(v.K) || 0.53, Dp: numIn(v.Dp), holes: numIn(v.holes) ?? 0 });
        const { sigma, mat } = materialFor(v, geometry.sigma);
        geometry.sigma = sigma;
        if (mat) geometry.mat = mat;
      }
      const method = v.lifeMethod || PROFILE.wall.method;
      const history = I.parseTable(v.history || '').filter((h) => h.length >= 2 && h.every(Number.isFinite)).map(([years, thickness]) => ({ years, thickness }));
      const input = {
        object: v.object, readings, sInitial: numIn(v.s0), years: numIn(v.years), geometry, sRequired: v.mode === 'given' ? numIn(v.sR) : undefined, c: numIn(v.c) ?? 0, confidence: Number(v.conf),
        method, history, plusTol: numIn(v.plusTol) ?? 0, cDesign: numIn(v.cDesign) ?? 2, K1: numIn(v.K1) ?? PROFILE.wall.K1, K2: numIn(v.K2) ?? PROFILE.wall.K2,
        lifeCap: PROFILE.wall.lifeCap ?? undefined, maxInterval: PROFILE.wall.maxInterval ?? 8,
      };
      const r = I.assessWall(input);
      const grid = rows.length >= 2 && Math.max(...rows.map((x) => x.length)) >= 2 ? rows : null;
      if (grid) r.map = I.thicknessMap(grid, r.sReject, input.sInitial);
      return { dark: I.wallSection(input, r, { theme: 'dark', grid, ...PROF() }), light: () => I.wallSection(input, r, { theme: 'light', grid, ...PROF() }) };
    },
  },
  {
    id: 'pitting', n: '02', title: 'Питтинг: статистика экстремумов', short: 'Питтинг',
    sub: 'Прогноз максимальной глубины язв на всей поверхности по выборке участков (распределение Гумбеля)',
    chip: () => (PROFILE.id === 'ru' ? 'ASTM G46 · ГОСТ 9.908' : 'ASTM G46 · Gumbel'),
    defaults: { object: 'Днище нижнее, внутренняя поверхность', sampleArea: '0,01', totalArea: '6', wall: '11,1', sReject: '8,76', years: '18', method: 'lsq', growth: '', maxima: '0,62\n0,85\n0,74\n1,02\n0,55\n0,81\n0,93\n0,70\n0,78\n1,08' },
    form: (v) => `
      <label class="f"><span>Элемент</span><input name="object" value="${esc(v.object)}"></label>
      <div class="row2"><label class="f"><span>Участок, м²</span><input name="sampleArea" class="num" value="${esc(v.sampleArea)}"></label>
      <label class="f"><span>Вся пов-ть, м²</span><input name="totalArea" class="num" value="${esc(v.totalArea)}"></label></div>
      <div class="row3"><label class="f"><span>s факт, мм</span><input name="wall" class="num" value="${esc(v.wall)}"></label>
      <label class="f"><span>s отбр, мм</span><input name="sReject" class="num" value="${esc(v.sReject)}"></label>
      <label class="f"><span>τ, лет</span><input name="years" class="num" value="${esc(v.years)}"></label></div>
      <div class="seg" data-seg="method"><button data-v="lsq" class="${v.method === 'lsq' ? 'on' : ''}">МНК (ASTM G46)</button><button data-v="moments" class="${v.method === 'moments' ? 'on' : ''}">Метод моментов</button></div>
      <label class="f"><span>Модель роста глубины язв</span></label>
      <div class="seg" data-seg="growth"><button data-v="linear" class="${(v.growth || PROFILE.pitting?.growth) !== 'power' ? 'on' : ''}">Линейная</button><button data-v="power" class="${(v.growth || PROFILE.pitting?.growth) === 'power' ? 'on' : ''}">Степенная, m = 1/3</button></div>
      <p class="hint" data-show="growth=power">h = C·t<sup>1/3</sup> — РД 03-421-01, п. 4.3.2. Менее консервативна, чем линейная: применяйте при обоснованной кинетике.</p>
      <label class="f"><span>Макс. глубина на каждом участке, мм</span><textarea name="maxima" rows="10">${esc(v.maxima)}</textarea></label>
      <p class="hint">Измерьте самую глубокую язву на каждом из k одинаковых участков (рекомендуется k ≥ 6).</p>`,
    run(v) {
      const input = { object: v.object, maxima: I.parseNumbers(v.maxima), sampleArea: numIn(v.sampleArea), totalArea: numIn(v.totalArea), wall: numIn(v.wall), sReject: numIn(v.sReject) ?? 0, years: numIn(v.years), method: v.method, growth: (v.growth || PROFILE.pitting?.growth) === 'power' ? 'power' : 'linear' };
      const r = I.assessPitting(input);
      return { dark: I.pittingSection(input, r, { theme: 'dark', ...PROF() }), light: () => I.pittingSection(input, r, { theme: 'light', ...PROF() }) };
    },
  },
  {
    id: 'vibration', n: '03', title: 'Вибродиагностика', short: 'Вибрация',
    sub: 'СКЗ виброскорости и зоны ISO, спектр огибающей с автоподбором полосы, дефекты подшипников, дисбаланс и расцентровка',
    chip: () => PROFILE.refs.vibrationShort,
    heavy: true,
    defaults: { object: 'Насос Н-1, подшипник 1 (вертикаль)', source: 'demo', demo: 'outer', fs: '25600', unit: 'g', scale: '1', column: '0', rpm: '1797', bearing: '6205-2RS (SKF)', n: '9', d: '7,94', D: '39,04', angle: '0', group: '2', foundation: 'rigid', band: 'auto', lo: '2000', hi: '6000' },
    form: (v, st) => `
      <label class="f"><span>Агрегат / точка</span><input name="object" value="${esc(v.object)}"></label>
      <div class="seg" data-seg="source"><button data-v="demo" class="${v.source === 'demo' ? 'on' : ''}">Демо-сигнал</button><button data-v="file" class="${v.source === 'file' ? 'on' : ''}">Свой файл</button></div>
      <div data-show="source=demo"><label class="f"><span>Состояние подшипника</span><select name="demo">${[['outer', 'Дефект наружного кольца'], ['inner', 'Дефект внутреннего кольца'], ['ball', 'Дефект тел качения'], ['none', 'Исправный']].map(([k, l]) => `<option value="${k}" ${v.demo === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div data-show="source=file">
        <div class="drop" data-drop>${st.file ? `<b>${esc(st.file.name)}</b><br>${esc(st.file.info)}` : '<b>Перетащите WAV или CSV</b><br>или нажмите, чтобы выбрать'}</div>
        <input type="file" accept=".wav,.csv,.txt" data-file hidden>
        <div class="row3"><label class="f"><span>fs, Гц</span><input name="fs" class="num" value="${esc(v.fs)}"></label>
        <label class="f"><span>Масштаб</span><input name="scale" class="num" value="${esc(v.scale)}"></label>
        <label class="f"><span>Столбец</span><input name="column" class="num" value="${esc(v.column)}"></label></div>
        <label class="f"><span>Величина</span><select name="unit">${[['g', 'Виброускорение, g'], ['ms2', 'Виброускорение, м/с²'], ['mms', 'Виброскорость, мм/с']].map(([k, l]) => `<option value="${k}" ${v.unit === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <p class="hint">WAV: масштаб = значение полной шкалы (±1,0) в выбранных единицах. Для WAV частота берётся из файла.</p>
      </div>
      <div class="sep"></div>
      <label class="f"><span>Частота вращения, об/мин</span><input name="rpm" class="num" value="${esc(v.rpm)}"></label>
      <label class="f"><span>Подшипник</span><select name="bearing">${[...Object.keys(I.BEARINGS), 'вручную'].map((k) => `<option ${v.bearing === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <div data-show="bearing=вручную"><div class="row2"><label class="f"><span>Тел качения z</span><input name="n" class="num" value="${esc(v.n)}"></label><label class="f"><span>Угол α, °</span><input name="angle" class="num" value="${esc(v.angle)}"></label></div>
      <div class="row2"><label class="f"><span>Ø тела d, мм</span><input name="d" class="num" value="${esc(v.d)}"></label><label class="f"><span>Ø центров D, мм</span><input name="D" class="num" value="${esc(v.D)}"></label></div></div>
      <div class="row2"><label class="f"><span>Группа ISO</span><select name="group"><option value="2" ${v.group === '2' ? 'selected' : ''}>2: 15–300 кВт</option><option value="1" ${v.group === '1' ? 'selected' : ''}>1: 300 кВт–50 МВт</option></select></label>
      <label class="f"><span>Фундамент</span><select name="foundation"><option value="rigid" ${v.foundation === 'rigid' ? 'selected' : ''}>Жёсткий</option><option value="flexible" ${v.foundation === 'flexible' ? 'selected' : ''}>Податливый</option></select></label></div>
      <div class="seg" data-seg="band"><button data-v="auto" class="${v.band === 'auto' ? 'on' : ''}">Полоса: авто</button><button data-v="manual" class="${v.band === 'manual' ? 'on' : ''}">Вручную</button></div>
      <div data-show="band=manual" class="row2"><label class="f"><span>От, Гц</span><input name="lo" class="num" value="${esc(v.lo)}"></label><label class="f"><span>До, Гц</span><input name="hi" class="num" value="${esc(v.hi)}"></label></div>`,
    run(v, st) {
      let samples, fs, unit;
      if (v.source === 'demo') {
        const key = `demo:${v.demo}:${v.rpm}:${v.bearing}`;
        if (st.demoKey !== key) {
          const bearing = I.BEARINGS[v.bearing] ?? I.BEARINGS['6205-2RS (SKF)'];
          st.demoSig = I.demoSignal({ defect: v.demo, rpm: numIn(v.rpm) || 1797, bearing });
          st.demoKey = key;
        }
        ({ samples, fs } = st.demoSig); unit = 'g';
      } else {
        if (!st.file) throw new Error('Загрузите файл записи (WAV или CSV) или выберите демо-сигнал');
        const scale = numIn(v.scale) ?? 1;
        if (st.file.wav) { fs = st.file.wav.fs; samples = Float64Array.from(st.file.wav.channels[0], (x) => x * scale); }
        else { fs = numIn(v.fs); samples = I.parseNumbers(st.file.text, numIn(v.column) ?? 0).map((x) => x * scale); }
        unit = v.unit;
      }
      const bearing = v.bearing === 'вручную' ? { n: numIn(v.n), d: numIn(v.d), D: numIn(v.D), angle: numIn(v.angle) ?? 0 } : I.BEARINGS[v.bearing];
      const input = { object: v.object, fs, unit, rpm: numIn(v.rpm), bearing, bearingName: v.bearing === 'вручную' ? null : v.bearing, group: Number(v.group), foundation: v.foundation, band: v.band === 'manual' ? [numIn(v.lo), numIn(v.hi)] : undefined };
      const r = I.analyzeVibration(samples, input);
      return { dark: I.vibrationSection(input, r, { theme: 'dark', ...PROF() }), light: () => I.vibrationSection(input, r, { theme: 'light', ...PROF() }), r, samples };
    },
  },
  {
    id: 'fatigue', n: '04', title: 'Усталость: Rainflow + Майнер', short: 'Усталость',
    sub: 'Схематизация нагружения методом «дождя», допускаемое число циклов по ГОСТ 34233.6 или кривым EN 1993-1-9, остаточный ресурс',
    chip: () => (PROFILE.id === 'ru' ? `ГОСТ 25.101 · ${PROFILE.fatigue?.curve === 'gost34233' ? 'ГОСТ 34233.6' : 'EN 1993-1-9'}` : 'ASTM E1049 · EN 1993-1-9'),
    defaults: { object: 'Узел врезки штуцера Ду150', curve: '', lcfSteel: 'carbon', Rm: '410', lcfT: '20', category: '71', gamma: '1', C: '2e12', m: '3', limit: '0', scale: '1,25', blockHours: '24', served: '15', dlim: '1', gate: '0', series: '' },
    form: (v) => `
      <label class="f"><span>Элемент / узел</span><input name="object" value="${esc(v.object)}"></label>
      <div class="seg" data-seg="curve"><button data-v="gost34233" class="${v.curve === 'gost34233' ? 'on' : ''}">ГОСТ 34233.6</button><button data-v="ec3" class="${v.curve === 'ec3' ? 'on' : ''}">EN 1993-1-9</button><button data-v="basquin" class="${v.curve === 'basquin' ? 'on' : ''}">Своя кривая</button></div>
      <div data-show="curve=gost34233">
        <label class="f"><span>Материал <em>табл. 3</em></span><select name="lcfSteel">${Object.entries(I.GOST_LCF_STEELS).map(([k, st]) => `<option value="${k}" ${v.lcfSteel === k ? 'selected' : ''}>${st.label[0].toUpperCase() + st.label.slice(1)} (до ${st.T} °C)</option>`).join('')}</select></label>
        <div class="row2"><label class="f"><span><span><i class="nt">R<sub>m/t</sub></i>, МПа</span> <em>при t</em></span><input name="Rm" class="num" value="${esc(v.Rm)}"></label>
        <label class="f"><span><span><i class="nt">t</i>, °C</span> <em>расчётная</em></span><input name="lcfT" class="num" value="${esc(v.lcfT)}"></label></div>
        <p class="hint">[N] = (1/n<sub>N</sub>)·(A·C<sub>t</sub>/(σ<sub>a</sub> − B/n<sub>σ</sub>))², σ<sub>a</sub> = Δσ/2, B = 0,4·R<sub>m/t</sub>, C<sub>t</sub> = (2300 − t)/2300, n<sub>N</sub> = 10, n<sub>σ</sub> = 2 — ф. (13); повреждения суммируются по ф. (3). Подставляйте условные упругие напряжения с учётом концентрации (Kσ).</p>
      </div>
      <div data-show="curve=ec3" class="row2"><label class="f"><span>Категория, МПа</span><select name="category">${I.EC3_CATEGORIES.map((c) => `<option ${String(c) === v.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="f"><span>γMf</span><select name="gamma">${['1', '1.15', '1.35'].map((g) => `<option ${g === v.gamma ? 'selected' : ''}>${g}</option>`).join('')}</select></label></div>
      <div data-show="curve=basquin" class="row3"><label class="f"><span>C</span><input name="C" class="num" value="${esc(v.C)}"></label><label class="f"><span>m</span><input name="m" class="num" value="${esc(v.m)}"></label><label class="f"><span>Δσ_lim</span><input name="limit" class="num" value="${esc(v.limit)}"></label></div>
      <div class="row2"><label class="f"><span>Коэф. к σ <em>Kσ</em></span><input name="scale" class="num" value="${esc(v.scale)}"></label>
      <label class="f"><span>Блок = часов</span><input name="blockHours" class="num" value="${esc(v.blockHours)}"></label></div>
      <div class="row3"><label class="f"><span>Наработка, лет</span><input name="served" class="num" value="${esc(v.served)}"></label>
      <label class="f"><span>D допуст.</span><input name="dlim" class="num" value="${esc(v.dlim)}"></label>
      <label class="f"><span>Фильтр, МПа</span><input name="gate" class="num" value="${esc(v.gate)}"></label></div>
      <label class="f"><span>История напряжений σ(t), МПа <em>пусто = демо</em></span><textarea name="series" rows="7" placeholder="Вставьте столбец значений из Excel или регистратора. Пусто — суточный цикл сосуда (демо).">${esc(v.series)}</textarea></label>`,
    run(v) {
      let series = I.parseNumbers(v.series);
      if (!series.length) series = I.demoStress();
      if (series.length < 3) throw new Error('Нужно хотя бы 3 значения напряжений');
      const kind = v.curve || PROFILE.fatigue?.curve || 'ec3';
      const curve = kind === 'basquin' ? { type: 'basquin', C: numIn(v.C), m: numIn(v.m), limit: numIn(v.limit) ?? 0 }
        : kind === 'gost34233' ? { type: 'gost34233', steel: v.lcfSteel || 'carbon', Rm: numIn(v.Rm), T: numIn(v.lcfT) ?? 20 }
        : { type: 'ec3', category: Number(v.category), gammaMf: Number(v.gamma) };
      const input = { object: v.object, curve, scale: numIn(v.scale) ?? 1, blockHours: numIn(v.blockHours) ?? 24, servedYears: numIn(v.served) ?? 0, damageLimit: numIn(v.dlim) ?? 1, gate: numIn(v.gate) ?? 0 };
      const r = I.fatigueLife(series, input);
      const scaled = input.scale !== 1 ? series.map((x) => x * input.scale) : series;
      return { dark: I.fatigueSection(input, r, scaled, { theme: 'dark', ...PROF() }), light: () => I.fatigueSection(input, r, scaled, { theme: 'light', ...PROF() }) };
    },
  },
  {
    id: 'nozzle', n: '05', title: 'Укрепление отверстий', short: 'Штуцеры',
    sub: 'Поверочный расчёт узла врезки штуцера по фактическим толщинам: d₀, баланс площадей, [p] с отверстием и ресурс по коррозии',
    chip: 'ГОСТ 34233.3',
    defaults: { object: 'Штуцер N3 Ду250 (вход продукта)', p: '1,6', kind: 'cylinder', D: '1600', H: '400', x: '0', alpha: '30', s: '11,2', c: '0', steel: '20', T: '20', product: 'sheet', resource: '200000', sigma: '147', phi: '1', d: '250', s1: '8', cs: '0', l1: '200', l3: '0', sigma1: '', pad: 'yes', s2: '10', l2: '100', sigma2: '', Lk: '', rate: '0,15', rate1: '0,1' },
    form: (v) => `
      <label class="f"><span>Узел врезки</span><input name="object" value="${esc(v.object)}"></label>
      <label class="f"><span>Укрепляемый элемент</span><select name="kind">${Object.entries(I.NOZZLE_SHELLS).map(([k, l]) => `<option value="${k}" ${v.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="row2"><label class="f"><span><span><i class="nt">D</i>, мм</span> <em>внутр.</em></span><input name="D" class="num" value="${esc(v.D)}"></label>
      <label class="f"><span><span><i class="nt">p</i>, МПа</span></span><input name="p" class="num" value="${esc(v.p)}"></label></div>
      <div class="row2">
      <label class="f"><span><span><i class="nt">s</i>, мм</span> <em>факт</em></span><input name="s" class="num" value="${esc(v.s)}"></label>
      <label class="f"><span><span><i class="nt">c</i>, мм</span></span><input name="c" class="num" value="${esc(v.c)}"></label></div>
      <div data-show="kind=ellipticalHead" class="row2"><label class="f"><span><span><i class="nt">H</i>, мм</span></span><input name="H" class="num" value="${esc(v.H)}"></label><label class="f"><span><span><i class="nt">x</i>, мм</span> <em>от оси</em></span><input name="x" class="num" value="${esc(v.x)}"></label></div>
      <div data-show="kind=cone"><label class="f"><span><span><i class="nt">α</i>, °</span> <em>половина угла</em></span><input name="alpha" class="num" value="${esc(v.alpha)}"></label></div>
${steelFields(v)}
      <div class="row2"><label class="f"><span><span><i class="nt">[σ]</i>, МПа</span> <em>стенка</em></span><input name="sigma" class="num" value="${esc(v.sigma)}"></label>
      <label class="f"><span><span><i class="nt">φ</i></span> <em>шов в зоне</em></span><input name="phi" class="num" value="${esc(v.phi)}"></label></div>
      <p class="hint" data-sigmahint>${sigmaHint(v)}</p>
      <div class="sep"></div>
      <div class="row3"><label class="f"><span><span><i class="nt">d</i>, мм</span> <em>внутр.</em></span><input name="d" class="num" value="${esc(v.d)}"></label>
      <label class="f"><span><span><i class="nt">s₁</i>, мм</span> <em>факт</em></span><input name="s1" class="num" value="${esc(v.s1)}"></label>
      <label class="f"><span><span><i class="nt">cs</i>, мм</span></span><input name="cs" class="num" value="${esc(v.cs)}"></label></div>
      <div class="row3"><label class="f"><span><span><i class="nt">l₁</i>, мм</span> <em>наруж.</em></span><input name="l1" class="num" value="${esc(v.l1)}"></label>
      <label class="f"><span><span><i class="nt">l₃</i>, мм</span> <em>внутр.</em></span><input name="l3" class="num" value="${esc(v.l3)}"></label>
      <label class="f"><span><span><i class="nt">[σ]₁</i>, МПа</span></span><input name="sigma1" class="num" placeholder="как стенка" value="${esc(v.sigma1)}"></label></div>
      <div class="seg" data-seg="pad"><button data-v="no" class="${v.pad !== 'yes' ? 'on' : ''}">Без кольца</button><button data-v="yes" class="${v.pad === 'yes' ? 'on' : ''}">Накладное кольцо</button></div>
      <div data-show="pad=yes" class="row3"><label class="f"><span><span><i class="nt">s₂</i>, мм</span></span><input name="s2" class="num" value="${esc(v.s2)}"></label>
      <label class="f"><span><span><i class="nt">l₂</i>, мм</span> <em>ширина</em></span><input name="l2" class="num" value="${esc(v.l2)}"></label>
      <label class="f"><span><span><i class="nt">[σ]₂</i>, МПа</span></span><input name="sigma2" class="num" placeholder="как стенка" value="${esc(v.sigma2)}"></label></div>
      <div class="row3"><label class="f"><span><span><i class="nt">v</i> стенки</span></span><input name="rate" class="num" value="${esc(v.rate)}"></label>
      <label class="f"><span><span><i class="nt">v₁</i> штуцера</span></span><input name="rate1" class="num" value="${esc(v.rate1)}"></label>
      <label class="f"><span><span><i class="nt">Lк</i>, мм</span></span><input name="Lk" class="num" value="${esc(v.Lk)}"></label></div>
      <p class="hint">Толщины — фактические (по УЗТ); прибавку c задайте только на будущий износ. Скорости коррозии v, v₁ — в мм/год (из модуля 01). Lк — расстояние до ближайшего узла (днище, кольцо жёсткости, опора). Отверстие одиночное, штуцер радиальный.</p>`,
    run(v) {
      const { sigma, mat } = materialFor(v, numIn(v.sigma));
      const shell = { kind: v.kind, D: numIn(v.D), s: numIn(v.s), c: numIn(v.c) ?? 0, sigma, phi: numIn(v.phi) ?? 1 };
      if (v.kind === 'ellipticalHead') Object.assign(shell, { H: numIn(v.H), x: numIn(v.x) ?? 0 });
      if (v.kind === 'cone') shell.alpha = numIn(v.alpha) ?? 0;
      const nozzle = { d: numIn(v.d), s1: numIn(v.s1), cs: numIn(v.cs) ?? 0, l1: numIn(v.l1), l3: numIn(v.l3) ?? 0, sigma1: numIn(v.sigma1) };
      const pad = v.pad === 'yes' ? { s2: numIn(v.s2), l2: numIn(v.l2), sigma2: numIn(v.sigma2) } : null;
      const input = { object: v.object, p: numIn(v.p), shell, nozzle, pad, Lk: numIn(v.Lk), rate: numIn(v.rate), rate1: numIn(v.rate1) };
      if (mat) input.sigmaRef = `[σ] = ${String(mat.sigma).replace('.', ',')} МПа: ${mat.steel}, ${numIn(v.T) ?? 20} °C — ${mat.ref}`;
      const r = I.assessNozzle(input);
      return { dark: I.nozzleSection(input, r, { theme: 'dark' }), light: () => I.nozzleSection(input, r, { theme: 'light' }) };
    },
  },
];

// ---------------------------------------------------------------------------- rendering helpers
function kpisHtml(kpis) {
  return `<div class="kpis">${kpis.map((k) => `<div class="kpi ${esc(k.status ?? '')}"><div class="l">${esc(k.label)}</div><div class="v">${esc(k.value)}<small>${esc(k.unit)}</small></div></div>`).join('')}</div>`;
}
function verdictHtml(s) {
  return `<div class="verdict"><span class="st ${s.status}">${ST[s.status]}</span><p>${esc(s.verdict)}</p></div>`;
}
const findingsHtml = (f) => (f.length ? `<div class="card"><h4>Выявлено</h4><ul class="findings">${f.map((x) => `<li class="${esc(x.level)}">${esc(x.text)}</li>`).join('')}</ul></div>` : '');
const chartCard = (c) => `<div class="card"><h4>${esc(c.title)}</h4>${c.svg}</div>`;
const tableHtml = (rows, title = 'Исходные данные и промежуточные величины') => `<div class="card"><h4>${title}</h4><table class="kv">${rows.map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</table></div>`;

function vibrationExtras(res) {
  const r = res.r, L = r.iso.limits;
  const max = Math.max(L[2] * 1.4, r.vrms * 1.15);
  const pct = (v) => `${Math.min(100, (v / max) * 100)}%`;
  const gauge = `<div class="card"><h4>Общий уровень · ${esc(PROFILE.refs.vibrationShort)} <em>группа ${esc(res.input?.group ?? 2)} · ${res.input?.foundation === 'flexible' ? 'податливый' : 'жёсткий'} фундамент</em></h4>
    <div class="gauge-wrap"><div class="gauge">
      <div class="gauge-z" style="left:0;width:${pct(L[0])};background:rgba(52,211,153,.55)"></div>
      <div class="gauge-z" style="left:${pct(L[0])};width:calc(${pct(L[1])} - ${pct(L[0])});background:rgba(52,211,153,.25)"></div>
      <div class="gauge-z" style="left:${pct(L[1])};width:calc(${pct(L[2])} - ${pct(L[1])});background:rgba(251,191,36,.45)"></div>
      <div class="gauge-z" style="left:${pct(L[2])};right:0;background:rgba(251,113,133,.5)"></div>
    </div>
    <div class="gauge-needle" style="left:${pct(r.vrms)}"><span>${I.num(r.vrms)} мм/с</span></div>
    <span class="gauge-lbl" style="left:${pct(L[0] / 2)}">A</span><span class="gauge-lbl" style="left:calc((${pct(L[0])} + ${pct(L[1])}) / 2)">B</span><span class="gauge-lbl" style="left:calc((${pct(L[1])} + ${pct(L[2])}) / 2)">C</span><span class="gauge-lbl" style="left:calc((${pct(L[2])} + 100%) / 2)">D</span></div></div>`;
  let snr = '';
  if (r.bearing) {
    snr = `<div class="card"><h4>Подшипник · огибающая <em>SNR гармоник 1× 2× 3×, дБ</em></h4>${Object.entries(r.bearing).map(([k, b]) => `
      <div class="snr"><div><b>${k}${k === 'BSF' ? '×2' : ''}</b> <span style="color:var(--muted)">${I.num(b.F, 1)} Гц</span><br><span style="color:var(--dim);font-size:11.5px">${esc(b.label)}</span></div>
      <div class="bars">${[0, 1, 2].map((i) => { const h = b.hits[i]; const w = h ? Math.max(4, Math.min(100, (h.snr / 40) * 100)) : 0; return `<div class="bar ${h?.hit ? 'hit' : ''}" title="${h ? `${h.h}×: ${I.num(h.snr, 1)} дБ (порог ${I.num(h.thr + 1.5, 1)})` : ''}"><i style="width:${w}%"></i></div>`; }).join('')}</div>
      <div class="lv ${b.level}">${b.level === 'fail' ? 'ДЕФЕКТ' : b.level === 'warn' ? 'ПОДОЗР.' : 'НОРМА'}</div></div>`).join('')}</div>`;
  }
  const n = Math.min(res.samples.length, Math.round(r.fs * 0.2));
  const tx = [], ty = [];
  for (let i = 0; i < n; i++) { tx.push((i / r.fs) * 1000); ty.push(res.samples[i]); }
  const wave = `<div class="card"><h4>Временной сигнал <em>первые 200 мс</em></h4>${I.lineChart({ theme: 'dark', h: 170, xLabel: 'мс', yLabel: r.unit === 'mms' ? 'мм/с' : r.unit === 'g' ? 'g' : 'м/с²', series: [{ x: tx, y: ty, color: '#cbd5e1', width: 0.9 }] })}</div>`;
  return { gauge, snr, wave };
}

function renderResult(mod, res, ctx) {
  const s = res.dark;
  let html = kpisHtml(s.kpis) + verdictHtml(s);
  if (mod.id === 'vibration') {
    const x = vibrationExtras({ ...res, input: ctx.values });
    html += `<div class="grid2" style="margin-bottom:14px">${x.gauge.replace('<div class="card">', '<div class="card" style="margin:0">')}${(x.snr || findingsHtml(s.findings)).replace('<div class="card">', '<div class="card" style="margin:0">')}</div>`;
    if (x.snr) html += findingsHtml(s.findings);
    html += s.charts.slice(1).map(chartCard).join('') + x.wave + tableHtml(s.table);
  } else {
    html += findingsHtml(s.findings);
    html += s.charts.map(chartCard).join('');
    html += tableHtml(s.table);
  }
  return `<div class="fade">${html}</div>`;
}

// ---------------------------------------------------------------------------- app
const OLD_BASIS = 'ФНП «Правила проведения экспертизы промышленной безопасности» (приказ Ростехнадзора № 420 от 20.10.2020)';
function loadMeta() {
  const base = { number: 'ЭПБ-0001/2026', date: new Date().toISOString().slice(0, 10), city: '', title: I.DEFAULT_TITLE, organization: 'ООО «Экспертная организация»', license: '', head: '', expert: '', expertId: '', experts: '', customer: '', opo: '', object: 'Сосуд В-1, рег. № 12345', objectInfo: '', purpose: I.DEFAULT_PURPOSE, basis: I.DEFAULT_BASIS, documents: '', works: '', term: '', appendices: '' };
  const saved = LS.get('meta', null) ?? {};
  if (saved.basis === OLD_BASIS) delete saved.basis; // v1.0 default → full list of NPA
  for (const k of Object.keys(saved)) if (saved[k] == null) delete saved[k];
  return { ...base, ...saved };
}
const META_GROUPS = [
  ['Реквизиты заключения', ['number', 'date', 'city', 'title']],
  ['Экспертная организация и эксперты', ['organization', 'license', 'head', 'expert', 'expertId', 'experts']],
  ['Объект и заказчик', ['customer', 'opo', 'object', 'objectInfo', 'purpose']],
  ['НПА, документы, мероприятия', ['basis', 'documents', 'works', 'appendices']],
  ['Срок эксплуатации', ['term']],
];

/** SVG → PNG (2×) through a canvas, for the Word fallback image. */
function rasterizeSvg(svg, w, h) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const k = 2, c = document.createElement('canvas');
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(async (b) => resolve(b ? new Uint8Array(await b.arrayBuffer()) : null), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

export function mountInspectra(root, opts = {}) {
  const online = Boolean(opts.demo); // public site demo: always watermarked, no license UI
  let lic = online ? null : I.checkLicense(LS.get('license', ''));
  let demo = online || !lic.valid; // full version without a valid license prints like the demo
  const verifyUrl = opts.verifyUrl ?? (typeof location !== 'undefined' && /^https?:/.test(location.protocol) && !/localhost|127\.0\.0\.1/.test(location.host) ? `${location.origin}/#verify` : 'https://inspectra-ivory.vercel.app/#verify');
  const state = {
    tab: opts.tab ?? 'wall',
    values: Object.fromEntries(MODULES.map((m) => [m.id, { ...m.defaults, ...(LS.get(`v.${m.id}`) ?? {}) }])),
    extra: Object.fromEntries(MODULES.map((m) => [m.id, {}])),
    last: {}, status: {},
    sections: LS.get('sections', []),
    meta: loadMeta(),
    conclusion: LS.get('conclusion', ''),
    key: LS.get('expertKey', null),
    sign: LS.get('sign', true),
  };

  root.classList.add('ix');
  root.innerHTML = `
    <nav class="ix-nav">
      <div class="ix-brand"><i></i>INSPECTRA</div>
      <label class="ix-prof" title="Профиль норм: какие стандарты и методики применяются в расчётах и попадают в заключение"><span>Нормы</span><select data-profile></select></label>
      <div class="ix-grp">Расчёты</div>
      ${MODULES.map((m) => `<button class="ix-tab" data-tab="${m.id}"><b>${m.n}</b><span>${m.short}</span><span class="ix-dot" data-dot="${m.id}"></span></button>`).join('')}
      <div class="ix-grp">Документ</div>
      <button class="ix-tab" data-tab="report"><b>${String(MODULES.length + 1).padStart(2, '0')}</b><span>Заключение</span><span class="ix-count" data-count>${state.sections.length}</span></button>
      <button class="ix-tab" data-tab="verify"><b>${String(MODULES.length + 2).padStart(2, '0')}</b><span>Проверка печати</span><span></span></button>
      <div class="ix-navfoot">v${I.VERSION} · офлайн<br>данные не покидают устройство<span data-licfoot></span></div>
    </nav>
    <div class="ix-main" data-main></div>`;
  const main = root.querySelector('[data-main]');
  const fv = LS.get('v.fatigue');
  if (fv && !('lcfSteel' in fv)) state.values.fatigue.curve = ''; // saved before 1.4: follow the profile
  if (!state.values.wall.lifeMethod) state.values.wall.lifeMethod = PROFILE.wall.method;
  if (!state.values.fatigue.curve) state.values.fatigue.curve = PROFILE.fatigue?.curve ?? 'ec3';
  const profSel = root.querySelector('[data-profile]');
  const fillProfiles = () => {
    let org = null;
    try { org = LS.get('profileOrg', null) && I.importProfile(LS.get('profileOrg', null)); } catch { org = null; }
    profSel.innerHTML = [['ru', 'РФ · ГОСТ, РД'], ['intl', 'ISO · ASTM · EN'], ...(org ? [['org', `Орг.: ${org.label}`.slice(0, 28)]] : [])]
      .map(([k, l]) => `<option value="${k}" ${profileKey() === k ? 'selected' : ''}>${esc(l)}</option>`).join('');
  };
  const applyProfile = (key, quiet = false) => {
    PROFILE = key === 'org' ? I.importProfile(LS.get('profileOrg', null)) : I.resolveProfile(key);
    LS.set('profile', key);
    state.values.wall.lifeMethod = PROFILE.wall.method;
    state.values.pitting.growth = '';
    state.values.fatigue.curve = PROFILE.fatigue?.curve ?? 'ec3';
    LS.set('v.wall', state.values.wall); LS.set('v.pitting', state.values.pitting); LS.set('v.fatigue', state.values.fatigue);
    fillProfiles();
    if (!quiet) toast(`Нормы: ${PROFILE.label}. Добавленные разделы не меняются — пересчитайте их при необходимости`);
    setTab(state.tab);
  };
  fillProfiles();
  profSel.onchange = (e) => applyProfile(e.target.value);

  const toastEl = document.createElement('div');
  toastEl.className = 'ix-toast';
  document.body.appendChild(toastEl);
  let toastT;
  const toast = (t) => { toastEl.textContent = t; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), 2200); };

  const saveSections = () => { LS.set('sections', state.sections); root.querySelector('[data-count]').textContent = state.sections.length; };
  const download = (name, data, type) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  function setTab(id) {
    state.tab = id;
    root.querySelectorAll('.ix-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === id));
    const mod = MODULES.find((m) => m.id === id);
    if (mod) renderModule(mod);
    else if (id === 'report') renderReport();
    else renderVerify();
  }
  root.querySelectorAll('.ix-tab').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

  // ------------------------------------------------------------------ module view
  function applyShow(scope, v) {
    scope.querySelectorAll('[data-show]').forEach((el) => {
      const [k, val] = el.dataset.show.split('=');
      el.style.display = String(v[k]) === val ? '' : 'none';
    });
    scope.querySelectorAll('[data-show-not]').forEach((el) => {
      const [k, val] = el.dataset.showNot.split('=');
      el.style.display = String(v[k] ?? '') !== val ? '' : 'none';
    });
  }

  function renderModule(mod) {
    const v = state.values[mod.id], st = state.extra[mod.id];
    main.innerHTML = `
      <div class="ix-head"><div class="grow"><h3>${mod.title}</h3><p>${mod.sub}</p></div><span class="ix-chip">${esc(typeof mod.chip === 'function' ? mod.chip() : mod.chip)}</span>
        <div class="btns"><button class="btn gh sm" data-reset>Пример</button><button class="btn pri sm" data-add>＋ В заключение</button></div></div>
      <div class="ix-body"><form class="ix-form" data-form autocomplete="off">${mod.form(v, st)}</form><div class="ix-out" data-out><div class="empty"><span class="spin"></span></div></div></div>`;
    const form = main.querySelector('[data-form]'), out = main.querySelector('[data-out]');
    applyShow(form, v);
    let timer = null;
    const recalc = (delay) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (mod.heavy) out.querySelector('.fade')?.style.setProperty('opacity', '.45');
        requestAnimationFrame(() => setTimeout(() => {
          try {
            const res = mod.run(v, st);
            state.last[mod.id] = res;
            state.status[mod.id] = res.dark.status;
            const dot = root.querySelector(`[data-dot="${mod.id}"]`);
            if (dot) dot.className = `ix-dot ${res.dark.status}`;
            out.innerHTML = renderResult(mod, res, { values: v });
          } catch (e) {
            state.last[mod.id] = null;
            out.innerHTML = `<div class="err">${esc(e.message)}</div>${out.querySelector('.fade')?.outerHTML ?? ''}`;
            out.querySelector('.fade')?.style.setProperty('opacity', '.35');
          }
        }, 0));
      }, delay);
    };
    const onField = (el) => {
      if (!el.name) return;
      v[el.name] = el.value;
      if ((mod.id === 'wall' || mod.id === 'nozzle') && ['steel', 'T', 'product', 'resource', 's0', 's'].includes(el.name)) {
        try { const m = tableStress(v); if (m) { v.sigma = String(m.sigma).replace('.', ','); form.querySelector('[name=sigma]').value = v.sigma; } } catch { /* shown in hint */ }
      }
      if (mod.id === 'wall' || mod.id === 'nozzle') { const h = form.querySelector('[data-sigmahint]'); if (h) h.innerHTML = sigmaHint(v); }
      if (el.name === 'kind') { const d = form.querySelector('[data-dlabel]'); if (d) d.textContent = el.value === 'pipe' ? 'наружный' : 'внутренний'; }
      LS.set(`v.${mod.id}`, v);
      applyShow(form, v);
      recalc(mod.heavy ? 450 : 120);
    };
    form.addEventListener('input', (e) => onField(e.target));
    form.addEventListener('change', (e) => { if (e.target.type !== 'file') onField(e.target); });
    form.addEventListener('submit', (e) => e.preventDefault());
    form.querySelectorAll('[data-seg]').forEach((seg) => seg.querySelectorAll('button').forEach((b) => (b.onclick = (e) => {
      e.preventDefault();
      v[seg.dataset.seg] = b.dataset.v;
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      LS.set(`v.${mod.id}`, v);
      applyShow(form, v);
      recalc(60);
    })));
    // file input (vibration)
    const drop = form.querySelector('[data-drop]'), fileIn = form.querySelector('[data-file]');
    if (drop && fileIn) {
      const load = async (file) => {
        if (!file) return;
        try {
          const buf = new Uint8Array(await file.arrayBuffer());
          if (/\.wav$/i.test(file.name)) {
            const wav = I.decodeWav(buf);
            st.file = { name: file.name, wav, info: `${wav.fs} Гц · ${wav.channels.length} кан. · ${I.num(wav.duration, 2)} с · ${wav.bits} бит` };
            v.fs = String(wav.fs); form.querySelector('[name=fs]').value = v.fs;
          } else {
            const text = new TextDecoder().decode(buf);
            const n = I.parseNumbers(text, numIn(v.column) ?? 0).length;
            st.file = { name: file.name, text, info: `${n} отсчётов · задайте fs` };
          }
          drop.innerHTML = `<b>${esc(st.file.name)}</b><br>${esc(st.file.info)}`;
          recalc(30);
        } catch (e) { toast(e.message); }
      };
      drop.onclick = () => fileIn.click();
      fileIn.onchange = () => load(fileIn.files[0]);
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
      drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); load(e.dataTransfer.files[0]); };
    }
    main.querySelector('[data-reset]').onclick = () => {
      state.values[mod.id] = { ...mod.defaults };
      if (mod.id === 'wall') state.values.wall.lifeMethod = PROFILE.wall.method;
      if (mod.id === 'fatigue') state.values.fatigue.curve = PROFILE.fatigue?.curve ?? 'ec3';
      LS.set(`v.${mod.id}`, state.values[mod.id]);
      renderModule(mod);
    };
    main.querySelector('[data-add]').onclick = () => {
      const res = state.last[mod.id];
      if (!res) return toast('Сначала устраните ошибку во входных данных');
      state.sections.push(res.light());
      saveSections();
      toast(`Раздел «${mod.short}» добавлен в заключение (${state.sections.length})`);
    };
    recalc(0);
  }

  // ------------------------------------------------------------------ report
  function currentDoc() {
    return I.buildReport(state.meta, state.sections, state.conclusion.trim() || undefined, PROF());
  }

  function renderReport() {
    const m = state.meta;
    main.innerHTML = `
      <div class="ix-head"><div class="grow"><h3>Заключение и печать</h3><p>Соберите разделы в документ, опечатайте хешем SHA-256 и подпишите ключом эксперта Ed25519</p></div><span class="ix-chip">SHA-256 · Ed25519</span></div>
      <div class="ix-body ix-wide"><form class="ix-form" data-meta autocomplete="off">
        ${online ? '<div class="note">Онлайн-демо: в документ добавляется водяной знак «ДЕМО». Полная версия печатает без него.</div>' : '<div data-licui></div>'}
        ${META_GROUPS.map(([g, keys], gi) => `<details class="mgrp"${gi === 0 ? ' open' : ''}><summary>${g}</summary>${keys.map((k) => {
          const [, label, kind] = I.META_FIELDS.find((f) => f[0] === k);
          const v = esc(m[k] ?? '');
          return `<label class="f"><span>${esc(label)}</span>${kind === 'text' ? `<textarea name="${k}" rows="${k === 'basis' ? 5 : 3}" class="prose">${v}</textarea>` : `<input name="${k}" ${kind === 'date' ? 'type="date"' : ''} value="${v}">`}</label>`;
        }).join('')}</details>`).join('')}
        <div class="sep"></div>
        <label class="f"><span>Разделы <em>${state.sections.length ? 'порядок можно менять' : ''}</em></span></label>
        <div class="secs" data-secs>${state.sections.length ? state.sections.map((s, i) => `<div class="secrow"><b>${String(i + 1).padStart(2, '0')}</b><div><div class="t">${esc(s.title)}</div><div class="s">${esc(s.object)} · <span class="lv ${s.status}">${ST[s.status]}</span></div></div><div class="ops"><button data-up="${i}" title="Выше">↑</button><button data-down="${i}" title="Ниже">↓</button><button data-del="${i}" title="Удалить">✕</button></div></div>`).join('') : '<p class="hint" style="margin:0">Пока пусто. Выполните расчёт в модулях 01–05 и нажмите «＋ В заключение».</p>'}</div>
        <label class="f"><span>Выводы <em>пусто — по п. 35 ФНП № 420 автоматически</em></span><textarea name="conclusion" rows="6" placeholder="Автоматические выводы по результатам разделов">${esc(state.conclusion)}</textarea></label>
        <div class="sep"></div>
        <details class="mgrp" data-profcard${state.profOpen ? ' open' : ''}><summary>Нормы и профиль организации</summary><div style="padding:0 12px 12px">
          <table class="kv">${[
            ['Профиль', PROFILE.label],
            ['Ресурс 01', PROFILE.wall.method === 'rd' ? `РД 03-421-01, K₁ ${PROFILE.wall.K1 === 'auto' ? 'авто' : String(PROFILE.wall.K1).replace('.', ',')}, K₂ ${PROFILE.wall.K2 === 'auto' ? 'авто' : String(PROFILE.wall.K2).replace('.', ',')}` : 'статистическая модель'],
            ['Предел ресурса', PROFILE.wall.lifeCap ? `${PROFILE.wall.lifeCap} лет` : 'нет'],
            ['Контроль не реже', `${PROFILE.wall.maxInterval ?? 8} лет`],
            ['Вибрация', PROFILE.refs.vibrationShort],
            ['Трубы', PROFILE.wall.pipe === 'gost32388' ? 'ГОСТ 32388-2013' : 'ASME B31.3'],
            ['Счёт циклов', PROFILE.refs.rainflow.split(' (')[0]],
            ['Кривая усталости', PROFILE.fatigue?.curve === 'gost34233' ? 'ГОСТ 34233.6-2017' : 'EN 1993-1-9'],
            ['Питтинг', PROFILE.pitting?.growth === 'power' ? 'степенной рост' : 'линейный рост'],
            ['Отпечаток', I.profileDigest(PROFILE)],
          ].map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</table>
          <p class="hint">Профиль организации — JSON с отличиями от базового профиля: название, K₁/K₂, ограничение прогноза (lifeCap), максимальный интервал контроля (maxInterval), формула трубы (wall.pipe), модель питтинга, кривая усталости (fatigue.curve), формулировки ссылок (refs). Его название и отпечаток попадают в опечатанное заключение.</p>
          <label class="f"><span>Профиль (JSON)</span><textarea data-profjson rows="9" class="prose" spellcheck="false" style="font-family:var(--mono);font-size:12px">${esc(JSON.stringify(I.exportProfile(PROFILE), null, 2))}</textarea></label>
          <div class="btns"><button class="btn pri" data-profapply>Применить</button><button class="btn gh" data-profexport>Скачать .json</button><button class="btn gh" data-profimport>Загрузить .json</button>${LS.get('profileOrg', null) ? '<button class="btn gh" data-profdel>Удалить профиль организации</button>' : ''}</div>
          <input type="file" accept=".json,application/json" data-proffile hidden>
        </div></details>
        <div class="sep"></div>
        <label class="f"><span>Электронная подпись эксперта</span></label>
        <div data-keyui></div>
        <div class="btns" style="margin-top:12px"><button class="btn pri" data-seal ${state.sections.length ? '' : 'disabled'}>Опечатать и скачать</button><button class="btn gh" data-docx ${state.sections.length ? '' : 'disabled'}>Word (.docx)</button><button class="btn gh" data-print ${state.sections.length ? '' : 'disabled'}>Печать / PDF</button><button class="btn gh sm" data-json ${state.sections.length ? '' : 'disabled'}>JSON</button></div>
        <div data-sealres></div>
      </form>
      <div class="ix-out"><div class="paper"><iframe data-preview sandbox="allow-same-origin" title="Предпросмотр заключения"></iframe></div></div></div>`;
    const form = main.querySelector('[data-meta]');
    const preview = main.querySelector('[data-preview]');
    let pt = null;
    const refresh = () => { clearTimeout(pt); pt = setTimeout(() => { preview.srcdoc = I.renderReportHtml(currentDoc(), { demo, verifyUrl, bar: false }); }, 150); };
    form.addEventListener('input', (e) => {
      const el = e.target;
      if (el.name === 'conclusion') { state.conclusion = el.value; LS.set('conclusion', el.value); }
      else if (el.name in state.meta) { state.meta[el.name] = el.value; LS.set('meta', state.meta); }
      refresh();
    });
    form.addEventListener('submit', (e) => e.preventDefault());
    form.querySelectorAll('[data-up],[data-down],[data-del]').forEach((b) => (b.onclick = (e) => {
      e.preventDefault();
      const i = Number(b.dataset.up ?? b.dataset.down ?? b.dataset.del);
      if (b.dataset.del != null) state.sections.splice(i, 1);
      else {
        const j = b.dataset.up != null ? i - 1 : i + 1;
        if (j < 0 || j >= state.sections.length) return;
        [state.sections[i], state.sections[j]] = [state.sections[j], state.sections[i]];
      }
      saveSections(); renderReport();
    }));
    renderKeyUi(form.querySelector('[data-keyui]'));
    if (!online) renderLicUi(form.querySelector('[data-licui]'));
    const setOrg = (json) => {
      const P = I.importProfile(json);
      LS.set('profileOrg', I.exportProfile(P)); state.profOpen = true;
      applyProfile('org', true);
      toast(`Профиль организации «${P.label}» применён · ${I.profileDigest(P)}`);
    };
    form.querySelector('[data-profapply]').onclick = (e) => { e.preventDefault(); try { setOrg(form.querySelector('[data-profjson]').value); } catch (err) { toast(`Профиль не принят: ${err.message}`); } };
    form.querySelector('[data-profexport]').onclick = (e) => { e.preventDefault(); download(`inspectra-profile-${profileKey()}.json`, JSON.stringify(I.exportProfile(PROFILE), null, 2), 'application/json'); };
    const pf = form.querySelector('[data-proffile]');
    form.querySelector('[data-profimport]').onclick = (e) => { e.preventDefault(); pf.click(); };
    pf.onchange = async () => { const f = pf.files[0]; if (!f) return; try { setOrg(await f.text()); } catch (err) { toast(`Профиль не принят: ${err.message}`); } };
    const pd = form.querySelector('[data-profdel]');
    if (pd) pd.onclick = (e) => { e.preventDefault(); LS.set('profileOrg', null); state.profOpen = true; applyProfile(I.DEFAULT_PROFILE, true); toast('Профиль организации удалён, выбраны нормы РФ'); };

    const sealNow = async () => {
      const doc = currentDoc();
      const sealed = await I.sealDocument(doc, state.sign && state.key ? { privateKey: state.key.privateKey, signer: state.meta.expert || undefined } : {});
      return { sealed, html: I.renderReportHtml(sealed, { demo, verifyUrl }) };
    };
    const fname = () => `Заключение_${(state.meta.number || 'inspectra').replace(/[^\p{L}\p{N}\-_.]+/gu, '_')}`;
    const showSeal = (sealed) => {
      main.querySelector('[data-sealres]').innerHTML = `<div class="card fade" style="margin-top:14px"><h4>Документ опечатан</h4><div class="sealcode">${esc(sealed.seal.code)}</div><div class="keybox" style="margin-top:8px">SHA-256 <b>${esc(sealed.seal.hash)}</b>${sealed.seal.sig ? `<br>ЭП Ed25519 · отпечаток <b>${esc(sealed.seal.sig.fingerprint)}</b>` : '<br>без подписи эксперта'}</div></div>`;
    };
    main.querySelector('[data-seal]').onclick = async (e) => {
      e.preventDefault();
      try { const { sealed, html } = await sealNow(); download(`${fname()}.html`, html, 'text/html'); showSeal(sealed); toast(`Опечатано: ${sealed.seal.code}`); } catch (err) { toast(err.message); }
    };
    main.querySelector('[data-docx]').onclick = async (e) => {
      e.preventDefault();
      const btn = e.currentTarget; btn.disabled = true;
      try {
        const { sealed } = await sealNow();
        const bytes = await I.buildDocx(sealed, { demo, verifyUrl, rasterize: rasterizeSvg });
        download(`${fname()}.docx`, bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        showSeal(sealed); toast(`Word-документ готов · печать ${sealed.seal.code}`);
      } catch (err) { toast(err.message); } finally { btn.disabled = false; }
    };
    main.querySelector('[data-print]').onclick = async (e) => {
      e.preventDefault();
      try {
        const { sealed, html } = await sealNow();
        const w = window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank');
        if (!w) download(`${fname()}.html`, html, 'text/html');
        showSeal(sealed);
      } catch (err) { toast(err.message); }
    };
    main.querySelector('[data-json]').onclick = async (e) => {
      e.preventDefault();
      try { const { sealed } = await sealNow(); download(`${fname()}.json`, JSON.stringify(sealed, null, 1), 'application/json'); showSeal(sealed); } catch (err) { toast(err.message); }
    };
    refresh();
  }

  // ------------------------------------------------------------------ license (full version only)
  function updateLicFoot() {
    const el = root.querySelector('[data-licfoot]');
    if (!el || online) return;
    el.innerHTML = lic.valid
      ? `<br><span style="color:var(--ok,#34d399)">● лицензия</span> ${esc(lic.license.licensee ?? lic.license.id)}`
      : '<br><a href="#" data-golic style="color:var(--acc,#ffb020)">● нет лицензии — ввести ключ</a>';
    const go = el.querySelector('[data-golic]');
    if (go) go.onclick = (e) => { e.preventDefault(); setTab('report'); };
  }
  function setLicense(text, quiet = false) {
    const r = I.checkLicense(text);
    if (!r.valid) { if (!quiet) toast(r.message); return false; }
    LS.set('license', r.license.key); lic = r; demo = false; updateLicFoot();
    if (!quiet) toast(`Лицензия активирована: ${r.license.licensee ?? r.license.id}`);
    if (state.tab === 'report') renderReport();
    return true;
  }
  function renderLicUi(box, edit = false) {
    if (!box) return;
    const stored = LS.get('license', '');
    if (lic.valid && !edit) {
      const rows = I.licenseSummary(lic);
      box.innerHTML = `<details class="mgrp"><summary>Лицензия <span class="lv ok" style="margin-left:6px">активна</span></summary><div style="padding:0 12px 12px">
        <table class="kv">${rows.map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</table>
        <p class="hint" style="margin-top:8px">Ключ проверяется офлайн по подписи продавца и хранится только в этом браузере. Сохраните письмо или файл с ключом — он понадобится на другом компьютере.</p>
        <div class="btns"><button class="btn gh sm" data-licchange>Сменить ключ</button><button class="btn gh sm" data-licdel>Удалить с устройства</button></div></div></details>`;
      box.querySelector('[data-licchange]').onclick = (e) => { e.preventDefault(); renderLicUi(box, true); };
      box.querySelector('[data-licdel]').onclick = (e) => {
        e.preventDefault();
        if (!confirm('Удалить лицензионный ключ с этого устройства? Документы снова будут печататься с водяным знаком «ДЕМО».')) return;
        LS.set('license', ''); lic = I.checkLicense(''); demo = true; updateLicFoot(); renderReport();
      };
      return;
    }
    box.innerHTML = `<div class="note"><b>Введите лицензионный ключ.</b> Он показан на странице после оплаты и в разделе «Уже купили?» на сайте (начинается с <code>KS1.</code>). Пока ключа нет, документы печатаются с водяным знаком «ДЕМО», расчёты работают полностью.${stored && !lic.valid ? `<br><span style="color:#fb7185">Сохранённый ключ не принят: ${esc(lic.message)}</span>` : ''}</div>
      <label class="f"><span>Лицензионный ключ</span><textarea data-lickey rows="3" spellcheck="false" placeholder="KS1.eyJ2Ijox…" style="font-family:var(--mono);font-size:12px"></textarea></label>
      <div class="btns" style="margin-bottom:14px"><button class="btn pri sm" data-licok>Активировать</button><button class="btn gh sm" data-licfile>Загрузить из файла</button>${edit ? '<button class="btn gh sm" data-liccancel>Отмена</button>' : ''}</div>
      <input type="file" data-licin accept=".key,.lic,.txt" hidden>`;
    const ta = box.querySelector('[data-lickey]');
    box.querySelector('[data-licok]').onclick = (e) => { e.preventDefault(); setLicense(ta.value); };
    const fin = box.querySelector('[data-licin]');
    box.querySelector('[data-licfile]').onclick = (e) => { e.preventDefault(); fin.click(); };
    fin.onchange = async () => { if (fin.files[0]) setLicense(await fin.files[0].text()); };
    const cancel = box.querySelector('[data-liccancel]');
    if (cancel) cancel.onclick = (e) => { e.preventDefault(); renderLicUi(box); };
  }

  function renderKeyUi(box) {
    const k = state.key;
    box.innerHTML = k
      ? `<div class="keybox">Открытый ключ <b>${esc(k.publicKey)}</b><br>Отпечаток <b data-fp>…</b></div>
         <label class="f" style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" data-sign style="width:auto" ${state.sign ? 'checked' : ''}><span style="margin:0;text-transform:none;letter-spacing:0;font:13px var(--sans);color:var(--text)">Подписывать документы этим ключом</span></label>
         <div class="btns"><button class="btn gh sm" data-export>Сохранить ключ</button><button class="btn gh sm" data-import>Загрузить</button><button class="btn gh sm" data-forget>Удалить</button></div>`
      : `<p class="hint" style="margin:0 0 10px">Ключ создаётся и хранится только на этом устройстве. Открытый ключ можно опубликовать — по нему любой проверит вашу подпись.</p>
         <div class="btns"><button class="btn gh sm" data-gen>Создать ключ эксперта</button><button class="btn gh sm" data-import>Загрузить ключ</button></div>`;
    box.insertAdjacentHTML('beforeend', '<input type="file" data-keyfile accept=".key,.txt" hidden>');
    if (k) I.keyFingerprint(k.publicKey).then((fp) => { const el = box.querySelector('[data-fp]'); if (el) el.textContent = fp; });
    const on = (sel, fn) => { const el = box.querySelector(sel); if (el) el.onclick = (e) => { e.preventDefault(); fn(); }; };
    on('[data-gen]', async () => {
      try { state.key = await I.generateExpertKey(); LS.set('expertKey', state.key); renderKeyUi(box); toast('Ключ создан. Сохраните резервную копию!'); }
      catch (e) { toast(e.message); }
    });
    on('[data-export]', () => download('inspectra-expert.key', `${state.key.privateKey}\n# public: ${state.key.publicKey}\n`, 'text/plain'));
    on('[data-forget]', () => { if (confirm('Удалить ключ с этого устройства? Без резервной копии восстановить его нельзя.')) { state.key = null; LS.set('expertKey', null); renderKeyUi(box); } });
    const fileIn = box.querySelector('[data-keyfile]');
    on('[data-import]', () => fileIn.click());
    fileIn.onchange = async () => {
      try {
        const priv = (await fileIn.files[0].text()).trim().split(/\s+/)[0];
        state.key = { privateKey: priv, publicKey: await I.publicKeyOf(priv) };
        LS.set('expertKey', state.key); renderKeyUi(box); toast('Ключ загружен');
      } catch { toast('Это не ключ Inspectra'); }
    };
    const cb = box.querySelector('[data-sign]');
    if (cb) cb.onchange = () => { state.sign = cb.checked; LS.set('sign', state.sign); };
  }

  // ------------------------------------------------------------------ verify
  function renderVerify() {
    main.innerHTML = `
      <div class="ix-head"><div class="grow"><h3>Проверка подлинности заключения</h3><p>Загрузите файл заключения Inspectra (.html или .json): программа пересчитает хеш и проверит подпись эксперта</p></div><span class="ix-chip">офлайн</span></div>
      <div class="ix-body ix-wide"><div class="ix-form">
        <div class="drop" data-drop style="padding:30px 16px"><b>Перетащите файл заключения</b><br>или нажмите, чтобы выбрать</div>
        <input type="file" data-file accept=".html,.htm,.json" hidden>
        <label class="f"><span>Ожидаемый открытый ключ эксперта <em>необязательно</em></span><input name="pub" data-pub placeholder="например, из реестра или письма эксперта"></label>
        <p class="hint">Проверка выполняется на вашем устройстве. Файл никуда не отправляется.</p>
      </div><div class="ix-out" data-vout><div class="empty">Здесь появится результат проверки<br>и подлинная версия документа</div></div></div>`;
    const drop = main.querySelector('[data-drop]'), fileIn = main.querySelector('[data-file]'), out = main.querySelector('[data-vout]');
    let lastText = null;
    const check = async (text) => {
      lastText = text;
      try {
        const doc = I.extractSealed(text);
        const r = await I.verifyDocument(doc, { publicKey: main.querySelector('[data-pub]').value.trim() || undefined });
        if (r.reason === 'no-seal') throw new Error('В документе нет печати Inspectra');
        const ok = r.ok;
        const lines = [
          r.intact ? '✔ Содержимое совпадает с опечатанным' : '✖ Содержимое изменено после опечатывания',
          r.signed ? (r.signatureValid ? `✔ ЭП эксперта подтверждает печать${r.signer ? ` · ${r.signer}` : ''}` : '✖ ЭП эксперта недействительна') : '— документ без электронной подписи эксперта',
          ...(r.keyMatches === true ? ['✔ Ключ совпадает с ожидаемым'] : r.keyMatches === false ? ['✖ Ключ подписи НЕ совпадает с ожидаемым'] : []),
        ];
        out.innerHTML = `<div class="fade"><div class="verify-res ${ok ? 'ok' : 'fail'}"><div class="ic">${ok ? ICON_OK : ICON_BAD}</div><div><h4>${ok ? 'Документ подлинный' : 'Документ НЕ прошёл проверку'}</h4><p>${lines.map(esc).join('<br>')}</p></div></div>
          <div class="card"><h4>Печать</h4><div class="sealcode">${esc(r.code)}</div><table class="kv" style="margin-top:10px">
            <tr><th>Опечатано</th><td>${esc(new Date(r.at).toLocaleString('ru-RU'))}</td></tr>
            <tr><th>SHA-256 в печати</th><td style="word-break:break-all">${esc(r.expected)}</td></tr>
            <tr><th>SHA-256 пересчитан</th><td style="word-break:break-all;color:${r.intact ? 'var(--ok)' : 'var(--bad)'}">${esc(r.hash)}</td></tr>
            ${r.signed ? `<tr><th>Открытый ключ</th><td style="word-break:break-all">${esc(r.publicKey)}</td></tr><tr><th>Отпечаток ключа</th><td>${esc(r.fingerprint)}</td></tr>` : ''}
            <tr><th>Документ</th><td>${esc(doc.meta?.number ? `№ ${doc.meta.number} от ${doc.meta.date}` : doc.meta?.date ?? '')} · ${esc(doc.meta?.object ?? '')}</td></tr>
          </table></div>
          <div class="card"><h4>Подлинная версия <em>восстановлена из опечатанных данных</em></h4><div class="paper"><iframe sandbox title="Подлинная версия" data-auth></iframe></div></div></div>`;
        out.querySelector('[data-auth]').srcdoc = I.renderReportHtml(doc, { verifyUrl, bar: false });
      } catch (e) {
        out.innerHTML = `<div class="verify-res fail fade"><div class="ic">${ICON_BAD}</div><div><h4>Не удалось проверить</h4><p>${esc(e.message)}</p></div></div>`;
      }
    };
    const load = async (f) => { if (f) { drop.innerHTML = `<b>${esc(f.name)}</b><br>${I.num(f.size / 1024, 0)} КБ`; check(await f.text()); } };
    drop.onclick = () => fileIn.click();
    fileIn.onchange = () => load(fileIn.files[0]);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); load(e.dataTransfer.files[0]); };
    main.querySelector('[data-pub]').addEventListener('change', () => lastText && check(lastText));
  }

  setTab(state.tab);
  if (!online) {
    updateLicFoot();
    if (!lic.valid) {
      // The offline launcher (npm run app) exposes a key saved by `inspectra license <key>`.
      fetch('/__license', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => '')
        .then((t) => { if (!(t && setLicense(t, true))) toast('Введите лицензионный ключ на вкладке «Заключение»'); });
    }
  }
  return { setTab, state };
}
