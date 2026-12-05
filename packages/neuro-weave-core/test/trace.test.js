import test from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation, createScenario, simulateScenario, createExecutionTrace, validateExecutionTrace } from "../src/index.js";

function fixture() {
  const model = createModel({
    id: "trace-model", name: "Trace model",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Done" }),
      createNode({ id: "t1", type: "transition", label: "Complete", properties: { activation: "all" } })
    ],
    relations: [
      createRelation({ id: "r1", source: "s0", target: "t1", type: "causes" }),
      createRelation({ id: "t1-out", source: "t1", target: "s1", type: "causes" })
    ]
  });
  const scenario = createScenario({
    id: "trace-scenario", modelId: model.id, title: "Trace scenario",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "request-1", kind: "request-transition", transitionId: "t1", atTick: 2 }],
    then: [{ assertionId: "assert-done", kind: "state-active", stateId: "s1", withinTicks: 2 }]
  });
  return { model, scenario };
}

test("publishes the strict execution trace JSON Schema", async () => {
  const schema = JSON.parse(await readFile(new URL("../schema/neuro-weave-trace.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schema.const, "neuro-weave/trace@0.1");
  assert.equal(schema.$defs.event.properties.kind.enum.includes("transition-indeterminate"), true);
});
test("rejects negative event ticks and timeline order drift", () => {
  const { model, scenario } = fixture();
  const negative = structuredClone(simulateScenario(model, scenario).trace);
  negative.events[0].tick = -1;
  negative.timeline[0].tick = -1;
  assert.ok(validateExecutionTrace(negative, model, scenario).issues.some(item => item.code === "TRACE_TICK_ORDER_INVALID"));
  const reordered = structuredClone(simulateScenario(model, scenario).trace);
  reordered.timeline[0].eventIds.reverse();
  assert.ok(validateExecutionTrace(reordered, model, scenario).issues.some(item => item.code === "TRACE_TIMELINE_ORDER_INVALID"));
});
test("simulation produces an immutable execution trace linked to its inputs", () => {
  const { model, scenario } = fixture();
  const result = simulateScenario(model, scenario);
  assert.equal(validateExecutionTrace(result.trace, model, scenario).valid, true);
  assert.equal(Object.isFrozen(result.trace), true);
  assert.equal(Object.isFrozen(result.trace.events), true);
  assert.equal(Object.isFrozen(result.trace.events[0]), true);
  assert.equal(result.trace.modelRef.id, model.id);
  assert.equal(result.trace.scenarioRef.id, scenario.id);
});
test("trace events preserve causal witness and source relation provenance", () => {
  const { model, scenario } = fixture();
  const trace = simulateScenario(model, scenario).trace;
  const requested = trace.events.find(item => item.kind === "transition-requested");
  const activated = trace.events.find(item => item.kind === "transition-activated");
  const stateEvent = trace.events.find(item => item.kind === "state-activated");
  assert.equal(requested.tick, 2);
  assert.equal(requested.scenarioStepId, "request-1");
  assert.deepEqual(requested.sourceNodeIds, ["s0", "s1", "t1"]);
  assert.ok(requested.sourceRelationIds.includes("r1"));
  assert.deepEqual(activated.details.causalWitness.inputStateIds, ["s0"]);
  assert.deepEqual(activated.sourceRelationIds, ["r1", "t1-out"]);
  assert.deepEqual(stateEvent.sourceRelationIds, ["t1-out"]);
});
test("timeline groups all events by tick and preserves event sequence", () => {
  const { model, scenario } = fixture();
  const trace = simulateScenario(model, scenario).trace;
  const flattened = trace.timeline.flatMap(item => item.eventIds);
  assert.deepEqual(flattened, trace.events.map(item => item.eventId));
  assert.deepEqual(trace.timeline.map(item => item.tick), [0, 2]);
  assert.equal(trace.summary.eventCount, trace.events.length);
});
test("trace generation is deterministic and contains no wall-clock timestamp", () => {
  const { model, scenario } = fixture();
  const first = createExecutionTrace(model, scenario, simulateScenario(model, scenario));
  const second = createExecutionTrace(model, scenario, simulateScenario(model, scenario));
  assert.deepEqual(first, second);
  assert.equal("createdAt" in first, false);
});
test("trace validator rejects duplicate IDs and invalid timeline coverage", () => {
  const { model, scenario } = fixture();
  const trace = structuredClone(simulateScenario(model, scenario).trace);
  trace.events[1].eventId = trace.events[0].eventId;
  trace.timeline[1].eventIds.pop();
  const result = validateExecutionTrace(trace, model, scenario);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(item => item.code === "TRACE_EVENT_SEQUENCE_INVALID"));
  assert.ok(result.issues.some(item => item.code === "TRACE_TIMELINE_COVERAGE_INVALID"));
});
test("trace validator enforces strict fields, JSON details, and timeline order", () => {
  const { model, scenario } = fixture();
  const base = structuredClone(simulateScenario(model, scenario).trace);
  const unknown = structuredClone(base);
  unknown.extra = true;
  assert.ok(validateExecutionTrace(unknown, model, scenario).issues.some(item => item.code === "TRACE_FIELD_UNKNOWN"));
  const reordered = structuredClone(base);
  [reordered.timeline[0].eventIds[0], reordered.timeline[0].eventIds[1]] =
    [reordered.timeline[0].eventIds[1], reordered.timeline[0].eventIds[0]];
  assert.ok(validateExecutionTrace(reordered, model, scenario).issues.some(item => item.code === "TRACE_TIMELINE_ORDER_INVALID"));
  const invalidDetails = structuredClone(base);
  invalidDetails.events[0].details.notJson = Number.NaN;
  assert.ok(validateExecutionTrace(invalidDetails, model, scenario).issues.some(item => item.code === "TRACE_EVENT_DETAILS_INVALID"));
});
test("content digests reject same-ID same-version model or scenario drift", () => {
  const { model, scenario } = fixture();
  const trace = simulateScenario(model, scenario).trace;
  const changedModel = structuredClone(model);
  changedModel.name = "Changed without version increment";
  assert.ok(validateExecutionTrace(trace, changedModel, scenario).issues.some(item => item.code === "TRACE_MODEL_REFERENCE_MISMATCH"));
  const changedScenario = structuredClone(scenario);
  changedScenario.title = "Changed without version increment";
  assert.ok(validateExecutionTrace(trace, model, changedScenario).issues.some(item => item.code === "TRACE_SCENARIO_REFERENCE_MISMATCH"));
});
test("trace validator checks model and scenario identity", () => {
  const { model, scenario } = fixture();
  const trace = structuredClone(simulateScenario(model, scenario).trace);
  trace.modelRef.id = "different";
  trace.scenarioRef.id = "different";
  const result = validateExecutionTrace(trace, model, scenario);
  assert.ok(result.issues.some(item => item.code === "TRACE_MODEL_REFERENCE_MISMATCH"));
  assert.ok(result.issues.some(item => item.code === "TRACE_SCENARIO_REFERENCE_MISMATCH"));
});
test("indeterminate simulation steps remain explicit in the execution trace", () => {
  const model = createModel({
    id: "indeterminate-trace", name: "Indeterminate trace",
    nodes: [
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Output" }),
      createNode({ id: "t1", type: "transition", label: "External", properties: { activation: "any" } })
    ],
    relations: [createRelation({ id: "out", source: "t1", target: "s1", type: "causes" })]
  });
  const scenario = createScenario({
    id: "indeterminate-scenario", modelId: model.id, title: "Indeterminate",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "request", kind: "request-transition", transitionId: "t1", atTick: 0 }],
    then: [{ assertionId: "diag", kind: "diagnostic-present", diagnosticCode: "SIM_TRANSITION_INPUTS_UNDEFINED" }]
  });
  const result = simulateScenario(model, scenario);
  assert.equal(result.status, "indeterminate");
  assert.ok(result.trace.events.some(item => item.kind === "transition-indeterminate"));
  assert.ok(result.trace.events.some(item => item.kind === "diagnostic-emitted"));
});
