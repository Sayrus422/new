/**
 * QDISP Studio — UI: quantum display editor + stabilization lab.
 * Every pixel is a qubit; painting, gates and stabilization all act on
 * the same validated project model (see src/project.js + src/quantum.js).
 */
import {
  ALL_GATES, STABILIZATION_PROTOCOLS, simulateCircuit, simulateCircuitSteps,
  probabilities, blochVector, qubitEntropy, qubitPurity, qubitOneProbability,
  entanglementMap, sampleOutcome, outcomeBits, runStabilization, suggestProtocol,
  blochFromDensity, createState, applyGate, sensitivityEstimate, effectiveCoherenceTime,
} from "./src/quantum.js";
import {
  LAYOUTS, PRESETS, createProject, createHistory, makeGate, addGate, removeGate,
  moveGate, setLayout, setInitialBasis,
  exportProject, importProject, toQASM,
} from "./src/project.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const fmt = (x, d = 3) => Number(x).toFixed(d);
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let project = createProject({ name: "Квантовый дисплей", layoutId: "2x2" });
let history = createHistory(project);
let simState = simulateCircuit(project.n, project.initialBasis, project.circuit);
let selectedQubit = 0;
let selectedGate = -1;
let brush = "paint1";
let activeGate = "H";
let gateAngle = Math.PI;
let measured = null;
let stabResult = null;
let stabBase = null;
let stabFinalProbs = null; // per-qubit P(1) after stabilization
let animating = false;
let lastPainted = null;
let logEntries = [];
let shimmer = 0;

function log(html) {
  const t = new Date().toLocaleTimeString("ru-RU");
  logEntries.unshift({ t, html });
  logEntries = logEntries.slice(0, 60);
  $("#log").innerHTML = logEntries.map((e) => `<li><time>${e.t}</time>${e.html}</li>`).join("");
  $("#footer-status").textContent = html.replace(/<[^>]+>/g, "");
}

function commit(next, message, { keepSelection = false } = {}) {
  const r = history.push(next);
  if (!r.ok) { log(`<b>Отклонено:</b> ${r.errors.join("; ")}`); return false; }
  project = next;
  if (!keepSelection) selectedGate = -1;
  resimulate();
  if (message) log(message);
  persist();
  return true;
}

// ---------------------------------------------------------------------------
// Local autosave (browser localStorage). Since statevectors are exact and the
// project envelope is hash-verified, we can round-trip the whole editable
// project with exportProject/importProject without any loss.
// ---------------------------------------------------------------------------
const AUTOSAVE_KEY = "qdisp:autosave:v1";

function persist() {
  try {
    localStorage.setItem(AUTOSAVE_KEY, exportProject(project));
    const t = new Date().toLocaleTimeString("ru-RU");
    const el = $("#autosave-status");
    if (el) el.textContent = `Сохранено локально · ${t}`;
  } catch (e) { /* storage unavailable (private mode, quota) — fail silently */ }
}

function restoreFromStorage() {
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    if (!text) return false;
    const r = importProject(text);
    if (r.ok) {
      history = createHistory(r.project);
      project = r.project;
      return true;
    }
  } catch (e) { /* corrupt entry — ignore */ }
  return false;
}

function clearAutosave() {
  try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) {}
  const el = $("#autosave-status");
  if (el) el.textContent = "Локальное сохранение очищено";
}

function resimulate() {
  simState = simulateCircuit(project.n, project.initialBasis, project.circuit);
  measured = null;
  $("#measured-banner").hidden = true;
  renderAll();
}

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

function fitCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.floor(rect.width * ratio));
  const h = Math.max(1, Math.floor(rect.height * ratio));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, w: rect.width, h: rect.height };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Display rendering
// ---------------------------------------------------------------------------

const displayCanvas = $("#display-canvas");
let cellRects = [];

function renderDisplay() {
  const { ctx, w, h } = fitCanvas(displayCanvas);
  const { cols, rows, n } = project;
  ctx.clearRect(0, 0, w, h);
  // grid background
  ctx.strokeStyle = "#12203a"; ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 28) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y <= h; y += 28) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

  const pad = 18;
  const cw = (w - pad * 2) / cols, ch = (h - pad * 2) / rows;
  const cell = Math.min(cw, ch) * 0.82;
  cellRects = [];
  const centers = [];
  const ent = entanglementMap(simState, n);
  const entByPair = new Map(ent.map((e) => [`${e.a}-${e.b}`, e.negativity]));

  for (let q = 0; q < n; q++) {
    const row = Math.floor(q / cols), col = q % cols;
    const cx = pad + col * cw + cw / 2, cy = pad + row * ch + ch / 2;
    centers.push({ x: cx, y: cy });
    cellRects.push({ x: cx - cell / 2, y: cy - cell / 2, w: cell, h: cell, q });
  }

  // entanglement links under cells
  for (const e of ent) {
    if (e.negativity < 0.05) continue;
    const a = centers[e.a], b = centers[e.b];
    ctx.strokeStyle = `rgba(251,191,36,${0.25 + e.negativity})`;
    ctx.lineWidth = 1 + e.negativity * 6;
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.setLineDash([]);
  }

  for (let q = 0; q < n; q++) {
    const r = cellRects[q];
    const p1 = qubitOneProbability(simState, n, q);
    const b = blochVector(simState, n, q);
    const coherence = Math.hypot(b.x, b.y);
    const isMeasuredOne = measured && measured.bits[q] === 1;
    const isMeasuredZero = measured && measured.bits[q] === 0;

    // glow by P(1)
    const glow = ctx.createRadialGradient(r.x + r.w / 2, r.y + r.h / 2, 4, r.x + r.w / 2, r.y + r.h / 2, r.w * 0.75);
    glow.addColorStop(0, `rgba(34,211,238,${0.08 + p1 * 0.5})`);
    glow.addColorStop(1, "rgba(34,211,238,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(r.x - r.w * 0.3, r.y - r.h * 0.3, r.w * 1.6, r.h * 1.6);

    roundRect(ctx, r.x, r.y, r.w, r.h, 14);
    const grad = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
    grad.addColorStop(0, `rgba(34,211,238,${0.05 + p1 * 0.55})`);
    grad.addColorStop(1, `rgba(167,139,250,${0.05 + p1 * 0.4})`);
    ctx.fillStyle = grad; ctx.fill();
    ctx.strokeStyle = q === selectedQubit ? "#22d3ee" : "#2a3d63";
    ctx.lineWidth = q === selectedQubit ? 3 : 1.5;
    ctx.stroke();

    // superposition shimmer ring
    if (coherence > 0.15) {
      const pulse = 0.5 + 0.5 * Math.sin(shimmer * 2 + q);
      ctx.strokeStyle = `rgba(167,139,250,${0.25 + pulse * 0.45})`;
      ctx.lineWidth = 2;
      roundRect(ctx, r.x + 5, r.y + 5, r.w - 10, r.h - 10, 10);
      ctx.stroke();
    }

    // measured overlay
    if (measured) {
      ctx.strokeStyle = isMeasuredOne ? "#ffffff" : "#5b6b8c";
      ctx.lineWidth = isMeasuredOne ? 3 : 1.5;
      roundRect(ctx, r.x - 4, r.y - 4, r.w + 8, r.h + 8, 16);
      ctx.stroke();
    }

    // label + P(1)
    ctx.fillStyle = "#e6eefc";
    ctx.font = `700 ${Math.max(12, cell * 0.22)}px ui-sans-serif, system-ui`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const symbol = p1 > 0.85 ? "●" : p1 < 0.15 ? "○" : "◐";
    ctx.fillText(symbol, r.x + r.w / 2, r.y + r.h / 2 - cell * 0.08);
    ctx.font = `${Math.max(10, cell * 0.13)}px ui-sans-serif, system-ui`;
    ctx.fillStyle = "#8ea3c4";
    ctx.fillText(`q${q} · ${pct(p1)}`, r.x + r.w / 2, r.y + r.h / 2 + cell * 0.22);
    if (isMeasuredZero) { ctx.fillStyle = "#5b6b8c"; ctx.fillText("измерено: 0", r.x + r.w / 2, r.y + r.h - 8); }
  }
}

function qubitAtPointer(e) {
  const rect = displayCanvas.getBoundingClientRect();
  const x = e.clientX - rect.left, y = e.clientY - rect.top;
  for (const r of cellRects) {
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.q;
  }
  return null;
}

function applyBrush(q) {
  if (q === null || animating) return;
  selectedQubit = q;
  const n = project.n;
  if (brush === "paint0" || brush === "paint1") {
    const bit = brush === "paint1" ? 1 : 0;
    const basis = (project.initialBasis & ~(1 << q)) | (bit << q);
    if (basis !== project.initialBasis) {
      commit(setInitialBasis(project, basis).project, `Пиксель <b>q${q}</b> → начальный бит <b>|${bit}⟩</b>`);
    }
    lastPainted = q;
  } else if (brush === "erase") {
    const circuit = project.circuit.filter((op) => op.target !== q && op.control !== q);
    if (circuit.length !== project.circuit.length) {
      commit({ ...project, circuit }, `Гейты пикселя <b>q${q}</b> удалены`);
    }
  } else if (brush === "entangle") {
    if (lastPainted !== null && lastPainted !== q) {
      commit(addGate(project, makeGate("CNOT", q, { control: lastPainted })).project,
        `Запутанность: <b>CNOT q${lastPainted}→q${q}</b>`);
    } else {
      commit(addGate(project, makeGate("H", q)).project, `Суперпозиция: <b>H q${q}</b>`);
    }
    lastPainted = q;
  } else if (brush === "gate") {
    const two = ["CNOT", "CZ", "SWAP"].includes(activeGate);
    if (two) {
      const control = lastPainted !== null && lastPainted !== q ? lastPainted : (q === 0 ? Math.min(1, n - 1) : 0);
      if (control === q) return;
      commit(addGate(project, makeGate(activeGate, q, { control })).project,
        `Гейт <b>${activeGate} q${control}→q${q}</b> добавлен`);
    } else {
      const extra = ["Rx", "Ry", "Rz", "Phase"].includes(activeGate) ? { angle: gateAngle } : {};
      commit(addGate(project, makeGate(activeGate, q, extra)).project,
        `Гейт <b>${activeGate} q${q}</b> добавлен`);
    }
    lastPainted = q;
  } else {
    // direct gate brushes H / X
    commit(addGate(project, makeGate(brush, q)).project, `Гейт <b>${brush} q${q}</b> добавлен`);
    lastPainted = q;
  }
  renderAll();
}

let painting = false, lastPaintQ = null;
displayCanvas.addEventListener("pointerdown", (e) => {
  painting = true; lastPaintQ = null;
  displayCanvas.setPointerCapture(e.pointerId);
  const q = qubitAtPointer(e);
  if (q !== null) { applyBrush(q); lastPaintQ = q; }
});
displayCanvas.addEventListener("pointermove", (e) => {
  if (!painting) return;
  const q = qubitAtPointer(e);
  if (q !== null && q !== lastPaintQ) { applyBrush(q); lastPaintQ = q; }
});
displayCanvas.addEventListener("pointerup", () => { painting = false; });

// ---------------------------------------------------------------------------
// Circuit timeline
// ---------------------------------------------------------------------------

function gateLabel(op) {
  const two = ["CNOT", "CZ", "SWAP"].includes(op.gate);
  const base = two ? `${op.gate} ${op.control}→${op.target}` : `${op.gate} q${op.target}`;
  return ["Rx", "Ry", "Rz", "Phase"].includes(op.gate) ? `${base} (${fmt(op.angle ?? 0, 2)})` : base;
}

function renderCircuit() {
  const el = $("#circuit-timeline");
  const { n, circuit } = project;
  $("#circuit-summary").textContent = `${circuit.length} гейтов · ${n} кубитов`;
  if (!circuit.length) {
    el.innerHTML = `<p class="tl-empty">Схема пуста. Рисуйте кистями по дисплею или выберите гейт в палитре.</p>`;
    return;
  }
  const cols = circuit.length;
  let html = `<div class="timeline-grid" style="grid-template-columns: 44px repeat(${cols}, 56px)">`;
  for (let q = 0; q < n; q++) {
    html += `<button class="tl-label ${q === selectedQubit ? "selected" : ""}" data-qubit="${q}" aria-label="Выбрать кубит ${q}">q${q}</button>`;
    for (let i = 0; i < cols; i++) {
      const op = circuit[i];
      const onRow = op.target === q || op.control === q;
      html += `<div class="tl-cell">`;
      if (onRow) {
        const two = ["CNOT", "CZ", "SWAP"].includes(op.gate);
        html += `<button class="tl-gate ${two ? "two" : ""} ${i === selectedGate ? "selected" : ""}" data-gate="${i}" aria-label="Гейт ${i}: ${gateLabel(op)}">${op.gate}</button>`;
      }
      html += `</div>`;
    }
  }
  html += `</div>`;
  el.innerHTML = html;
  el.querySelectorAll("[data-qubit]").forEach((b) => b.addEventListener("click", () => {
    selectedQubit = Number(b.dataset.qubit); renderAll();
  }));
  el.querySelectorAll("[data-gate]").forEach((b) => b.addEventListener("click", () => {
    selectedGate = Number(b.dataset.gate); renderGateEditor(); renderCircuit();
  }));
}

function renderGateEditor() {
  const body = $("#gate-editor-body"), empty = $("#gate-editor-empty");
  const op = project.circuit[selectedGate];
  if (!op) { body.hidden = true; empty.hidden = false; return; }
  empty.hidden = true; body.hidden = false;
  $("#gate-editor-label").textContent = `#${selectedGate} · ${gateLabel(op)}`;
  const hasAngle = ["Rx", "Ry", "Rz", "Phase"].includes(op.gate);
  $("#gate-angle-wrap").hidden = !hasAngle;
  if (hasAngle) {
    $("#gate-angle-input").value = op.angle ?? 0;
    $("#gate-angle-output").textContent = fmt(op.angle ?? 0, 2);
  }
}

// ---------------------------------------------------------------------------
// Bloch spheres + probabilities
// ---------------------------------------------------------------------------

function renderBloch() {
  const row = $("#bloch-row");
  row.innerHTML = "";
  for (let q = 0; q < project.n; q++) {
    const wrap = document.createElement("div");
    wrap.className = "bloch-item";
    const c = document.createElement("canvas");
    c.width = 168; c.height = 168;
    c.setAttribute("role", "img");
    c.setAttribute("aria-label", `Сфера Блоха кубита ${q}`);
    const ctx = c.getContext("2d");
    const cx = 84, cy = 84, R = 62;
    ctx.strokeStyle = "#2a3d63"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy, R, R * 0.32, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    ctx.fillStyle = "#8ea3c4"; ctx.font = "11px ui-sans-serif";
    ctx.fillText("X", cx + R + 4, cy + 4); ctx.fillText("Z", cx + 4, cy - R - 4); ctx.fillText("Y", cx + 4, cy + R + 12);
    const b = blochVector(simState, project.n, q);
    // Project: screen x = Bloch x, screen y = -Bloch z, depth = Bloch y (size/alpha)
    const sx = cx + b.x * R * 0.85, sy = cy - b.z * R * 0.85;
    ctx.strokeStyle = "#22d3ee"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(sx, sy); ctx.stroke();
    ctx.fillStyle = "#22d3ee";
    ctx.beginPath(); ctx.arc(sx, sy, 5 + Math.max(0, b.y) * 3, 0, Math.PI * 2); ctx.fill();
    const label = document.createElement("span");
    label.textContent = `q${q}`;
    wrap.append(c, label);
    row.append(wrap);
  }
}

function renderProbabilities() {
  const canvas = $("#prob-canvas");
  const { ctx, w, h } = fitCanvas(canvas);
  ctx.clearRect(0, 0, w, h);
  const p = probabilities(simState);
  const d = p.length;
  const max = Math.max(...p, 1e-9);
  const bw = w / d;
  for (let i = 0; i < d; i++) {
    const bh = (h - 34) * (p[i] / max);
    const x = i * bw + bw * 0.15, y = h - 22 - bh;
    const grad = ctx.createLinearGradient(0, y, 0, h - 22);
    grad.addColorStop(0, "#22d3ee"); grad.addColorStop(1, "#a78bfa");
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, bw * 0.7, bh);
    if (p[i] > 0.02) {
      ctx.fillStyle = "#8ea3c4"; ctx.font = "9px ui-sans-serif"; ctx.textAlign = "center";
      ctx.fillText(i.toString(2).padStart(Math.log2(d), "0"), x + bw * 0.35, h - 8);
    }
  }
  ctx.fillStyle = "#8ea3c4"; ctx.font = "11px ui-sans-serif"; ctx.textAlign = "left";
  ctx.fillText(`|ψ⟩ · ${d} базисных состояний · max P = ${pct(max)}`, 8, 14);
}

// ---------------------------------------------------------------------------
// Inspector + entanglement
// ---------------------------------------------------------------------------

function renderInspector() {
  const q = selectedQubit, n = project.n;
  const b = blochVector(simState, n, q);
  const ent = qubitEntropy(simState, n, q);
  const pur = qubitPurity(simState, n, q);
  const p1 = qubitOneProbability(simState, n, q);
  const basisBit = (project.initialBasis >> q) & 1;
  $("#inspector-body").innerHTML = `
    <table>
      <tr><td>Кубит</td><td><b>q${q}</b> (пиксель ${q})</td></tr>
      <tr><td>Начальный бит</td><td>|${basisBit}⟩</td></tr>
      <tr><td>P(|1⟩)</td><td>${pct(p1)}</td></tr>
      <tr><td>Вектор Блоха</td><td>(${fmt(b.x, 2)}, ${fmt(b.y, 2)}, ${fmt(b.z, 2)})</td></tr>
      <tr><td>Когерентность |ρ₀₁|</td><td>${fmt(b.coherence, 3)}</td></tr>
      <tr><td>Чистота (reduced)</td><td>${fmt(pur, 3)}</td></tr>
      <tr><td>Энтропия фон Неймана</td><td>${fmt(ent, 3)} бит</td></tr>
      <tr><td>Гейтов на кубите</td><td>${project.circuit.filter((o) => o.target === q || o.control === q).length}</td></tr>
    </table>`;
  $("#qubit-list").innerHTML = Array.from({ length: n }, (_, i) =>
    `<button class="qubit-btn ${i === q ? "selected" : ""}" data-q="${i}" role="option" aria-selected="${i === q}">q${i}</button>`).join("");
  $$("#qubit-list .qubit-btn").forEach((btn) => btn.addEventListener("click", () => {
    selectedQubit = Number(btn.dataset.q); renderAll();
  }));

  const entList = entanglementMap(simState, n);
  $("#entanglement-list").innerHTML = entList.length
    ? entList.map((e) => `<div class="ent-row"><span>q${e.a} — q${e.b}</span><strong>negativity ${fmt(e.negativity, 3)}</strong></div>`).join("")
    : `<p class="hint">Нет пар (нужен n ≥ 2).</p>`;
}

// ---------------------------------------------------------------------------
// Stabilization lab UI
// ---------------------------------------------------------------------------

function syncStabControls() {
  const s = project.stabilization;
  $("#stab-t1").value = s.T1; $("#t1-output").textContent = s.T1;
  $("#stab-t2").value = s.T2; $("#t2-output").textContent = s.T2;
  $("#stab-dep").value = s.depolarizing; $("#dep-output").textContent = fmt(s.depolarizing, 3);
  $("#stab-steps").value = s.steps; $("#steps-output").textContent = s.steps;
  $("#stab-pulse").value = s.pulseInterval; $("#pulse-output").textContent = s.pulseInterval;
  $("#stab-gain").value = s.feedbackGain; $("#gain-output").textContent = fmt(s.feedbackGain, 2);
  $("#stab-flip").value = s.flipError ?? 0; $("#flip-output").textContent = fmt(s.flipError ?? 0, 2);
  $("#stab-jitter").value = s.flipJitter ?? 0; $("#jitter-output").textContent = fmt(s.flipJitter ?? 0, 2);
  const axisDeg = Math.round(((s.axisError ?? 0) * 180) / Math.PI);
  $("#stab-axis").value = axisDeg; $("#axis-output").textContent = `${axisDeg}°`;
  $("#stab-protocol").value = s.protocol;
}

function readStabControls() {
  return {
    T1: Number($("#stab-t1").value), T2: Number($("#stab-t2").value),
    depolarizing: Number($("#stab-dep").value), steps: Number($("#stab-steps").value),
    pulseInterval: Number($("#stab-pulse").value), feedbackGain: Number($("#stab-gain").value),
    flipError: Number($("#stab-flip").value), flipJitter: Number($("#stab-jitter").value),
    axisError: (Number($("#stab-axis").value) * Math.PI) / 180,
    protocol: $("#stab-protocol").value,
  };
}

function makeTargetState(kind) {
  const n = project.n;
  if (kind === "zero") return createState(n, 0);
  if (kind === "plus") {
    const s = createState(n, 0);
    for (let q = 0; q < n; q++) applyGate(s, n, { gate: "H", target: q });
    return s;
  }
  if (kind === "bell") {
    const s = createState(n, 0);
    if (n >= 2) { applyGate(s, n, { gate: "H", target: 0 }); applyGate(s, n, { gate: "CNOT", target: 1, control: 0 }); }
    return s;
  }
  return simulateCircuit(n, project.initialBasis, project.circuit);
}

function renderStabChart() {
  const canvas = $("#stab-canvas");
  const { ctx, w, h } = fitCanvas(canvas);
  ctx.clearRect(0, 0, w, h);
  const padL = 34, padB = 22, padT = 24;
  ctx.strokeStyle = "#1e2c47"; ctx.lineWidth = 1;
  ctx.fillStyle = "#8ea3c4"; ctx.font = "10px ui-sans-serif";
  for (let v = 0; v <= 1.001; v += 0.25) {
    const y = padT + (h - padT - padB) * (1 - v);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - 8, y); ctx.stroke();
    ctx.fillText(v.toFixed(2), 4, y + 3);
  }
  ctx.fillText("fidelity →", padL, 12);
  if (!stabResult) {
    ctx.fillStyle = "#5b6b8c"; ctx.font = "12px ui-sans-serif";
    ctx.fillText("Запустите стабилизацию — здесь будет график fidelity(t).", padL + 8, h / 2);
    return;
  }
  const draw = (series, key, color, width, dash = []) => {
    const tMax = series[series.length - 1].t || 1;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
    ctx.beginPath();
    series.forEach((s, i) => {
      const x = padL + (w - padL - 8) * (s.t / tMax);
      const y = padT + (h - padT - padB) * (1 - clamp(s[key], 0, 1));
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke(); ctx.setLineDash([]);
  };
  if (stabBase) draw(stabBase.series, "fidelity", "#5b6b8c", 1.5, [5, 4]);
  draw(stabResult.series, "fidelity", "#22d3ee", 2.5);
  draw(stabResult.series, "purity", "#a78bfa", 1.5);
  ctx.font = "11px ui-sans-serif";
  ctx.fillStyle = "#22d3ee"; ctx.fillText("— fidelity (протокол)", padL + 8, h - 8);
  ctx.fillStyle = "#5b6b8c"; ctx.fillText("- - fidelity (без стабилизации)", padL + 170, h - 8);
  ctx.fillStyle = "#a78bfa"; ctx.fillText("— чистота", padL + 360, h - 8);
}

function renderNVMetrics() {
  const el = $("#nv-metrics");
  if (!stabResult) { el.innerHTML = `<p class="hint">NV-метрики появятся после запуска.</p>`; return; }
  const n = project.n;
  const sens = sensitivityEstimate(stabResult.series, { n });
  const sensBase = stabBase ? sensitivityEstimate(stabBase.series, { n }) : null;
  const t2Base = stabBase ? effectiveCoherenceTime(stabBase.series, n) : null;
  const improve = sensBase && sensBase.eta_nT > 0 ? sensBase.eta_nT / sens.eta_nT : null;
  el.innerHTML = `
    <div class="metric"><small>T2 eff (протокол)</small><strong>${sens.t2eff.toFixed(0)} мкс</strong></div>
    <div class="metric"><small>T2 eff (без протокола)</small><strong>${t2Base !== null ? t2Base.toFixed(0) + " мкс" : "—"}</strong></div>
    <div class="metric ${improve && improve > 1.2 ? "good" : ""}"><small>Выигрыш чувствительности</small><strong>${improve ? "×" + improve.toFixed(2) : "—"}</strong></div>
    <div class="metric"><small>η модельная (идеал)</small><strong>${sens.eta_nT.toFixed(4)} нТ/√Гц</strong></div>`;
}

function renderStabMetrics() {
  const el = $("#stab-metrics");
  if (!stabResult) { el.innerHTML = `<p class="hint">Метрики появятся после запуска.</p>`; renderNVMetrics(); return; }
  const m = stabResult.metrics;
  const gain = stabBase ? m.avgFidelity - stabBase.metrics.avgFidelity : 0;
  el.innerHTML = `
    <div class="metric ${m.avgFidelity > 0.8 ? "good" : m.avgFidelity < 0.5 ? "bad" : ""}"><small>Средняя fidelity</small><strong>${pct(m.avgFidelity)}</strong></div>
    <div class="metric"><small>Финальная fidelity</small><strong>${pct(m.finalFidelity)}</strong></div>
    <div class="metric"><small>Мин. fidelity</small><strong>${pct(m.minFidelity)}</strong></div>
    <div class="metric"><small>Чистота ρ</small><strong>${fmt(m.finalPurity, 3)}</strong></div>
    <div class="metric"><small>Когерентность</small><strong>${fmt(m.finalCoherence, 3)}</strong></div>
    <div class="metric ${gain > 0.02 ? "good" : gain < -0.02 ? "bad" : ""}"><small>Выигрыш vs без стабилизации</small><strong>${gain >= 0 ? "+" : ""}${(gain * 100).toFixed(1)} п.п.</strong></div>
    <div class="metric"><small>Score стабильности</small><strong>${pct(m.stabilityScore)}</strong></div>
    <div class="metric"><small>Протокол</small><strong>${STABILIZATION_PROTOCOLS[m.protocol]?.short ?? m.protocol}</strong></div>`;
}

function renderStabDisplay() {
  const canvas = $("#stab-display-canvas");
  const { ctx, w, h } = fitCanvas(canvas);
  ctx.clearRect(0, 0, w, h);
  const { cols, rows, n } = project;
  const pad = 10;
  const cw = (w - pad * 2) / cols, ch = (h - pad * 2) / rows;
  const cell = Math.min(cw, ch) * 0.8;
  for (let q = 0; q < n; q++) {
    const row = Math.floor(q / cols), col = q % cols;
    const cx = pad + col * cw + cw / 2, cy = pad + row * ch + ch / 2;
    const p1 = stabFinalProbs ? stabFinalProbs[q] : qubitOneProbability(simState, n, q);
    roundRect(ctx, cx - cell / 2, cy - cell / 2, cell, cell, 10);
    ctx.fillStyle = `rgba(34,211,238,${0.06 + p1 * 0.6})`;
    ctx.fill();
    ctx.strokeStyle = "#2a3d63"; ctx.stroke();
    ctx.fillStyle = "#e6eefc"; ctx.font = "700 13px ui-sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(p1 > 0.85 ? "●" : p1 < 0.15 ? "○" : "◐", cx, cy);
  }
  ctx.fillStyle = "#8ea3c4"; ctx.font = "10px ui-sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  ctx.fillText(stabFinalProbs ? "P(|1⟩) после эволюции с шумом и протоколом" : "P(|1⟩) текущей схемы (стабилизация ещё не запускалась)", 8, h - 4);
}

function runStabilizationUI() {
  const settings = readStabControls();
  // Persist settings into the project (validated commit without history spam:
  // update directly + resimulate, since sliders already commit on change).
  project = { ...project, stabilization: { ...project.stabilization, ...settings } };
  const target = makeTargetState($("#stab-target").value);
  const opts = { ...settings, zenoInterval: project.stabilization.zenoInterval, feedbackInterval: project.stabilization.feedbackInterval, correctionInterval: project.stabilization.correctionInterval };
  stabResult = runStabilization(project.n, target, opts);
  stabBase = runStabilization(project.n, target, { ...opts, protocol: "none" });
  stabFinalProbs = Array.from({ length: project.n }, (_, q) => blochFromDensity(stabResult.rho, project.n, q).p1);
  renderStabChart(); renderStabMetrics(); renderNVMetrics(); renderStabDisplay();
  const gain = stabResult.metrics.avgFidelity - stabBase.metrics.avgFidelity;
  log(`Стабилизация <b>${STABILIZATION_PROTOCOLS[settings.protocol].label}</b>: средняя fidelity <b>${pct(stabResult.metrics.avgFidelity)}</b> (без стабилизации ${pct(stabBase.metrics.avgFidelity)}, выигрыш ${(gain * 100).toFixed(1)} п.п.)`);
}

// ---------------------------------------------------------------------------
// Run / measure
// ---------------------------------------------------------------------------

async function runCircuitAnimated() {
  if (animating) return;
  if (!project.circuit.length) { log("Схема пуста — нечего запускать."); return; }
  animating = true;
  $("#run-circuit").disabled = true;
  const steps = simulateCircuitSteps(project.n, project.initialBasis, project.circuit);
  for (let i = 0; i < steps.length; i++) {
    simState = steps[i];
    selectedGate = i - 1;
    renderDisplay(); renderBloch(); renderProbabilities(); renderInspector(); renderCircuit();
    await new Promise((r) => setTimeout(r, 420));
  }
  selectedGate = -1;
  animating = false;
  $("#run-circuit").disabled = false;
  log(`Схема выполнена: <b>${project.circuit.length} гейтов</b>, финальное состояние обновлено.`);
  renderAll();
}

function measureUI() {
  const { outcome, probabilities: p } = sampleOutcome(simState);
  const bits = outcomeBits(outcome, project.n);
  measured = { outcome, bits, probabilities: p };
  const banner = $("#measured-banner");
  banner.hidden = false;
  banner.innerHTML = `Измерение: <b>|${bits.join("")}⟩</b> (q${project.n - 1}…q0) · P = ${pct(p[outcome])} · пиксели: ${bits.map((b, q) => `q${q}=${b}`).join(", ")}`;
  log(`Измерение дало <b>|${bits.join("")}⟩</b> с вероятностью ${pct(p[outcome])}. Дисплей «схлопнулся» в классическую картинку.`);
  renderDisplay();
}

// ---------------------------------------------------------------------------
// Render all + wiring
// ---------------------------------------------------------------------------

function renderAll() {
  $("#project-name").value = project.name;
  $("#layout-select").value = project.layoutId;
  $("#display-title").textContent = `${project.name} · ${project.layoutId} · ${project.n} кубитов`;
  $("#undo").disabled = !history.canUndo;
  $("#redo").disabled = !history.canRedo;
  renderDisplay(); renderCircuit(); renderGateEditor(); renderBloch();
  renderProbabilities(); renderInspector(); renderStabDisplay();
}

function initControls() {
  // Layouts + presets
  $("#layout-select").innerHTML = LAYOUTS.map((l) => `<option value="${l.id}">${l.label}</option>`).join("");
  $("#preset-select").innerHTML = `<option value="">— загрузить пресет —</option>` +
    PRESETS.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
  $("#preset-select").addEventListener("change", (e) => {
    const preset = PRESETS.find((p) => p.id === e.target.value);
    if (!preset) return;
    history = createHistory(preset.make());
    project = history.present;
    stabResult = stabBase = stabFinalProbs = null;
    resimulate();
    persist();
    log(`Загружен пресет <b>${preset.label}</b>.`);
    e.target.value = "";
  });
  $("#layout-select").addEventListener("change", (e) => {
    const r = setLayout(project, e.target.value);
    if (r.ok) commit(r.project, `Дисплей изменён на <b>${e.target.value}</b> (${r.project.n} кубитов).`);
  });
  $("#project-name").addEventListener("change", (e) => {
    commit({ ...project, name: e.target.value || "Квантовый дисплей" }, `Проект переименован.`);
  });

  // Brushes
  $$(".brush").forEach((b) => b.addEventListener("click", () => {
    brush = b.dataset.brush;
    $$(".brush").forEach((x) => x.classList.toggle("active", x === b));
    $$("#gate-palette .gate-btn").forEach((x) => x.classList.remove("active"));
    log(`Кисть: <b>${b.textContent.trim()}</b>. Кликайте по дисплею.`);
  }));
  $$(".brush")[0].classList.add("active");

  // Gate palette
  const palette = $("#gate-palette");
  palette.innerHTML = ALL_GATES.map((g) => {
    const two = ["CNOT", "CZ", "SWAP"].includes(g);
    return `<button class="gate-btn ${two ? "two" : ""}" data-gate="${g}" aria-label="Гейт ${g}">${g}</button>`;
  }).join("");
  palette.querySelectorAll(".gate-btn").forEach((b) => b.addEventListener("click", () => {
    activeGate = b.dataset.gate;
    brush = "gate";
    palette.querySelectorAll(".gate-btn").forEach((x) => x.classList.toggle("active", x === b));
    $$(".brush").forEach((x) => x.classList.remove("active"));
    log(`Гейт <b>${activeGate}</b> выбран. Кликните по пикселю, чтобы применить.`);
  }));
  $("#gate-angle").addEventListener("input", (e) => {
    gateAngle = Number(e.target.value);
    $("#angle-output").textContent = `${fmt(gateAngle, 2)} рад`;
  });

  // Gate editor
  $("#gate-delete").addEventListener("click", () => {
    if (selectedGate < 0) return;
    commit(removeGate(project, selectedGate).project, `Гейт <b>#${selectedGate}</b> удалён.`);
  });
  $("#gate-left").addEventListener("click", () => {
    if (selectedGate <= 0) return;
    const target = selectedGate - 1;
    const r = moveGate(project, selectedGate, -1);
    if (r.ok && commit(r.project, "Гейт перемещён влево.", { keepSelection: true })) selectedGate = target;
    renderGateEditor(); renderCircuit();
  });
  $("#gate-right").addEventListener("click", () => {
    if (selectedGate < 0 || selectedGate >= project.circuit.length - 1) return;
    const target = selectedGate + 1;
    const r = moveGate(project, selectedGate, 1);
    if (r.ok && commit(r.project, "Гейт перемещён вправо.", { keepSelection: true })) selectedGate = target;
    renderGateEditor(); renderCircuit();
  });
  $("#gate-angle-input").addEventListener("input", (e) => {
    const op = project.circuit[selectedGate];
    if (!op) return;
    $("#gate-angle-output").textContent = fmt(Number(e.target.value), 2);
  });
  $("#gate-angle-input").addEventListener("change", (e) => {
    const op = project.circuit[selectedGate];
    if (!op) return;
    const circuit = project.circuit.map((o, i) => i === selectedGate ? { ...o, angle: Number(e.target.value) } : o);
    commit({ ...project, circuit }, `Угол гейта <b>#${selectedGate}</b> изменён.`, { keepSelection: true });
  });

  // Top actions
  $("#undo").addEventListener("click", () => { const p = history.undo(); if (p) { project = p; resimulate(); persist(); log("Отмена."); } });
  $("#redo").addEventListener("click", () => { const p = history.redo(); if (p) { project = p; resimulate(); persist(); log("Повтор."); } });
  $("#run-circuit").addEventListener("click", runCircuitAnimated);
  $("#measure").addEventListener("click", measureUI);
  $("#export-json").addEventListener("click", () => download("qdisp-project.json", exportProject(project), "application/json"));
  $("#export-qasm").addEventListener("click", () => download("qdisp-circuit.qasm", toQASM(project), "text/plain"));
  $("#import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const r = importProject(text);
    if (r.ok) {
      history = createHistory(r.project);
      project = r.project;
      stabResult = stabBase = stabFinalProbs = null;
      resimulate();
      persist();
      log(`Импортирован проект <b>${project.name}</b> (целостность проверена).`);
    } else {
      log(`<b>Импорт отклонён:</b> ${r.error}`);
    }
    e.target.value = "";
  });

  // Stabilization
  $("#stab-protocol").innerHTML = Object.entries(STABILIZATION_PROTOCOLS)
    .map(([id, m]) => `<option value="${id}">${m.label}</option>`).join("");
  const onStabInput = () => {
    const settings = readStabControls();
    project = { ...project, stabilization: { ...project.stabilization, ...settings } };
    syncStabControls();
  };
  ["stab-t1", "stab-t2", "stab-dep", "stab-steps", "stab-pulse", "stab-gain", "stab-flip", "stab-jitter", "stab-axis", "stab-protocol"]
    .forEach((id) => $("#" + id).addEventListener("input", onStabInput));
  $("#run-stab").addEventListener("click", runStabilizationUI);
  $("#suggest-stab").addEventListener("click", () => {
    const settings = readStabControls();
    const target = makeTargetState($("#stab-target").value);
    const s = suggestProtocol({ T1: settings.T1, T2: settings.T2, depolarizing: settings.depolarizing, targetState: target, n: project.n, flipError: settings.flipError, flipJitter: settings.flipJitter });
    $("#suggest-text").innerHTML = `<b>Рекомендация: ${STABILIZATION_PROTOCOLS[s.protocol].label}.</b> ${s.reason} <button id="apply-suggest" class="quiet">Применить</button>`;
    $("#apply-suggest").addEventListener("click", () => {
      $("#stab-protocol").value = s.protocol;
      onStabInput();
      log(`Протокол изменён на <b>${STABILIZATION_PROTOCOLS[s.protocol].label}</b> по рекомендации.`);
    });
  });

  $("#clear-log").addEventListener("click", () => { logEntries = []; $("#log").innerHTML = ""; });
  $("#reset-local").addEventListener("click", () => {
    history = createHistory(createProject({ name: "Квантовый дисплей", layoutId: "2x2" }));
    project = history.present;
    stabResult = stabBase = stabFinalProbs = null;
    clearAutosave();
    resimulate();
    log("Локальное сохранение сброшено. Открыт пустой дисплей 2×2.");
  });

  window.addEventListener("resize", () => { renderDisplay(); renderProbabilities(); renderStabChart(); renderStabDisplay(); });
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); $("#undo").click(); }
    else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); $("#redo").click(); }
    else if (e.key === "Delete" && selectedGate >= 0 && document.activeElement.tagName !== "INPUT") { $("#gate-delete").click(); }
  });

  // Gentle shimmer animation for superposition cells
  setInterval(() => { shimmer += 0.12; renderDisplay(); }, 120);
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
  log(`Файл <b>${name}</b> сохранён.`);
}

initControls();
if (restoreFromStorage()) {
  syncStabControls();
  renderAll();
  renderStabChart();
  const t = new Date().toLocaleTimeString("ru-RU");
  $("#autosave-status").textContent = `Восстановлен локальный проект · ${t}`;
  log(`Восстановлен сохранённый проект <b>${project.name}</b> (${project.n} кубитов).`);
} else {
  syncStabControls();
  renderAll();
  renderStabChart();
  log("QDISP Studio готов. Каждый пиксель — кубит: рисуйте кистями, добавляйте гейты, затем стабилизируйте дисплей в лаборатории справа.");
  log("Подсказка: пресет «Демо стабилизации» показывает, как XY-8 удерживает суперпозицию при коротком T2.");
}
