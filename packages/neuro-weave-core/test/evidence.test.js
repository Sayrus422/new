import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createModel, createNode, createRelation, createScenario, simulateScenario, buildEvidenceMap, NeuroWeaveError } from "../src/index.js";

function fixture() {
  const model = createModel({
    id: "evidence-model", name: "Evidence model",
    nodes: [
      createNode({ id: "intent-1", type: "intent", label: "Deliver a result", properties: {
        acceptanceCriteria: [
          { id: "criterion-ready", description: "The result reaches Ready." },
          { id: "criterion-done", description: "The result reaches Done." }
        ]
      } }),
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Ready" }),
      createNode({ id: "s2", type: "state", label: "Done" }),
      createNode({ id: "t1", type: "transition", label: "Make ready", properties: { activation: "any" } }),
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
    id: "happy", modelId: model.id, title: "Happy path",
    given: { initialStateIds: ["s0"], context: {} },
    when: [
      { stepId: "ready", kind: "request-transition", transitionId: "t1", atTick: 1 },
      { stepId: "done", kind: "request-transition", transitionId: "t2", atTick: 2 }
    ],
    then: [
      { assertionId: "assert-ready", kind: "state-active", stateId: "s1" },
      { assertionId: "assert-done", kind: "state-active", stateId: "s2" }
    ]
  });
  return { model, scenario, simulation: simulateScenario(model, scenario) };
}
const links = [
  { linkId: "link-ready", intentId: "intent-1", criterionId: "criterion-ready", scenarioId: "happy", assertionIds: ["assert-ready"] },
  { linkId: "link-done", intentId: "intent-1", criterionId: "criterion-done", scenarioId: "happy", assertionIds: ["assert-done"] }
];

test("publishes the normative Evidence Map JSON Schema", async () => {
  const schema = JSON.parse(await readFile(new URL("../schema/neuro-weave-evidence-map.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schema.const, "neuro-weave/evidence-map@0.1");
  assert.ok(schema.properties.status.enum.includes("unproven"));
});
test("maps Intent acceptance criteria to passing assertions and trace events", () => {
  const { model, scenario, simulation } = fixture();
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links });
  assert.equal(map.status, "covered");
  assert.equal(map.coverage.requiredCriteria, 2);
  assert.equal(map.coverage.covered, 2);
  assert.equal(map.coverage.percent, 100);
  assert.equal(map.intents[0].criteria[0].evidence[0].traceId, simulation.trace.traceId);
  assert.equal(Object.isFrozen(map), true);
});
test("missing evidence remains unproven and never becomes covered", () => {
  const { model, scenario, simulation } = fixture();
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links: [] });
  assert.equal(map.status, "unproven");
  assert.equal(map.coverage.unproven, 2);
});
test("failed assertions make the mapped criterion failed", () => {
  const { model, scenario, simulation } = fixture();
  const failed = structuredClone(simulation);
  failed.assertionResults = failed.assertionResults.map(item =>
    item.assertionId === "assert-done" ? { ...item, status: "failed", passed: false } : item
  );
  const failedEvent = failed.trace.events.find(item => item.kind === "assertion-evaluated" && item.assertionId === "assert-done");
  failedEvent.details.status = "failed";
  failedEvent.details.passed = false;
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [failed], links });
  assert.equal(map.status, "failed");
  assert.equal(map.intents[0].criteria.find(item => item.criterionId === "criterion-done").status, "failed");
});
test("indeterminate assertions remain indeterminate in evidence coverage", () => {
  const { model, scenario, simulation } = fixture();
  const uncertain = structuredClone(simulation);
  uncertain.assertionResults = uncertain.assertionResults.map(item =>
    item.assertionId === "assert-done" ? { ...item, status: "indeterminate", passed: null } : item
  );
  const uncertainEvent = uncertain.trace.events.find(item => item.kind === "assertion-evaluated" && item.assertionId === "assert-done");
  uncertainEvent.details.status = "indeterminate";
  uncertainEvent.details.passed = null;
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [uncertain], links });
  assert.equal(map.status, "indeterminate");
});
test("rejects missing evidence arrays and invalid model returns invalid map", () => {
  const { model } = fixture();
  assert.throws(() => buildEvidenceMap(model, {}), error => error instanceof NeuroWeaveError && error.code === "EVIDENCE_INPUT_INVALID");
  const invalid = buildEvidenceMap({ bad: true }, { scenarios: [], simulations: [], links: [] });
  assert.equal(invalid.status, "invalid");
});
test("rejects simulation from another model version and invalid trace", () => {
  const { model, scenario, simulation } = fixture();
  const stale = { ...simulation, modelVersion: model.version + 1 };
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [stale], links });
  assert.equal(map.status, "invalid");
  assert.ok(map.diagnostics.some(item => item.code === "EVIDENCE_SIMULATION_SOURCE_MISMATCH"));
});
test("rejects assertion results that disagree with their immutable trace event", () => {
  const { model, scenario, simulation } = fixture();
  const tampered = structuredClone(simulation);
  tampered.assertionResults[0].status = "failed";
  tampered.assertionResults[0].passed = false;
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [tampered], links });
  assert.equal(map.status, "invalid");
  assert.ok(map.diagnostics.some(item => item.code === "EVIDENCE_ASSERTION_TRACE_MISMATCH"));
});
test("missing assertion reference is diagnosed and remains unproven", () => {
  const { model, scenario, simulation } = fixture();
  const badLinks = [{ ...links[0], assertionIds: ["missing-assertion"] }];
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links: badLinks });
  assert.equal(map.status, "unproven");
  assert.ok(map.diagnostics.some(item => item.code === "EVIDENCE_ASSERTION_MISSING"));
});
test("malformed null links are diagnosed without throwing", () => {
  const { model, scenario, simulation } = fixture();
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links: [null] });
  assert.equal(map.status, "invalid");
  assert.ok(map.diagnostics.some(item => item.code === "EVIDENCE_LINK_INVALID"));
});
test("optional criteria do not inflate required coverage denominator", () => {
  const { model, scenario, simulation } = fixture();
  model.nodes[0].properties.acceptanceCriteria.push({ id: "optional", description: "Optional criterion", required: false });
  const refreshedSimulation = simulateScenario(model, scenario);
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [refreshedSimulation], links });
  assert.equal(map.coverage.requiredCriteria, 2);
  assert.equal(map.coverage.percent, 100);
});
test("duplicate parallel evidence links are rejected as invalid diagnostics", () => {
  const { model, scenario, simulation } = fixture();
  const duplicate = [...links, { ...links[0], linkId: "duplicate-link" }];
  const map = buildEvidenceMap(model, { scenarios: [scenario], simulations: [simulation], links: duplicate });
  assert.equal(map.status, "invalid");
  assert.ok(map.diagnostics.some(item => item.code === "EVIDENCE_LINK_DUPLICATE"));
});
