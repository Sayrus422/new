import test from "node:test";
import assert from "node:assert/strict";
import { contentDigest } from "../src/fingerprint.js";
import {
  createModel, createNode, createRelation, createScenario, createResourceProfile, lowerModelToIR, verifyIR, executeIR, getReferenceBackendCapabilities, createExecutionReplay, verifyExecutionReplay, replayExecution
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

test("lowers scenario-bound resource intervals with units, capacities and profile provenance", () => {
  const { model, scenario } = fixture();
  const profile = createResourceProfile({
    id: "profile-cpu", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{
      resourceId: "cpu-budget", dimension: "cpu", unit: "core-ms", chargeOn: "activated",
      capacity: { lower: 10, upper: 20 }, capacityProvenance: "measured",
      coveredTransitionIds: ["t1"],
      demands: [{
        demandId: "cpu-t1", transitionId: "t1",
        amount: { lower: 1.25, upper: 2.5 }, provenance: "estimated"
      }]
    }]
  });
  const result = lowerModelToIR(model, { scenarios: [scenario], resourceProfiles: [profile] });
  assert.equal(result.status, "lowered");
  const activation = result.ir.operations.find(item => item.opcode === "transition.activate");
  assert.deepEqual(activation.resourceRequirements, [{
    profileId: "profile-cpu",
    profileDigest: activation.resourceRequirements[0].profileDigest,
    demandId: "cpu-t1",
    resourceId: "cpu-budget",
    dimension: "cpu",
    unit: "core-ms",
    chargeOn: "activated",
    amount: { lower: "1.25", upper: "2.5" },
    capacity: { lower: "10", upper: "20" },
    capacityProvenance: "measured",
    provenance: "estimated"
  }]);
  assert.ok(activation.sourceRefs.some(item => item.kind === "resource-profile" && item.id === "profile-cpu"));
  assert.ok(activation.sourceRefs.some(item => item.kind === "resource-demand" && item.id === "cpu-t1"));
});

test("unknown resource bounds remain explicit and force analysis-only readiness", () => {
  const { model, scenario } = fixture();
  const profile = createResourceProfile({
    id: "profile-unknown", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{
      resourceId: "unknown-cpu", dimension: "cpu", unit: "core-ms", chargeOn: "activated",
      capacity: null, capacityProvenance: "unknown", coveredTransitionIds: ["t1"],
      demands: [{ demandId: "unknown-demand", transitionId: "t1", amount: null, provenance: "unknown" }]
    }]
  });
  const result = lowerModelToIR(model, { scenarios: [scenario], resourceProfiles: [profile] });
  assert.equal(result.status, "analysis-only");
  const activation = result.ir.operations.find(item => item.opcode === "transition.activate");
  assert.equal(activation.resourceRequirements[0].capacity, null);
  assert.equal(activation.resourceRequirements[0].amount, null);
  assert.ok(result.diagnostics.some(item => item.code === "IR_RESOURCE_CAPACITY_UNKNOWN"));
  assert.ok(result.diagnostics.some(item => item.code === "IR_RESOURCE_DEMAND_UNKNOWN"));
});

test("rejects resource profiles that are not bound to a supplied exact scenario", () => {
  const { model, scenario } = fixture();
  const profile = createResourceProfile({
    id: "profile-cpu", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: "missing-scenario", scenarioVersion: scenario.version, resources: []
  });
  const result = lowerModelToIR(model, { scenarios: [scenario], resourceProfiles: [profile] });
  assert.equal(result.status, "failed");
  assert.equal(result.ir, null);
  assert.ok(result.diagnostics.some(item => item.code === "IR_RESOURCE_SCENARIO_MISSING"));
});

test("maps every lowered operation to source elements and validates dependency references", () => {
  const { model, scenario } = fixture();
  const result = lowerModelToIR(model, { scenarios: [scenario] });
  assert.equal(result.status, "lowered");
  const operationIds = new Set(result.ir.operations.map(item => item.operationId));
  const mappedIds = new Set(result.ir.sourceMap.map(item => item.irElementId));
  for (const operation of result.ir.operations) {
    assert.ok(mappedIds.has(operation.operationId), `Missing source map for ${operation.operationId}`);
    for (const dependency of operation.executionDependencies) {
      assert.ok(operationIds.has(dependency), `Dangling execution dependency ${dependency}`);
      assert.notEqual(dependency, operation.operationId, "An operation cannot depend on itself.");
    }
  }
  for (const entrypoint of result.ir.entrypoints) {
    assert.ok(operationIds.has(entrypoint.operationId), `Dangling entrypoint ${entrypoint.entrypointId}`);
  }
  for (const mapping of result.ir.sourceMap) {
    assert.ok(mapping.sourceRefs.length > 0);
    assert.ok(mapping.sourceRefs.every(ref => typeof ref.id === "string" && ref.id.length > 0));
  }
});

test("rejects unknown lowering options without producing partial IR", () => {
  const { model } = fixture();
  const result = lowerModelToIR(model, { allowUnknownSemantics: true });
  assert.equal(result.status, "failed");
  assert.equal(result.ir, null);
  assert.ok(result.diagnostics.some(item => item.code === "IR_LOWERING_OPTIONS_INVALID"));
});


test("verifies valid lowered IR and exposes explicit execution readiness", () => {
  const { model, scenario } = fixture();
  const result = lowerModelToIR(model, { scenarios: [scenario] });
  const verified = verifyIR(result.ir);
  assert.equal(verified.status, "verified");
  assert.equal(verified.valid, true);
  assert.equal(verified.executable, true);
  assert.deepEqual(verified.summary, { errors: 0, warnings: 0 });
});

test("rejects dangling operation dependencies and cycles", () => {
  const { model } = fixture();
  const ir = structuredClone(lowerModelToIR(model).ir);
  ir.operations[0].executionDependencies = ["missing-operation"];
  assert.ok(verifyIR(ir).issues.some(item => item.code === "IR_DEPENDENCY_MISSING"));
  const cyclic = structuredClone(lowerModelToIR(model).ir);
  cyclic.operations[0].executionDependencies = [cyclic.operations[1].operationId];
  cyclic.operations[1].executionDependencies = [cyclic.operations[0].operationId];
  assert.ok(verifyIR(cyclic).issues.some(item => item.code === "IR_EXECUTION_CYCLE"));
});

test("rejects mismatched port types, missing capabilities and source maps", () => {
  const { model } = fixture();
  const ir = structuredClone(lowerModelToIR(model).ir);
  ir.operations[0].inputs = [{ portId: "bad", symbolId: ir.symbols[0].symbolId, typeId: "nw.unknown", mode: "read" }];
  ir.operations[0].capabilityRequirements = ["missing-capability"];
  ir.sourceMap = ir.sourceMap.filter(item => item.irElementId !== ir.operations[0].operationId);
  const codes = verifyIR(ir).issues.map(item => item.code);
  assert.ok(codes.includes("IR_PORT_REFERENCE_INVALID"));
  assert.ok(codes.includes("IR_CAPABILITY_MISSING"));
  assert.ok(codes.includes("IR_SOURCE_MAP_MISSING"));
});

test("analysis-only IR is valid but never executable; unresolved semantics are diagnosed", () => {
  const { model } = fixture({ guarded: true });
  const result = lowerModelToIR(model);
  const verified = verifyIR(result.ir);
  assert.equal(verified.valid, true);
  assert.equal(verified.executable, false);
  assert.equal(verified.status, "analysis-only");
  assert.ok(verified.issues.some(item => item.code === "IR_SEMANTICS_UNRESOLVED"));
});

test("rejects candidate readiness when resource bounds are unknown", () => {
  const { model, scenario } = fixture();
  const profile = createResourceProfile({
    id: "profile-unknown", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{
      resourceId: "unknown-cpu", dimension: "cpu", unit: "core-ms", chargeOn: "activated",
      capacity: null, capacityProvenance: "unknown", coveredTransitionIds: ["t1"],
      demands: [{ demandId: "unknown-demand", transitionId: "t1", amount: null, provenance: "unknown" }]
    }]
  });
  const ir = structuredClone(lowerModelToIR(model, { scenarios: [scenario], resourceProfiles: [profile] }).ir);
  ir.executionReadiness = "candidate";
  const verified = verifyIR(ir);
  assert.equal(verified.executable, false);
  assert.ok(verified.issues.some(item => item.code === "IR_READINESS_UNSAFE"));
});

test("verifier does not mutate its input and rejects unknown IR schema", () => {
  const { model } = fixture();
  const ir = structuredClone(lowerModelToIR(model).ir);
  const before = structuredClone(ir);
  assert.equal(verifyIR(ir).valid, true);
  assert.deepEqual(ir, before);
  ir.schema = "neuro-weave/ir@99";
  assert.ok(verifyIR(ir).issues.some(item => item.code === "IR_SCHEMA_UNSUPPORTED"));
});


test("rejects payload tampering and unknown IR envelope fields", () => {
  const { model } = fixture();
  const tampered = structuredClone(lowerModelToIR(model).ir);
  tampered.operations[0].sequence += 1;
  assert.ok(verifyIR(tampered).issues.some(item => item.code === "IR_DIGEST_MISMATCH"));
  const extended = structuredClone(lowerModelToIR(model).ir);
  extended.unversionedExtension = true;
  assert.ok(verifyIR(extended).issues.some(item => item.code === "IR_FIELD_UNKNOWN"));
});


function backendFixture() {
  const model = createModel({
    id: "reference-backend-model",
    name: "Reference backend fixture",
    nodes: [
      createNode({ id: "intent-a", type: "intent", label: "Intent A" }),
      createNode({ id: "entity-b", type: "entity", label: "Entity B" })
    ],
    relations: [
      createRelation({ id: "relation-ab", source: "intent-a", target: "entity-b", type: "causes" })
    ]
  });
  return lowerModelToIR(model).ir;
}

test("reference backend executes supported IR deterministically with provenance", () => {
  const ir = backendFixture();
  const first = executeIR(ir);
  const second = executeIR(ir);
  assert.equal(first.status, "completed");
  assert.equal(first.summary.operationCount, 1);
  assert.equal(first.executedOperations[0].opcode, "relation.evaluate");
  assert.equal(first.executedOperations[0].result.kind, "relation-fact");
  assert.ok(first.executedOperations[0].sourceRefs.some(item => item.id === "relation-ab"));
  assert.equal(first.executionId, second.executionId);
  assert.deepEqual(first.events, second.events);
  assert.deepEqual(getReferenceBackendCapabilities().supportedOpcodes,
    ["capability.require", "observation.record", "relation.evaluate", "state.read"]);
});

test("reference backend rejects unsupported opcodes before executing anything", () => {
  const ir = structuredClone(lowerModelToIR(fixture().model).ir);
  const result = executeIR(ir);
  assert.equal(result.status, "rejected");
  assert.equal(result.diagnostics[0].code, "BACKEND_OPCODE_UNSUPPORTED");
  assert.equal(result.executedOperations.length, 0);
});

test("reference backend rejects analysis-only and tampered IR", () => {
  const { model } = fixture({ guarded: true });
  const analysisOnly = lowerModelToIR(model).ir;
  assert.equal(executeIR(analysisOnly).diagnostics[0].code, "BACKEND_IR_NOT_EXECUTABLE");
  const tampered = structuredClone(backendFixture());
  tampered.operations[0].sequence += 1;
  assert.equal(executeIR(tampered).diagnostics[0].code, "BACKEND_IR_INVALID");
});

test("reference backend validates entrypoint selection and operation bounds", () => {
  const ir = backendFixture();
  assert.equal(executeIR(ir, { entrypointIds: ["missing"] }).diagnostics[0].code, "BACKEND_ENTRYPOINT_MISSING");
  assert.equal(executeIR(ir, { maxOperationCount: 0 }).diagnostics[0].code, "BACKEND_OPERATION_LIMIT_INVALID");
  assert.equal(executeIR(ir, { unknownOption: true }).diagnostics[0].code, "BACKEND_OPTIONS_INVALID");
});


test("reference backend blocks missing capability grants and runs after explicit grant", () => {
  const model = createModel({
    id: "reference-capability-model",
    name: "Capability gate fixture",
    nodes: [
      createNode({ id: "intent-requires", type: "intent", label: "Requires permission" }),
      createNode({ id: "entity-result", type: "entity", label: "Result" }),
      createNode({ id: "capability-grant", type: "capability", label: "Explicit permission" })
    ],
    relations: [
      createRelation({ id: "relation-result", source: "intent-requires", target: "entity-result", type: "causes" })
    ]
  });
  const ir = structuredClone(lowerModelToIR(model).ir);
  ir.operations.find(item => item.opcode === "relation.evaluate").capabilityRequirements = ["capability-grant"];
  const { irId, irDigest, ...payload } = ir;
  ir.irDigest = contentDigest(payload);
  ir.irId = `ir-${ir.irDigest.slice(0, 20)}`;
  const blocked = executeIR(ir);
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.diagnostics[0].code, "BACKEND_CAPABILITY_DENIED");
  const completed = executeIR(ir, { grantedCapabilities: ["capability-grant"] });
  assert.equal(completed.status, "completed");
  assert.deepEqual(completed.executedOperations.map(item => item.opcode),
    ["relation.evaluate"]);
  assert.equal(completed.summary.finalLogicalTick, 0);
});

test("reference backend capability manifest is immutable", () => {
  const profile = getReferenceBackendCapabilities();
  assert.equal(Object.isFrozen(profile), true);
  assert.equal(Object.isFrozen(profile.supportedOpcodes), true);
});


test("execution replay records are deterministic and reproduce the exact reference result", () => {
  const ir = backendFixture();
  const execution = executeIR(ir);
  const first = createExecutionReplay(ir, execution);
  const second = createExecutionReplay(ir, execution);
  assert.equal(first.status, "valid");
  assert.equal(first.record.replayId, second.record.replayId);
  assert.equal(first.record.replayDigest, second.record.replayDigest);
  assert.equal(verifyExecutionReplay(ir, first.record).valid, true);
  const replayed = replayExecution(ir, first.record);
  assert.equal(replayed.status, "replayed");
  assert.deepEqual(replayed.result, execution);
  assert.equal(replayed.executionDigest, execution.executionDigest);
});

test("execution replay detects event, provenance, IR and envelope tampering", () => {
  const ir = backendFixture();
  const record = createExecutionReplay(ir, executeIR(ir)).record;
  const eventTamper = structuredClone(record);
  eventTamper.executionResult.events[0].tick += 1;
  assert.equal(verifyExecutionReplay(ir, eventTamper).valid, false);
  assert.equal(replayExecution(ir, eventTamper).status, "rejected");
  const provenanceTamper = structuredClone(record);
  provenanceTamper.executionResult.events[0].sourceRefs = [];
  assert.ok(verifyExecutionReplay(ir, provenanceTamper).issues.some(item => item.code === "REPLAY_DIGEST_MISMATCH"));
  const otherIr = structuredClone(ir);
  otherIr.sourceModelRef.id = "different-model";
  const { irId, irDigest, ...payload } = otherIr;
  otherIr.irDigest = contentDigest(payload);
  otherIr.irId = `ir-${otherIr.irDigest.slice(0, 20)}`;
  assert.ok(verifyExecutionReplay(otherIr, record).issues.some(item => item.code === "REPLAY_IR_MISMATCH"));
  const envelopeTamper = structuredClone(record);
  envelopeTamper.extra = true;
  assert.ok(verifyExecutionReplay(ir, envelopeTamper).issues.some(item => item.code === "REPLAY_FIELD_UNKNOWN"));
});

test("execution replay refuses blocked runs, invalid IR and malformed records", () => {
  const model = createModel({
    id: "replay-blocked-model",
    name: "Replay blocked fixture",
    nodes: [
      createNode({ id: "intent-blocked", type: "intent", label: "Requires grant" }),
      createNode({ id: "entity-output", type: "entity", label: "Output" }),
      createNode({ id: "capability-required", type: "capability", label: "Required grant" })
    ],
    relations: [
      createRelation({ id: "relation-output", source: "intent-blocked", target: "entity-output", type: "causes" })
    ]
  });
  const blockedIr = structuredClone(lowerModelToIR(model).ir);
  blockedIr.operations.find(item => item.opcode === "relation.evaluate").capabilityRequirements = ["capability-required"];
  const { irId, irDigest, ...payload } = blockedIr;
  blockedIr.irDigest = contentDigest(payload);
  blockedIr.irId = `ir-${blockedIr.irDigest.slice(0, 20)}`;
  const blocked = executeIR(blockedIr);
  assert.equal(blocked.status, "blocked");
  assert.equal(createExecutionReplay(blockedIr, blocked).status, "invalid");
  const ir = backendFixture();
  const invalid = structuredClone(ir);
  invalid.operations[0].sequence += 1;
  assert.equal(createExecutionReplay(invalid, executeIR(ir)).status, "invalid");
  assert.equal(verifyExecutionReplay(ir, null).valid, false);
  assert.equal(replayExecution(ir, {}).status, "rejected");
});
