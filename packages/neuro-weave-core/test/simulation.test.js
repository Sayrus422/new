import test from "node:test";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation, createScenario, simulateScenario } from "../src/index.js";

function simulationFixture({ activation = "all", initialStateIds = ["s0"], requests = [{ stepId: "step-1", kind: "request-transition", transitionId: "t1", atTick: 1 }] } = {}) {
  const model = createModel({
    id: "simulation-model", name: "Simulation model",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Ready" }),
      createNode({ id: "s2", type: "state", label: "Done" }),
      createNode({ id: "t1", type: "transition", label: "Complete", properties: { activation } })
    ],
    relations: [
      createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
      createRelation({ id: "r2", source: "s1", target: "t1", type: "causes" }),
      createRelation({ id: "r3", source: "t1", target: "s2", type: "causes" })
    ]
  });
  const scenario = createScenario({
    id: "simulation-scenario", modelId: model.id, title: "Complete",
    given: { initialStateIds, context: {} },
    when: requests,
    then: [{ assertionId: "done", kind: "state-active", stateId: "s2" }]
  });
  return { model, scenario };
}

test("simulates a transition deterministically when all input states are active", () => {
  const { model, scenario } = simulationFixture({ initialStateIds: ["s0", "s1"] });
  const result = simulateScenario(model, scenario);
  assert.equal(result.status, "passed");
  assert.deepEqual(result.finalActiveStateIds, ["s0", "s1", "s2"]);
  assert.deepEqual(result.stepResults[0].status, "activated");
  assert.equal(result.stateActivationTicks.s2, 1);
});
test("blocks an all-activation transition until every input state is active", () => {
  const { model, scenario } = simulationFixture({ initialStateIds: ["s0"] });
  scenario.then = [
    { assertionId: "blocked", kind: "transition-not-activated", transitionId: "t1" },
    { assertionId: "diagnostic", kind: "diagnostic-present", diagnosticCode: "SIM_TRANSITION_NOT_READY" }
  ];
  const result = simulateScenario(model, scenario);
  assert.equal(result.status, "passed");
  assert.deepEqual(result.finalActiveStateIds, ["s0"]);
  assert.equal(result.stepResults[0].status, "blocked");
  assert.equal(result.diagnostics[0].code, "SIM_TRANSITION_NOT_READY");
});
test("any activation proceeds when one input state is active", () => {
  const { model, scenario } = simulationFixture({ activation: "any", initialStateIds: ["s0"] });
  const result = simulateScenario(model, scenario);
  assert.equal(result.status, "passed");
  assert.ok(result.finalActiveStateIds.includes("s2"));
});
test("same-tick requests execute sequentially in declared array order", () => {
  const model = createModel({
    id: "same-tick", name: "Same tick",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Middle" }),
      createNode({ id: "s2", type: "state", label: "End" }),
      createNode({ id: "t1", type: "transition", label: "One", properties: { activation: "all" } }),
      createNode({ id: "t2", type: "transition", label: "Two", properties: { activation: "all" } })
    ],
    relations: [
      createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
      createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" }),
      createRelation({ id: "r3", source: "s1", target: "t2", type: "causes" }),
      createRelation({ id: "r4", source: "t2", target: "s2", type: "causes" })
    ]
  });
  const scenario = createScenario({
    id: "same-tick-scenario", modelId: model.id, title: "Sequential same tick",
    given: { initialStateIds: ["s0"], context: {} },
    when: [
      { stepId: "one", kind: "request-transition", transitionId: "t1", atTick: 1 },
      { stepId: "two", kind: "request-transition", transitionId: "t2", atTick: 1 }
    ],
    then: [{ assertionId: "end", kind: "state-active", stateId: "s2", withinTicks: 1 }]
  });
  assert.equal(simulateScenario(model, scenario).status, "passed");
});
test("evaluates withinTicks against logical activation time", () => {
  const { model, scenario } = simulationFixture({ initialStateIds: ["s0", "s1"] });
  scenario.then = [
    { assertionId: "too-early", kind: "state-active", stateId: "s2", withinTicks: 0 },
    { assertionId: "on-time", kind: "state-active", stateId: "s2", withinTicks: 1 }
  ];
  const result = simulateScenario(model, scenario);
  assert.equal(result.status, "failed");
  assert.deepEqual(result.assertionResults.map(item => item.passed), [false, true]);
});
test("evaluates inactive assertions at their logical deadline", () => {
  const { model, scenario } = simulationFixture({ initialStateIds: ["s0", "s1"] });
  scenario.then = [
    { assertionId: "inactive-at-zero", kind: "state-inactive", stateId: "s2", withinTicks: 0 },
    { assertionId: "active-at-one", kind: "state-active", stateId: "s2", withinTicks: 1 },
    { assertionId: "no-guard-diagnostic", kind: "diagnostic-absent", diagnosticCode: "SIM_TRANSITION_NOT_READY" }
  ];
  const result = simulateScenario(model, scenario);
  assert.equal(result.status, "passed");
  assert.deepEqual(result.assertionResults.map(item => item.passed), [true, true, true]);
});
test("rejects logical tick and request limits before execution", () => {
  const { model, scenario } = simulationFixture();
  scenario.options.maxLogicalTicks = 0;
  assert.equal(simulateScenario(model, scenario).status, "invalid");
  const second = simulationFixture();
  second.scenario.options.maxTransitionRequests = 0;
  assert.equal(simulateScenario(second.model, second.scenario).status, "invalid");
});
test("deduplicates parallel input/output state relations", () => {
  const model = createModel({
    id: "parallel", name: "Parallel",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Done" }),
      createNode({ id: "t", type: "transition", label: "Run", properties: { activation: "all" } })
    ],
    relations: [
      createRelation({ id: "in-1", source: "s0", target: "t", type: "causes" }),
      createRelation({ id: "in-2", source: "s0", target: "t", type: "causes" }),
      createRelation({ id: "out-1", source: "t", target: "s1", type: "causes" }),
      createRelation({ id: "out-2", source: "t", target: "s1", type: "causes" })
    ]
  });
  const scenario = createScenario({
    id: "parallel-scenario", modelId: model.id, title: "Parallel",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "run", kind: "request-transition", transitionId: "t", atTick: 1 }],
    then: [{ assertionId: "done", kind: "state-active", stateId: "s1" }]
  });
  const result = simulateScenario(model, scenario);
  assert.deepEqual(result.stepResults[0].inputStateIds, ["s0"]);
  assert.deepEqual(result.stepResults[0].outputStateIds, ["s1"]);
});
test("supports repeated requests and records each activation tick", () => {
  const { model, scenario } = simulationFixture({ activation: "any", initialStateIds: ["s0"] });
  scenario.when.push({ stepId: "step-2", kind: "request-transition", transitionId: "t1", atTick: 2 });
  const result = simulateScenario(model, scenario);
  assert.deepEqual(result.transitionActivationTicks.t1, [1, 2]);
  assert.equal(result.summary.activatedCount, 2);
});
test("rejects invalid scenario/model pairs without mutating either input", () => {
  const { model, scenario } = simulationFixture();
  const originalModel = structuredClone(model);
  const originalScenario = structuredClone(scenario);
  const invalid = simulateScenario(model, { ...scenario, modelId: "other" });
  assert.equal(invalid.status, "invalid");
  assert.deepEqual(model, originalModel);
  assert.deepEqual(scenario, originalScenario);
});
test("returns deterministic identical results for identical model/scenario inputs", () => {
  const { model, scenario } = simulationFixture({ initialStateIds: ["s0", "s1"] });
  assert.deepEqual(simulateScenario(model, scenario), simulateScenario(model, scenario));
});
test("reports a blocked transition with no input relations", () => {
  const model = createModel({
    id: "no-input", name: "No input",
    nodes: [createNode({ id: "s0", type: "state", label: "Start" }), createNode({ id: "s1", type: "state", label: "Output" }), createNode({ id: "t", type: "transition", label: "External", properties: { activation: "any" } })],
    relations: [createRelation({ id: "out", source: "t", target: "s1", type: "causes" })]
  });
  const scenario = createScenario({
    id: "no-input-scenario", modelId: model.id, title: "No input",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "request", kind: "request-transition", transitionId: "t", atTick: 0 }],
    then: [{ assertionId: "diag", kind: "diagnostic-present", diagnosticCode: "SIM_TRANSITION_INPUTS_UNDEFINED" }]
  });
  const result = simulateScenario(model, scenario);
  assert.equal(result.status, "passed");
  assert.equal(result.diagnostics[0].code, "SIM_TRANSITION_INPUTS_UNDEFINED");
});
