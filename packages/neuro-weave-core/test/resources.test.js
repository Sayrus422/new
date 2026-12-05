import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createModel, createNode, createRelation, createScenario, simulateScenario, createResourceProfile, validateResourceProfile, analyzeResourceBudget, NeuroWeaveError } from "../src/index.js";

function fixture() {
  const model = createModel({
    id: "resource-model", name: "Resource model",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Done" }),
      createNode({ id: "t1", type: "transition", label: "Run", properties: { activation: "any" } })
    ],
    relations: [
      createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
      createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" })
    ]
  });
  const scenario = createScenario({
    id: "resource-scenario", modelId: model.id, title: "Resource scenario",
    given: { initialStateIds: ["s0"], context: {} },
    when: [
      { stepId: "run-1", kind: "request-transition", transitionId: "t1", atTick: 1 },
      { stepId: "run-2", kind: "request-transition", transitionId: "t1", atTick: 2 }
    ],
    then: [{ assertionId: "done", kind: "state-active", stateId: "s1" }]
  });
  const simulation = simulateScenario(model, scenario);
  const baseResource = {
    resourceId: "cpu-main",
    dimension: "cpu",
    unit: "core-ms",
    chargeOn: "activated",
    capacity: { lower: 100, upper: 100 },
    capacityProvenance: "measured",
    coveredTransitionIds: ["t1"],
    demands: [{ demandId: "cpu-run", transitionId: "t1", amount: { lower: 20, upper: 30 }, provenance: "estimated" }]
  };
  const profile = createResourceProfile({
    id: "resource-profile", modelId: model.id, modelSchema: model.schema,
    modelVersion: model.version, scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [baseResource]
  });
  return { model, scenario, simulation, profile, baseResource };
}

test("publishes the normative Resource Profile JSON Schema", async () => {
  const schema = JSON.parse(await readFile(new URL("../schema/neuro-weave-resource-profile.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schema.const, "neuro-weave/resource-profile@0.1");
  assert.ok(schema.$defs.demand.properties.provenance.enum.includes("unknown"));
});
test("creates and validates a version-bound resource profile", () => {
  const { model, scenario, profile } = fixture();
  assert.equal(validateResourceProfile(profile, model, scenario).valid, true);
  assert.equal(Object.isFrozen(profile), true);
  assert.equal(profile.schema, "neuro-weave/resource-profile@0.1");
});
test("an explicitly covered transition without a demand entry has zero modeled demand", () => {
  const { model, scenario, simulation, baseResource } = fixture();
  const profile = createResourceProfile({
    id: "explicit-zero", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, demands: [] }]
  });
  const result = analyzeResourceBudget(model, scenario, simulation, profile);
  assert.equal(result.status, "within");
  assert.deepEqual(result.resources[0].demand, { lower: 0, upper: 0 });
});
test("calculates interval demand from repeated activated transition events", () => {
  const { model, scenario, simulation, profile } = fixture();
  const result = analyzeResourceBudget(model, scenario, simulation, profile);
  assert.equal(result.status, "within");
  assert.deepEqual(result.resources[0].demand, { lower: 40, upper: 60 });
  assert.equal(result.resources[0].eventCount, 2);
  assert.equal(result.resources[0].comparison, "certain-within");
});
test("reports a certain overrun only when the demand lower bound exceeds capacity upper bound", () => {
  const { model, scenario, simulation, baseResource } = fixture();
  const profile = createResourceProfile({
    id: "overrun", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, capacity: { lower: 10, upper: 15 } }]
  });
  const result = analyzeResourceBudget(model, scenario, simulation, profile);
  assert.equal(result.status, "exceeded");
  assert.equal(result.resources[0].comparison, "certain-overrun");
  assert.ok(result.diagnostics.some(item => item.code === "RESOURCE_BUDGET_EXCEEDED"));
});
test("overlapping demand and capacity intervals remain indeterminate", () => {
  const { model, scenario, simulation, baseResource } = fixture();
  const profile = createResourceProfile({
    id: "overlap", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, capacity: { lower: 45, upper: 70 } }]
  });
  const result = analyzeResourceBudget(model, scenario, simulation, profile);
  assert.equal(result.status, "indeterminate");
  assert.equal(result.resources[0].comparison, "interval-overlap");
});
test("unknown capacity or demand never becomes a zero-cost pass", () => {
  const { model, scenario, simulation, baseResource } = fixture();
  const unknownCapacity = createResourceProfile({
    id: "unknown-cap", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, capacity: null, capacityProvenance: "unknown" }]
  });
  assert.equal(analyzeResourceBudget(model, scenario, simulation, unknownCapacity).status, "indeterminate");
  const unknownDemand = createResourceProfile({
    id: "unknown-demand", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, demands: [{ demandId: "unknown", transitionId: "t1", amount: null, provenance: "unknown" }] }]
  });
  assert.equal(analyzeResourceBudget(model, scenario, simulation, unknownDemand).status, "indeterminate");
});
test("uncovered executed transitions make resource results unproven", () => {
  const { model, scenario, simulation, baseResource } = fixture();
  const profile = createResourceProfile({
    id: "incomplete", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, coveredTransitionIds: [] , demands: [] }]
  });
  const result = analyzeResourceBudget(model, scenario, simulation, profile);
  assert.equal(result.status, "unproven");
  assert.deepEqual(result.resources[0].uncoveredTransitionIds, ["t1"]);
});
test("requested charging counts blocked attempts while activated charging does not", () => {
  const { model, scenario, baseResource } = fixture();
  model.nodes.find(node => node.id === "t1").properties.activation = "all";
  model.nodes.push(createNode({ id: "s-extra", type: "state", label: "Additional prerequisite" }));
  model.relations.push(createRelation({ id: "r-extra", source: "s-extra", target: "t1", type: "causes" }));
  const blockedSimulation = simulateScenario(model, scenario);
  const requestedProfile = createResourceProfile({
    id: "requested", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, chargeOn: "requested" }]
  });
  const activatedProfile = createResourceProfile({
    id: "activated", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, chargeOn: "activated" }]
  });
  assert.equal(analyzeResourceBudget(model, scenario, blockedSimulation, requestedProfile).resources[0].eventCount, 2);
  assert.equal(analyzeResourceBudget(model, scenario, blockedSimulation, activatedProfile).resources[0].eventCount, 0);
});
test("rejects malformed ranges and unknown numeric guesses", () => {
  const { model, scenario, baseResource } = fixture();
  assert.throws(() => createResourceProfile({
    id: "bad", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, capacity: { lower: 100, upper: 10 } }]
  }), error => error instanceof NeuroWeaveError && error.code === "RESOURCE_PROFILE_INVALID");
  assert.throws(() => createResourceProfile({
    id: "bad-unknown", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: scenario.id, scenarioVersion: scenario.version,
    resources: [{ ...baseResource, capacityProvenance: "unknown" }]
  }), error => error.code === "RESOURCE_PROFILE_INVALID");
});
test("rejects stale profile versions and mismatched simulations", () => {
  const { model, scenario, simulation, profile } = fixture();
  const stale = { ...profile, modelVersion: profile.modelVersion + 1 };
  assert.equal(analyzeResourceBudget(model, scenario, simulation, stale).status, "invalid");
  assert.equal(analyzeResourceBudget(model, scenario, { ...simulation, scenarioId: "other" }, profile).status, "invalid");
});
test("no matching transition events is reported as not-applicable, not zero usage", () => {
  const { model, scenario, baseResource } = fixture();
  const idleScenario = createScenario({
    id: "idle-scenario", modelId: model.id, title: "Idle scenario",
    given: { initialStateIds: ["s0"], context: {} },
    when: [],
    then: [{ assertionId: "no-block", kind: "diagnostic-absent", diagnosticCode: "SIM_TRANSITION_NOT_READY" }]
  });
  const idleSimulation = simulateScenario(model, idleScenario);
  const profile = createResourceProfile({
    id: "none", modelId: model.id, modelSchema: model.schema, modelVersion: model.version,
    scenarioId: idleScenario.id, scenarioVersion: idleScenario.version,
    resources: [baseResource]
  });
  const result = analyzeResourceBudget(model, idleScenario, idleSimulation, profile);
  assert.equal(result.status, "not-applicable");
  assert.equal(result.resources[0].status, "not-applicable");
});
