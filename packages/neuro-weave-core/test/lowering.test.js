import test from "node:test";
import assert from "node:assert/strict";
import {
  createModel, createNode, createRelation, createScenario, lowerModelToIR, NeuroWeaveError
} from "../src/index.js";

function fixture(options = {}) {
  const model = createModel({
    id: "lowering-model", name: "Lowering fixture",
    nodes: [
      createNode({ id: "intent-1", type: "intent", label: "Deliver a ready result", properties: {
        acceptanceCriteria: [{ id: "criterion-ready", description: "The result reaches Ready." }]
      } }),
      createNode({ id: "entity-1", type: "entity", label: "Delivery service", properties: {} }),
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Ready" }),
      createNode({ id: "t1", type: "transition", label: "Make ready", properties: { activation: "any" } }),
      createNode({ id: "constraint-1", type: "constraint", label: "Required path", properties: {
        kind: "requires-causal-path", from: "s0", to: "s1"
      } }),
      createNode({ id: "capability-1", type: "capability", label: "Delivery permission", properties: {} }),
      createNode({ id: "observation-1", type: "observation", label: "Delivery observation", properties: {} })
    ],
    relations: [
      createRelation({ id: "r-intent", source: "intent-1", target: "entity-1", type: "causes" }),
      createRelation({ id: "r-entity", source: "entity-1", target: "s0", type: "causes" }),
      createRelation({ id: "r-input", source: "s0", target: "t1", type: "causes",
        ...(options.guarded ? { guard: { kind: "approval-required" } } : {}) }),
      createRelation({ id: "r-output", source: "t1", target: "s1", type: "causes",
        ...(options.effectful ? { effect: { kind: "external-write", target: "delivery" } } : {}),
        ...(options.temporal ? { temporalPolicy: "repeatable" } : {}) }),
      createRelation({ id: "r-block", source: "constraint-1", target: "t1", type: "blocks" }),
      createRelation({ id: "r-cap", source: "t1", target: "capability-1", type: "requires" }),
      createRelation({ id: "r-observe", source: "observation-1", target: "s1", type: "observes" })
    ]
  });
  const scenario = createScenario({
    id: "ready-scenario", modelId: model.id, title: "Reach Ready",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "make-ready", kind: "request-transition", transitionId: "t1", atTick: 1 }],
    then: [{ assertionId: "assert-ready", kind: "state-active", stateId: "s1" }]
  });
  return { model, scenario };
}

test("lowers a valid model to deterministic, content-addressed Four-Rail IR", () => {
  const { model } = fixture();
  const before = structuredClone(model);
  const first = lowerModelToIR(model);
  const second = lowerModelToIR(model);
  assert.equal(first.status, "lowered");
  assert.equal(first.ir.executionReadiness, "candidate");
  assert.equal(first.ir.schema, "neuro-weave/ir@0.1");
  assert.match(first.ir.irId, /^ir-[a-f0-9]{20}$/);
  assert.equal(first.ir.irDigest, second.ir.irDigest);
  assert.deepEqual(first.ir, second.ir);
  assert.deepEqual(model, before);
  assert.equal(Object.isFrozen(first.ir), true);
  assert.equal(first.ir.sourceModelRef.digest.length, 64);
});

test("preserves every canonical relation and its source IDs in relation operations", () => {
  const { model } = fixture();
  const result = lowerModelToIR(model);
  const relationOperations = result.ir.operations.filter(item => item.opcode === "relation.evaluate");
  assert.equal(relationOperations.length, model.relations.length);
  for (const relation of model.relations) {
    const operation = relationOperations.find(item => item.relationType === relation.type &&
      item.sourceRefs.some(ref => ref.kind === "model-relation" && ref.id === relation.id));
    assert.ok(operation, `Missing relation lowering for ${relation.id}`);
    assert.ok(operation.causalInputs.some(item => item.relationId === relation.id));
    assert.ok(operation.causalOutputs.some(item => item.relationId === relation.id));
  }
});

test("lowers scenario requests and assertions with source/evidence mappings", () => {
  const { model, scenario } = fixture();
  const result = lowerModelToIR(model, { scenarios: [scenario] });
  assert.equal(result.status, "lowered");
  assert.equal(result.ir.sourceScenarioRefs[0].id, scenario.id);
  const request = result.ir.operations.find(item => item.opcode === "transition.request" &&
    item.sourceRefs.some(ref => ref.kind === "scenario-step" && ref.id === "make-ready"));
  const assertion = result.ir.operations.find(item => item.opcode === "assert.evaluate" &&
    item.sourceRefs.some(ref => ref.kind === "assertion" && ref.id === "assert-ready"));
  assert.ok(request);
  assert.ok(assertion);
  assert.ok(result.ir.entrypoints.some(item => item.operationId === request.operationId && item.kind === "transition-request"));
  assert.ok(assertion.evidenceObligations.some(item => item.sourceAssertionId === "assert-ready"));
  assert.ok(assertion.observability.some(item => item.eventKind === "assertion-evaluated" && item.required));
});

test("keeps unsupported guards, effects and temporal policies unresolved and marks the module analysis-only", () => {
  const { model } = fixture({ guarded: true, effectful: true, temporal: true });
  const result = lowerModelToIR(model);
  assert.equal(result.status, "analysis-only");
  assert.equal(result.ir.executionReadiness, "analysis-only");
  assert.ok(result.diagnostics.some(item => item.code === "IR_GUARD_SEMANTICS_UNSUPPORTED"));
  assert.ok(result.diagnostics.some(item => item.code === "IR_EFFECT_SEMANTICS_UNSUPPORTED"));
  assert.ok(result.diagnostics.some(item => item.code === "IR_TEMPORAL_POLICY_UNSUPPORTED"));
  const incoming = result.ir.operations.find(item => item.opcode === "transition.evaluate");
  assert.ok(incoming.guards.some(item => item.status === "unresolved" && item.relationId === "r-input"));
  const outgoing = result.ir.operations.find(item => item.opcode === "transition.activate");
  assert.ok(outgoing.effects.some(item => item.status === "unresolved" && item.relationId === "r-output"));
  assert.ok(outgoing.temporalPolicies.some(item => item.status === "unresolved" && item.relationId === "r-output"));
});

test("rejects invalid models without emitting a partial IR module", () => {
  const { model } = fixture();
  const invalid = structuredClone(model);
  invalid.relations.find(item => item.id === "r-input").target = "missing-transition";
  const result = lowerModelToIR(invalid);
  assert.equal(result.status, "failed");
  assert.equal(result.ir, null);
  assert.ok(result.diagnostics.some(item => item.severity === "error"));
});

test("rejects invalid scenarios and operation-limit overflow", () => {
  const { model, scenario } = fixture();
  const invalidScenario = structuredClone(scenario);
  invalidScenario.modelId = "other-model";
  const scenarioResult = lowerModelToIR(model, { scenarios: [invalidScenario] });
  assert.equal(scenarioResult.status, "failed");
  assert.equal(scenarioResult.ir, null);
  const limited = lowerModelToIR(model, { maxOperationCount: 1 });
  assert.equal(limited.status, "failed");
  assert.ok(limited.diagnostics.some(item => item.code === "IR_OPERATION_LIMIT_EXCEEDED"));
});

test("rejects duplicate scenario IDs instead of choosing one silently", () => {
  const { model, scenario } = fixture();
  const duplicate = structuredClone(scenario);
  duplicate.title = "Different title, same ID";
  const result = lowerModelToIR(model, { scenarios: [scenario, duplicate] });
  assert.equal(result.status, "failed");
  assert.ok(result.diagnostics.some(item => item.code === "IR_SCENARIO_DUPLICATE"));
});
