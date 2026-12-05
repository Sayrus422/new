/**
 * QDISP Studio — демо-сценарий «попробовать за 30 секунд».
 * Прогоняет тот же путь, что и интерфейс: пресет → схема → измерение →
 * стабилизация → экспорт. Запуск: npm run demo
 */
import {
  simulateCircuit, probabilities, blochVector, entanglementMap,
  sampleOutcome, outcomeBits, runStabilization, suggestProtocol,
  STABILIZATION_PROTOCOLS, mulberry32, sensitivityEstimate, effectiveCoherenceTime,
} from "../src/quantum.js";
import {
  presetStabilizedDemo, presetBell, presetNV, validateProject,
  exportProject, importProject, toQASM,
} from "../src/project.js";

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const line = (s = "─") => console.log(s.repeat(64));

console.log("╔══════════════════════════════════════════════════════════════╗");
console.log("║  QDISP STUDIO — демо: квантовый дисплей и его стабилизация   ║");
console.log("╚══════════════════════════════════════════════════════════════╝\n");

// 1. Пресет: все пиксели 2x2 в суперпозиции |+>, короткое T2
const project = presetStabilizedDemo();
console.log(`1) Проект: «${project.name}» · дисплей ${project.layoutId} · ${project.n} кубита`);
console.log(`   Схема: ${project.circuit.map((o) => `${o.gate} q${o.target}`).join(", ")}`);
console.log(`   Шум: T1=${project.stabilization.T1}, T2=${project.stabilization.T2}, протокол по умолчанию: ${project.stabilization.protocol}\n`);

// 2. Симуляция схемы
const state = simulateCircuit(project.n, project.initialBasis, project.circuit);
const p = probabilities(state);
console.log("2) Симуляция схемы (statevector):");
console.log(`   Вероятности базиса: ${[...p].map((v, i) => `|${i.toString(2).padStart(project.n, "0")}⟩=${pct(v)}`).join("  ")}`);
for (let q = 0; q < project.n; q++) {
  const b = blochVector(state, project.n, q);
  console.log(`   q${q}: Блох (${b.x.toFixed(2)}, ${b.y.toFixed(2)}, ${b.z.toFixed(2)}) · P(|1⟩)=${pct(b.p1)}`);
}
console.log(`   Запутанность пар: ${entanglementMap(state, project.n).map((e) => `q${e.a}–q${e.b}: ${e.negativity.toFixed(3)}`).join(", ")}\n`);

// 3. Измерение (воспроизводимый RNG, как в UI — сэмпл из амплитуд)
const rng = mulberry32(42);
const { outcome, probabilities: mp } = sampleOutcome(state, rng);
const bits = outcomeBits(outcome, project.n);
console.log("3) Измерение дисплея:");
console.log(`   Исход: |${bits.join("")}⟩ с вероятностью ${pct(mp[outcome])} → пиксели: ${bits.map((b, q) => `q${q}=${b}`).join(", ")}\n`);

// 4. Стабилизация: советчик + сравнение всех протоколов
const s = project.stabilization;
const suggestion = suggestProtocol({ T1: s.T1, T2: s.T2, depolarizing: s.depolarizing, targetState: state, n: project.n });
console.log(`4) Стабилизация цели «из схемы» при T2=${s.T2} (детюнинг):`);
console.log(`   Советчик: ${STABILIZATION_PROTOCOLS[suggestion.protocol].label} — ${suggestion.reason}\n`);
console.log(`   ${"Протокол".padEnd(12)} ${"Средняя F".padEnd(11)} ${"Финальная F".padEnd(12)} ${"Чистота".padEnd(9)} ${"Score"}`);
line();
for (const proto of Object.keys(STABILIZATION_PROTOCOLS)) {
  const r = runStabilization(project.n, state, { ...s, protocol: proto });
  const mark = proto === suggestion.protocol ? " ← советчик" : "";
  console.log(`   ${STABILIZATION_PROTOCOLS[proto].short.padEnd(12)} ${pct(r.metrics.avgFidelity).padEnd(11)} ${pct(r.metrics.finalFidelity).padEnd(12)} ${r.metrics.finalPurity.toFixed(3).padEnd(9)} ${pct(r.metrics.stabilityScore)}${mark}`);
}
line();
const base = runStabilization(project.n, state, { ...s, protocol: "none" });
const best = runStabilization(project.n, state, { ...s, protocol: suggestion.protocol });
console.log(`   Выигрыш советчика: ${((best.metrics.avgFidelity - base.metrics.avgFidelity) * 100).toFixed(1)} п.п. средней fidelity`);
console.log("   Примечание: fidelity глобальная (для 4 кубитов — произведение по кубитам),");
console.log("   поэтому абсолютные значения ниже, чем у одного кубита. CPMG/XY-4/XY-8 совпадают:");
console.log("   при чисто Z-детюнинге любой π-импульс меняет знак Z, различия проявляются при других осях шума.\n");

// 5. Экспорт: JSON round-trip + QASM
const json = exportProject(project);
const back = importProject(json);
console.log("5) Экспорт/импорт:");
console.log(`   JSON round-trip: ${back.ok ? "OK (целостность проверена)" : "ОШИБКА: " + back.error} · валидация проекта: ${validateProject(project).ok ? "OK" : "FAIL"}`);
console.log("   QASM (первые строки):");
console.log(toQASM(project).split("\n").slice(0, 8).map((l) => "   " + l).join("\n"));

// 6. Мини-пресет Bell для контраста
const bell = presetBell();
const bellState = simulateCircuit(bell.n, bell.initialBasis, bell.circuit);
console.log(`\n6) Бонус — Белловская пара (2×1): P(|00⟩)=${pct(probabilities(bellState)[0])}, P(|11⟩)=${pct(probabilities(bellState)[3])}, negativity=${entanglementMap(bellState, 2)[0].negativity.toFixed(3)} (максимум 0.5)`);

// 7. NV-магнитометр: несовершенные импульсы на перпендикулярной цели
const nv = presetNV();
const nvTarget = simulateCircuit(nv.n, nv.initialBasis, nv.circuit);
const ns = nv.stabilization;
console.log(`\n7) NV-режим: цель |-y> (перпендикулярна оси CPMG), flip error=${ns.flipError}, T2=${ns.T2}`);
console.log(`   ${"Протокол".padEnd(12)} ${"Средняя F".padEnd(11)} ${"T2 eff".padEnd(9)} ${"η модель (нТ/√Гц)"}`);
line();
let nvBaseSens = null;
for (const proto of ["none", "cpmg", "xy4", "xy8", "kdd"]) {
  const r = runStabilization(nv.n, nvTarget, { ...ns, protocol: proto });
  const sens = sensitivityEstimate(r.series, { n: nv.n });
  if (proto === "none") nvBaseSens = sens;
  const improve = nvBaseSens ? ` (×${(nvBaseSens.eta_nT / sens.eta_nT).toFixed(2)} к чувствительности)` : "";
  console.log(`   ${STABILIZATION_PROTOCOLS[proto].short.padEnd(12)} ${pct(r.metrics.avgFidelity).padEnd(11)} ${(effectiveCoherenceTime(r.series, nv.n)).toFixed(0).padEnd(9)} ${sens.eta_nT.toFixed(4)}${improve}`);
}
line();
console.log("   CPMG рушится на перпендикулярной цели при ошибках импульсов — как в литературе;");
console.log("   XY-8 компенсирует flip-ошибки. η — идеализированная оценка (без шума считывания).");

console.log("\n✓ Демо завершено. В браузере: откройте редактор, выберите пресет «Демо стабилизации» или «NV-магнитометр», нажмите «▶ Запустить стабилизацию».");
