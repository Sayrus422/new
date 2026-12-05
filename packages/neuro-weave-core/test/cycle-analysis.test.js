import test from "node:test";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation, analyzeCausalCycles } from "../src/index.js";

function cycleModel(policies = [{ kind: "bounded-repeat", maxIterations: 3 }, { kind: "bounded-repeat", maxIterations: 2 }]) {
  const nodes = [
    createNode({ id: "s-a", type: "state", label: "A" }),
    createNode({ id: "s-b", type: "state", label: "B" }),
    createNode({ id: "t-a", type: "transition", label: "A to B", properties: policies[0] === null ? {} : { cyclePolicy: policies[0] } }),
    createNode({ id: "t-b", type: "transition", label: "B to A", properties: policies[1] === null ? {} : { cyclePolicy: policies[1] } })
  ];
  const relations = [
    createRelation({ id: "r1", source: "s-a", target: "t-a", type: "causes" }),
    createRelation({ id: "r2", source: "t-a", target: "s-b", type: "causes" }),
    createRelation({ id: "r3", source: "s-b", target: "t-b", type: "causes" }),
    createRelation({ id: "r4", source: "t-b", target: "s-a", type: "causes" })
  ];
  return createModel({ id: "cycle-model", name: "Cycle model", nodes, relations });
}

test("finds a strongly connected causal component with bounded transition policies", () => {
  const result = analyzeCausalCycles(cycleModel());
  assert.equal(result.status, "complete");
  assert.equal(result.components.length, 1);
  assert.equal(result.components[0].classification, "bounded");
  assert.deepEqual(result.components[0].nodeIds, ["s-a", "s-b", "t-a", "t-b"]);
  assert.deepEqual(result.diagnostics, []);
});
test("does not interpret every cycle as infinite execution", () => {
  const result = analyzeCausalCycles(cycleModel());
  assert.equal(result.components[0].classification, "bounded");
  assert.notEqual(result.components[0].classification, "infinite");
});
test("marks termination declarations as unverified rather than proven", () => {
  const policy = { kind: "termination-declared", reference: "proof-candidate-17" };
  const result = analyzeCausalCycles(cycleModel([policy, policy]));
  assert.equal(result.components[0].classification, "termination-declared-unverified");
  assert.equal(result.diagnostics[0].code, "CYCLE_TERMINATION_UNVERIFIED");
});
test("classifies cycles without explicit policies as unclassified", () => {
  const result = analyzeCausalCycles(cycleModel([null, null]));
  assert.equal(result.components[0].classification, "unclassified");
  assert.equal(result.diagnostics[0].code, "CYCLE_POLICY_MISSING");
});
test("detects mixed and invalid cycle policies", () => {
  const mixed = analyzeCausalCycles(cycleModel([{ kind: "bounded-repeat", maxIterations: 2 }, null]));
  assert.equal(mixed.components[0].classification, "mixed");
  const invalid = analyzeCausalCycles(cycleModel([{ kind: "bounded-repeat", maxIterations: 0 }, { kind: "bounded-repeat", maxIterations: 2 }]));
  assert.equal(invalid.components[0].classification, "invalid-policy");
});
test("finds a self-loop as a cyclic component", () => {
  const model = createModel({
    id: "self-loop", name: "Self loop",
    nodes: [createNode({ id: "entity", type: "entity", label: "Entity" })],
    relations: [createRelation({ id: "loop", source: "entity", target: "entity", type: "causes" })]
  });
  const result = analyzeCausalCycles(model);
  assert.deepEqual(result.components.map(item => item.nodeIds), [["entity"]]);
});
test("returns no components for an acyclic model", () => {
  const model = createModel({
    id: "acyclic", name: "Acyclic",
    nodes: [createNode({ id: "a", type: "entity", label: "A" }), createNode({ id: "b", type: "entity", label: "B" })],
    relations: [createRelation({ id: "r", source: "a", target: "b", type: "causes" })]
  });
  assert.deepEqual(analyzeCausalCycles(model).components, []);
});
test("rejects invalid source models before cycle classification", () => {
  const model = cycleModel();
  model.relations.push(createRelation({ id: "bad", source: "missing", target: "s-a", type: "causes" }));
  assert.equal(analyzeCausalCycles(model).status, "invalid");
});
