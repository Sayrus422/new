import test from "node:test";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation, analyzeImpact } from "../src/index.js";

function impactModel() {
  const nodes = [
    createNode({ id: "intent", type: "intent", label: "Deliver order" }),
    createNode({ id: "order", type: "entity", label: "Order" }),
    createNode({ id: "paid", type: "state", label: "Paid" }),
    createNode({ id: "process", type: "transition", label: "Process" }),
    createNode({ id: "shipped", type: "state", label: "Shipped" }),
    createNode({ id: "audit", type: "observation", label: "Shipping audit" }),
    createNode({ id: "payment-path", type: "constraint", label: "Payment path", properties: { kind: "requires-causal-path", from: "paid", to: "shipped" } }),
    createNode({ id: "unrelated", type: "entity", label: "Unrelated" })
  ];
  const relations = [
    createRelation({ id: "r1", source: "order", target: "paid", type: "causes" }),
    createRelation({ id: "r2", source: "paid", target: "process", type: "causes" }),
    createRelation({ id: "r3", source: "process", target: "shipped", type: "causes" }),
    createRelation({ id: "r4", source: "audit", target: "shipped", type: "observes" }),
    createRelation({ id: "r5", source: "intent", target: "payment-path", type: "requires" }),
    createRelation({ id: "r6", source: "payment-path", target: "process", type: "blocks" }),
    createRelation({ id: "r7", source: "unrelated", target: "order", type: "depends-on" })
  ];
  return createModel({ id: "impact", name: "Impact model", nodes, relations });
}

test("finds downstream nodes, referenced constraints, and observations for a changed node", () => {
  const result = analyzeImpact(impactModel(), { nodeId: "paid" });
  assert.equal(result.status, "complete");
  assert.deepEqual(result.directlyAffectedNodeIds, ["paid"]);
  assert.deepEqual(result.downstreamNodeIds, ["process", "shipped"]);
  assert.deepEqual(result.affectedConstraints, ["payment-path"]);
  assert.deepEqual(result.affectedObservations, ["audit"]);
  assert.ok(result.explanations.some(item => item.elementId === "shipped" && item.viaRelationIds.includes("r3")));
});
test("analyzes changed relations from both endpoints", () => {
  const result = analyzeImpact(impactModel(), { relationId: "r2" });
  assert.deepEqual(result.directlyAffectedNodeIds, ["paid", "process"]);
  assert.ok(result.affectedNodeIds.includes("shipped"));
  assert.ok(result.affectedRelationIds.includes("r2"));
});
test("does not propagate through observation or unrelated relation types by default", () => {
  const result = analyzeImpact(impactModel(), { nodeId: "shipped" });
  assert.deepEqual(result.downstreamNodeIds, []);
  assert.deepEqual(result.affectedObservations, ["audit"]);
  assert.equal(result.affectedNodeIds.includes("unrelated"), false);
});
test("supports a restricted dependency relation filter", () => {
  const result = analyzeImpact(impactModel(), { nodeId: "paid", dependencyRelationTypes: ["causes"] });
  assert.deepEqual(result.downstreamNodeIds, ["process", "shipped"]);
});
test("can omit constraints and observations explicitly", () => {
  const result = analyzeImpact(impactModel(), { nodeId: "paid", includeConstraints: false, includeObservations: false });
  assert.deepEqual(result.affectedConstraints, []);
  assert.deepEqual(result.affectedObservations, []);
});
test("rejects ambiguous targets, missing IDs, and unsupported options", () => {
  assert.equal(analyzeImpact(impactModel()).diagnostics[0].code, "IMPACT_TARGET_INVALID");
  assert.equal(analyzeImpact(impactModel(), { nodeId: "missing" }).diagnostics[0].code, "IMPACT_NODE_NOT_FOUND");
  assert.equal(analyzeImpact(impactModel(), { relationId: "missing" }).diagnostics[0].code, "IMPACT_RELATION_NOT_FOUND");
  assert.equal(analyzeImpact(impactModel(), { nodeId: "paid", dependencyRelationTypes: ["observes"] }).diagnostics[0].code, "IMPACT_RELATION_TYPES_INVALID");
});
test("rejects invalid source models before impact traversal", () => {
  const model = impactModel();
  model.relations.push(createRelation({ id: "broken", source: "missing", target: "paid", type: "causes" }));
  assert.equal(analyzeImpact(model, { nodeId: "paid" }).status, "invalid");
});
