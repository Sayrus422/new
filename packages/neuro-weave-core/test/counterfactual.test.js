import test from "node:test";
import assert from "node:assert/strict";
import {
  createModel, createNode, createRelation, createScenario, simulateScenario,
  createCounterfactualBranch, validateCounterfactualCheckpoint,
  simulateCounterfactualBranch, compareCounterfactualBranches, NeuroWeaveError
} from "../src/index.js";

function fixture() {
  const model = createModel({
    id: "counterfactual-model", name: "Counterfactual model",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Ready" }),
      createNode({ id: "s2", type: "state", label: "Done" }),
      createNode({ id: "t1", type: "transition", label: "Prepare", properties: { activation: "any" } }),
      createNode({ id: "t2", type: "transition", label: "Finish", properties: { activation: "any" } })
    ],
    relations: [
      createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
      createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" }),
      createRelation({ id: "r3", source: "s1", target: "t2", type: "causes" }),
      createRelation({ id: "r4", source: "t2", target: "s2", type: "causes" })
    ]
  });
  const scenario = createScenario({
    id: "base-workflow", modelId: model.id, title: "Base workflow",
    given: { initialStateIds: ["s0"], context: {} },
    when: [
      { stepId: "prepare", kind: "request-transition", transitionId: "t1", atTick: 1 },
      { stepId: "finish", kind: "request-transition", transitionId: "t2", atTick: 2 }
    ],
    then: [
      { assertionId: "ready", kind: "state-active", stateId: "s1" },
      { assertionId: "done", kind: "state-active", stateId: "s2" }
    ]
  });
  return { model, scenario, simulation: simulateScenario(model, scenario) };
}

test("creates an immutable branch and reuses an exact shared prefix checkpoint", () => {
  const { model, scenario, simulation } = fixture();
  const branch = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "skip-finish",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  });
  assert.equal(branch.schema, "neuro-weave/counterfactual-branch@0.1");
  assert.deepEqual(branch.sharedPrefix.stepIds, ["prepare"]);
  assert.equal(branch.sharedPrefix.reusable, true);
  assert.equal(validateCounterfactualCheckpoint(branch.checkpoint, model, branch.scenario, scenario).valid, true);
  assert.equal(Object.isFrozen(branch), true);
  assert.equal(Object.isFrozen(branch.checkpoint), true);
});
test("runs only the suffix after a reusable checkpoint and preserves prior state", () => {
  const { model, scenario, simulation } = fixture();
  const branch = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "stop-after-ready",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  });
  const result = simulateCounterfactualBranch(model, branch);
  assert.equal(result.reusedPrefixStepCount, 1);
  assert.equal(result.checkpointRejected, false);
  assert.equal(result.simulation.stepResults.length, 1);
  assert.deepEqual(result.simulation.finalActiveStateIds, ["s0", "s1"]);
  assert.equal(result.simulation.assertionResults.find(item => item.assertionId === "done").status, "failed");
});
test("does not reuse a checkpoint when initial-state assumptions change", () => {
  const { model, scenario, simulation } = fixture();
  const branch = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "alternate-start",
    interventions: [{ kind: "replace-initial-states", initialStateIds: ["s1"] }]
  });
  assert.equal(branch.sharedPrefix.reusable, false);
  assert.equal(branch.sharedPrefix.length, 0);
  const result = simulateCounterfactualBranch(model, branch);
  assert.equal(result.reusedPrefixStepCount, 0);
  assert.equal(result.checkpointRejected, false);
  assert.equal(result.simulation.stepResults.length, 2);
});
test("invalidates shared-prefix reuse on same-version model content drift", () => {
  const { model, scenario, simulation } = fixture();
  const branch = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "remove-finish",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  });
  const changedModel = structuredClone(model);
  changedModel.name = "Changed without version increment";
  const result = simulateCounterfactualBranch(changedModel, branch);
  assert.equal(result.checkpointRejected, true);
  assert.equal(result.reusedPrefixStepCount, 0);
  assert.equal(result.simulation.modelVersion, changedModel.version);
});
test("invalidates shared-prefix reuse when the branch prefix is edited", () => {
  const { model, scenario, simulation } = fixture();
  const branch = structuredClone(createCounterfactualBranch(model, scenario, simulation, {
    branchId: "remove-finish",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  }));
  branch.scenario.when[0].atTick = 0;
  const result = simulateCounterfactualBranch(model, branch);
  assert.equal(result.checkpointRejected, true);
  assert.equal(result.reusedPrefixStepCount, 0);
});
test("compares branches by first divergence, final states and assertion changes", () => {
  const { model, scenario, simulation } = fixture();
  const branch = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "skip-finish",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  });
  const branchResult = simulateCounterfactualBranch(model, branch);
  const comparison = compareCounterfactualBranches(model, scenario, simulation, [{ branch, ...branchResult }]);
  const item = comparison.comparisons[0];
  assert.equal(item.firstDivergence.index, 1);
  assert.equal(item.firstDivergence.baseStepId, "finish");
  assert.equal(item.firstDivergence.branchStepId, null);
  assert.deepEqual(item.finalStateDelta.removed, ["s2"]);
  assert.ok(item.assertionChanges.some(change => change.assertionId === "done" && change.branchStatus === "failed"));
  assert.equal("probability" in item, false);
});
test("insert and replace interventions are typed and preserve stable step IDs", () => {
  const { model, scenario, simulation } = fixture();
  const inserted = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "early-finish",
    interventions: [{
      kind: "insert-transition-request", index: 0,
      step: { stepId: "early", kind: "request-transition", transitionId: "t2", atTick: 0 }
    }]
  });
  assert.equal(inserted.scenario.when[0].stepId, "early");
  assert.equal(inserted.sharedPrefix.length, 0);
  const replaced = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "alternate-first",
    interventions: [{
      kind: "replace-transition-request", stepId: "prepare",
      step: { stepId: "prepare", kind: "request-transition", transitionId: "t2", atTick: 1 }
    }]
  });
  assert.equal(replaced.scenario.when[0].transitionId, "t2");
  assert.equal(replaced.sharedPrefix.length, 0);
});
test("rejects malformed or unsupported interventions", () => {
  const { model, scenario, simulation } = fixture();
  assert.throws(() => createCounterfactualBranch(model, scenario, simulation, {
    branchId: "bad", interventions: [{ kind: "execute-code", code: "danger" }]
  }), error => error instanceof NeuroWeaveError && error.code === "COUNTERFACTUAL_INTERVENTION_UNSUPPORTED");
  assert.throws(() => createCounterfactualBranch(model, scenario, simulation, {
    branchId: "bad-step", interventions: [{ kind: "remove-transition-request", stepId: "missing" }]
  }), error => error.code === "COUNTERFACTUAL_STEP_NOT_FOUND");
});
test("base model and scenario remain unchanged by branch construction and execution", () => {
  const { model, scenario, simulation } = fixture();
  const modelBefore = structuredClone(model);
  const scenarioBefore = structuredClone(scenario);
  const branch = createCounterfactualBranch(model, scenario, simulation, {
    branchId: "skip-finish",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  });
  simulateCounterfactualBranch(model, branch);
  assert.deepEqual(model, modelBefore);
  assert.deepEqual(scenario, scenarioBefore);
});

test("rejects malformed checkpoint state and safely falls back to full simulation", () => {
  const { model, scenario, simulation } = fixture();
  const branch = structuredClone(createCounterfactualBranch(model, scenario, simulation, {
    branchId: "tampered-checkpoint",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  }));
  branch.checkpoint.stateActivationTicks.s1 = "not-a-tick";
  const result = simulateCounterfactualBranch(model, branch);
  assert.equal(result.checkpointRejected, true);
  assert.equal(result.reusedPrefixStepCount, 0);
  assert.equal(result.simulation.stepResults.length, 1);
});
test("rejects a branch whose intervention ledger changed after creation", () => {
  const { model, scenario, simulation } = fixture();
  const branch = structuredClone(createCounterfactualBranch(model, scenario, simulation, {
    branchId: "tampered-intervention-ledger",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  }));
  branch.interventions[0].stepId = "prepare";
  const result = simulateCounterfactualBranch(model, branch);
  assert.equal(result.checkpointRejected, true);
  assert.equal(result.reusedPrefixStepCount, 0);
});
test("does not reuse a checkpoint when branch execution limits drift", () => {
  const { model, scenario, simulation } = fixture();
  const branch = structuredClone(createCounterfactualBranch(model, scenario, simulation, {
    branchId: "changed-limits",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  }));
  branch.scenario.options.maxLogicalTicks = 99;
  const result = simulateCounterfactualBranch(model, branch);
  assert.equal(result.checkpointRejected, true);
  assert.equal(result.reusedPrefixStepCount, 0);
});
test("rejects branch lineage metadata that no longer describes the checkpoint", () => {
  const { model, scenario, simulation } = fixture();
  const branch = structuredClone(createCounterfactualBranch(model, scenario, simulation, {
    branchId: "tampered-lineage",
    interventions: [{ kind: "remove-transition-request", stepId: "finish" }]
  }));
  branch.sharedPrefix.stepIds = [];
  const result = simulateCounterfactualBranch(model, branch);
  assert.equal(result.checkpointRejected, true);
  assert.equal(result.reusedPrefixStepCount, 0);
});
