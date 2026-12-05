import test from "node:test";
import assert from "node:assert/strict";
import {
  createModel,
  createNode,
  createRelation,
  validateModel,
  findPath,
  findCycles,
  createMigrationRegistry,
  createModelHistory,
  createModelEvent,
  appendModelEvent,
  validateModelHistory,
  NeuroWeaveError,
  modelVocabulary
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

test("public model factories return stable NeuroWeaveError codes", () => {
  assert.throws(() => createModel({ id: "", name: "x" }), error => error instanceof NeuroWeaveError && error.code === "MODEL_ID_INVALID");
  assert.throws(() => createNode({ id: "n", type: "unknown", label: "x" }), error => error.code === "NODE_TYPE_UNSUPPORTED");
  assert.throws(() => createRelation({ id: "r", source: "a", target: "b", type: "unknown" }), error => error.code === "RELATION_TYPE_UNSUPPORTED");
  assert.throws(() => createModel({ id: "x", name: "x", unknown: true }), error => error.code === "MODEL_FIELD_UNKNOWN");
});

test("factories reject non-JSON nested values and freeze vocabulary lists", () => {
  assert.throws(() => createModel({ id: "x", name: "x", metadata: { at: new Date() } }), error => error.code === "MODEL_METADATA_INVALID");
  assert.throws(() => createNode({ id: "n", type: "entity", label: "N", properties: { at: new Date() } }), error => error.code === "NODE_PROPERTIES_INVALID");
  assert.throws(() => createRelation({ id: "r", source: "a", target: "b", type: "causes", guard: new Date() }), error => error.code === "RELATION_GUARD_INVALID");
  assert.equal(Object.isFrozen(modelVocabulary.nodeTypes), true);
  assert.equal(Object.isFrozen(modelVocabulary.relationTypes), true);
});

test("model validator rejects unknown and missing contract fields", () => {
  const model = orderModel();
  model.unexpected = true;
  let result = validateModel(model);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(item => item.code === "MODEL_FIELD_UNKNOWN"));
  const broken = orderModel();
  delete broken.relations[0].effect;
  result = validateModel(broken);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(item => item.code === "RELATION_FIELD_MISSING"));
});

test("model validator safely rejects malformed collection members", () => {
  const model = orderModel();
  model.nodes.push(null);
  const result = validateModel(model);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(item => item.code === "NODE_SHAPE_INVALID"));
});

test("graph APIs reject malformed inputs with stable error codes", () => {
  assert.throws(() => findPath(null, "a", "b"), error => error.code === "GRAPH_RELATIONS_INVALID");
  assert.throws(() => findPath([], "", "b"), error => error.code === "GRAPH_ENDPOINT_INVALID");
  assert.throws(() => findCycles([null]), error => error.code === "GRAPH_RELATION_INVALID");
});
