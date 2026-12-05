import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createModel, createNode, createRelation, createScenario, simulateScenario,
  buildEvidenceMap, createResourceProfile, analyzeResourceBudget,
  buildUncertaintySurface, NeuroWeaveError
} from "../src/index.js";

function fixture({ guarded = false, dependent = false } = {}) {
  const intent = createNode({ id: "goal", type: "intent", label: "Deliver verified result", properties: {
    acceptanceCriteria: [{ id: "criterion-done", description: "Done state is reached." }]
  } });
  const nodes = [
    intent,
    createNode({ id: "s0", type: "state", label: "Start" }),
    createNode({ id: "s1", type: "state", label: "Done" }),
    createNode({ id: "s2", type: "transition", label: "Downstream consumer" }),
    createNode({ id: "t1", type: "transition", label: "Finish", properties: { activation: "any" } })
  ];
  const relations = [
    createRelation({ id: "r1", source: "s0", target: "t1", type: "causes", guard: guarded ? { expression: "external-condition" } : null }),
    createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" })
  ];
  if (dependent) relations.push(createRelation({ id: "r3", source: "s2", target: "t1", type: "depends-on" }));
  const model = createModel({ id: "uncertainty-model", name: "Uncertainty model", nodes, relations });
  const scenario = createScenario({
    id: "scenario-main", modelId: model.id, title: "Main scenario",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "finish-step", kind: "request-transition", transitionId: "t1", atTick: 1 }],
    then: [{ assertionId: "assert-done", kind: "state-active", stateId: "s1" }]
  });
  const simulation = simulateScenario(model, scenario);
  return { model, scenario, simulation };
}

test("publishes the normative Uncertainty Surface JSON Schema", async () => {
  const schema = JSON.parse(await readFile(new URL("../schema/neuro-weave-uncertainty-surface.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schema.const, "neuro-weave/uncertainty-surface@0.1");
  assert.ok(schema.$defs.uncertainty.properties.status.enum.includes("conflicting"));
  assert.ok(schema.$defs.uncertainty.properties.status.enum.includes("stale"));
  assert.equal(schema.properties.summary.properties.propagationTruncated.type, "boolean");
  assert.deepEqual(schema.$defs.assertionState.properties.truthValue.enum, ["true", "false", "unknown"]);
});
test("returns a clear immutable surface when all supplied sources are resolved", () => {
  const { model } = fixture();
  const surface = buildUncertaintySurface(model);
  assert.equal(surface.status, "clear");
  assert.equal(surface.summary.total, 0);
  assert.equal(Object.isFrozen(surface), true);
  assert.equal(Object.isFrozen(surface.summary), true);
});
test("distinguishes unresolved guarded simulation semantics from known failure", () => {
  const { model, scenario, simulation } = fixture({ guarded: true });
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation] });
  assert.equal(surface.status, "unresolved");
  assert.ok(surface.uncertainties.some(item => item.status === "indeterminate" && item.originCode === "SIM_RELATION_SEMANTICS_UNRESOLVED"));
  assert.equal(surface.uncertainties.some(item => item.status === "conflicting"), false);
});
test("propagates uncertainty along declared causal and dependency semantics", () => {
  const { model, scenario, simulation } = fixture({ guarded: true, dependent: true });
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation] });
  const root = surface.uncertainties.find(item => item.originCode === "SIM_RELATION_SEMANTICS_UNRESOLVED");
  assert.ok(surface.propagation.some(item => item.uncertaintyId === root.uncertaintyId && item.toNodeId === "s2" && item.relationType === "depends-on"));
  assert.ok(surface.propagation.some(item => item.uncertaintyId === root.uncertaintyId && item.toNodeId === "s1" && item.relationType === "causes"));
});
test("keeps missing intent evidence explicitly unproven", () => {
  const { model, scenario, simulation } = fixture();
  const evidence = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links: [] });
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidence] });
  const item = surface.uncertainties.find(value => value.originCode === "EVIDENCE_CRITERION_UNPROVEN");
  assert.equal(item.status, "unproven");
  assert.equal(item.affectedIntentIds[0], "goal");
  assert.equal(surface.decisionBlockers[0].criterionId, "criterion-done");
});
test("classifies explicitly unknown resource provenance separately from interval overlap", () => {
  const { model, scenario, simulation } = fixture();
  const profile = createResourceProfile({
    id: "unknown-cpu", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{
      resourceId: "cpu", dimension: "cpu", unit: "core-ms", chargeOn: "activated",
      capacity: null, capacityProvenance: "unknown", coveredTransitionIds: [],
      demands: []
    }]
  });
  const analysis = analyzeResourceBudget(model, scenario, simulation, profile);
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation], resourceAnalyses: [analysis] });
  assert.ok(surface.uncertainties.some(item => item.status === "unknown" && item.subject.id === "cpu"));
  assert.ok(surface.uncertainties.some(item => item.status === "unproven" && item.originCode === "RESOURCE_COVERAGE_UNPROVEN"));
  assert.ok(surface.propagation.some(item => item.relationType === "causes" && item.toNodeId === "s1"));
  assert.equal(surface.decisionBlockers.some(item => item.kind === "resource-budget"), true);
});
test("represents explicit required-path contradictions as conflicting, not indeterminate", () => {
  const nodes = [
    createNode({ id: "s0", type: "state", label: "Start" }),
    createNode({ id: "s1", type: "state", label: "Finish" }),
    createNode({ id: "t1", type: "transition", label: "Blocked transition" }),
    createNode({ id: "constraint", type: "constraint", label: "Require route", properties: { kind: "requires-causal-path", from: "s0", to: "s1" } })
  ];
  const model = createModel({ id: "conflict-model", name: "Conflict model", nodes, relations: [
    createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
    createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" }),
    createRelation({ id: "block", source: "constraint", target: "t1", type: "blocks" })
  ] });
  const surface = buildUncertaintySurface(model);
  assert.ok(surface.uncertainties.some(item => item.status === "conflicting" && item.subject.id === "constraint"));
});
test("marks a simulation from an older model revision as stale and excludes it", () => {
  const { model, scenario, simulation } = fixture();
  const revised = structuredClone(model);
  revised.version += 1;
  const surface = buildUncertaintySurface(revised, { scenarios: [scenario], simulations: [simulation] });
  assert.ok(surface.uncertainties.some(item => item.status === "stale" && item.originCode === "UNCERTAINTY_SIMULATION_STALE"));
  assert.equal(surface.propagation.length, 0);
});
test("bounds graph propagation and reports only actual reached nodes", () => {
  const { model, scenario, simulation } = fixture({ guarded: true, dependent: true });
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation], maxPropagationNodes: 1 });
  assert.ok(surface.propagation.every(item => item.pathRelationIds.every(id => model.relations.some(relation => relation.id === id))));
});
test("reports when a propagation bound truncates the reachable uncertainty surface", () => {
  const { model, scenario, simulation } = fixture({ guarded: true, dependent: true });
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation], maxPropagationNodes: 1 });
  assert.equal(surface.summary.propagationTruncated, true);
});
test("rejects stale trace-backed evidence and downgrades the affected criterion to unproven", () => {
  const { model, scenario, simulation } = fixture();
  const oldEvidence = buildEvidenceMap(model, {
    scenarios: [scenario], simulations: [simulation],
    links: [{ linkId: "done-link", intentId: "goal", criterionId: "criterion-done", scenarioId: scenario.id, assertionIds: ["assert-done"] }]
  });
  const revised = structuredClone(model);
  revised.name = "Changed content without a version increment";
  const currentSimulation = simulateScenario(revised, scenario);
  const surface = buildUncertaintySurface(revised, {
    scenarios: [scenario], simulations: [currentSimulation], evidenceMaps: [oldEvidence]
  });
  assert.ok(surface.uncertainties.some(item => item.status === "stale" && item.originCode === "UNCERTAINTY_EVIDENCE_TRACE_STALE"));
  assert.ok(surface.uncertainties.some(item => item.status === "unproven" && item.originCode === "EVIDENCE_STALE_NOT_CURRENT"));
});
test("rejects malformed source collections and propagation limits", () => {
  const { model } = fixture();
  assert.throws(() => buildUncertaintySurface(model, { simulations: {} }), error =>
    error instanceof NeuroWeaveError && error.code === "UNCERTAINTY_INPUT_INVALID");
  assert.throws(() => buildUncertaintySurface(model, { maxPropagationNodes: 0 }), error =>
    error instanceof NeuroWeaveError && error.code === "UNCERTAINTY_INPUT_INVALID");
});
test("does not collapse epistemic states into a confidence or probability score", () => {
  const { model, scenario, simulation } = fixture();
  const evidence = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links: [] });
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidence] });
  assert.equal("confidence" in surface, false);
  assert.equal("probability" in surface, false);
  assert.deepEqual(new Set(surface.uncertainties.map(item => item.status)), new Set(["unproven"]));
});

test("propagates missing capability uncertainty backward through requires and forward through causes", () => {
  const model = createModel({
    id: "capability-uncertainty", name: "Capability uncertainty",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Complete" }),
      createNode({ id: "t1", type: "transition", label: "Execute", properties: { activation: "any" } }),
      createNode({ id: "cap", type: "capability", label: "External capability" })
    ],
    relations: [
      createRelation({ id: "input", source: "s0", target: "t1", type: "causes" }),
      createRelation({ id: "output", source: "t1", target: "s1", type: "causes" }),
      createRelation({ id: "requires-cap", source: "t1", target: "cap", type: "requires" })
    ]
  });
  const scenario = createScenario({
    id: "cap-scenario", modelId: model.id, title: "Capability scenario",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "execute", kind: "request-transition", transitionId: "t1", atTick: 1 }],
    then: [{ assertionId: "complete", kind: "state-active", stateId: "s1" }]
  });
  const simulation = simulateScenario(model, scenario);
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation] });
  const root = surface.uncertainties.find(item => item.originCode === "SIM_CAPABILITY_CONTEXT_MISSING");
  assert.deepEqual(root.affectedNodeIds, ["cap"]);
  assert.ok(surface.propagation.some(item => item.uncertaintyId === root.uncertaintyId && item.relationType === "requires" && item.toNodeId === "t1"));
  assert.ok(surface.propagation.some(item => item.uncertaintyId === root.uncertaintyId && item.relationType === "causes" && item.toNodeId === "s1"));
});
test("rejects edited simulation results that no longer match their immutable trace", () => {
  const { model, scenario, simulation } = fixture();
  const tampered = structuredClone(simulation);
  tampered.stepResults[0].status = "blocked";
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [tampered] });
  assert.equal(surface.status, "invalid");
  assert.ok(surface.diagnostics.some(item => item.code === "UNCERTAINTY_SIMULATION_RESULT_TRACE_MISMATCH"));
});
test("propagates a conflicting constraint through its blocks relation", () => {
  const nodes = [
    createNode({ id: "s0", type: "state", label: "Start" }),
    createNode({ id: "s1", type: "state", label: "Finish" }),
    createNode({ id: "t1", type: "transition", label: "Blocked transition" }),
    createNode({ id: "constraint", type: "constraint", label: "Require route", properties: { kind: "requires-causal-path", from: "s0", to: "s1" } })
  ];
  const model = createModel({ id: "conflict-propagation", name: "Conflict propagation", nodes, relations: [
    createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
    createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" }),
    createRelation({ id: "block", source: "constraint", target: "t1", type: "blocks" })
  ] });
  const surface = buildUncertaintySurface(model);
  const root = surface.uncertainties.find(item => item.status === "conflicting");
  assert.ok(surface.propagation.some(item => item.uncertaintyId === root.uncertaintyId && item.relationType === "blocks" && item.toNodeId === "t1"));
  assert.ok(surface.propagation.some(item => item.uncertaintyId === root.uncertaintyId && item.relationType === "causes" && item.toNodeId === "s1"));
});

test("deduplicates repeated decision blockers from duplicate evidence maps", () => {
  const { model, scenario, simulation } = fixture();
  const evidence = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links: [] });
  const surface = buildUncertaintySurface(model, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidence, evidence]
  });
  assert.equal(surface.decisionBlockers.filter(item => item.kind === "intent-criterion" && item.criterionId === "criterion-done").length, 1);
});

test("marks a resource analysis stale when its execution trace is no longer current", () => {
  const { model, scenario, simulation } = fixture();
  const profile = createResourceProfile({
    id: "cpu-profile", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{
      resourceId: "cpu", dimension: "cpu", unit: "core-ms", chargeOn: "activated",
      capacity: { lower: 100, upper: 100 }, capacityProvenance: "measured",
      coveredTransitionIds: ["t1"],
      demands: [{ demandId: "cpu-demand", transitionId: "t1", amount: { lower: 1, upper: 2 }, provenance: "estimated" }]
    }]
  });
  const oldAnalysis = analyzeResourceBudget(model, scenario, simulation, profile);
  const revised = structuredClone(model);
  revised.name = "Revised model content";
  const currentSimulation = simulateScenario(revised, scenario);
  const surface = buildUncertaintySurface(revised, {
    scenarios: [scenario], simulations: [currentSimulation], resourceAnalyses: [oldAnalysis]
  });
  assert.ok(surface.uncertainties.some(item => item.status === "stale" && item.originCode === "UNCERTAINTY_RESOURCE_ANALYSIS_STALE"));
});
test("terminates propagation through cyclic dependency relations without repeating nodes", () => {
  const { model, scenario, simulation } = fixture({ guarded: true, dependent: true });
  model.relations.push(createRelation({ id: "r4", source: "t1", target: "s2", type: "depends-on" }));
  const surface = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation] });
  const root = surface.uncertainties.find(item => item.originCode === "SIM_RELATION_SEMANTICS_UNRESOLVED");
  const reached = surface.propagation.filter(item => item.uncertaintyId === root.uncertaintyId).map(item => item.toNodeId);
  assert.equal(new Set(reached).size, reached.length);
  assert.equal(reached.includes("t1"), false);
});
test("produces stable uncertainty IDs and ordering for identical source snapshots", () => {
  const { model, scenario, simulation } = fixture({ guarded: true });
  const first = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation] });
  const second = buildUncertaintySurface(model, { scenarios: [scenario], simulations: [simulation] });
  assert.deepEqual(first.uncertainties.map(item => item.uncertaintyId), second.uncertainties.map(item => item.uncertaintyId));
  assert.deepEqual(first.propagation, second.propagation);
  assert.deepEqual(first.summary, second.summary);
});

test("publishes explicit true/false/unknown assertion values and links unknown to source uncertainties", () => {
  const resolved = fixture();
  resolved.scenario.then.push({ assertionId: "assert-not-active", kind: "state-inactive", stateId: "s1" });
  const resolvedSimulation = simulateScenario(resolved.model, resolved.scenario);
  const resolvedSurface = buildUncertaintySurface(resolved.model, {
    scenarios: [resolved.scenario], simulations: [resolvedSimulation]
  });
  assert.equal(resolvedSurface.assertions.find(item => item.assertionId === "assert-done").truthValue, "true");
  assert.equal(resolvedSurface.assertions.find(item => item.assertionId === "assert-not-active").truthValue, "false");

  const unresolved = fixture({ guarded: true });
  const unresolvedSurface = buildUncertaintySurface(unresolved.model, {
    scenarios: [unresolved.scenario], simulations: [unresolved.simulation]
  });
  const assertion = unresolvedSurface.assertions.find(item => item.assertionId === "assert-done");
  assert.equal(assertion.truthValue, "unknown");
  assert.ok(assertion.sourceUncertaintyIds.length > 0);
  const source = unresolvedSurface.uncertainties.find(item => item.uncertaintyId === assertion.sourceUncertaintyIds[0]);
  assert.ok(source.affectedAssertionIds.includes("assert-done"));
});
