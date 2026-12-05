import test from "node:test";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation, analyzeReachability } from "../src/index.js";

function reachabilityModel() {
  const nodes = [
    createNode({ id: "s0", type: "state", label: "Initial" }),
    createNode({ id: "s1", type: "state", label: "Paid" }),
    createNode({ id: "s2", type: "state", label: "Processed" }),
    createNode({ id: "s3", type: "state", label: "Archived" }),
    createNode({ id: "t1", type: "transition", label: "Confirm payment", properties: { activation: "any" } }),
    createNode({ id: "t2", type: "transition", label: "Process order", properties: { activation: "all" } })
  ];
  const relations = [
    createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
    createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" }),
    createRelation({ id: "r3", source: "s1", target: "t2", type: "causes" }),
    createRelation({ id: "r4", source: "t2", target: "s2", type: "causes" })
  ];
  return createModel({ id: "reachability", name: "Reachability", nodes, relations });
}

test("rejects an invalid model even when no initial states were supplied", () => {
  const model = reachabilityModel();
  model.relations.push(createRelation({ id: "broken", source: "missing", target: "s2", type: "causes" }));
  const result = analyzeReachability(model);
  assert.equal(result.status, "invalid");
  assert.ok(result.diagnostics.some(item => item.code === "RELATION_ENDPOINT_MISSING"));
});
test("rejects non-array initial state arguments", () => {
  const result = analyzeReachability(reachabilityModel(), { initialStateIds: "s0" });
  assert.equal(result.status, "invalid");
  assert.equal(result.diagnostics[0].code, "INITIAL_STATES_INVALID");
});
test("does not claim unreachable states when initial states are absent", () => {
  const result = analyzeReachability(reachabilityModel());
  assert.equal(result.status, "indeterminate");
  assert.deepEqual(result.unreachableStateIds, []);
  assert.deepEqual(result.unresolvedStateIds, ["s0", "s1", "s2", "s3"]);
  assert.equal(result.diagnostics[0].code, "INITIAL_STATES_REQUIRED");
});
test("computes reachable states from explicit starts through typed transitions", () => {
  const result = analyzeReachability(reachabilityModel(), { initialStateIds: ["s0"] });
  assert.equal(result.status, "complete");
  assert.deepEqual(result.reachableStateIds, ["s0", "s1", "s2"]);
  assert.deepEqual(result.unreachableStateIds, ["s3"]);
  assert.deepEqual(result.activatedTransitionIds, ["t1", "t2"]);
  assert.ok(result.stateTraces.some(trace => trace.stateId === "s2" && trace.transitionId === "t2"));
});
test("all activation waits until every input state is reachable", () => {
  const model = reachabilityModel();
  model.relations.push(createRelation({ id: "r5", source: "s3", target: "t2", type: "causes" }));
  const result = analyzeReachability(model, { initialStateIds: ["s0"] });
  assert.equal(result.status, "complete");
  assert.deepEqual(result.reachableStateIds, ["s0", "s1"]);
  assert.ok(result.blockedTransitions.some(item => item.transitionId === "t2" && item.reason === "INPUT_STATES_NOT_REACHABLE"));
  assert.deepEqual(result.unreachableStateIds, ["s2", "s3"]);
});
test("any activation can proceed when one input state is reachable", () => {
  const model = reachabilityModel();
  model.nodes.find(node => node.id === "t2").properties.activation = "any";
  model.relations.push(createRelation({ id: "r5", source: "s3", target: "t2", type: "causes" }));
  const result = analyzeReachability(model, { initialStateIds: ["s0"] });
  assert.ok(result.reachableStateIds.includes("s2"));
});
test("returns incomplete rather than false unreachable claims for undefined transition semantics", () => {
  const model = reachabilityModel();
  delete model.nodes.find(node => node.id === "t2").properties.activation;
  const result = analyzeReachability(model, { initialStateIds: ["s0"] });
  assert.equal(result.status, "incomplete");
  assert.deepEqual(result.unreachableStateIds, []);
  assert.deepEqual(result.unresolvedStateIds, ["s2", "s3"]);
  assert.ok(result.diagnostics.some(item => item.code === "TRANSITION_ACTIVATION_UNDEFINED"));
});
test("rejects initial IDs that are missing, non-state, or duplicated", () => {
  const model = reachabilityModel();
  assert.equal(analyzeReachability(model, { initialStateIds: ["missing"] }).status, "invalid");
  assert.equal(analyzeReachability(model, { initialStateIds: ["t1"] }).diagnostics[0].code, "INITIAL_STATE_NOT_FOUND");
  assert.equal(analyzeReachability(model, { initialStateIds: ["s0", "s0"] }).diagnostics[0].code, "INITIAL_STATES_INVALID");
});
test("returns invalid status when the source model fails semantic validation", () => {
  const model = reachabilityModel();
  model.relations.push(createRelation({ id: "broken", source: "missing", target: "s2", type: "causes" }));
  const result = analyzeReachability(model, { initialStateIds: ["s0"] });
  assert.equal(result.status, "invalid");
  assert.ok(result.diagnostics.some(item => item.code === "RELATION_ENDPOINT_MISSING"));
});
