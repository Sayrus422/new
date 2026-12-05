import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createState, applyGate, simulateCircuit, probabilities,
  blochVector, qubitEntropy, qubitOneProbability, pairNegativity,
  densityFromState, fidelityToPure, purityDensity, coherenceDensity,
  applyNoise, measureChannelZ, runStabilization, suggestProtocol,
  gateMatrix, applySingleDensity, densityProbabilities,
  rotationMatrix, effectiveCoherenceTime, sensitivityEstimate,
} from "../src/quantum.js";

const approx = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test("H on |0> gives 50/50 superposition", () => {
  const s = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const p = probabilities(s);
  assert.ok(approx(p[0], 0.5) && approx(p[1], 0.5));
  const b = blochVector(s, 1, 0);
  assert.ok(approx(b.x, 1, 1e-9) && approx(b.z, 0, 1e-9));
  assert.ok(approx(qubitEntropy(s, 1, 0), 0, 1e-9));
});

test("X flips |0> to |1>", () => {
  const s = simulateCircuit(1, 0, [{ gate: "X", target: 0 }]);
  assert.ok(approx(probabilities(s)[1], 1));
  assert.ok(approx(qubitOneProbability(s, 1, 0), 1));
});

test("CNOT creates Bell state with maximal negativity", () => {
  const s = simulateCircuit(2, 0, [
    { gate: "H", target: 0 },
    { gate: "CNOT", target: 1, control: 0 },
  ]);
  const p = probabilities(s);
  assert.ok(approx(p[0], 0.5) && approx(p[3], 0.5));
  assert.ok(approx(pairNegativity(s, 2, 0, 1), 0.5, 1e-6));
  // Each qubit alone is maximally mixed
  assert.ok(approx(qubitEntropy(s, 2, 0), 1, 1e-6));
});

test("Separable state has zero negativity", () => {
  const s = simulateCircuit(2, 0, [{ gate: "H", target: 0 }]);
  assert.ok(approx(pairNegativity(s, 2, 0, 1), 0, 1e-6));
});

test("Rx(pi) equals X up to phase", () => {
  const s = simulateCircuit(1, 0, [{ gate: "Rx", target: 0, angle: Math.PI }]);
  assert.ok(approx(probabilities(s)[1], 1, 1e-9));
});

test("Density matrix: fidelity of pure state to itself is 1", () => {
  const s = simulateCircuit(2, 0, [{ gate: "H", target: 0 }, { gate: "CNOT", target: 1, control: 0 }]);
  const rho = densityFromState(s);
  assert.ok(approx(fidelityToPure(rho, s), 1, 1e-9));
  assert.ok(approx(purityDensity(rho), 1, 1e-9));
  assert.ok(approx(coherenceDensity(rho), 1 / 3, 1e-9)); // (|00>+|11>)/sqrt2: sum|rho|=2, (2-1)/(4-1)
});

test("Dephasing noise destroys coherence but keeps populations", () => {
  const s = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const rho = densityFromState(s);
  applyNoise(rho, 1, { pDephase: 0.5 });
  assert.ok(coherenceDensity(rho) < 0.6);
  const p = densityProbabilities(rho);
  assert.ok(approx(p[0], 0.5, 1e-9) && approx(p[1], 0.5, 1e-9));
});

test("Amplitude damping moves |1> toward |0>", () => {
  const s = createState(1, 1);
  const rho = densityFromState(s);
  applyNoise(rho, 1, { pDamping: 0.9 });
  const p = densityProbabilities(rho);
  assert.ok(p[0] > 0.85);
});

test("Zeno measurement channel kills off-diagonals", () => {
  const s = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const rho = densityFromState(s);
  measureChannelZ(rho, 1);
  assert.ok(approx(coherenceDensity(rho), 0, 1e-12));
});

test("Stabilization: XY-8 beats no stabilization under dephasing", () => {
  const target = simulateCircuit(2, 0, [{ gate: "H", target: 0 }, { gate: "H", target: 1 }]);
  const base = runStabilization(2, target, { steps: 100, T2: 8, protocol: "none" });
  const stab = runStabilization(2, target, { steps: 100, T2: 8, protocol: "xy8", pulseInterval: 4 });
  assert.ok(stab.metrics.avgFidelity > base.metrics.avgFidelity,
    `xy8 ${stab.metrics.avgFidelity} should beat none ${base.metrics.avgFidelity}`);
});

test("Stabilization: feedback helps under amplitude damping", () => {
  const target = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const base = runStabilization(1, target, { steps: 80, T1: 15, protocol: "none" });
  const fb = runStabilization(1, target, { steps: 80, T1: 15, protocol: "feedback", feedbackGain: 0.4 });
  assert.ok(fb.metrics.avgFidelity >= base.metrics.avgFidelity);
});

test("Stabilization series length and bounds", () => {
  const target = createState(1, 0);
  const r = runStabilization(1, target, { steps: 20, T2: 10, protocol: "xy4" });
  assert.equal(r.series.length, 21);
  for (const s of r.series) {
    assert.ok(s.fidelity >= 0 && s.fidelity <= 1.0001);
    assert.ok(s.purity >= 0.25 && s.purity <= 1.0001);
  }
});

test("suggestProtocol returns a known protocol", () => {
  const target = simulateCircuit(2, 0, [{ gate: "H", target: 0 }, { gate: "H", target: 1 }]);
  const s = suggestProtocol({ T1: 200, T2: 10, depolarizing: 0, targetState: target, n: 2 });
  assert.ok(["xy8", "zeno", "xy4", "combined"].includes(s.protocol));
  assert.ok(s.reason.length > 5);
});

test("gateMatrix Rx(0) is identity", () => {
  const m = gateMatrix("Rx", 0);
  const expected = [1, 0, 0, 0, 0, 0, 1, 0];
  m.forEach((v, i) => assert.ok(approx(v, expected[i])));
});

test("rotationMatrix matches Rx/Ry for X/Y axes", () => {
  const rx = rotationMatrix(1, 0, 0, 1.1), ry = rotationMatrix(0, 1, 0, 1.1);
  gateMatrix("Rx", 1.1).forEach((v, i) => assert.ok(approx(v, rx[i], 1e-12)));
  gateMatrix("Ry", 1.1).forEach((v, i) => assert.ok(approx(v, ry[i], 1e-12)));
});

test("NV regime: CPMG collapses on perpendicular target with flip errors, XY-8 holds", () => {
  // Superposition along -Y: perpendicular to the CPMG (X) axis.
  const target = simulateCircuit(2, 0, [
    { gate: "Rx", target: 0, angle: Math.PI / 2 },
    { gate: "Rx", target: 1, angle: Math.PI / 2 },
  ]);
  const cpmg = runStabilization(2, target, { steps: 100, T2: 8, protocol: "cpmg", pulseInterval: 4, flipError: 0.06 });
  const xy8 = runStabilization(2, target, { steps: 100, T2: 8, protocol: "xy8", pulseInterval: 4, flipError: 0.06 });
  assert.ok(xy8.metrics.avgFidelity > 0.9, `xy8 ${xy8.metrics.avgFidelity}`);
  assert.ok(cpmg.metrics.avgFidelity < 0.5, `cpmg ${cpmg.metrics.avgFidelity}`);
  assert.ok(xy8.metrics.avgFidelity > cpmg.metrics.avgFidelity + 0.4);
});

test("KDD protocol runs and refocuses detuning", () => {
  const target = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const base = runStabilization(1, target, { steps: 60, T2: 8, protocol: "none" });
  const kdd = runStabilization(1, target, { steps: 60, T2: 8, protocol: "kdd", pulseInterval: 4 });
  assert.ok(kdd.metrics.avgFidelity > base.metrics.avgFidelity);
});

test("effectiveCoherenceTime and sensitivityEstimate", () => {
  const target = simulateCircuit(2, 0, [{ gate: "H", target: 0 }, { gate: "H", target: 1 }]);
  const base = runStabilization(2, target, { steps: 100, T2: 8, protocol: "none" });
  const xy = runStabilization(2, target, { steps: 100, T2: 8, protocol: "xy8", pulseInterval: 4 });
  const t2base = effectiveCoherenceTime(base.series, 2);
  const t2xy = effectiveCoherenceTime(xy.series, 2);
  assert.ok(t2base > 0 && t2base < 100, `t2base ${t2base}`);
  assert.ok(t2xy >= t2base);
  const sBase = sensitivityEstimate(base.series, { n: 2 });
  const sXY = sensitivityEstimate(xy.series, { n: 2 });
  assert.ok(sXY.eta_nT <= sBase.eta_nT);
  assert.ok(sBase.t2effSeconds > 0);
});

test("suggestProtocol recommends xy8 under pulse errors", () => {
  const target = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const s = suggestProtocol({ T2: 10, targetState: target, n: 1, flipError: 0.08 });
  assert.equal(s.protocol, "xy8");
});

test("applySingleDensity matches statevector for H", () => {
  const s = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const rho = densityFromState(createState(1, 0));
  applySingleDensity(rho, 1, 0, gateMatrix("H"));
  assert.ok(approx(fidelityToPure(rho, s), 1, 1e-9));
});
