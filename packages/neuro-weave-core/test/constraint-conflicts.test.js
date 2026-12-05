import test from "node:test";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation, analyzeConstraintConflicts } from "../src/index.js";

function constraintModel({ alternate = false, guarded = false } = {}) {
  const nodes = [
    createNode({ id: "s0", type: "state", label: "Start" }),
    createNode({ id: "s1", type: "state", label: "Finish" }),
    createNode({ id: "t1", type: "transition", label: "Main route" }),
    createNode({ id: "blocker", type: "constraint", label: "Block main route", properties: { kind: "requires-causal-path", from: "s0", to: "s1" } }),
    createNode({ id: "path", type: "constraint", label: "Require route", properties: { kind: "requires-causal-path", from: "s0", to: "s1" } })
  ];
  if (alternate) {
    nodes.push(createNode({ id: "t2", type: "transition", label: "Alternate route" }));
  }
  const relations = [
    createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
    createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" }),
    createRelation({ id: "block", source: "blocker", target: "t1", type: "blocks", guard: guarded ? { expression: "feature-enabled" } : null })
  ];
  if (alternate) {
    relations.push(createRelation({ id: "r3", source: "s0", target: "t2", type: "causes" }));
    relations.push(createRelation({ id: "r4", source: "t2", target: "s1", type: "causes" }));
  }
  return createModel({ id: "constraint-conflict", name: "Constraint conflict", nodes, relations });
}

test("reports a required path as satisfied when an unblocked alternative exists", () => {
  const result = analyzeConstraintConflicts(constraintModel({ alternate: true }));
  assert.equal(result.status, "complete");
  assert.ok(result.constraints.some(item => item.constraintId === "path" && item.status === "satisfied"));
});
test("detects a required path blocked on every route by unconditional blocks", () => {
  const result = analyzeConstraintConflicts(constraintModel());
  assert.equal(result.status, "conflict");
  const conflict = result.constraints.find(item => item.constraintId === "path");
  assert.equal(conflict.status, "conflict");
  assert.deepEqual(conflict.blockedTransitionIds, ["t1"]);
  assert.ok(result.diagnostics.some(item => item.code === "CONSTRAINT_PATH_BLOCKED"));
});
test("does not evaluate guarded blocks and reports conditional uncertainty", () => {
  const result = analyzeConstraintConflicts(constraintModel({ guarded: true }));
  assert.equal(result.status, "incomplete");
  assert.ok(result.constraints.some(item => item.constraintId === "path" && item.status === "conditional"));
  assert.ok(result.diagnostics.some(item => item.code === "CONSTRAINT_GUARD_UNRESOLVED"));
});
test("classifies supported capability and retry constraints without inventing conflicts", () => {
  const model = constraintModel({ alternate: true });
  model.nodes.push(createNode({ id: "cap", type: "capability", label: "Payment capability" }));
  model.nodes.push(createNode({ id: "cap-required", type: "constraint", label: "Capability required", properties: { kind: "requires-capability", capabilityId: "cap" } }));
  model.nodes.push(createNode({ id: "retry", type: "constraint", label: "Retry budget", properties: { kind: "max-retries", value: 3 } }));
  const result = analyzeConstraintConflicts(model);
  assert.ok(result.constraints.some(item => item.constraintId === "cap-required" && item.status === "satisfied"));
  assert.ok(result.constraints.some(item => item.constraintId === "retry" && item.status === "satisfied"));
});
test("returns complete for a model with no constraints", () => {
  const model = createModel({ id: "plain", name: "Plain", nodes: [createNode({ id: "a", type: "entity", label: "A" })] });
  const result = analyzeConstraintConflicts(model);
  assert.equal(result.status, "complete");
  assert.deepEqual(result.constraints, []);
});
test("rejects malformed models before conflict analysis", () => {
  const model = constraintModel();
  model.relations.push(createRelation({ id: "broken", source: "missing", target: "s0", type: "causes" }));
  assert.equal(analyzeConstraintConflicts(model).status, "invalid");
});
