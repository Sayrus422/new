import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createScenario, validateScenario, createModel, createNode, createRelation, NeuroWeaveError } from "../src/index.js";

const model = () => createModel({
  id: "scenario-model", name: "Scenario model",
  nodes: [
    createNode({ id: "s0", type: "state", label: "Initial" }),
    createNode({ id: "s1", type: "state", label: "Complete" }),
    createNode({ id: "t1", type: "transition", label: "Complete task", properties: { activation: "all" } })
  ],
  relations: [
    createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
    createRelation({ id: "r2", source: "t1", target: "s1", type: "causes" })
  ]
});
const validInput = () => ({
  id: "happy-path", modelId: "scenario-model", title: "Complete a task",
  given: { initialStateIds: ["s0"], context: { tenant: "test" } },
  when: [{ stepId: "step-1", kind: "request-transition", transitionId: "t1", atTick: 0 }],
  then: [
    { assertionId: "assert-1", kind: "state-active", stateId: "s1", withinTicks: 1 },
    { assertionId: "assert-2", kind: "transition-activated", transitionId: "t1", withinTicks: 1 }
  ]
});

test("publishes the Given/When/Then scenario JSON Schema", async () => {
  const schema = JSON.parse(await readFile(new URL("../schema/neuro-weave-scenario.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schema.const, "neuro-weave/scenario@0.1");
  assert.equal(schema.$defs.step.properties.kind.const, "request-transition");
});
test("creates a deterministic scenario with explicit defaults", () => {
  const scenario = createScenario(validInput());
  assert.equal(scenario.schema, "neuro-weave/scenario@0.1");
  assert.equal(scenario.modelSchema, "neuro-weave/model@0.1");
  assert.equal(scenario.options.maxLogicalTicks, 100);
  assert.equal(scenario.options.maxTransitionRequests, 100);
});
test("validates scenario references against the canonical model", () => {
  const scenario = createScenario(validInput());
  assert.equal(validateScenario(scenario, model()).valid, true);
});
test("requires explicit unique initial states and valid transition activation", () => {
  const input = validInput();
  input.given.initialStateIds = ["s0", "s0"];
  assert.equal(validateScenario(createScenario({ ...validInput(), given: { initialStateIds: ["s0"], context: {} } }), model()).valid, true);
  const duplicate = createScenario({ ...validInput(), given: { initialStateIds: ["s0"], context: {} } });
  duplicate.given.initialStateIds = ["s0", "s0"];
  assert.ok(validateScenario(duplicate, model()).issues.some(item => item.code === "SCENARIO_INITIAL_STATES_DUPLICATE"));
});
test("enforces monotonic logical ticks and bounded execution options", () => {
  const scenario = createScenario(validInput());
  scenario.when[0].atTick = 1;
  scenario.when.push({ stepId: "step-2", kind: "request-transition", transitionId: "t1", atTick: 0 });
  assert.ok(validateScenario(scenario, model()).issues.some(item => item.code === "SCENARIO_TICK_ORDER_INVALID"));
  scenario.when[1].atTick = -1;
  assert.ok(validateScenario(scenario, model()).issues.some(item => item.code === "SCENARIO_STEP_INVALID"));
});
test("rejects unknown actions, fields, and non-JSON context values", () => {
  assert.throws(() => createScenario({ ...validInput(), script: "run arbitrary code" }), error => error instanceof NeuroWeaveError && error.code === "SCENARIO_FIELD_UNKNOWN");
  assert.throws(() => createScenario({ ...validInput(), options: { maxLogicalTicks: 10, arbitrary: true } }), error => error.code === "SCENARIO_OPTIONS_INVALID");
  const scenario = createScenario(validInput());
  scenario.given.context.date = new Date();
  assert.ok(validateScenario(scenario, model()).issues.some(item => item.code === "SCENARIO_GIVEN_INVALID"));
});
test("checks transition and assertion node types against the target model", () => {
  const scenario = createScenario(validInput());
  scenario.when[0].transitionId = "s0";
  const result = validateScenario(scenario, model());
  assert.ok(result.issues.some(item => item.code === "SCENARIO_TRANSITION_NOT_FOUND"));
});
test("rejects unsupported assertion kinds and invalid model identity", () => {
  const scenario = createScenario(validInput());
  scenario.then[0] = { assertionId: "bad", kind: "execute-script", script: "x" };
  const result = validateScenario(scenario, model());
  assert.ok(result.issues.some(item => item.code === "SCENARIO_ASSERTION_KIND_INVALID"));
  assert.ok(result.issues.some(item => item.code === "SCENARIO_ASSERTION_FIELD_UNKNOWN"));
  const mismatch = createScenario({ ...validInput(), modelId: "other-model" });
  assert.ok(validateScenario(mismatch, model()).issues.some(item => item.code === "SCENARIO_MODEL_MISMATCH"));
});
test("rejects empty or malformed scenario inputs", () => {
  assert.throws(() => createScenario(null), error => error.code === "SCENARIO_INPUT_INVALID");
  assert.throws(() => createScenario({ ...validInput(), given: { initialStateIds: [], context: {} } }), error => error.code === "SCENARIO_INVALID");
  assert.equal(validateScenario(null).valid, false);
});
