// Allowable stresses [σ] for pressure vessels — ГОСТ 34233.1-2017, Приложение А
// (таблицы А.1 — А.3). Linear interpolation between tabulated temperatures with the
// result rounded DOWN to 0.5 MPa (примечание 2 к таблицам). Below 20 °C the 20 °C value
// is used (примечание 1). Values "below the line" (creep range) depend on the design
// life: 10⁵ h or 2·10⁵ h; pairs [a, b] in the tables hold both.
//
// Data rows: [T, value] or [T, value at 10⁵ h, value at 2·10⁵ h].

const A1 = 'ГОСТ 34233.1-2017, табл. А.1';
const A2 = 'ГОСТ 34233.1-2017, табл. А.2';
const A3 = 'ГОСТ 34233.1-2017, табл. А.3';

// --- Table А.1: carbon and low-alloy Mn / Mn-Si steels -------------------------------
// Columns: Ст3 ≤20, Ст3 >20, 09Г2С ≤32, 09Г2С >32, 20/20К, 10, 10Г2/09Г2, 17ГС/17Г1С/10Г2С1
const T_A1 = [
  [20, 154, 140, 196, 183, 147, 130, 180, 183],
  [100, 149, 134, 177, 160, 142, 125, 160, 160],
  [150, 145, 131, 171, 154, 139, 122, 154, 154],
  [200, 142, 126, 165, 148, 136, 118, 148, 148],
  [250, 131, 120, 162, 145, 132, 112, 145, 145],
  [300, 115, 108, 151, 134, 119, 100, 134, 134],
  [350, 105, 98, 140, 123, 106, 88, 123, 123],
  [375, 93, 93, 133, 116, 98, 82, 108, 116],
  [400, [85, 68], [85, 68], 122, 105, [92, 74], [77, 61], [92, 78], 105],
  [410, [81, 65], [81, 65], 104, 104, [86, 69], [75, 60], [86, 73], 104],
  [420, [75, 60], [75, 60], 92, 92, [80, 64], [72, 57], [80, 68], 92],
  [425, [71, 57], [71, 57], null, null, null, null, null, null], // Ст3: значение для 425 °C (сноска *)
  [430, null, null, [86, 73], [86, 73], [75, 60], [68, 54], [75, 64], [86, 73]],
  [440, null, null, [78, 66], [78, 66], [67, 53], [60, 48], [67, 57], [78, 66]],
  [450, null, null, [71, 53], [71, 53], [61, 49], [53, 42], [61, 46], [71, 53]],
  [460, null, null, [64, 48], [64, 48], [55, 44], [47, 37], [55, 41], [64, 48]],
  [470, null, null, [56, 42], [56, 42], [49, 39], [42, 33], [49, 37], [56, 42]],
  [475, null, null, [53, 40], [53, 40], [46, 36], [37, 29], [46, 34], [53, 40]],
];
const col = (rows, i) => rows.filter((r) => r[i] != null).map((r) => (Array.isArray(r[i]) ? [r[0], ...r[i]] : [r[0], r[i]]));

// --- Table А.2: heat-resistant Cr-Mo steels -----------------------------------------
const CRMO_COMMON = [[20, 147], [100, 146.5], [150, 146], [200, 145], [250, 145], [300, 141], [350, 137], [375, 135], [400, 132], [410, 130], [420, 129], [430, 127], [440, 126], [450, 126], [460, 126], [470, 117], [480, 114], [490, 105, 89], [500, 96, 72], [510, 82, 61], [520, 69, 52]];
const T_12XM = [...CRMO_COMMON, [530, 60, 45], [540, 50, 37], [550, 41, 31], [560, 33, 25]];
const T_12MX = [...CRMO_COMMON, [530, 57, 43], [540, 47, 35]];
const T_15XM = [[20, 155], [100, 153], [150, 152.5], [200, 152], [250, 152], [300, 147], [350, 142], [375, 140], [400, 137], [410, 136], [420, 135], [430, 134], [440, 132], [450, 132], [460, 132], [470, 122], [480, 117], [490, 107, 91], [500, 99, 74], [510, 84, 63], [520, 74, 55], [530, 67, 50], [540, 57, 43], [550, 49, 37], [560, 41, 31]];
const T_15X5M = [[20, 146], [100, 141], [150, 138], [200, 134], [250, 127], [300, 120], [350, 114], [375, 110], [400, 105], [410, 103], [420, 101], [430, 99], [440, 96], [450, 96], [460, 96], [470, 89, 75], [480, 86, 73], [490, 83, 70], [500, 79, 59], [510, 72, 54], [520, 66, 50], [530, 60, 45], [540, 54, 40], [550, 47, 35], [560, 40, 30], [570, 35, 26], [580, 30, 22], [590, 28, 21], [600, 25, 19]];

// --- Table А.3: austenitic steels (resource-independent part) -------------------------
const T_08X18 = [[20, 168], [100, 156], [150, 148], [200, 140], [250, 132], [300, 123], [350, 113], [375, 108], [400, 103], [410, 102], [420, 101], [430, 100.5], [440, 100], [450, 99], [460, 98], [470, 97.5], [480, 97], [490, 96], [500, 95], [510, 94]];
const T_12X18 = [[20, 184], [100, 174], [150, 168], [200, 160], [250, 154], [300, 148], [350, 144], [375, 140], [400, 137], [410, 136], [420, 135], [430, 134], [440, 133], [450, 132], [460, 131], [470, 130], [480, 129], [490, 128], [500, 127], [510, 126], [520, 125]];
const T_03X18H11 = [[20, 160], [100, 133], [150, 125], [200, 120], [250, 115], [300, 112], [350, 108], [375, 107], [400, 107], [410, 107], [420, 107], [430, 107], [440, 107], [450, 107]];
const T_03X17 = [[20, 153], [100, 140], [150, 130], [200, 120], [250, 113], [300, 103], [350, 101], [375, 90], [400, 87], [410, 83], [420, 82], [430, 81], [440, 81], [450, 80]];
const T_03X21 = [[20, 180], [100, 173], [150, 171], [200, 171], [250, 167], [300, 149], [350, 143], [375, 141], [400, 140]];
const T_10X14 = [[20, 167], [100, 153], [150, 146], [200, 137], [250, 130], [300, 123], [350, 118], [375, 115], [400, 113], [410, 112], [420, 111], [430, 110], [440, 109], [450, 108]];

/**
 * Steel catalogue. `data` is the table column; `thin`/`thick` split by product thickness
 * (Ст3: 20 mm, 09Г2С/16ГС: 32 mm). `product` factors follow the table notes.
 */
export const STEELS = {
  st3: { label: 'Ст3 (ВСт3)', group: 'Углеродистые и низколегированные', ref: A1, split: 20, thin: col(T_A1, 1), thick: col(T_A1, 2) },
  '09g2s': { label: '09Г2С, 16ГС', group: 'Углеродистые и низколегированные', ref: A1, split: 32, thin: col(T_A1, 3), thick: col(T_A1, 4), pipeThick: true, forging: { k: 0.9, thick: true, note: 'поковки КП 245 по ГОСТ 8479: графа «св. 32 мм» × 0,9 (прим. 6)' } },
  '20': { label: '20, 20К', group: 'Углеродистые и низколегированные', ref: A1, data: col(T_A1, 5), yieldNote: { min: 220, note: 'при Re/20 < 220 МПа значения умножают на Re/20 / 220 (прим. 3)' } },
  '10': { label: '10', group: 'Углеродистые и низколегированные', ref: A1, data: col(T_A1, 6) },
  '10g2': { label: '10Г2, 09Г2', group: 'Углеродистые и низколегированные', ref: A1, data: col(T_A1, 7), yieldNote: { min: 270, note: 'для 10Г2 при Rp0,2/20 < 270 МПа значения умножают на Rp0,2/20 / 270 (прим. 4)' } },
  '17gs': { label: '17ГС, 17Г1С, 10Г2С1', group: 'Углеродистые и низколегированные', ref: A1, data: col(T_A1, 8) },
  '12xm': { label: '12ХМ', group: 'Теплоустойчивые хромомолибденовые', ref: A2, data: T_12XM },
  '12mx': { label: '12МХ', group: 'Теплоустойчивые хромомолибденовые', ref: A2, data: T_12MX },
  '15xm': { label: '15ХМ', group: 'Теплоустойчивые хромомолибденовые', ref: A2, data: T_15XM },
  '15x5m': { label: '15Х5М', group: 'Теплоустойчивые хромомолибденовые', ref: A2, data: T_15X5M },
  '12x18h10t': { label: '12Х18Н10Т, 12Х18Н12Т, 10Х17Н13М2Т, 10Х17Н13М3Т', group: 'Аустенитные', ref: A3, data: T_12X18, forging: { k: 0.83, upTo: 550, note: 'поковки: × 0,83 до 550 °C (прим. 3)' } },
  '08x18h10t': { label: '08Х18Н10Т, 08Х18Н12Т, 08Х17Н13М2Т, 08Х17Н15М3Т', group: 'Аустенитные', ref: A3, data: T_08X18, forging: { k: 0.95, upTo: 550, note: 'поковки и сортовой прокат 08Х18Н10Т: × 0,95 до 550 °C (прим. 5)' } },
  '03x18h11': { label: '03Х18Н11', group: 'Аустенитные', ref: A3, data: T_03X18H11, forging: { k: 0.9, note: 'поковки: × 0,9 (прим. 7)' } },
  '03x17h14m3': { label: '03Х17Н14М3', group: 'Аустенитные', ref: A3, data: T_03X17, forging: { k: 0.9, note: 'поковки: × 0,9 (прим. 6)' } },
  '03x21h21m4gb': { label: '03Х21Н21М4ГБ', group: 'Аустенитные', ref: A3, data: T_03X21, pipe: { k: 0.88, note: 'трубы: × 0,88 (прим. 8)' } },
  '10x14g14h4t': { label: '10Х14Г14Н4Т', group: 'Аустенитные', ref: A3, data: T_10X14 },
};

/** Temperature above which creep governs (ГОСТ 34233.1/34233.2): carbon 380, low-alloy & alloy 420, austenitic 525 °C. */
export const CREEP_T = { 'Углеродистые': 380, 'Низколегированные': 420, 'Теплоустойчивые хромомолибденовые': 420, 'Аустенитные': 525 };
const CARBON = new Set(['st3', '20', '10']);
export const creepLimit = (id) => (CARBON.has(id) ? 380 : CREEP_T[STEELS[id]?.group] ?? 420);

const floorHalf = (v) => Math.floor(v * 2 + 1e-9) / 2;

/** Interpolate one table column at T (°C). Returns {value, exact, Tmax}. */
function lookup(rows, T, resource) {
  const pick = (r) => (r.length > 2 && resource >= 2e5 ? r[2] : r[1]);
  const t = Math.max(20, T);
  const Tmax = rows[rows.length - 1][0];
  if (t > Tmax + 1e-9) return { value: null, Tmax };
  for (let i = 0; i < rows.length; i++) {
    const [Ti] = rows[i];
    if (Math.abs(Ti - t) < 1e-9) return { value: pick(rows[i]), exact: true, Tmax, creep: rows[i].length > 2 };
    if (Ti > t) {
      const [T0] = rows[i - 1];
      const v0 = pick(rows[i - 1]), v1 = pick(rows[i]);
      return { value: floorHalf(v0 + ((v1 - v0) * (t - T0)) / (Ti - T0)), exact: false, Tmax, creep: rows[i].length > 2 || rows[i - 1].length > 2 };
    }
  }
  return { value: null, Tmax };
}

/**
 * Allowable stress [σ] at the design temperature.
 * @param {string} id key of STEELS
 * @param {number} T  design wall temperature, °C
 * @param {{resource?:number, thickness?:number, product?:'sheet'|'pipe'|'forging', eta?:number, yield20?:number}} [o]
 *   resource — design life in creep, h (1e5 | 2e5, default 2e5 — the lower values);
 *   thickness — product thickness, mm (for Ст3 and 09Г2С/16ГС); product — rolled sheet, pipe or forging;
 *   eta — factor η of ГОСТ 34233.1 for castings etc. (default 1); yield20 — guaranteed Re/Rp0,2 at 20 °C.
 */
export function allowableStress(id, T, o = {}) {
  const st = STEELS[id];
  if (!st) throw new RangeError(`Unknown steel "${id}"`);
  if (!Number.isFinite(T)) throw new RangeError('Design temperature is required');
  const resource = o.resource ?? 2e5;
  const product = o.product ?? 'sheet';
  const notes = [], warnings = [];
  let rows = st.data, column = '';
  if (st.split) {
    const forceThick = (product === 'pipe' && st.pipeThick) || (product === 'forging' && st.forging?.thick);
    const thick = forceThick || !Number.isFinite(o.thickness) || o.thickness > st.split;
    rows = thick ? st.thick : st.thin;
    column = thick ? `толщина св. ${st.split} мм` : `толщина до ${st.split} мм`;
    if (forceThick) notes.push(product === 'pipe' ? 'трубы: графа «св. 32 мм» (прим. 5)' : st.forging.note);
    else if (!Number.isFinite(o.thickness)) notes.push(`толщина не задана — в запас принята графа «св. ${st.split} мм»`);
  }
  const { value, exact, Tmax, creep } = lookup(rows, T, resource);
  if (value == null) throw new RangeError(`${st.label}: расчётная температура ${T} °C выше табличной (до ${Tmax} °C)`);
  let k = 1;
  if (product === 'forging' && st.forging && !st.forging.thick && (st.forging.upTo == null || T <= st.forging.upTo)) { k *= st.forging.k; notes.push(st.forging.note); }
  if (product === 'pipe' && st.pipe) { k *= st.pipe.k; notes.push(st.pipe.note); }
  if (st.yieldNote && Number.isFinite(o.yield20) && o.yield20 < st.yieldNote.min) { k *= o.yield20 / st.yieldNote.min; notes.push(st.yieldNote.note); }
  const eta = o.eta ?? 1;
  if (eta !== 1) notes.push(`поправочный коэффициент η = ${eta}`);
  if (T < 20) notes.push('ниже 20 °C принято значение при 20 °C (при условии допустимости применения материала)');
  if (!exact) notes.push('линейная интерполяция с округлением до 0,5 МПа в меньшую сторону');
  if (creep) notes.push(`область ползучести: расчётный ресурс ${resource >= 2e5 ? '2·10⁵' : '10⁵'} ч`);
  const tc = creepLimit(id);
  if (T > tc) warnings.push(`Расчётная температура ${T} °C выше ${tc} °C — область ползучести: [σ] принято для ресурса ${resource >= 2e5 ? '2·10⁵' : '10⁵'} ч; срок службы не может превышать расчётный ресурс, расчёт на наружное давление по ГОСТ 34233.2 при этой температуре неприменим`);
  const sigma = Math.floor(value * k * eta * 10 + 1e-9) / 10;
  return { sigma, base: value, T, steel: st.label, id, ref: st.ref, column, resource, product, factor: k * eta, notes, warnings };
}

/** Grouped list for UI selects: [{group, items:[[id,label]]}]. */
export function steelGroups() {
  const out = [];
  for (const [id, s] of Object.entries(STEELS)) {
    let g = out.find((x) => x.group === s.group);
    if (!g) out.push((g = { group: s.group, items: [] }));
    g.items.push([id, s.label]);
  }
  return out;
}
