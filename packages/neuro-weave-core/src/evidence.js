import { NeuroWeaveError } from "./errors.js";
import { createDiagnostic } from "./diagnostics.js";
import { validateModel } from "./validator.js";
import { validateScenario } from "./scenario.js";
import { validateExecutionTrace } from "./trace.js";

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
function diagnostic(code, severity, explanation, affectedIds = [], remediation = "Add or repair the evidence links, scenario assertions, and execution trace.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, remediation });
}
function statusOf(assertions, hasCompleteEvidence) {
  if (assertions.some(item => item.status === "failed")) return "failed";
  if (assertions.some(item => item.status === "indeterminate")) return "indeterminate";
  if (!hasCompleteEvidence || assertions.length === 0 || assertions.some(item => item.status !== "passed")) return "unproven";
  return "covered";
}
function invalidResult(issues) {
  return {
    status: "invalid",
    schema: "neuro-weave/evidence-map@0.1",
    intents: [],
    diagnostics: issues,
    coverage: { requiredCriteria: 0, covered: 0, failed: 0, indeterminate: 0, unproven: 0, percent: 0 }
  };
}

export function buildEvidenceMap(model, { scenarios, simulations, links } = {}) {
  const modelValidation = validateModel(model);
  if (!modelValidation.valid) {
    return invalidResult(modelValidation.issues.map(item => diagnostic(
      item.code, item.severity, item.message, item.elementIds,
      "Correct the canonical model before building an evidence map."
    )));
  }
  if (!Array.isArray(scenarios) || !Array.isArray(simulations) || !Array.isArray(links)) {
    throw new NeuroWeaveError("EVIDENCE_INPUT_INVALID", "scenarios, simulations, and links must be arrays.");
  }

  const diagnostics = [];
  const scenarioById = new Map();
  for (const scenario of scenarios) {
    if (!isRecord(scenario) || !nonEmpty(scenario.id) || scenarioById.has(scenario.id)) {
      diagnostics.push(diagnostic("EVIDENCE_SCENARIO_INVALID", "error", "Scenario entries must have unique non-empty IDs.", []));
      continue;
    }
    const validation = validateScenario(scenario, model);
    if (!validation.valid) {
      diagnostics.push(...validation.issues);
      continue;
    }
    scenarioById.set(scenario.id, scenario);
  }

  const simulationByScenarioId = new Map();
  for (const simulation of simulations) {
    if (!isRecord(simulation) || !nonEmpty(simulation.scenarioId) || simulationByScenarioId.has(simulation.scenarioId)) {
      diagnostics.push(diagnostic("EVIDENCE_SIMULATION_INVALID", "error", "Simulation entries must have unique scenario IDs.", []));
      continue;
    }
    const scenario = scenarioById.get(simulation.scenarioId);
    if (!scenario || simulation.modelId !== model.id || simulation.modelVersion !== model.version) {
      diagnostics.push(diagnostic(
        "EVIDENCE_SIMULATION_SOURCE_MISMATCH", "error",
        "Simulation result must reference a supplied scenario and the exact model ID/version.",
        [simulation.scenarioId, model.id]
      ));
      continue;
    }
    const traceValidation = validateExecutionTrace(simulation.trace, model, scenario);
    if (!traceValidation.valid) {
      diagnostics.push(diagnostic(
        "EVIDENCE_TRACE_INVALID", "error",
        "Simulation result does not contain a valid trace for the supplied model and scenario.",
        [simulation.scenarioId]
      ));
      continue;
    }
    simulationByScenarioId.set(simulation.scenarioId, simulation);
  }

  const linkByCriterion = new Map();
  const linkIds = new Set();
  const semanticLinkKeys = new Set();
  for (const link of links) {
    if (!isRecord(link) || !nonEmpty(link.linkId) || !nonEmpty(link.intentId) ||
        !nonEmpty(link.criterionId) || !nonEmpty(link.scenarioId) ||
        !Array.isArray(link.assertionIds) || link.assertionIds.length === 0 ||
        link.assertionIds.some(id => !nonEmpty(id)) ||
        new Set(link.assertionIds).size !== link.assertionIds.length ||
        linkIds.has(link.linkId)) {
      diagnostics.push(diagnostic("EVIDENCE_LINK_INVALID", "error", "Evidence links require unique linkId, intentId, criterionId, scenarioId, and unique non-empty assertionIds.", []));
      continue;
    }
    const semanticKey = [link.intentId, link.criterionId, link.scenarioId, sorted(link.assertionIds).join("\u0001")].join("\u0000");
    if (semanticLinkKeys.has(semanticKey)) {
      diagnostics.push(diagnostic("EVIDENCE_LINK_DUPLICATE", "error", "Duplicate evidence link repeats the same Intent criterion, scenario, and assertions.", [link.intentId, link.criterionId, link.scenarioId]));
      continue;
    }
    semanticLinkKeys.add(semanticKey);
    linkIds.add(link.linkId);
    const key = `${link.intentId}\u0000${link.criterionId}`;
    if (!linkByCriterion.has(key)) linkByCriterion.set(key, []);
    linkByCriterion.get(key).push(link);
  }

  const intentEntries = [];
  const criterionCounts = { requiredCriteria: 0, covered: 0, failed: 0, indeterminate: 0, unproven: 0 };
  const intents = model.nodes.filter(node => node.type === "intent").sort((a, b) => a.id.localeCompare(b.id));
  for (const intent of intents) {
    const criteria = intent.properties?.acceptanceCriteria;
    if (!Array.isArray(criteria) || criteria.length === 0) {
      diagnostics.push(diagnostic(
        "EVIDENCE_INTENT_CRITERIA_MISSING", "warning",
        `Intent ${intent.id} has no declared acceptanceCriteria.`,
        [intent.id],
        "Declare stable acceptanceCriteria IDs and descriptions on the Intent node."
      ));
      intentEntries.push({ intentId: intent.id, criteria: [], status: "unproven" });
      continue;
    }

    const seenCriteria = new Set();
    const criterionEntries = [];
    for (const criterion of criteria) {
      if (!isRecord(criterion) || !nonEmpty(criterion.id) || !nonEmpty(criterion.description) ||
          (criterion.required !== undefined && typeof criterion.required !== "boolean") ||
          seenCriteria.has(criterion.id)) {
        diagnostics.push(diagnostic(
          "EVIDENCE_CRITERION_INVALID", "error",
          `Intent ${intent.id} contains an invalid or duplicate acceptance criterion.`,
          [intent.id]
        ));
        continue;
      }
      seenCriteria.add(criterion.id);
      const required = criterion.required !== false;
      if (required) criterionCounts.requiredCriteria += 1;
      const linked = linkByCriterion.get(`${intent.id}\u0000${criterion.id}`) ?? [];
      const assertionEvidence = [];
      let complete = linked.length > 0;
      for (const link of linked) {
        const scenario = scenarioById.get(link.scenarioId);
        const simulation = simulationByScenarioId.get(link.scenarioId);
        if (!scenario || !simulation) {
          complete = false;
          diagnostics.push(diagnostic(
            "EVIDENCE_SOURCE_MISSING", "warning",
            `Evidence link ${link.linkId} has no valid scenario and simulation pair.`,
            [intent.id, criterion.id, link.scenarioId]
          ));
          continue;
        }
        const assertionById = new Map(simulation.assertionResults.map(item => [item.assertionId, item]));
        const traceEvents = simulation.trace.events.filter(event =>
          event.kind === "assertion-evaluated" && link.assertionIds.includes(event.assertionId)
        );
        for (const assertionId of link.assertionIds) {
          const assertion = assertionById.get(assertionId);
          const traceEvent = traceEvents.find(event => event.assertionId === assertionId);
          if (!assertion || !traceEvent) {
            complete = false;
            diagnostics.push(diagnostic(
              "EVIDENCE_ASSERTION_MISSING", "warning",
              `Evidence link ${link.linkId} references an assertion without a matching result and trace event.`,
              [intent.id, criterion.id, link.scenarioId, assertionId]
            ));
            continue;
          }
          if (traceEvent.details?.status !== assertion.status) {
            complete = false;
            diagnostics.push(diagnostic(
              "EVIDENCE_ASSERTION_TRACE_MISMATCH", "error",
              `Assertion ${assertionId} result status does not match its immutable trace event.`,
              [intent.id, criterion.id, link.scenarioId, assertionId, traceEvent.eventId]
            ));
            continue;
          }
          assertionEvidence.push({
            scenarioId: link.scenarioId,
            traceId: simulation.trace.traceId,
            assertionId,
            assertionStatus: assertion.status,
            traceEventId: traceEvent.eventId
          });
        }
      }
      const criterionStatus = statusOf(assertionEvidence.map(item => ({ status: item.assertionStatus })), complete);
      if (required) criterionCounts[criterionStatus] += 1;
      criterionEntries.push({
        criterionId: criterion.id,
        description: criterion.description,
        required,
        status: criterionStatus,
        evidence: assertionEvidence
      });
    }

    const requiredStatuses = criterionEntries.filter(item => item.required).map(item => item.status);
    const intentStatus = requiredStatuses.length === 0
      ? "unproven"
      : requiredStatuses.includes("failed") ? "failed"
      : requiredStatuses.includes("indeterminate") ? "indeterminate"
      : requiredStatuses.includes("unproven") ? "unproven"
      : "covered";
    intentEntries.push({ intentId: intent.id, criteria: criterionEntries, status: intentStatus });
  }

  for (const link of links) {
    if (!isRecord(link) || !nonEmpty(link.intentId) || !nonEmpty(link.criterionId)) continue;
    if (!intents.some(intent => intent.id === link.intentId)) {
      diagnostics.push(diagnostic("EVIDENCE_INTENT_NOT_FOUND", "error", "Evidence link references an unknown Intent node.", [link.intentId]));
    } else {
      const intent = intents.find(item => item.id === link.intentId);
      if (!Array.isArray(intent.properties?.acceptanceCriteria) ||
          !intent.properties.acceptanceCriteria.some(item => item?.id === link.criterionId)) {
        diagnostics.push(diagnostic("EVIDENCE_CRITERION_NOT_FOUND", "error", "Evidence link references an unknown Intent acceptance criterion.", [link.intentId, link.criterionId]));
      }
    }
  }

  const required = criterionCounts.requiredCriteria;
  const hasStructuralErrors = diagnostics.some(item => item.severity === "error");
  const status = hasStructuralErrors ? "invalid"
    : criterionCounts.failed > 0 ? "failed"
    : criterionCounts.indeterminate > 0 ? "indeterminate"
    : criterionCounts.unproven > 0 || required === 0 ? "unproven"
    : "covered";
  return freeze({
    schema: "neuro-weave/evidence-map@0.1",
    status,
    modelRef: { id: model.id, schema: model.schema, version: model.version },
    intents: intentEntries,
    diagnostics,
    coverage: {
      ...criterionCounts,
      percent: required === 0 ? 0 : Number(((criterionCounts.covered / required) * 100).toFixed(2))
    }
  });
}
