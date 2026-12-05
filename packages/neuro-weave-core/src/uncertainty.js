import { NeuroWeaveError } from "./errors.js";
import { createDiagnostic } from "./diagnostics.js";
import { validateModel } from "./validator.js";
import { validateScenario } from "./scenario.js";
import { validateExecutionTrace } from "./trace.js";
import { analyzeConstraintConflicts } from "./constraint-conflicts.js";
import { contentDigest } from "./fingerprint.js";

const SCHEMA = "neuro-weave/uncertainty-surface@0.1";
const UNCERTAINTY_STATUSES = new Set(["unknown", "indeterminate", "unproven", "conflicting", "stale"]);
const PROPAGATING_RELATIONS = new Set(["causes", "permits", "requires", "blocks", "transforms", "depends-on"]);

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
function diagnostic(code, severity, explanation, affectedIds = [], remediation = "Correct the source artifact and rebuild the uncertainty surface.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, remediation });
}
function invalidResult(issues) {
  return {
    schema: SCHEMA,
    status: "invalid",
    modelRef: null,
    scenarioRefs: [],
    uncertainties: [],
    assertions: [],
    propagation: [],
    decisionBlockers: [],
    diagnostics: issues,
    summary: { total: 0, byStatus: {}, byDomain: {}, propagatedImpacts: 0, propagationTruncated: false, decisionBlockers: 0 }
  };
}
function stableItemId(payload) {
  return `unc-${contentDigest(payload).slice(0, 20)}`;
}
function addItem(items, input) {
  const payload = {
    status: input.status,
    domain: input.domain,
    originCode: input.originCode,
    subject: input.subject,
    sourceRef: input.sourceRef ?? null,
    scenarioId: input.scenarioId ?? null,
    explanation: input.explanation,
    resolution: input.resolution,
    requiredInputs: sorted(input.requiredInputs ?? []),
    blocking: input.blocking === true,
    affectedNodeIds: sorted(input.affectedNodeIds ?? []),
    affectedRelationIds: sorted(input.affectedRelationIds ?? []),
    affectedIntentIds: sorted(input.affectedIntentIds ?? []),
    affectedAssertionIds: sorted(input.affectedAssertionIds ?? []),
    affectedResourceIds: sorted(input.affectedResourceIds ?? [])
  };
  if (!UNCERTAINTY_STATUSES.has(payload.status)) throw new NeuroWeaveError("UNCERTAINTY_STATUS_INVALID", "Unsupported epistemic status.");
  const item = { uncertaintyId: stableItemId(payload), ...payload };
  if (!items.some(existing => existing.uncertaintyId === item.uncertaintyId)) items.push(item);
  return item;
}
function sameModelLineage(ref, model) {
  return isRecord(ref) && ref.id === model.id && ref.schema === model.schema;
}
function simulationMatchesTrace(simulation, scenario) {
  if (!Array.isArray(simulation.stepResults) || !Array.isArray(simulation.assertionResults) ||
      simulation.assertionResults.some(item => !isRecord(item) || !["passed", "failed", "indeterminate"].includes(item.status)) ||
      !Array.isArray(simulation.diagnostics) || simulation.diagnostics.some(item => !isRecord(item) || !nonEmpty(item.code)) ||
      !isRecord(simulation.summary) ||
      simulation.stepResults.length !== scenario.when.length ||
      simulation.assertionResults.length !== scenario.then.length ||
      simulation.status !== simulation.trace.simulationStatus ||
      simulation.simulationVersion !== simulation.trace.simulationVersion ||
      simulation.summary.requestCount !== scenario.when.length ||
      simulation.summary.finalLogicalTick !== simulation.trace.summary.endTick ||
      simulation.summary.activatedCount !== simulation.trace.summary.activatedCount ||
      simulation.summary.blockedCount !== simulation.trace.summary.blockedCount ||
      simulation.summary.indeterminateCount !== simulation.trace.summary.indeterminateCount) return false;
  const eventsByStep = new Map();
  for (const event of simulation.trace.events) {
    if (event.scenarioStepId === null) continue;
    if (!eventsByStep.has(event.scenarioStepId)) eventsByStep.set(event.scenarioStepId, []);
    eventsByStep.get(event.scenarioStepId).push(event);
  }
  for (let index = 0; index < scenario.when.length; index += 1) {
    const request = scenario.when[index];
    const step = simulation.stepResults[index];
    if (!isRecord(step) || step.sequence !== index || step.stepId !== request.stepId ||
        step.transitionId !== request.transitionId || step.tick !== request.atTick ||
        !["activated", "blocked", "indeterminate"].includes(step.status) ||
        !Array.isArray(step.diagnosticCodes) || !Array.isArray(step.relationIds)) return false;
    const events = eventsByStep.get(request.stepId) ?? [];
    const requested = events.filter(event => event.kind === "transition-requested");
    const terminal = events.filter(event => ["transition-activated", "transition-blocked", "transition-indeterminate"].includes(event.kind));
    const expectedKind = step.status === "activated" ? "transition-activated"
      : step.status === "blocked" ? "transition-blocked"
      : step.status === "indeterminate" ? "transition-indeterminate" : null;
    if (!expectedKind || requested.length !== 1 || terminal.length !== 1 ||
        requested[0].details.transitionId !== step.transitionId ||
        requested[0].details.requestSequence !== step.sequence ||
        terminal[0].kind !== expectedKind || terminal[0].details.transitionId !== step.transitionId) return false;
  }
  const assertionEvents = new Map(simulation.trace.events
    .filter(event => event.kind === "assertion-evaluated")
    .map(event => [event.assertionId, event]));
  for (const assertion of simulation.assertionResults) {
    if (!isRecord(assertion) || !nonEmpty(assertion.assertionId)) return false;
    const event = assertionEvents.get(assertion.assertionId);
    if (!event || event.details.status !== assertion.status ||
        event.details.targetId !== assertion.targetId || event.details.kind !== assertion.kind) return false;
  }
  const completed = simulation.trace.events.find(event => event.kind === "scenario-completed");
  if (!completed || completed.details.status !== simulation.status ||
      !Array.isArray(simulation.finalActiveStateIds) ||
      JSON.stringify(sorted(simulation.finalActiveStateIds)) !== JSON.stringify(sorted(completed.details.finalActiveStateIds))) return false;
  return true;
}
function relationFlow(relation) {
  switch (relation.type) {
    case "causes":
    case "permits":
    case "blocks":
    case "transforms":
      return [relation.source, relation.target];
    case "requires":
    case "depends-on":
      return [relation.target, relation.source];
    default:
      return null;
  }
}
function buildPropagation(model, uncertainties, maxPropagationNodes) {
  const adjacency = new Map(model.nodes.map(node => [node.id, []]));
  for (const relation of model.relations) {
    if (!PROPAGATING_RELATIONS.has(relation.type)) continue;
    const flow = relationFlow(relation);
    if (!flow || !adjacency.has(flow[0]) || !adjacency.has(flow[1])) continue;
    adjacency.get(flow[0]).push({ targetId: flow[1], relationId: relation.id, relationType: relation.type });
  }
  for (const edges of adjacency.values()) {
    edges.sort((a, b) => a.targetId.localeCompare(b.targetId) || a.relationId.localeCompare(b.relationId));
  }
  const propagation = [];
  let truncated = false;
  for (const item of uncertainties) {
    if (item.status === "stale") continue;
    const roots = sorted(item.affectedNodeIds);
    const visited = new Set(roots);
    const queue = roots.map(nodeId => ({ nodeId, nodeIds: [nodeId], relationIds: [] }));
    let cursor = 0;
    let expanded = 0;
    while (cursor < queue.length && expanded < maxPropagationNodes) {
      const current = queue[cursor++];
      expanded += 1;
      for (const edge of adjacency.get(current.nodeId) ?? []) {
        if (visited.has(edge.targetId)) continue;
        visited.add(edge.targetId);
        const pathNodeIds = [...current.nodeIds, edge.targetId];
        const pathRelationIds = [...current.relationIds, edge.relationId];
        propagation.push({
          uncertaintyId: item.uncertaintyId,
          fromNodeId: current.nodeId,
          toNodeId: edge.targetId,
          relationId: edge.relationId,
          relationType: edge.relationType,
          pathNodeIds,
          pathRelationIds
        });
        queue.push({ nodeId: edge.targetId, nodeIds: pathNodeIds, relationIds: pathRelationIds });
      }
    }
    if (cursor < queue.length) truncated = true;
  }
  return { propagation, truncated };
}

export function buildUncertaintySurface(model, {
  scenarios = [],
  simulations = [],
  evidenceMaps = [],
  resourceAnalyses = [],
  maxPropagationNodes = 1000
} = {}) {
  const modelValidation = validateModel(model);
  if (!modelValidation.valid) {
    return invalidResult(modelValidation.issues.map(item => diagnostic(
      item.code, item.severity, item.message, item.elementIds,
      "Correct the canonical model before building an uncertainty surface."
    )));
  }
  if (![scenarios, simulations, evidenceMaps, resourceAnalyses].every(Array.isArray) ||
      !Number.isInteger(maxPropagationNodes) || maxPropagationNodes < 1) {
    throw new NeuroWeaveError("UNCERTAINTY_INPUT_INVALID", "Source collections must be arrays and maxPropagationNodes must be a positive integer.");
  }

  const diagnostics = [];
  const uncertainties = [];
  const decisionBlockers = [];
  const assertionStates = [];
  const scenarioById = new Map();
  for (const scenario of scenarios) {
    if (!isRecord(scenario) || !nonEmpty(scenario.id) || scenarioById.has(scenario.id)) {
      return invalidResult([diagnostic("UNCERTAINTY_SCENARIO_INVALID", "error", "Scenario entries must have unique non-empty IDs.")]);
    }
    const validation = validateScenario(scenario, model);
    if (!validation.valid) return invalidResult(validation.issues);
    scenarioById.set(scenario.id, scenario);
  }

  const simulationByScenarioId = new Map();
  for (const simulation of simulations) {
    if (!isRecord(simulation) || !nonEmpty(simulation.scenarioId) || simulationByScenarioId.has(simulation.scenarioId)) {
      return invalidResult([diagnostic("UNCERTAINTY_SIMULATION_INVALID", "error", "Simulation entries must have unique non-empty scenario IDs.")]);
    }
    const scenario = scenarioById.get(simulation.scenarioId);
    if (!scenario) {
      addItem(uncertainties, {
        status: "stale", domain: "execution", originCode: "UNCERTAINTY_SCENARIO_SOURCE_MISSING",
        subject: { kind: "scenario", id: simulation.scenarioId },
        sourceRef: { kind: "simulation", id: nonEmpty(simulation.trace?.traceId) ? simulation.trace.traceId : simulation.scenarioId },
        scenarioId: simulation.scenarioId,
        explanation: "Simulation has no matching scenario in the supplied source set; its result cannot be joined to the current model context.",
        resolution: "Provide the exact scenario revision used by this simulation and rebuild the surface.",
        requiredInputs: ["matching-scenario-revision"], blocking: true
      });
      continue;
    }
    const modelRevisionMatches = simulation.modelId === model.id && simulation.modelVersion === model.version;
    const scenarioRevisionMatches = simulation.scenarioVersion === scenario.version;
    const traceValidation = validateExecutionTrace(simulation.trace, model, scenario);
    if (!modelRevisionMatches || !scenarioRevisionMatches ||
        traceValidation.issues.some(item => ["TRACE_MODEL_REFERENCE_MISMATCH", "TRACE_SCENARIO_REFERENCE_MISMATCH"].includes(item.code))) {
      addItem(uncertainties, {
        status: "stale", domain: "execution", originCode: "UNCERTAINTY_SIMULATION_STALE",
        subject: { kind: "scenario", id: scenario.id },
        sourceRef: { kind: "trace", id: nonEmpty(simulation.trace?.traceId) ? simulation.trace.traceId : "unknown" },
        scenarioId: scenario.id,
        explanation: "Simulation or trace belongs to a different model/scenario revision and is excluded from current evidence.",
        resolution: "Rerun the scenario against the exact current model and scenario revisions.",
        requiredInputs: ["current-model-revision", "current-scenario-revision", "fresh-simulation"], blocking: true
      });
      continue;
    }
    if (!traceValidation.valid) {
      return invalidResult(traceValidation.issues);
    }
    if (!simulationMatchesTrace(simulation, scenario)) {
      return invalidResult([diagnostic(
        "UNCERTAINTY_SIMULATION_RESULT_TRACE_MISMATCH", "error",
        "Simulation step/assertion results do not match their immutable execution trace.",
        [scenario.id],
        "Regenerate the simulation and trace together; do not combine edited result fields with an old trace."
      )]);
    }
    simulationByScenarioId.set(scenario.id, simulation);
    const diagnosticsByStepAndCode = new Map();
    for (const event of simulation.trace.events.filter(item => item.kind === "diagnostic-emitted")) {
      diagnosticsByStepAndCode.set(`${event.scenarioStepId}\\u0000${event.details.code}`, event.details);
    }
    for (const step of simulation.stepResults ?? []) {
      if (step.status !== "indeterminate") continue;
      const codes = sorted(step.diagnosticCodes ?? []);
      const detail = codes.map(code => diagnosticsByStepAndCode.get(`${step.stepId}\\u0000${code}`)?.explanation).filter(Boolean).join(" ");
      const requiredInputs = codes.some(code => code === "SIM_CAPABILITY_CONTEXT_MISSING")
        ? ["explicit-capability-grant"]
        : codes.some(code => code === "SIM_BLOCK_GUARD_UNRESOLVED" || code === "SIM_RELATION_SEMANTICS_UNRESOLVED")
          ? ["versioned-guard-or-effect-semantics", "trusted-evaluator"]
          : ["missing-causal-input-or-external-trigger-contract"];
      const outputs = model.relations.filter(relation =>
        relation.type === "causes" && relation.source === step.transitionId &&
        model.nodes.some(node => node.id === relation.target && node.type === "state")
      );
      const missingCapabilityIds = model.relations.filter(relation =>
        relation.type === "requires" && relation.source === step.transitionId &&
        model.nodes.some(node => node.id === relation.target && node.type === "capability")
      ).map(relation => relation.target);
      const capabilityUncertainty = codes.includes("SIM_CAPABILITY_CONTEXT_MISSING") && missingCapabilityIds.length > 0;
      const affectedAssertionIds = (simulation.assertionResults ?? []).filter(assertion =>
        assertion.status === "indeterminate" &&
        (assertion.targetId === step.transitionId || outputs.some(output => output.target === assertion.targetId))
      ).map(assertion => assertion.assertionId);
      addItem(uncertainties, {
        status: "indeterminate", domain: "execution", originCode: codes[0] ?? "SIMULATION_STEP_INDETERMINATE",
        subject: { kind: "transition", id: step.transitionId },
        sourceRef: { kind: "scenario-step", id: step.stepId },
        scenarioId: scenario.id,
        explanation: detail || `Transition request ${step.stepId} cannot be deterministically classified by simulation 0.1.`,
        resolution: "Resolve the listed semantic or capability inputs, then rerun the scenario.",
        requiredInputs,
        blocking: true,
        affectedNodeIds: capabilityUncertainty ? missingCapabilityIds : [step.transitionId],
        affectedRelationIds: [...(step.relationIds ?? []), ...outputs.map(item => item.id)],
        affectedAssertionIds
      });
    }
    for (const assertion of simulation.assertionResults ?? []) {
      const subjectNodeId = model.nodes.some(node => node.id === assertion.targetId) ? assertion.targetId : null;
      let related = assertion.status === "indeterminate"
        ? uncertainties.filter(item => item.scenarioId === scenario.id && item.status === "indeterminate" &&
          (item.affectedAssertionIds.includes(assertion.assertionId) ||
           item.affectedNodeIds.includes(assertion.targetId) || item.subject.id === assertion.targetId))
        : [];
      if (assertion.status === "indeterminate" && related.length === 0) {
        const standalone = addItem(uncertainties, {
          status: "indeterminate", domain: "execution", originCode: "SIMULATION_ASSERTION_INDETERMINATE",
          subject: { kind: "assertion", id: assertion.assertionId },
          sourceRef: { kind: "scenario-assertion", id: assertion.assertionId },
          scenarioId: scenario.id,
          explanation: `Assertion ${assertion.assertionId} is indeterminate under the current simulation semantics.`,
          resolution: "Resolve the upstream uncertainty or add a supported observation/evaluator.",
          requiredInputs: ["assertion-target-observation"], blocking: true,
          affectedNodeIds: subjectNodeId ? [subjectNodeId] : [],
          affectedAssertionIds: [assertion.assertionId]
        });
        related = [standalone];
      }
      const truthValue = assertion.status === "passed" ? "true"
        : assertion.status === "failed" ? "false" : "unknown";
      assertionStates.push({
        scenarioId: scenario.id,
        assertionId: assertion.assertionId,
        targetId: assertion.targetId,
        truthValue,
        sourceUncertaintyIds: sorted(related.map(item => item.uncertaintyId))
      });
    }
  }

  for (const evidenceMap of evidenceMaps) {
    if (!isRecord(evidenceMap) || evidenceMap.schema !== "neuro-weave/evidence-map@0.1" ||
        !isRecord(evidenceMap.modelRef) || !Array.isArray(evidenceMap.intents) ||
        !["covered", "failed", "indeterminate", "unproven", "invalid"].includes(evidenceMap.status) ||
        !Number.isInteger(evidenceMap.modelRef.version) || evidenceMap.modelRef.version < 1) {
      return invalidResult([diagnostic("UNCERTAINTY_EVIDENCE_MAP_INVALID", "error", "Evidence maps must satisfy the evidence-map 0.1 result contract.")]);
    }
    if (!sameModelLineage(evidenceMap.modelRef, model)) {
      return invalidResult([diagnostic("UNCERTAINTY_EVIDENCE_MODEL_MISMATCH", "error", "Evidence map belongs to a different model lineage.")]);
    }
    if (evidenceMap.modelRef.version !== model.version) {
      addItem(uncertainties, {
        status: "stale", domain: "intent", originCode: "UNCERTAINTY_EVIDENCE_MAP_STALE",
        subject: { kind: "model", id: model.id },
        sourceRef: { kind: "evidence-map", id: `${evidenceMap.modelRef.id}@${evidenceMap.modelRef.version}` },
        explanation: "Evidence map was built for an older revision of the same model and cannot establish current intent coverage.",
        resolution: "Rebuild the evidence map using current scenarios, simulations and model revision.",
        requiredInputs: ["fresh-evidence-map"], blocking: true
      });
      continue;
    }
    for (const intent of evidenceMap.intents) {
      if (!isRecord(intent) || !nonEmpty(intent.intentId) || !Array.isArray(intent.criteria)) {
        return invalidResult([diagnostic("UNCERTAINTY_EVIDENCE_INTENT_INVALID", "error", "Evidence map contains a malformed Intent entry.")]);
      }
      if (intent.criteria.length === 0 && intent.status === "unproven") {
        addItem(uncertainties, {
          status: "unproven", domain: "intent", originCode: "EVIDENCE_INTENT_CRITERIA_MISSING",
          subject: { kind: "intent", id: intent.intentId },
          sourceRef: { kind: "evidence-map", id: intent.intentId },
          explanation: "Intent has no declared acceptance criteria, so its completion cannot be demonstrated.",
          resolution: "Declare stable, testable acceptance criteria on the Intent node.",
          requiredInputs: ["intent-acceptance-criteria"], blocking: true,
          affectedNodeIds: [intent.intentId], affectedIntentIds: [intent.intentId]
        });
      }
      for (const criterion of intent.criteria) {
        if (!isRecord(criterion) || !nonEmpty(criterion.criterionId) || !Array.isArray(criterion.evidence) ||
            !["covered", "failed", "indeterminate", "unproven"].includes(criterion.status)) {
          return invalidResult([diagnostic("UNCERTAINTY_EVIDENCE_CRITERION_INVALID", "error", "Evidence map contains a malformed criterion entry.")]);
        }
        if (typeof criterion.required !== "boolean" ||
            criterion.evidence.some(evidence => !isRecord(evidence) || !nonEmpty(evidence.scenarioId) ||
              !nonEmpty(evidence.traceId) || !nonEmpty(evidence.assertionId) || !nonEmpty(evidence.traceEventId) ||
              !["passed", "failed", "indeterminate"].includes(evidence.assertionStatus))) {
          return invalidResult([diagnostic("UNCERTAINTY_EVIDENCE_REFERENCE_INVALID", "error", "Evidence entries require typed scenario, trace, assertion, status and trace-event references.")]);
        }
        if ((criterion.status === "covered" && (criterion.evidence.length === 0 || criterion.evidence.some(item => item.assertionStatus !== "passed"))) ||
            (criterion.status === "failed" && !criterion.evidence.some(item => item.assertionStatus === "failed")) ||
            (criterion.status === "indeterminate" && !criterion.evidence.some(item => item.assertionStatus === "indeterminate"))) {
          return invalidResult([diagnostic("UNCERTAINTY_EVIDENCE_STATUS_MISMATCH", "error", "Evidence criterion status is not supported by its attached assertion evidence.")]);
        }
        const staleEvidence = criterion.evidence.filter(evidence => {
          const currentSimulation = simulationByScenarioId.get(evidence.scenarioId);
          const traceEvent = currentSimulation?.trace.events.find(event =>
            event.eventId === evidence.traceEventId && event.kind === "assertion-evaluated" &&
            event.assertionId === evidence.assertionId && event.details.status === evidence.assertionStatus
          );
          return !currentSimulation || currentSimulation.trace.traceId !== evidence.traceId || !traceEvent;
        });
        if (staleEvidence.length > 0) {
          for (const stale of staleEvidence) {
            addItem(uncertainties, {
              status: "stale", domain: "intent", originCode: "UNCERTAINTY_EVIDENCE_TRACE_STALE",
              subject: { kind: "intent-criterion", id: criterion.criterionId },
              sourceRef: { kind: "trace", id: stale.traceId },
              scenarioId: stale.scenarioId,
              explanation: `Evidence for criterion '${criterion.criterionId}' points to a trace that is not part of the current source set.`,
              resolution: "Rerun the exact scenario and rebuild the evidence map against the current trace.",
              requiredInputs: ["current-simulation-trace", "fresh-evidence-map"],
              blocking: criterion.required !== false,
              affectedNodeIds: [intent.intentId],
              affectedIntentIds: [intent.intentId],
              affectedAssertionIds: [stale.assertionId]
            });
          }
          if (criterion.required !== false) {
            const blocker = addItem(uncertainties, {
              status: "unproven", domain: "intent", originCode: "EVIDENCE_STALE_NOT_CURRENT",
              subject: { kind: "intent-criterion", id: criterion.criterionId },
              sourceRef: { kind: "evidence-map-criterion", id: `${intent.intentId}:${criterion.criterionId}` },
              explanation: `Criterion '${criterion.criterionId}' has no current trace-backed evidence.`,
              resolution: "Rebuild and relink evidence using current model and scenario revisions.",
              requiredInputs: ["fresh-evidence-map", "current-simulation-trace"],
              blocking: true, affectedNodeIds: [intent.intentId], affectedIntentIds: [intent.intentId]
            });
            decisionBlockers.push({ kind: "intent-criterion", intentId: intent.intentId, criterionId: criterion.criterionId, status: "unproven", uncertaintyIds: [blocker.uncertaintyId] });
          }
          continue;
        }
        if (!["unproven", "indeterminate"].includes(criterion.status)) continue;
        const status = criterion.status;
        const uncertainty = addItem(uncertainties, {
          status, domain: "intent", originCode: status === "unproven" ? "EVIDENCE_CRITERION_UNPROVEN" : "EVIDENCE_CRITERION_INDETERMINATE",
          subject: { kind: "intent-criterion", id: criterion.criterionId },
          sourceRef: { kind: "evidence-map-criterion", id: `${intent.intentId}:${criterion.criterionId}` },
          explanation: status === "unproven"
            ? `Required evidence for criterion '${criterion.criterionId}' is missing or incomplete.`
            : `Evidence for criterion '${criterion.criterionId}' depends on an indeterminate assertion.`,
          resolution: status === "unproven"
            ? "Link the criterion to a valid scenario assertion and immutable trace event."
            : "Resolve the assertion's upstream uncertainty and regenerate its trace evidence.",
          requiredInputs: status === "unproven" ? ["scenario-assertion-link", "execution-trace"] : ["resolved-assertion", "execution-trace"],
          blocking: criterion.required !== false,
          affectedNodeIds: [intent.intentId],
          affectedIntentIds: [intent.intentId],
          affectedAssertionIds: (criterion.evidence ?? []).map(item => item.assertionId)
        });
        if (criterion.required !== false) {
          decisionBlockers.push({
            kind: "intent-criterion",
            intentId: intent.intentId,
            criterionId: criterion.criterionId,
            status,
            uncertaintyIds: [uncertainty.uncertaintyId]
          });
        }
      }
    }
  }

  for (const resourceAnalysis of resourceAnalyses) {
    if (!isRecord(resourceAnalysis) || resourceAnalysis.schema !== "neuro-weave/resource-analysis@0.1" ||
        !isRecord(resourceAnalysis.modelRef) || !isRecord(resourceAnalysis.scenarioRef) ||
        !Array.isArray(resourceAnalysis.resources)) {
      return invalidResult([diagnostic("UNCERTAINTY_RESOURCE_ANALYSIS_INVALID", "error", "Resource analyses must satisfy the resource-analysis 0.1 result contract.")]);
    }
    if (!sameModelLineage(resourceAnalysis.modelRef, model)) {
      return invalidResult([diagnostic("UNCERTAINTY_RESOURCE_MODEL_MISMATCH", "error", "Resource analysis belongs to a different model lineage.")]);
    }
    const scenario = scenarioById.get(resourceAnalysis.scenarioRef.id);
    const simulation = simulationByScenarioId.get(resourceAnalysis.scenarioRef.id);
    if (resourceAnalysis.modelRef.version !== model.version ||
        !scenario || resourceAnalysis.scenarioRef.version !== scenario.version ||
        !simulation || resourceAnalysis.traceId !== simulation.trace.traceId) {
      addItem(uncertainties, {
        status: "stale", domain: "resource", originCode: "UNCERTAINTY_RESOURCE_ANALYSIS_STALE",
        subject: { kind: "scenario", id: resourceAnalysis.scenarioRef.id },
        sourceRef: { kind: "resource-analysis", id: resourceAnalysis.traceId ?? "unknown" },
        scenarioId: resourceAnalysis.scenarioRef.id,
        explanation: "Resource analysis is not bound to the current model, scenario and execution trace revisions.",
        resolution: "Rerun the scenario and rebuild the resource analysis for the current revisions.",
        requiredInputs: ["fresh-simulation-trace", "fresh-resource-analysis"], blocking: true
      });
      continue;
    }
    if (!["within", "exceeded", "indeterminate", "unproven", "not-applicable"].includes(resourceAnalysis.status) ||
        !nonEmpty(resourceAnalysis.traceId) ||
        resourceAnalysis.resources.some(resource => !isRecord(resource) || !nonEmpty(resource.resourceId) ||
          !["within", "exceeded", "indeterminate", "unproven", "not-applicable"].includes(resource.status))) {
      return invalidResult([diagnostic("UNCERTAINTY_RESOURCE_RESULT_INVALID", "error", "Resource analysis contains malformed status or resource entries.")]);
    }
    for (const resource of resourceAnalysis.resources) {
      if (!["indeterminate", "unproven"].includes(resource.status) &&
          !(resource.status === "within" && resource.demandProvenance?.includes("unknown"))) continue;
      const unknownInput = resource.capacityProvenance === "unknown" || resource.demandProvenance?.includes("unknown");
      const addResourceUncertainty = (status, originCode, explanation, resolution, requiredInputs) => {
        const uncertainty = addItem(uncertainties, {
          status, domain: "resource", originCode,
          subject: { kind: "resource", id: resource.resourceId },
          sourceRef: { kind: "resource-analysis", id: resourceAnalysis.traceId },
          scenarioId: scenario.id, explanation, resolution, requiredInputs, blocking: true,
          affectedNodeIds: [...(resource.coveredTransitionIds ?? []), ...(resource.uncoveredTransitionIds ?? [])],
          affectedResourceIds: [resource.resourceId]
        });
        decisionBlockers.push({
          kind: "resource-budget", resourceId: resource.resourceId,
          scenarioId: scenario.id, status, uncertaintyIds: [uncertainty.uncertaintyId]
        });
      };
      if (unknownInput) {
        addResourceUncertainty("unknown", "RESOURCE_INPUT_UNKNOWN",
          `Resource '${resource.resourceId}' contains an explicitly unknown capacity or demand value.`,
          "Replace unknown capacity/demand values with measured or bounded estimates and record provenance.",
          ["measured-resource-capacity-or-demand"]);
      }
      if (resource.status === "unproven") {
        addResourceUncertainty("unproven", "RESOURCE_COVERAGE_UNPROVEN",
          `Resource '${resource.resourceId}' has executed transitions outside declared coverage.`,
          "Declare coverage and demand for every executed transition.",
          ["transition-resource-coverage"]);
      } else if (resource.status === "indeterminate" && !unknownInput) {
        addResourceUncertainty("indeterminate", "RESOURCE_INTERVAL_INDETERMINATE",
          `Resource '${resource.resourceId}' demand/capacity intervals overlap and cannot be classified.`,
          "Tighten measured demand/capacity intervals or define an explicit operational decision rule.",
          ["narrower-resource-intervals"]);
      }
    }
  }

  const constraintAnalysis = analyzeConstraintConflicts(model);
  for (const constraint of constraintAnalysis.constraints ?? []) {
    if (constraint.status === "conditional") {
      addItem(uncertainties, {
        status: "indeterminate", domain: "constraint", originCode: "CONSTRAINT_GUARD_UNRESOLVED",
        subject: { kind: "constraint", id: constraint.constraintId },
        sourceRef: { kind: "constraint-analysis", id: constraint.constraintId },
        explanation: "A required causal path depends on guarded blocks whose truth values are not evaluated.",
        resolution: "Evaluate the guards with a trusted, versioned policy evaluator or provide an alternate unguarded path.",
        requiredInputs: ["guard-expression-semantics", "trusted-policy-evaluator"],
        blocking: true,
        affectedNodeIds: [constraint.constraintId],
        affectedRelationIds: [
          ...(constraint.path?.relationIds ?? []),
          ...model.relations.filter(relation => relation.type === "blocks" && relation.source === constraint.constraintId).map(relation => relation.id)
        ]
      });
    } else if (constraint.status === "conflict") {
      addItem(uncertainties, {
        status: "conflicting", domain: "constraint", originCode: "CONSTRAINT_PATH_BLOCKED",
        subject: { kind: "constraint", id: constraint.constraintId },
        sourceRef: { kind: "constraint-analysis", id: constraint.constraintId },
        explanation: "A required causal path is contradicted by unconditional blocking constraints.",
        resolution: "Resolve the conflicting constraint or provide an alternate valid causal path.",
        requiredInputs: ["constraint-resolution"],
        blocking: true,
        affectedNodeIds: [constraint.constraintId],
        affectedRelationIds: [
          ...(constraint.path?.relationIds ?? []),
          ...model.relations.filter(relation => relation.type === "blocks" && relation.source === constraint.constraintId).map(relation => relation.id)
        ]
      });
    }
  }

  uncertainties.sort((a, b) => a.uncertaintyId.localeCompare(b.uncertaintyId));
  const propagationResult = buildPropagation(model, uncertainties, maxPropagationNodes);
  const propagation = propagationResult.propagation;
  const scenarioRefs = [...scenarioById.values()].map(scenario => ({
    id: scenario.id, schema: scenario.schema, version: scenario.version, digest: contentDigest(scenario)
  })).sort((a, b) => a.id.localeCompare(b.id));
  const byStatus = Object.fromEntries([...UNCERTAINTY_STATUSES].sort().map(status => [
    status, uncertainties.filter(item => item.status === status).length
  ]));
  const domains = sorted(uncertainties.map(item => item.domain));
  const byDomain = Object.fromEntries(domains.map(domain => [domain, uncertainties.filter(item => item.domain === domain).length]));
  const uniqueDecisionBlockers = [...new Map(decisionBlockers.map(item => [contentDigest(item), item])).values()]
    .sort((a, b) => a.kind.localeCompare(b.kind) ||
      (a.intentId ?? a.resourceId ?? "").localeCompare(b.intentId ?? b.resourceId ?? "") ||
      (a.criterionId ?? a.scenarioId ?? "").localeCompare(b.criterionId ?? b.scenarioId ?? ""));
  const result = {
    schema: SCHEMA,
    status: uncertainties.length === 0 ? "clear" : "unresolved",
    modelRef: { id: model.id, schema: model.schema, version: model.version, digest: contentDigest(model) },
    scenarioRefs,
    uncertainties,
    assertions: assertionStates.sort((a, b) => a.scenarioId.localeCompare(b.scenarioId) || a.assertionId.localeCompare(b.assertionId)),
    propagation,
    decisionBlockers: uniqueDecisionBlockers,
    diagnostics,
    summary: {
      total: uncertainties.length,
      byStatus,
      byDomain,
      propagatedImpacts: propagation.length,
      propagationTruncated: propagationResult.truncated,
      decisionBlockers: uniqueDecisionBlockers.length
    }
  };
  return freeze(result);
}
