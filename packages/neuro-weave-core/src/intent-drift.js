import { NeuroWeaveError } from "./errors.js";
import { validateModel } from "./validator.js";
import { validateScenario } from "./scenario.js";
import { validateExecutionTrace } from "./trace.js";
import { contentDigest } from "./fingerprint.js";

const BASELINE_SCHEMA = "neuro-weave/intent-baseline@0.1";
const RESULT_SCHEMA = "neuro-weave/intent-drift@0.1";
const EXCLUDED_RELATIONS = new Set(["observes", "compensates"]);

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function nonEmpty(value) { return typeof value === "string" && value.trim() !== ""; }
function sorted(values) { return [...new Set(values)].sort((a, b) => a.localeCompare(b)); }
function freeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value;
}
function fail(code, message, details = {}) {
  throw new NeuroWeaveError(code, message, details);
}
function semanticNode(node) {
  const presentationKeys = new Set(["position", "x", "y", "color", "style", "layout", "visual", "collapsed", "expanded", "display"]);
  const contractKeys = node.type === "intent" ? new Set(["acceptanceCriteria", "scope", "nonGoals"]) : new Set();
  const properties = Object.fromEntries(Object.entries(node.properties).filter(([key]) =>
    !presentationKeys.has(key) && !contractKeys.has(key)
  ));
  return { id: node.id, type: node.type, properties: structuredClone(properties) };
}
function presentationNode(node) { return { id: node.id, label: node.label }; }
function semanticRelation(relation) {
  return {
    id: relation.id, source: relation.source, target: relation.target, type: relation.type,
    guard: structuredClone(relation.guard), effect: structuredClone(relation.effect),
    scope: relation.scope, temporalPolicy: relation.temporalPolicy
  };
}
function intentContract(intent) {
  const criteria = intent.properties?.acceptanceCriteria;
  if (!Array.isArray(criteria)) {
    fail("INTENT_DRIFT_CRITERIA_INVALID", `Intent '${intent.id}' acceptanceCriteria must be an array.`, { intentId: intent.id });
  }
  const ids = new Set();
  const normalized = criteria.map(item => {
    if (!isRecord(item) || !nonEmpty(item.id) || !nonEmpty(item.description) ||
        (item.required !== undefined && typeof item.required !== "boolean") || ids.has(item.id)) {
      fail("INTENT_DRIFT_CRITERION_INVALID", `Intent '${intent.id}' contains an invalid or duplicate acceptance criterion.`, { intentId: intent.id });
    }
    ids.add(item.id);
    return { id: item.id, description: item.description, required: item.required !== false };
  }).sort((a, b) => a.id.localeCompare(b.id));
  const result = { intentId: intent.id, criteria: normalized };
  if (Object.hasOwn(intent.properties, "scope")) result.scope = structuredClone(intent.properties.scope);
  if (Object.hasOwn(intent.properties, "nonGoals")) result.nonGoals = structuredClone(intent.properties.nonGoals);
  return result;
}
function semanticRegion(model, intentId) {
  const nodes = new Map(model.nodes.map(node => [node.id, node]));
  const relations = model.relations.filter(item => !EXCLUDED_RELATIONS.has(item.type));
  const outgoing = new Map(model.nodes.map(node => [node.id, []]));
  for (const relation of relations) outgoing.get(relation.source).push(relation);
  const reached = new Set([intentId]);
  const queue = [intentId];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    for (const relation of (outgoing.get(current) ?? []).sort((a, b) => a.id.localeCompare(b.id))) {
      if (reached.has(relation.target)) continue;
      reached.add(relation.target);
      queue.push(relation.target);
    }
  }
  const nodeSnapshot = sorted(reached).map(id => semanticNode(nodes.get(id)));
  const relationSnapshot = relations
    .filter(item => reached.has(item.source) && reached.has(item.target))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(semanticRelation);
  const presentation = sorted(reached).map(id => presentationNode(nodes.get(id)));
  return { nodeIds: sorted(reached), nodes: nodeSnapshot, relations: relationSnapshot, presentation };
}
function evidenceForIntent(evidenceMaps, intentId, criteria) {
  const mapByIntent = new Map();
  for (const map of evidenceMaps) {
    if (!isRecord(map) || map.schema !== "neuro-weave/evidence-map@0.1" ||
        !["covered", "failed", "indeterminate", "unproven", "invalid"].includes(map.status) ||
        !Array.isArray(map.intents) || map.intents.some(entry =>
          !isRecord(entry) || !nonEmpty(entry.intentId) ||
          !["covered", "failed", "indeterminate", "unproven"].includes(entry.status) ||
          !Array.isArray(entry.criteria) || entry.criteria.some(criterion =>
            !isRecord(criterion) || !nonEmpty(criterion.criterionId) ||
            !["covered", "failed", "indeterminate", "unproven"].includes(criterion.status) ||
            typeof criterion.required !== "boolean" || !Array.isArray(criterion.evidence))
        )) {
      fail("INTENT_DRIFT_EVIDENCE_INVALID", "Evidence maps must satisfy neuro-weave/evidence-map@0.1.");
    }
    for (const entry of map.intents) {
      if (entry.intentId === intentId) {
        if (mapByIntent.has(intentId)) fail("INTENT_DRIFT_EVIDENCE_DUPLICATE", `Multiple evidence maps describe Intent '${intentId}'.`, { intentId });
        mapByIntent.set(intentId, entry);
      }
    }
  }
  const entry = mapByIntent.get(intentId);
  return {
    mapStatus: entry?.status ?? "unproven",
    criteria: criteria.map(criterion => {
      const current = entry?.criteria?.find(item => item.criterionId === criterion.id);
      return {
        criterionId: criterion.id,
        status: current?.status ?? "unproven",
        required: criterion.required,
        evidence: structuredClone(current?.evidence ?? [])
      };
    }).sort((a, b) => a.criterionId.localeCompare(b.criterionId))
  };
}
function resourceEvidence(resourceAnalyses, intentId, nodeIds) {
  return resourceAnalyses.flatMap(analysis => {
    if (!isRecord(analysis) || analysis.schema !== "neuro-weave/resource-analysis@0.1" ||
        !Array.isArray(analysis.resources) || analysis.resources.some(resource =>
          !isRecord(resource) || !nonEmpty(resource.resourceId) ||
          !["within", "exceeded", "indeterminate", "unproven", "not-applicable"].includes(resource.status) ||
          (resource.coveredTransitionIds !== undefined && !Array.isArray(resource.coveredTransitionIds)) ||
          (resource.uncoveredTransitionIds !== undefined && !Array.isArray(resource.uncoveredTransitionIds)))) {
      fail("INTENT_DRIFT_RESOURCE_INVALID", "Resource analyses must satisfy neuro-weave/resource-analysis@0.1.");
    }
    return analysis.resources.filter(resource =>
      (resource.coveredTransitionIds ?? []).some(id => nodeIds.includes(id)) ||
      (resource.uncoveredTransitionIds ?? []).some(id => nodeIds.includes(id))
    ).map(resource => ({
      scenarioId: analysis.scenarioRef?.id ?? null,
      traceId: analysis.traceId ?? null,
      resourceId: resource.resourceId,
      status: resource.status
    }));
  }).sort((a, b) => (a.resourceId ?? "").localeCompare(b.resourceId ?? "") ||
    (a.scenarioId ?? "").localeCompare(b.scenarioId ?? ""));
}
function witnessesForIntent(simulationsByScenarioId, evidence, semantic) {
  const linkedTraceIds = new Map();
  for (const criterion of evidence.criteria) {
    for (const item of criterion.evidence) linkedTraceIds.set(item.scenarioId, item.traceId);
  }
  const nodeIds = new Set(semantic.nodeIds);
  const relationIds = new Set(semantic.relations.map(item => item.id));
  const witnesses = [];
  for (const [scenarioId, traceId] of linkedTraceIds) {
    const simulation = simulationsByScenarioId.get(scenarioId);
    if (!simulation || simulation.trace.traceId !== traceId) {
      fail("INTENT_DRIFT_EVIDENCE_TRACE_MISSING", "Every linked evidence trace must be supplied with its exact validated scenario and simulation.", {
        scenarioId, expectedTraceId: traceId
      });
    }
    for (const event of simulation.trace.events) {
      if (event.kind !== "transition-activated") continue;
      if (!event.sourceNodeIds.some(id => nodeIds.has(id)) &&
          !event.sourceRelationIds.some(id => relationIds.has(id))) continue;
      witnesses.push({
        scenarioId,
        traceId,
        eventId: event.eventId,
        scenarioStepId: event.scenarioStepId,
        tick: event.tick,
        transitionId: event.details.transitionId,
        causalWitness: structuredClone(event.details.causalWitness ?? null),
        sourceNodeIds: sorted(event.sourceNodeIds),
        sourceRelationIds: sorted(event.sourceRelationIds)
      });
    }
  }
  return witnesses.sort((a, b) => a.scenarioId.localeCompare(b.scenarioId) ||
    (a.scenarioStepId ?? "").localeCompare(b.scenarioStepId ?? ""));
}
function makeIntentSnapshot(model, intent, evidenceMaps, resourceAnalyses, simulationsByScenarioId) {
  const contract = intentContract(intent);
  const semantic = semanticRegion(model, intent.id);
  const evidence = evidenceForIntent(evidenceMaps, intent.id, contract.criteria);
  const resources = resourceEvidence(resourceAnalyses, intent.id, semantic.nodeIds);
  const witnesses = witnessesForIntent(simulationsByScenarioId, evidence, semantic);
  const evidenceSnapshot = { ...evidence, resources, witnesses };
  return {
    intentId: intent.id,
    contract,
    semantic,
    evidence: evidenceSnapshot,
    fingerprints: {
      contract: contentDigest(contract),
      semantic: contentDigest({ nodeIds: semantic.nodeIds, nodes: semantic.nodes, relations: semantic.relations }),
      presentation: contentDigest(semantic.presentation),
      evidence: contentDigest(evidenceSnapshot)
    }
  };
}
function validateEvidenceInputs(evidenceMaps, resourceAnalyses, model, scenarios, simulations) {
  if (!Array.isArray(evidenceMaps) || !Array.isArray(resourceAnalyses) ||
      !Array.isArray(scenarios) || !Array.isArray(simulations)) {
    fail("INTENT_DRIFT_INPUT_INVALID", "evidenceMaps, resourceAnalyses, scenarios and simulations must be arrays.");
  }
  const scenarioById = new Map();
  for (const scenario of scenarios) {
    if (!isRecord(scenario) || !nonEmpty(scenario.id) || scenarioById.has(scenario.id) ||
        !validateScenario(scenario, model).valid) {
      fail("INTENT_DRIFT_SCENARIO_INVALID", "Scenario sources must be unique and valid for the exact current model.");
    }
    scenarioById.set(scenario.id, scenario);
  }
  const simulationsByScenarioId = new Map();
  for (const simulation of simulations) {
    const scenario = scenarioById.get(simulation?.scenarioId);
    if (!scenario || simulationsByScenarioId.has(simulation.scenarioId) ||
        simulation.modelId !== model.id || simulation.modelVersion !== model.version ||
        simulation.scenarioVersion !== scenario.version ||
        !validateExecutionTrace(simulation.trace, model, scenario).valid) {
      fail("INTENT_DRIFT_SIMULATION_INVALID", "Simulation sources must have a valid trace for the exact current model and scenario revisions.");
    }
    simulationsByScenarioId.set(simulation.scenarioId, simulation);
  }
  for (const map of evidenceMaps) {
    if (map?.modelRef?.id !== model.id || map.modelRef.schema !== model.schema || map.modelRef.version !== model.version) {
      fail("INTENT_DRIFT_EVIDENCE_MODEL_MISMATCH", "Evidence map must reference the exact current model ID, schema and version.", { modelId: model.id });
    }
  }
  for (const analysis of resourceAnalyses) {
    if (analysis?.modelRef?.id !== model.id || analysis.modelRef.schema !== model.schema || analysis.modelRef.version !== model.version) {
      fail("INTENT_DRIFT_RESOURCE_MODEL_MISMATCH", "Resource analysis must reference the exact current model ID, schema and version.", { modelId: model.id });
    }
  }
  return simulationsByScenarioId;
}
function baselinePayload(baseline) {
  const { baselineId, baselineDigest, ...payload } = baseline;
  return payload;
}
function validBaseline(baseline) {
  if (!isRecord(baseline) || baseline.schema !== BASELINE_SCHEMA ||
      !nonEmpty(baseline.baselineId) || !isRecord(baseline.modelRef) ||
      !nonEmpty(baseline.modelRef.id) || baseline.modelRef.schema !== "neuro-weave/model@0.1" ||
      !Number.isInteger(baseline.modelRef.version) || baseline.modelRef.version < 1 ||
      !/^[a-f0-9]{64}$/.test(baseline.modelRef.digest ?? "") ||
      !Array.isArray(baseline.intents) || baseline.intents.length === 0 ||
      !nonEmpty(baseline.baselineDigest)) return false;
  try {
    const ids = new Set();
    for (const item of baseline.intents) {
      if (!isRecord(item) || !nonEmpty(item.intentId) || ids.has(item.intentId) ||
          item.contract?.intentId !== item.intentId || !Array.isArray(item.contract.criteria) ||
          !Array.isArray(item.semantic?.nodeIds) || !Array.isArray(item.semantic?.nodes) ||
          !Array.isArray(item.semantic?.relations) || !Array.isArray(item.semantic?.presentation) ||
          !isRecord(item.evidence) || !Array.isArray(item.evidence.criteria) ||
          !Array.isArray(item.evidence.resources) || !Array.isArray(item.evidence.witnesses) || !isRecord(item.fingerprints)) return false;
      ids.add(item.intentId);
      if (item.fingerprints.contract !== contentDigest(item.contract) ||
          item.fingerprints.semantic !== contentDigest({
            nodeIds: item.semantic.nodeIds, nodes: item.semantic.nodes, relations: item.semantic.relations
          }) ||
          item.fingerprints.presentation !== contentDigest(item.semantic.presentation) ||
          item.fingerprints.evidence !== contentDigest({
            mapStatus: item.evidence.mapStatus, criteria: item.evidence.criteria,
            resources: item.evidence.resources, witnesses: item.evidence.witnesses
          })) return false;
    }
    return contentDigest(baselinePayload(baseline)) === baseline.baselineDigest &&
      baseline.baselineId === `ib-${baseline.baselineDigest.slice(0, 20)}`;
  } catch { return false; }
}

export function createIntentBaseline(model, { evidenceMaps = [], resourceAnalyses = [], scenarios = [], simulations = [] } = {}) {
  const validation = validateModel(model);
  if (!validation.valid) fail("INTENT_DRIFT_MODEL_INVALID", "A valid canonical model is required to create an Intent baseline.", { issues: validation.issues });
  const simulationsByScenarioId = validateEvidenceInputs(evidenceMaps, resourceAnalyses, model, scenarios, simulations);
  const intentNodes = model.nodes.filter(node => node.type === "intent").sort((a, b) => a.id.localeCompare(b.id));
  if (intentNodes.length === 0) fail("INTENT_DRIFT_NO_INTENTS", "The model has no Intent nodes to baseline.");
  for (const intent of intentNodes) {
    if (!Array.isArray(intent.properties?.acceptanceCriteria) || intent.properties.acceptanceCriteria.length === 0) {
      fail("INTENT_DRIFT_CRITERIA_MISSING", `Intent '${intent.id}' must declare acceptanceCriteria before a baseline can be created.`, { intentId: intent.id });
    }
  }
  const intents = intentNodes.map(intent => makeIntentSnapshot(model, intent, evidenceMaps, resourceAnalyses, simulationsByScenarioId));
  const payload = {
    schema: BASELINE_SCHEMA,
    modelRef: { id: model.id, schema: model.schema, version: model.version, digest: contentDigest(model) },
    intents
  };
  const baselineDigest = contentDigest(payload);
  return freeze({ ...payload, baselineId: `ib-${baselineDigest.slice(0, 20)}`, baselineDigest });
}

export function validateIntentBaseline(baseline, model) {
  const issues = [];
  if (!validBaseline(baseline)) {
    issues.push({ code: "INTENT_BASELINE_DIGEST_INVALID", severity: "error", message: "Baseline schema, identity or content digest is invalid." });
  }
  if (model !== undefined) {
    const validation = validateModel(model);
    if (!validation.valid) issues.push(...validation.issues.map(item => ({ code: item.code, severity: item.severity, message: item.message })));
    else if (baseline?.modelRef?.id !== model.id || baseline.modelRef.schema !== model.schema) {
      issues.push({ code: "INTENT_BASELINE_MODEL_MISMATCH", severity: "error", message: "Baseline belongs to a different model lineage." });
    }
  }
  return { valid: issues.length === 0, issues };
}

function diffById(before, after, idField, semanticFields, addedType, removedType, changedType, intentId, events) {
  const oldMap = new Map(before.map(item => [item[idField], item]));
  const newMap = new Map(after.map(item => [item[idField], item]));
  for (const id of sorted([...oldMap.keys(), ...newMap.keys()])) {
    const oldItem = oldMap.get(id);
    const newItem = newMap.get(id);
    if (!oldItem) events.push({ type: addedType, intentId, elementId: id });
    else if (!newItem) events.push({ type: removedType, intentId, elementId: id });
    else if (contentDigest(oldItem) !== contentDigest(newItem)) {
      events.push({ type: changedType, intentId, elementId: id, changedFields: semanticFields.filter(key =>
        contentDigest(oldItem[key] ?? null) !== contentDigest(newItem[key] ?? null)
      ) });
    }
  }
}
function compareContract(before, after, intentId, events) {
  if (!after) {
    events.push({ type: "intent-removed", intentId });
    return;
  }
  const oldCriteria = new Map(before.criteria.map(item => [item.id, item]));
  const newCriteria = new Map(after.criteria.map(item => [item.id, item]));
  for (const id of sorted([...oldCriteria.keys(), ...newCriteria.keys()])) {
    const oldItem = oldCriteria.get(id), newItem = newCriteria.get(id);
    if (!oldItem) events.push({ type: "criterion-added", intentId, criterionId: id });
    else if (!newItem) events.push({ type: "criterion-removed", intentId, criterionId: id, required: oldItem.required });
    else {
      if (oldItem.description !== newItem.description) events.push({ type: "criterion-description-changed", intentId, criterionId: id });
      if (oldItem.required !== newItem.required) events.push({ type: "criterion-requiredness-changed", intentId, criterionId: id, before: oldItem.required, after: newItem.required });
    }
  }
  for (const field of ["scope", "nonGoals"]) {
    if (contentDigest(before[field] ?? null) !== contentDigest(after[field] ?? null)) {
      events.push({ type: field === "scope" ? "intent-scope-changed" : "intent-non-goals-changed", intentId });
    }
  }
}
function evidenceStatus(snapshot, criterionId) {
  return snapshot?.evidence?.criteria?.find(item => item.criterionId === criterionId)?.status ?? "unproven";
}

export function analyzeIntentDrift(baseline, currentModel, { evidenceMaps = [], resourceAnalyses = [], scenarios = [], simulations = [] } = {}) {
  const baselineValidation = validateIntentBaseline(baseline);
  if (!baselineValidation.valid) fail("INTENT_DRIFT_BASELINE_INVALID", "Intent baseline failed integrity validation.", { issues: baselineValidation.issues });
  const modelValidation = validateModel(currentModel);
  if (!modelValidation.valid) fail("INTENT_DRIFT_MODEL_INVALID", "Current model failed validation.", { issues: modelValidation.issues });
  if (baseline.modelRef.id !== currentModel.id || baseline.modelRef.schema !== currentModel.schema) {
    fail("INTENT_DRIFT_MODEL_MISMATCH", "Current model must belong to the baseline model lineage.", { expected: baseline.modelRef.id, received: currentModel.id });
  }
  if (currentModel.version < baseline.modelRef.version) {
    fail("INTENT_DRIFT_MODEL_REVISION_REGRESSION", "Current model revision cannot be older than the baseline revision.", {
      baselineVersion: baseline.modelRef.version, currentVersion: currentModel.version
    });
  }
  const simulationsByScenarioId = validateEvidenceInputs(evidenceMaps, resourceAnalyses, currentModel, scenarios, simulations);
  const currentIntents = new Map(currentModel.nodes.filter(node => node.type === "intent").map(intent => [
    intent.id, makeIntentSnapshot(currentModel, intent, evidenceMaps, resourceAnalyses, simulationsByScenarioId)
  ]));
  const events = [];
  const results = [];
  for (const prior of baseline.intents) {
    const current = currentIntents.get(prior.intentId);
    compareContract(prior.contract, current?.contract, prior.intentId, events);
    if (current) {
      diffById(prior.semantic.nodes, current.semantic.nodes, "id", ["type", "properties"],
        "dependency-added", "dependency-removed", "node-semantics-changed", prior.intentId, events);
      diffById(prior.semantic.relations, current.semantic.relations, "id", ["source", "target", "type", "guard", "effect", "scope", "temporalPolicy"],
        "dependency-relation-added", "dependency-relation-removed", "relation-semantics-changed", prior.intentId, events);
      diffById(prior.semantic.presentation, current.semantic.presentation, "id", ["label"],
        "presentation-only-change", "presentation-only-change", "presentation-only-change", prior.intentId, events);
      const oldWitnesses = prior.evidence.witnesses ?? [];
      const newWitnesses = current.evidence.witnesses ?? [];
      const witnessKey = item => `${item.scenarioId}:${item.scenarioStepId ?? ""}`;
      const oldWitnessMap = new Map(oldWitnesses.map(item => [witnessKey(item), item]));
      const newWitnessMap = new Map(newWitnesses.map(item => [witnessKey(item), item]));
      for (const key of sorted([...oldWitnessMap.keys(), ...newWitnessMap.keys()])) {
        const before = oldWitnessMap.get(key), after = newWitnessMap.get(key);
        if (!before) events.push({ type: "causal-witness-added", intentId: prior.intentId, scenarioStepId: after.scenarioStepId });
        else if (!after) events.push({ type: "causal-witness-removed", intentId: prior.intentId, scenarioStepId: before.scenarioStepId });
        else {
          const signature = item => ({
            tick: item.tick, transitionId: item.transitionId, causalWitness: item.causalWitness,
            sourceNodeIds: item.sourceNodeIds, sourceRelationIds: item.sourceRelationIds
          });
          if (contentDigest(signature(before)) !== contentDigest(signature(after))) {
            events.push({
              type: "causal-witness-changed", intentId: prior.intentId,
              scenarioStepId: after.scenarioStepId, before: signature(before), after: signature(after)
            });
          }
        }
      }
      const oldResources = prior.evidence.resources ?? [];
      const newResources = current.evidence.resources ?? [];
      if (contentDigest(oldResources) !== contentDigest(newResources)) {
        events.push({ type: "resource-classification-changed", intentId: prior.intentId, before: oldResources, after: newResources });
        const oldByKey = new Map(oldResources.map(item => [`${item.scenarioId ?? ""}:${item.resourceId}`, item]));
        for (const resource of newResources) {
          const previous = oldByKey.get(`${resource.scenarioId ?? ""}:${resource.resourceId}`);
          if (previous?.status === "within" && resource.status !== "within") {
            events.push({
              type: "resource-classification-regressed", intentId: prior.intentId,
              resourceId: resource.resourceId, before: previous.status, after: resource.status
            });
          }
        }
      }
    }
    const criterionResults = prior.contract.criteria.map(criterion => {
      const currentCriterion = current?.contract.criteria.find(item => item.id === criterion.id);
      const present = currentCriterion !== undefined;
      const descriptionChanged = present && currentCriterion.description !== criterion.description;
      const currentEvidenceStatus = evidenceStatus(current, criterion.id);
      const status = !present ? (criterion.required ? "violated" : "unproven")
        : descriptionChanged ? "unproven"
        : currentEvidenceStatus === "failed" ? "violated"
        : currentEvidenceStatus === "covered" ? "preserved" : "unproven";
      return {
        criterionId: criterion.id,
        required: currentCriterion?.required ?? criterion.required,
        baseline: true,
        status
      };
    });
    for (const criterion of current?.contract.criteria ?? []) {
      if (prior.contract.criteria.some(item => item.id === criterion.id)) continue;
      const evidenceStatusValue = evidenceStatus(current, criterion.id);
      criterionResults.push({
        criterionId: criterion.id,
        required: criterion.required,
        baseline: false,
        status: evidenceStatusValue === "failed" ? "violated"
          : evidenceStatusValue === "covered" ? "preserved" : "unproven"
      });
    }
    const intentEvents = events.filter(item => item.intentId === prior.intentId);
    const required = criterionResults.filter(item => item.required);
    const hasContractBreak = intentEvents.some(item =>
      item.type === "intent-removed" ||
      (item.type === "criterion-removed" && item.required) ||
      (item.type === "criterion-requiredness-changed" && item.before === true && item.after === false)
    );
    const hasFailure = required.some(item => item.status === "violated") ||
      intentEvents.some(item => item.type === "resource-classification-regressed" && item.after === "exceeded");
    const contractNeedsReview = intentEvents.some(item =>
      ["criterion-description-changed", "intent-scope-changed", "intent-non-goals-changed"].includes(item.type)
    );
    const resourceUnproven = intentEvents.some(item =>
      item.type === "resource-classification-regressed" && ["indeterminate", "unproven"].includes(item.after)
    );
    const allCovered = required.length > 0 && required.every(item => item.status === "preserved");
    const semanticChanged = prior.fingerprints.semantic !== current?.fingerprints.semantic;
    const evidenceUnknown = required.some(item => item.status === "unproven");
    const baselineEvidenceComplete = prior.evidence.criteria
      .filter(item => item.required)
      .every(item => item.status === "covered");
    const presentationUnchanged = prior.fingerprints.presentation === current?.fingerprints.presentation;
    const addedRequiredUnproven = criterionResults.some(item => item.baseline === false && item.required && item.status !== "preserved");
    const currentEvidenceComplete = required.length > 0 && required.every(item => item.status === "preserved");
    const outsideIntentRegion = !semanticChanged && presentationUnchanged &&
      baseline.modelRef.digest !== contentDigest(currentModel) &&
      baselineEvidenceComplete && currentEvidenceComplete && !addedRequiredUnproven;
    const status = hasContractBreak || hasFailure ? "violated"
      : outsideIntentRegion ? "out-of-scope"
      : allCovered && !addedRequiredUnproven && !contractNeedsReview && !resourceUnproven ? "preserved"
      : "unproven";
    results.push({
      intentId: prior.intentId,
      status,
      fingerprints: {
        baselineContract: prior.fingerprints.contract,
        currentContract: current?.fingerprints.contract ?? null,
        baselineSemantic: prior.fingerprints.semantic,
        currentSemantic: current?.fingerprints.semantic ?? null,
        baselinePresentation: prior.fingerprints.presentation,
        currentPresentation: current?.fingerprints.presentation ?? null,
        baselineEvidence: prior.fingerprints.evidence,
        currentEvidence: current?.fingerprints.evidence ?? null
      },
      criteria: criterionResults,
      eventTypes: sorted(intentEvents.map(item => item.type))
    });
  }
  const addedIntents = [...currentIntents.keys()].filter(id => !baseline.intents.some(item => item.intentId === id)).sort();
  for (const intentId of addedIntents) {
    events.push({ type: "intent-added", intentId });
    const added = currentIntents.get(intentId);
    results.push({
      intentId, status: "unproven",
      fingerprints: {
        baselineContract: null, currentContract: added.fingerprints.contract,
        baselineSemantic: null, currentSemantic: added.fingerprints.semantic,
        baselinePresentation: null, currentPresentation: added.fingerprints.presentation,
        baselineEvidence: null, currentEvidence: added.fingerprints.evidence
      },
      criteria: added.contract.criteria.map(item => ({
        criterionId: item.id, required: item.required, baseline: false, status: "unproven"
      })),
      eventTypes: ["intent-added"]
    });
  }
  events.sort((a, b) => a.intentId.localeCompare(b.intentId) || a.type.localeCompare(b.type) ||
    (a.criterionId ?? a.elementId ?? "").localeCompare(b.criterionId ?? b.elementId ?? ""));
  results.sort((a, b) => a.intentId.localeCompare(b.intentId));
  return freeze({
    schema: RESULT_SCHEMA,
    baselineId: baseline.baselineId,
    modelRef: { id: currentModel.id, schema: currentModel.schema, version: currentModel.version, digest: contentDigest(currentModel) },
    status: results.some(item => item.status === "violated") ? "violated"
      : results.some(item => item.status === "unproven") ? "unproven"
      : results.every(item => item.status === "preserved") ? "preserved" : "out-of-scope",
    intents: results,
    events,
    summary: {
      intentCount: results.length,
      preserved: results.filter(item => item.status === "preserved").length,
      violated: results.filter(item => item.status === "violated").length,
      unproven: results.filter(item => item.status === "unproven").length,
      outOfScope: results.filter(item => item.status === "out-of-scope").length,
      eventCount: events.length
    }
  });
}
