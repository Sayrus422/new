import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createState, applyGate, simulateCircuit, probabilities,
  blochVector, qubitEntropy, qubitOneProbability, pairNegativity,
  densityFromState, fidelityToPure, purityDensity, coherenceDensity,
  applyNoise, measureChannelZ, runStabilization, suggestProtocol,
  gateMatrix, applySingleDensity, densityProbabilities,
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

test("applySingleDensity matches statevector for H", () => {
  const s = simulateCircuit(1, 0, [{ gate: "H", target: 0 }]);
  const rho = densityFromState(createState(1, 0));
  applySingleDensity(rho, 1, 0, gateMatrix("H"));
  assert.ok(approx(fidelityToPure(rho, s), 1, 1e-9));
});
