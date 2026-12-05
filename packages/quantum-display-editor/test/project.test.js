import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createProject, validateProject, addGate, removeGate, moveGate,
  setLayout, updateStabilization, createHistory,
  exportProject, importProject, toQASM,
  presetBell, presetGHZ, presetStabilizedDemo, presetNV, makeGate,
} from "../src/project.js";

test("createProject defaults to a valid 2x2 display", () => {
  const p = createProject();
  assert.equal(p.n, 4);
  assert.equal(validateProject(p).ok, true);
});

test("addGate validates target range", () => {
  const p = createProject({ layoutId: "2x1" });
  const bad = addGate(p, makeGate("X", 5));
  assert.equal(bad.ok, false);
  const good = addGate(p, makeGate("X", 1));
  assert.equal(good.ok, true);
  assert.equal(good.project.circuit.length, 1);
});

test("CNOT requires distinct control and target", () => {
  const p = createProject({ layoutId: "2x1" });
  assert.equal(addGate(p, makeGate("CNOT", 0, { control: 0 })).ok, false);
  assert.equal(addGate(p, makeGate("CNOT", 1, { control: 0 })).ok, true);
});

test("removeGate and moveGate", () => {
  let p = createProject({ layoutId: "2x1" });
  p = addGate(p, makeGate("H", 0)).project;
  p = addGate(p, makeGate("X", 1)).project;
  const moved = moveGate(p, 0, 1);
  assert.equal(moved.ok, true);
  assert.equal(moved.project.circuit[0].gate, "X");
  const removed = removeGate(moved.project, 0);
  assert.equal(removed.project.circuit.length, 1);
  assert.equal(removeGate(p, 99).ok, false);
});

test("setLayout shrinks circuit to fit", () => {
  let p = createProject({ layoutId: "2x2" });
  p = addGate(p, makeGate("X", 3)).project;
  const shrunk = setLayout(p, "2x1");
  assert.equal(shrunk.ok, true);
  assert.equal(shrunk.project.n, 2);
  assert.equal(shrunk.project.circuit.length, 0); // gate on qubit 3 dropped
});

test("updateStabilization rejects bad values", () => {
  const p = createProject();
  assert.equal(updateStabilization(p, { T1: -5 }).ok, false);
  assert.equal(updateStabilization(p, { protocol: "xy8" }).ok, true);
});

test("history undo/redo", () => {
  const p0 = createProject({ layoutId: "2x1" });
  const h = createHistory(p0);
  assert.equal(h.canUndo, false);
  h.push(addGate(p0, makeGate("H", 0)).project);
  assert.equal(h.canUndo, true);
  assert.equal(h.present.circuit.length, 1);
  h.undo();
  assert.equal(h.present.circuit.length, 0);
  assert.equal(h.canRedo, true);
  h.redo();
  assert.equal(h.present.circuit.length, 1);
  // Invalid push is rejected
  assert.equal(h.push({ ...p0, initialBasis: 99 }).ok, false);
});

test("export/import round-trip and tamper detection", () => {
  const p = presetBell();
  const text = exportProject(p);
  const back = importProject(text);
  assert.equal(back.ok, true);
  assert.equal(back.project.name, p.name);
  assert.equal(back.project.circuit.length, p.circuit.length);
  const tampered = text.replace("Белловская", "Поддельная");
  assert.equal(importProject(tampered).ok, false);
  assert.equal(importProject("not json").ok, false);
});

test("toQASM mentions register and gates", () => {
  const qasm = toQASM(presetBell());
  assert.match(qasm, /qreg q\[2\]/);
  assert.match(qasm, /cx q\[0\],q\[1\]/);
  assert.match(qasm, /measure/);
});

test("presets are valid", () => {
  for (const p of [presetBell(), presetGHZ(), presetStabilizedDemo(), presetNV()]) {
    assert.equal(validateProject(p).ok, true, p.name);
  }
});

test("NV preset carries pulse-error settings", () => {
  const p = presetNV();
  assert.equal(p.stabilization.flipError, 0.06);
  assert.equal(p.stabilization.protocol, "xy8");
  assert.equal(updateStabilization(p, { flipError: 0.9 }).ok, false);
});
