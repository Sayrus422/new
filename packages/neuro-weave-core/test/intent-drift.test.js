import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createModel, createNode, createRelation, createScenario, simulateScenario,
  buildEvidenceMap, createIntentBaseline, validateIntentBaseline, analyzeIntentDrift,
  NeuroWeaveError
} from "../src/index.js";

function fixture(version = 1) {
  const model = createModel({
    id: "drift-model", name: "Intent drift fixture", version,
    nodes: [
      createNode({ id: "intent-deliver", type: "intent", label: "Deliver a ready result", properties: {
        acceptanceCriteria: [{ id: "criterion-ready", description: "The result reaches Ready.", required: true }]
      } }),
      createNode({ id: "service", type: "entity", label: "Delivery service", properties: { domain: "delivery" } }),
      createNode({ id: "s0", type: "state", label: "Start" }),
      createNode({ id: "s1", type: "state", label: "Ready" }),
      createNode({ id: "t1", type: "transition", label: "Make ready", properties: { activation: "any" } })
    ],
    relations: [
      createRelation({ id: "r-intent", source: "intent-deliver", target: "service", type: "causes" }),
      createRelation({ id: "r1", source: "service", target: "s0", type: "causes" }),
      createRelation({ id: "r2", source: "s0", target: "t1", type: "causes" }),
      createRelation({ id: "r3", source: "t1", target: "s1", type: "causes" })
    ]
  });
  const scenario = createScenario({
    id: "ready-scenario", modelId: model.id, title: "Reach Ready",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "make-ready", kind: "request-transition", transitionId: "t1", atTick: 1 }],
    then: [{ assertionId: "assert-ready", kind: "state-active", stateId: "s1" }]
  });
  const simulation = simulateScenario(model, scenario);
  const evidenceMap = buildEvidenceMap(model, {
    scenarios: [scenario], simulations: [simulation],
    links: [{ linkId: "link-ready", intentId: "intent-deliver", criterionId: "criterion-ready",
      scenarioId: scenario.id, assertionIds: ["assert-ready"] }]
  });
  return { model, scenario, simulation, evidenceMap };
}

test("publishes the normative Intent baseline and drift result schemas", async () => {
  const baselineSchema = JSON.parse(await readFile(new URL("../schema/neuro-weave-intent-baseline.schema.json", import.meta.url), "utf8"));
  const driftSchema = JSON.parse(await readFile(new URL("../schema/neuro-weave-intent-drift.schema.json", import.meta.url), "utf8"));
  assert.equal(baselineSchema.properties.schema.const, "neuro-weave/intent-baseline@0.1");
  assert.ok(baselineSchema.$defs.evidence.required.includes("witnesses"));
  assert.equal(driftSchema.properties.schema.const, "neuro-weave/intent-drift@0.1");
  assert.deepEqual(driftSchema.$defs.intentResult.properties.status.enum, ["preserved", "violated", "unproven", "out-of-scope"]);
});

test("creates immutable content-addressed baselines and validates their digest", () => {
  const { model, scenario, simulation, evidenceMap } = fixture();
  const baseline = createIntentBaseline(model, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidenceMap]
  });
  assert.equal(validateIntentBaseline(baseline, model).valid, true);
  assert.match(baseline.baselineId, /^ib-[a-f0-9]{20}$/);
  assert.equal(Object.isFrozen(baseline), true);
  const tampered = structuredClone(baseline);
  tampered.intents[0].contract.criteria[0].description = "Changed without approval";
  assert.equal(validateIntentBaseline(tampered).valid, false);
});

test("preserves an unchanged Intent when its required criterion remains evidence-covered", () => {
  const { model, scenario, simulation, evidenceMap } = fixture();
  const baseline = createIntentBaseline(model, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidenceMap]
  });
  const result = analyzeIntentDrift(baseline, model, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidenceMap]
  });
  assert.equal(result.status, "preserved");
  assert.equal(result.intents[0].status, "preserved");
  assert.equal(result.intents[0].criteria[0].status, "preserved");
  assert.equal(Object.isFrozen(result), true);
});

test("detects relation guard changes even when the dependency path remains connected", () => {
  const { model, scenario, simulation, evidenceMap } = fixture();
  const baseline = createIntentBaseline(model, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidenceMap]
  });
  const changed = structuredClone(model);
  changed.version += 1;
  changed.relations.find(item => item.id === "r3").guard = { kind: "requires-approval" };
  const result = analyzeIntentDrift(baseline, changed);
  assert.ok(result.events.some(item => item.type === "relation-semantics-changed" && item.elementId === "r3"));
  assert.equal(result.intents[0].status, "unproven");
});

test("reports labels as presentation-only changes, not semantic drift", () => {
  const { model } = fixture();
  const baseline = createIntentBaseline(model);
  const changed = structuredClone(model);
  changed.nodes.find(item => item.id === "s1").label = "Completed";
  const result = analyzeIntentDrift(baseline, changed);
  assert.ok(result.events.some(item => item.type === "presentation-only-change" && item.elementId === "s1"));
  assert.equal(result.intents[0].fingerprints.baselineSemantic, result.intents[0].fingerprints.currentSemantic);
  assert.equal(result.intents[0].status, "unproven");
});

test("classifies unrelated model edits as out-of-scope when current required evidence remains covered", () => {
  const first = fixture();
  const baseline = createIntentBaseline(first.model, {
    scenarios: [first.scenario], simulations: [first.simulation], evidenceMaps: [first.evidenceMap]
  });
  const current = fixture(2);
  current.model.nodes.push(createNode({ id: "unrelated", type: "entity", label: "Unrelated subsystem", properties: {} }));
  const scenario = createScenario({
    id: "ready-scenario", modelId: current.model.id, title: "Reach Ready",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "make-ready", kind: "request-transition", transitionId: "t1", atTick: 1 }],
    then: [{ assertionId: "assert-ready", kind: "state-active", stateId: "s1" }]
  });
  const simulation = simulateScenario(current.model, scenario);
  const evidenceMap = buildEvidenceMap(current.model, {
    scenarios: [scenario], simulations: [simulation],
    links: [{ linkId: "link-ready", intentId: "intent-deliver", criterionId: "criterion-ready",
      scenarioId: scenario.id, assertionIds: ["assert-ready"] }]
  });
  const result = analyzeIntentDrift(baseline, current.model, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidenceMap]
  });
  assert.equal(result.intents[0].status, "out-of-scope");
});

test("marks missing current evidence unproven and required criterion removal violated", () => {
  const { model } = fixture();
  const baseline = createIntentBaseline(model);
  assert.equal(analyzeIntentDrift(baseline, model).intents[0].status, "unproven");
  const changed = structuredClone(model);
  changed.version += 1;
  changed.nodes.find(item => item.id === "intent-deliver").properties.acceptanceCriteria = [];
  const result = analyzeIntentDrift(baseline, changed);
  assert.ok(result.events.some(item => item.type === "criterion-removed" && item.criterionId === "criterion-ready"));
  assert.equal(result.intents[0].status, "violated");
});

test("rejects a baseline from a different model lineage", () => {
  const { model } = fixture();
  const baseline = createIntentBaseline(model);
  const other = structuredClone(model);
  other.id = "different-model";
  assert.throws(() => analyzeIntentDrift(baseline, other), error =>
    error instanceof NeuroWeaveError && error.code === "INTENT_DRIFT_MODEL_MISMATCH");
});

test("keeps a label-only change preserved when fresh evidence still covers the criterion", () => {
  const { model, scenario, simulation: baselineSimulation, evidenceMap } = fixture();
  const baseline = createIntentBaseline(model, {
    scenarios: [scenario], simulations: [baselineSimulation], evidenceMaps: [evidenceMap]
  });
  const changed = structuredClone(model);
  changed.nodes.find(item => item.id === "s1").label = "Completed";
  const simulation = simulateScenario(changed, scenario);
  const currentEvidence = buildEvidenceMap(changed, {
    scenarios: [scenario], simulations: [simulation],
    links: [{ linkId: "link-ready", intentId: "intent-deliver", criterionId: "criterion-ready",
      scenarioId: scenario.id, assertionIds: ["assert-ready"] }]
  });
  const result = analyzeIntentDrift(baseline, changed, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [currentEvidence]
  });
  assert.equal(result.intents[0].status, "preserved");
  assert.ok(result.events.some(item => item.type === "presentation-only-change"));
});

test("records a newly added required criterion as unproven until evidence is linked", () => {
  const { model } = fixture();
  const baseline = createIntentBaseline(model);
  const changed = structuredClone(model);
  changed.version += 1;
  changed.nodes.find(item => item.id === "intent-deliver").properties.acceptanceCriteria.push({
    id: "criterion-audited", description: "The result has an audit record.", required: true
  });
  const result = analyzeIntentDrift(baseline, changed);
  assert.ok(result.events.some(item => item.type === "criterion-added" && item.criterionId === "criterion-audited"));
  assert.equal(result.intents[0].criteria.find(item => item.criterionId === "criterion-audited").status, "unproven");
  assert.equal(result.intents[0].status, "unproven");
});

test("reports newly introduced Intents without silently treating them as baselined", () => {
  const { model } = fixture();
  const baseline = createIntentBaseline(model);
  const changed = structuredClone(model);
  changed.version += 1;
  changed.nodes.push(createNode({ id: "intent-new", type: "intent", label: "New objective", properties: {
    acceptanceCriteria: [{ id: "criterion-new", description: "New objective is achieved." }]
  } }));
  const result = analyzeIntentDrift(baseline, changed);
  assert.ok(result.events.some(item => item.type === "intent-added" && item.intentId === "intent-new"));
  assert.equal(result.intents.find(item => item.intentId === "intent-new").status, "unproven");
});

test("rejects older model revisions and evidence maps from another revision", () => {
  const newer = fixture(2);
  const baseline = createIntentBaseline(newer.model);
  const older = fixture(1);
  assert.throws(() => analyzeIntentDrift(baseline, older.model), error =>
    error instanceof NeuroWeaveError && error.code === "INTENT_DRIFT_MODEL_REVISION_REGRESSION");
  const baselineOld = createIntentBaseline(older.model);
  const staleMap = structuredClone(older.evidenceMap);
  staleMap.modelRef.version = 2;
  assert.throws(() => analyzeIntentDrift(baselineOld, older.model, { evidenceMaps: [staleMap] }), error =>
    error instanceof NeuroWeaveError && error.code === "INTENT_DRIFT_EVIDENCE_MODEL_MISMATCH");
});

test("does not reuse old evidence after acceptance-criterion meaning changes", () => {
  const { model, scenario: baselineScenario, simulation: baselineSimulation, evidenceMap } = fixture();
  const baseline = createIntentBaseline(model, {
    scenarios: [baselineScenario], simulations: [baselineSimulation], evidenceMaps: [evidenceMap]
  });
  const changed = structuredClone(model);
  changed.version += 1;
  changed.nodes.find(item => item.id === "intent-deliver").properties.acceptanceCriteria[0].description =
    "The result reaches Ready and is independently audited.";
  const scenario = createScenario({
    id: "ready-scenario", modelId: changed.id, title: "Reach Ready",
    given: { initialStateIds: ["s0"], context: {} },
    when: [{ stepId: "make-ready", kind: "request-transition", transitionId: "t1", atTick: 1 }],
    then: [{ assertionId: "assert-ready", kind: "state-active", stateId: "s1" }]
  });
  const simulation = simulateScenario(changed, scenario);
  const currentEvidence = buildEvidenceMap(changed, {
    scenarios: [scenario], simulations: [simulation],
    links: [{ linkId: "link-ready", intentId: "intent-deliver", criterionId: "criterion-ready",
      scenarioId: scenario.id, assertionIds: ["assert-ready"] }]
  });
  const result = analyzeIntentDrift(baseline, changed, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [currentEvidence]
  });
  assert.ok(result.events.some(item => item.type === "criterion-description-changed"));
  assert.equal(result.intents[0].criteria[0].status, "unproven");
  assert.equal(result.intents[0].status, "unproven");
});

test("treats a previously optional criterion becoming required as unproven", () => {
  const { model } = fixture();
  model.nodes.find(item => item.id === "intent-deliver").properties.acceptanceCriteria[0].required = false;
  const baseline = createIntentBaseline(model);
  const changed = structuredClone(model);
  changed.version += 1;
  changed.nodes.find(item => item.id === "intent-deliver").properties.acceptanceCriteria[0].required = true;
  const result = analyzeIntentDrift(baseline, changed);
  assert.ok(result.events.some(item => item.type === "criterion-requiredness-changed" && item.before === false && item.after === true));
  assert.equal(result.intents[0].criteria[0].required, true);
  assert.equal(result.intents[0].criteria[0].status, "unproven");
  assert.equal(result.intents[0].status, "unproven");
});

test("detects causal-witness changes from immutable simulation traces", () => {
  const initial = fixture();
  const baseline = createIntentBaseline(initial.model, {
    scenarios: [initial.scenario], simulations: [initial.simulation], evidenceMaps: [initial.evidenceMap]
  });
  assert.equal(baseline.intents[0].evidence.witnesses.length, 1);

  const changed = structuredClone(initial.model);
  changed.version += 1;
  changed.nodes.find(item => item.id === "t1").properties.activation = "all";
  const scenario = createScenario({
    id: initial.scenario.id, modelId: changed.id, title: initial.scenario.title,
    given: initial.scenario.given, when: initial.scenario.when, then: initial.scenario.then
  });
  const simulation = simulateScenario(changed, scenario);
  const evidenceMap = buildEvidenceMap(changed, {
    scenarios: [scenario], simulations: [simulation],
    links: [{ linkId: "link-ready", intentId: "intent-deliver", criterionId: "criterion-ready",
      scenarioId: scenario.id, assertionIds: ["assert-ready"] }]
  });
  const result = analyzeIntentDrift(baseline, changed, {
    scenarios: [scenario], simulations: [simulation], evidenceMaps: [evidenceMap]
  });
  assert.ok(result.events.some(item => item.type === "causal-witness-changed" && item.scenarioStepId === "make-ready"));
  assert.equal(result.intents[0].status, "preserved");
});
