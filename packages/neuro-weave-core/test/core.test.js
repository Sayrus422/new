import test from "node:test";
import assert from "node:assert/strict";
import {
  createModel,
  createNode,
  createRelation,
  validateModel,
  findPath,
  findCycles
} from "../src/index.js";

function orderModel() {
  const nodes = [
    createNode({ id: "intent-order", type: "intent", label: "Safely process orders" }),
    createNode({ id: "order", type: "entity", label: "Order" }),
    createNode({ id: "created", type: "state", label: "Created" }),
    createNode({ id: "paid", type: "state", label: "Paid" }),
    createNode({ id: "processing", type: "state", label: "Processing" }),
    createNode({ id: "payment-confirmed", type: "transition", label: "Payment confirmed" }),
    createNode({ id: "process-order", type: "transition", label: "Process order" }),
    createNode({
      id: "payment-path",
      type: "constraint",
      label: "Payment must precede processing",
      properties: { kind: "requires-causal-path", from: "paid", to: "processing" }
    })
  ];
  const relations = [
    createRelation({ id: "r1", source: "created", target: "payment-confirmed", type: "causes" }),
    createRelation({ id: "r2", source: "payment-confirmed", target: "paid", type: "causes" }),
    createRelation({ id: "r3", source: "paid", target: "process-order", type: "causes" }),
    createRelation({ id: "r4", source: "process-order", target: "processing", type: "causes" })
  ];
  return createModel({ id: "order-system", name: "Order system", nodes, relations });
}

test("creates a versioned canonical model", () => {
  const model = orderModel();
  assert.equal(model.schema, "neuro-weave/model@0.1");
  assert.equal(model.version, 1);
  assert.equal(validateModel(model).valid, true);
});

test("finds a causal path", () => {
  const model = orderModel();
  assert.deepEqual(findPath(model.relations, "created", "processing"), [
    "created", "payment-confirmed", "paid", "process-order", "processing"
  ]);
});

test("detects missing relation endpoints", () => {
  const model = orderModel();
  model.relations.push(createRelation({
    id: "broken", source: "unknown", target: "processing", type: "causes"
  }));
  const result = validateModel(model);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(item => item.code === "RELATION_ENDPOINT_MISSING"));
});

test("detects incompatible relation semantics", () => {
  const model = orderModel();
  model.relations.push(createRelation({
    id: "bad-kind", source: "intent-order", target: "processing", type: "causes"
  }));
  const result = validateModel(model);
  assert.ok(result.issues.some(item => item.code === "RELATION_TYPE_INCOMPATIBLE"));
});

test("detects duplicate node identifiers", () => {
  const model = orderModel();
  model.nodes.push(createNode({ id: "order", type: "entity", label: "Duplicate order" }));
  const result = validateModel(model);
  assert.ok(result.issues.some(item => item.code === "NODE_ID_DUPLICATE"));
});

test("detects a missing required causal path", () => {
  const model = orderModel();
  model.relations = model.relations.filter(relation => relation.id !== "r3");
  const result = validateModel(model);
  assert.ok(result.issues.some(item => item.code === "CONSTRAINT_CAUSAL_PATH_MISSING"));
});

test("reports causal cycles as warnings rather than silently rejecting all cycles", () => {
  const cycles = findCycles([
    { source: "a", target: "b", type: "causes" },
    { source: "b", target: "a", type: "causes" }
  ], { relationTypes: ["causes"] });
  assert.equal(cycles.length, 1);
});

test("rejects malformed retry limits", () => {
  const model = orderModel();
  model.nodes.push(createNode({
    id: "retry-policy",
    type: "constraint",
    label: "Retry policy",
    properties: { kind: "max-retries", value: -1 }
  }));
  const result = validateModel(model);
  assert.ok(result.issues.some(item => item.code === "CONSTRAINT_VALUE_INVALID"));
});
