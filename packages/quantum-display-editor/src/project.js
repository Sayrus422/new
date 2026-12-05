/**
 * QDISP — project model: display layout, circuit, stabilization settings,
 * validation, history, serialization and presets. Pure functions only,
 * so the whole model is unit-testable without a browser.
 */
import { ALL_GATES, MAX_QUBITS, STABILIZATION_PROTOCOLS } from "./quantum.js";

export const LAYOUTS = [
  { id: "2x2", cols: 2, rows: 2, label: "2×2 · 4 кубита" },
  { id: "3x2", cols: 3, rows: 2, label: "3×2 · 6 кубитов" },
  { id: "2x3", cols: 2, rows: 3, label: "2×3 · 6 кубитов" },
  { id: "1x4", cols: 1, rows: 4, label: "1×4 · 4 кубита" },
  { id: "4x1", cols: 4, rows: 1, label: "4×1 · 4 кубита" },
  { id: "1x6", cols: 1, rows: 6, label: "1×6 · 6 кубитов" },
  { id: "1x3", cols: 1, rows: 3, label: "1×3 · 3 кубита" },
  { id: "1x2", cols: 1, rows: 2, label: "1×2 · 2 кубита" },
  { id: "2x1", cols: 2, rows: 1, label: "2×1 · 2 кубита" },
];

export function layoutById(id) { return LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[0]; }
export function qubitCount(layout) { return layout.cols * layout.rows; }

let gateSeq = 0;
export function makeGate(gate, target, extra = {}) {
  return { id: `g${++gateSeq}-${Date.now().toString(36)}`, gate, target, ...extra };
}

export function defaultStabilization() {
  return {
    T1: 150, T2: 30, depolarizing: 0.002,
    protocol: "xy8", pulseInterval: 5, zenoInterval: 4,
    feedbackGain: 0.35, feedbackInterval: 2, correctionInterval: 10,
    steps: 120, dt: 1,
    // NV-sensor regime: imperfect pulses
    flipError: 0, flipJitter: 0, axisError: 0,
  };
}

export function createProject({ name = "Квантовый дисплей", layoutId = "2x2", initialBasis = 0, circuit = [], stabilization = null } = {}) {
  const layout = layoutById(layoutId);
  const n = qubitCount(layout);
  return {
    id: `qdisp-${Date.now().toString(36)}`,
    name,
    layoutId: layout.id,
    cols: layout.cols,
    rows: layout.rows,
    n,
    initialBasis: initialBasis & ((1 << n) - 1),
    circuit: circuit.map((op) => ({ ...op })),
    stabilization: { ...defaultStabilization(), ...(stabilization ?? {}) },
    version: 1,
  };
}

export function validateProject(p) {
  const errors = [];
  if (!p || typeof p !== "object") return { ok: false, errors: ["Проект отсутствует"] };
  const layout = layoutById(p.layoutId);
  if (p.layoutId !== layout.id) errors.push(`Неизвестный layout: ${p.layoutId}`);
  const n = qubitCount(layout);
  if (n > MAX_QUBITS) errors.push(`Слишком много кубитов: ${n} > ${MAX_QUBITS}`);
  if (!Number.isInteger(p.initialBasis) || p.initialBasis < 0 || p.initialBasis >= (1 << n)) {
    errors.push(`initialBasis вне диапазона для ${n} кубитов`);
  }
  if (!Array.isArray(p.circuit)) errors.push("circuit должен быть массивом");
  else {
    p.circuit.forEach((op, i) => {
      if (!ALL_GATES.includes(op.gate)) errors.push(`Гейт #${i}: неизвестный ${op.gate}`);
      if (!Number.isInteger(op.target) || op.target < 0 || op.target >= n) {
        errors.push(`Гейт #${i}: target вне диапазона`);
      }
      if (["CNOT", "CZ", "SWAP"].includes(op.gate)) {
        if (!Number.isInteger(op.control) || op.control < 0 || op.control >= n) {
          errors.push(`Гейт #${i}: control вне диапазона`);
        } else if (op.control === op.target) {
          errors.push(`Гейт #${i}: control и target совпадают`);
        }
      }
      if (op.angle !== undefined && !Number.isFinite(op.angle)) errors.push(`Гейт #${i}: некорректный угол`);
    });
  }
  const st = p.stabilization ?? {};
  if (st.protocol && !STABILIZATION_PROTOCOLS[st.protocol]) errors.push(`Неизвестный протокол: ${st.protocol}`);
  if (st.T1 !== undefined && !(st.T1 > 0)) errors.push("T1 должен быть > 0");
  if (st.T2 !== undefined && !(st.T2 > 0)) errors.push("T2 должен быть > 0");
  if (st.depolarizing !== undefined && (st.depolarizing < 0 || st.depolarizing > 1)) errors.push("depolarizing вне [0,1]");
  if (st.flipError !== undefined && (st.flipError < 0 || st.flipError > 0.5)) errors.push("flipError вне [0,0.5]");
  if (st.flipJitter !== undefined && (st.flipJitter < 0 || st.flipJitter > 0.5)) errors.push("flipJitter вне [0,0.5]");
  if (st.axisError !== undefined && (Math.abs(st.axisError) > 0.5)) errors.push("axisError вне [-0.5,0.5] рад");
  return { ok: errors.length === 0, errors };
}

export function addGate(project, op) {
  const candidate = { ...project, circuit: [...project.circuit, op] };
  const v = validateProject(candidate);
  if (!v.ok) return { ok: false, errors: v.errors, project };
  return { ok: true, project: candidate };
}

export function removeGate(project, index) {
  if (index < 0 || index >= project.circuit.length) return { ok: false, errors: ["Индекс гейта вне диапазона"], project };
  const circuit = project.circuit.filter((_, i) => i !== index);
  return { ok: true, project: { ...project, circuit } };
}

export function moveGate(project, index, delta) {
  const j = index + delta;
  if (index < 0 || index >= project.circuit.length || j < 0 || j >= project.circuit.length) {
    return { ok: false, errors: ["Нельзя переместить гейт"], project };
  }
  const circuit = [...project.circuit];
  [circuit[index], circuit[j]] = [circuit[j], circuit[index]];
  return { ok: true, project: { ...project, circuit } };
}

export function setInitialBasis(project, basis) {
  const candidate = { ...project, initialBasis: basis & ((1 << project.n) - 1) };
  const v = validateProject(candidate);
  if (!v.ok) return { ok: false, errors: v.errors, project };
  return { ok: true, project: candidate };
}

export function setLayout(project, layoutId) {
  const layout = layoutById(layoutId);
  const n = qubitCount(layout);
  const candidate = {
    ...project,
    layoutId: layout.id, cols: layout.cols, rows: layout.rows, n,
    initialBasis: project.initialBasis & ((1 << n) - 1),
    circuit: project.circuit.filter((op) =>
      op.target < n && (op.control === undefined || op.control < n)),
  };
  const v = validateProject(candidate);
  if (!v.ok) return { ok: false, errors: v.errors, project };
  return { ok: true, project: candidate };
}

export function updateStabilization(project, patch) {
  const candidate = { ...project, stabilization: { ...project.stabilization, ...patch } };
  const v = validateProject(candidate);
  if (!v.ok) return { ok: false, errors: v.errors, project };
  return { ok: true, project: candidate };
}

// ---------------------------------------------------------------------------
// History (snapshot-based undo/redo; model stays validated at every step)
// ---------------------------------------------------------------------------

export function createHistory(initialProject, limit = 100) {
  let past = [], present = initialProject, future = [];
  return {
    get present() { return present; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    push(next) {
      const v = validateProject(next);
      if (!v.ok) return { ok: false, errors: v.errors };
      past.push(present);
      if (past.length > limit) past.shift();
      present = next;
      future = [];
      return { ok: true };
    },
    undo() {
      if (!past.length) return null;
      future.push(present);
      present = past.pop();
      return present;
    },
    redo() {
      if (!future.length) return null;
      past.push(present);
      present = future.pop();
      return present;
    },
  };
}

// ---------------------------------------------------------------------------
// Serialization with integrity hash
// ---------------------------------------------------------------------------

export function hashString(str) {
  // cyrb53 — small synchronous hash, enough for tamper detection in demos.
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export function exportProject(project) {
  const payload = JSON.stringify(project);
  return JSON.stringify({ format: "qdisp/project@1", hash: hashString(payload), project }, null, 2);
}

export function importProject(text) {
  let envelope;
  try { envelope = JSON.parse(text); } catch { return { ok: false, error: "Невалидный JSON" }; }
  if (envelope?.format !== "qdisp/project@1" || !envelope.project) {
    return { ok: false, error: "Не qdisp/project@1 конверт" };
  }
  if (hashString(JSON.stringify(envelope.project)) !== envelope.hash) {
    return { ok: false, error: "Контрольная сумма не совпала — файл повреждён" };
  }
  const v = validateProject(envelope.project);
  if (!v.ok) return { ok: false, error: v.errors.join("; ") };
  return { ok: true, project: envelope.project };
}

/** OpenQASM 2.0-like export of the circuit. */
export function toQASM(project) {
  const lines = [
    "// QDISP Studio — квантовый дисплей",
    `// Проект: ${project.name} · layout ${project.layoutId} · ${project.n} кубитов`,
    "OPENQASM 2.0;",
    'include "qelib1.inc";',
    "",
    `qreg q[${project.n}];`,
    `creg c[${project.n}];`,
  ];
  if (project.initialBasis !== 0) {
    for (let q = 0; q < project.n; q++) {
      if (project.initialBasis & (1 << q)) lines.push(`x q[${q}]; // начальный пиксель |1>`);
    }
  }
  for (const op of project.circuit) {
    if (op.gate === "CNOT") lines.push(`cx q[${op.control}],q[${op.target}];`);
    else if (op.gate === "CZ") lines.push(`cz q[${op.control}],q[${op.target}];`);
    else if (op.gate === "SWAP") lines.push(`swap q[${op.control}],q[${op.target}];`);
    else if (["Rx", "Ry", "Rz", "Phase"].includes(op.gate)) {
      const fn = { Rx: "rx", Ry: "ry", Rz: "rz", Phase: "phase" }[op.gate];
      lines.push(`${fn}(${(op.angle ?? 0).toFixed(4)}) q[${op.target}];`);
    } else {
      lines.push(`${op.gate.toLowerCase()} q[${op.target}];`);
    }
  }
  lines.push(`measure q -> c;`);
  lines.push("");
  lines.push(`// Стабилизация: ${project.stabilization.protocol} · T1=${project.stabilization.T1} · T2=${project.stabilization.T2} · depol=${project.stabilization.depolarizing}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export function presetBlank() {
  return createProject({ name: "Пустой дисплей", layoutId: "2x2", initialBasis: 0b0000 });
}

export function presetBell() {
  return createProject({
    name: "Белловская пара (2×1)",
    layoutId: "2x1",
    initialBasis: 0,
    circuit: [makeGate("H", 0), makeGate("CNOT", 1, { control: 0 })],
  });
}

export function presetGHZ() {
  return createProject({
    name: "GHZ-состояние (1×3)",
    layoutId: "1x3",
    initialBasis: 0,
    circuit: [makeGate("H", 0), makeGate("CNOT", 1, { control: 0 }), makeGate("CNOT", 2, { control: 0 })],
  });
}

export function presetImage() {
  // Quantum image on 2x2: paint a diagonal via X gates, then H for superposition demo.
  return createProject({
    name: "Квантовое изображение 2×2",
    layoutId: "2x2",
    initialBasis: 0,
    circuit: [makeGate("X", 0), makeGate("X", 3), makeGate("H", 1), makeGate("H", 2)],
  });
}

export function presetPlus() {
  return createProject({
    name: "Все пиксели в суперпозиции |+>",
    layoutId: "2x2",
    initialBasis: 0,
    circuit: [makeGate("H", 0), makeGate("H", 1), makeGate("H", 2), makeGate("H", 3)],
    stabilization: { ...defaultStabilization(), protocol: "xy8", T2: 20 },
  });
}

export function presetStabilizedDemo() {
  return createProject({
    name: "Стабилизация: |+> при коротком T2",
    layoutId: "2x2",
    initialBasis: 0,
    circuit: [makeGate("H", 0), makeGate("H", 1), makeGate("H", 2), makeGate("H", 3)],
    stabilization: {
      ...defaultStabilization(),
      protocol: "xy8", T1: 1000, T2: 15, depolarizing: 0.0005,
      pulseInterval: 3, steps: 100,
    },
  });
}

export function presetNV() {
  // NV magnetometer regime: superposition along -Y (perpendicular to the
  // CPMG axis — the hard case), imperfect pulses (flip error 6%).
  return createProject({
    name: "NV-магнитометр: |-y> + несовершенные импульсы",
    layoutId: "2x1",
    initialBasis: 0,
    circuit: [makeGate("Rx", 0, { angle: Math.PI / 2 }), makeGate("Rx", 1, { angle: Math.PI / 2 })],
    stabilization: {
      ...defaultStabilization(),
      protocol: "xy8", T1: 6000, T2: 8, depolarizing: 0,
      pulseInterval: 4, steps: 100, flipError: 0.06, flipJitter: 0.01,
    },
  });
}

export const PRESETS = [
  { id: "blank", label: "Пустой дисплей", make: presetBlank },
  { id: "bell", label: "Белловская пара", make: presetBell },
  { id: "ghz", label: "GHZ (1×3)", make: presetGHZ },
  { id: "image", label: "Квантовое изображение", make: presetImage },
  { id: "plus", label: "Все |+> (суперпозиция)", make: presetPlus },
  { id: "stab", label: "Демо стабилизации", make: presetStabilizedDemo },
  { id: "nv", label: "NV-магнитометр (ошибки импульсов)", make: presetNV },
];
