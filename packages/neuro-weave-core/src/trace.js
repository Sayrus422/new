import { NeuroWeaveError } from "./errors.js";
import { createHash } from "node:crypto";
import { createDiagnostic } from "./diagnostics.js";
import { validateModel } from "./validator.js";
import { validateScenario } from "./scenario.js";

const TRACE_SCHEMA = "neuro-weave/trace@0.1";
const EVENT_KINDS = new Set([
  "scenario-started", "initial-state-active", "transition-requested",
  "transition-activated", "transition-blocked", "transition-indeterminate",
  "state-activated", "diagnostic-emitted", "assertion-evaluated", "scenario-completed"
]);
function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function sorted(values) { return [...new Set(values)].sort((a, b) => a.localeCompare(b)); }
function canonicalStringify(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalStringify(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function contentDigest(value) {
  return createHash("sha256").update(canonicalStringify(value), "utf8").digest("hex");
}
function onlyFields(value, allowed) { return Object.keys(value).every(key => allowed.has(key)); }
function isJsonValue(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  ancestors.add(value);
  let valid = isRecord(value);
  if (Array.isArray(value)) {
    valid = true;
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.hasOwn(value, index) || !isJsonValue(value[index], ancestors)) { valid = false; break; }
    }
  } else if (valid) valid = Object.values(value).every(item => isJsonValue(item, ancestors));
  ancestors.delete(value);
  return valid;
}
function freeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value;
}
function issue(code, explanation, affectedIds = [], remediation = "Repair the execution trace structure or its source references.") {
  return createDiagnostic({
    code, severity: "error", explanation, affectedIds,
    trace: { nodeIds: affectedIds, relationIds: [] }, remediation
  });
}

export function createExecutionTrace(model, scenario, simulation) {
  if (!validateModel(model).valid || !validateScenario(scenario, model).valid ||
      !isRecord(simulation) || !["passed", "failed", "indeterminate"].includes(simulation.status) ||
      simulation.modelId !== model.id || simulation.modelVersion !== model.version ||
      simulation.scenarioId !== scenario.id || simulation.scenarioVersion !== scenario.version ||
      !Array.isArray(simulation.stepResults) || !Array.isArray(simulation.assertionResults) ||
      !Array.isArray(simulation.diagnostics) || !isRecord(simulation.summary)) {
    throw new NeuroWeaveError("TRACE_INPUT_INVALID", "A valid model, scenario, and completed simulation result are required.");
  }

  const nodesById = new Map(model.nodes.map(node => [node.id, node]));
  const relationsById = new Map(model.relations.map(relation => [relation.id, relation]));
  const events = [];
  function addEvent(kind, tick, {
    scenarioStepId = null, assertionId = null,
    sourceNodeIds = [], sourceRelationIds = [], details = {}
  } = {}) {
    events.push({
      eventId: `evt-${String(events.length + 1).padStart(6, "0")}`,
      sequence: events.length + 1,
      tick,
      kind,
      scenarioStepId,
      assertionId,
      sourceNodeIds: sorted(sourceNodeIds),
      sourceRelationIds: sorted(sourceRelationIds),
      details: structuredClone(details)
    });
  }

  addEvent("scenario-started", 0, {
    sourceNodeIds: scenario.given.initialStateIds,
    details: { initialStateIds: sorted(scenario.given.initialStateIds), scenarioId: scenario.id }
  });
  for (const stateId of sorted(scenario.given.initialStateIds)) {
    addEvent("initial-state-active", 0, {
      sourceNodeIds: [stateId],
      details: { stateId, activationTick: 0 }
    });
  }

  for (const step of simulation.stepResults) {
    const incoming = model.relations.filter(relation =>
      relation.type === "causes" && relation.target === step.transitionId &&
      step.inputStateIds.includes(relation.source)
    );
    const outgoing = model.relations.filter(relation =>
      relation.type === "causes" && relation.source === step.transitionId
    );
    const potentialOutputIds = sorted(outgoing.map(relation => relation.target));
    const requestRelationIds = [...incoming.map(relation => relation.id), ...step.relationIds];
    addEvent("transition-requested", step.tick, {
      scenarioStepId: step.stepId,
      sourceNodeIds: [step.transitionId, ...step.inputStateIds, ...potentialOutputIds],
      sourceRelationIds: requestRelationIds,
      details: {
        transitionId: step.transitionId,
        inputStateIds: step.inputStateIds,
        activeInputStateIds: step.activeInputStateIds,
        requestSequence: step.sequence
      }
    });

    if (step.status === "activated") {
      const witness = step.causalWitness;
      addEvent("transition-activated", step.tick, {
        scenarioStepId: step.stepId,
        sourceNodeIds: [step.transitionId, ...(witness?.inputStateIds ?? step.witnessStateIds), ...step.outputStateIds],
        sourceRelationIds: step.relationIds,
        details: { transitionId: step.transitionId, causalWitness: witness, outputStateIds: step.outputStateIds }
      });
      for (const stateId of step.newlyActivatedStateIds ?? []) {
        const outputRelations = outgoing.filter(relation => relation.target === stateId);
        addEvent("state-activated", step.tick, {
          scenarioStepId: step.stepId,
          sourceNodeIds: [step.transitionId, stateId],
          sourceRelationIds: outputRelations.map(relation => relation.id),
          details: { stateId, activatedByTransitionId: step.transitionId, activationTick: step.tick }
        });
      }
    } else if (step.status === "blocked") {
      addEvent("transition-blocked", step.tick, {
        scenarioStepId: step.stepId,
        sourceNodeIds: [step.transitionId, ...step.inputStateIds],
        sourceRelationIds: step.relationIds,
        details: { transitionId: step.transitionId, diagnosticCodes: step.diagnosticCodes }
      });
    } else {
      addEvent("transition-indeterminate", step.tick, {
        scenarioStepId: step.stepId,
        sourceNodeIds: [step.transitionId, ...step.inputStateIds, ...potentialOutputIds],
        sourceRelationIds: step.relationIds,
        details: {
          transitionId: step.transitionId,
          diagnosticCodes: step.diagnosticCodes,
          possibleOutputStateIds: potentialOutputIds
        }
      });
    }

    for (const code of step.diagnosticCodes) {
      const sourceDiagnostic = simulation.diagnostics.find(item =>
        item.code === code && item.affectedIds.includes(step.transitionId)
      );
      addEvent("diagnostic-emitted", step.tick, {
        scenarioStepId: step.stepId,
        sourceNodeIds: sourceDiagnostic?.affectedIds.filter(id => nodesById.has(id)) ?? [step.transitionId],
        sourceRelationIds: sourceDiagnostic?.trace?.relationIds.filter(id => relationsById.has(id)) ?? [],
        details: {
          code,
          severity: sourceDiagnostic?.severity ?? "warning",
          explanation: sourceDiagnostic?.explanation ?? "",
          remediation: sourceDiagnostic?.remediation ?? ""
        }
      });
    }
  }

  for (const assertion of simulation.assertionResults) {
    const sourceNodeIds = assertion.targetId && nodesById.has(assertion.targetId) ? [assertion.targetId] : [];
    addEvent("assertion-evaluated", simulation.summary.finalLogicalTick, {
      assertionId: assertion.assertionId,
      sourceNodeIds,
      details: {
        kind: assertion.kind,
        targetId: assertion.targetId,
        withinTicks: assertion.withinTicks,
        observed: assertion.observed,
        passed: assertion.passed,
        status: assertion.status
      }
    });
  }
  addEvent("scenario-completed", simulation.summary.finalLogicalTick, {
    sourceNodeIds: sorted(simulation.finalActiveStateIds),
    details: {
      status: simulation.status,
      finalActiveStateIds: simulation.finalActiveStateIds,
      summary: simulation.summary
    }
  });

  const timelineMap = new Map();
  for (const event of events) {
    if (!timelineMap.has(event.tick)) timelineMap.set(event.tick, []);
    timelineMap.get(event.tick).push(event.eventId);
  }
  const timeline = [...timelineMap.entries()].sort((a, b) => a[0] - b[0])
    .map(([tick, eventIds]) => ({ tick, eventIds }));
  const trace = {
    schema: TRACE_SCHEMA,
    traceId: [
      encodeURIComponent(scenario.id), scenario.version, contentDigest(scenario),
      encodeURIComponent(model.id), model.version, contentDigest(model),
      simulation.simulationVersion ?? "simulation@0.1"
    ].join(":"),
    modelRef: { id: model.id, schema: model.schema, version: model.version, digest: contentDigest(model) },
    scenarioRef: { id: scenario.id, schema: scenario.schema, version: scenario.version, digest: contentDigest(scenario) },
    simulationVersion: simulation.simulationVersion ?? "neuro-weave/simulation@0.1",
    simulationStatus: simulation.status,
    events,
    timeline,
    summary: {
      eventCount: events.length,
      tickCount: timeline.length,
      startTick: 0,
      endTick: simulation.summary.finalLogicalTick,
      transitionRequestCount: simulation.summary.requestCount,
      activatedCount: simulation.summary.activatedCount,
      blockedCount: simulation.summary.blockedCount,
      indeterminateCount: simulation.summary.indeterminateCount ?? 0,
      assertionPassCount: simulation.assertionResults.filter(item => item.status === "passed").length,
      assertionFailCount: simulation.assertionResults.filter(item => item.status === "failed").length,
      assertionIndeterminateCount: simulation.assertionResults.filter(item => item.status === "indeterminate").length
    }
  };
  const validation = validateExecutionTrace(trace, model, scenario);
  if (!validation.valid) {
    throw new NeuroWeaveError("TRACE_GENERATION_INVALID", "Generated execution trace failed validation.", { issues: validation.issues });
  }
  return freeze(trace);
}

export function validateExecutionTrace(trace, model, scenario) {
  const issues = [];
  const fail = (code, explanation, affectedIds = []) => issues.push(issue(code, explanation, affectedIds));
  if (!isRecord(trace)) return { valid: false, issues: [issue("TRACE_SHAPE_INVALID", "Trace must be a plain object.")] };
  if (!onlyFields(trace, new Set(["schema", "traceId", "modelRef", "scenarioRef", "simulationVersion", "simulationStatus", "events", "timeline", "summary"]))) {
    fail("TRACE_FIELD_UNKNOWN", "Trace contains unsupported fields.");
  }
  if (trace.schema !== TRACE_SCHEMA) fail("TRACE_SCHEMA_UNSUPPORTED", "Unsupported execution trace schema.");
  if (typeof trace.traceId !== "string" || trace.traceId.trim() === "") fail("TRACE_ID_INVALID", "traceId must be a non-empty string.");
  if (!isRecord(trace.modelRef) || !isRecord(trace.scenarioRef)) {
    fail("TRACE_REFERENCE_INVALID", "Trace must include modelRef and scenarioRef objects.");
  } else {
    if (!onlyFields(trace.modelRef, new Set(["id", "schema", "version", "digest"])) ||
        typeof trace.modelRef.id !== "string" || trace.modelRef.schema !== "neuro-weave/model@0.1" ||
        !Number.isInteger(trace.modelRef.version) || trace.modelRef.version < 1 ||
        typeof trace.modelRef.digest !== "string" || !/^[a-f0-9]{64}$/.test(trace.modelRef.digest)) {
      fail("TRACE_MODEL_REFERENCE_INVALID", "modelRef must identify a valid model@0.1 revision.");
    }
    if (!onlyFields(trace.scenarioRef, new Set(["id", "schema", "version", "digest"])) ||
        typeof trace.scenarioRef.id !== "string" || trace.scenarioRef.schema !== "neuro-weave/scenario@0.1" ||
        !Number.isInteger(trace.scenarioRef.version) || trace.scenarioRef.version < 1 ||
        typeof trace.scenarioRef.digest !== "string" || !/^[a-f0-9]{64}$/.test(trace.scenarioRef.digest)) {
      fail("TRACE_SCENARIO_REFERENCE_INVALID", "scenarioRef must identify a valid scenario@0.1 revision.");
    }
  }
  if (typeof trace.simulationVersion !== "string" || trace.simulationVersion.trim() === "") fail("TRACE_SIMULATION_VERSION_INVALID", "simulationVersion must be a non-empty string.");
  if (!["passed", "failed", "indeterminate"].includes(trace.simulationStatus)) fail("TRACE_STATUS_INVALID", "simulationStatus must be passed, failed, or indeterminate.");
  if (!Array.isArray(trace.events) || !Array.isArray(trace.timeline) || !isRecord(trace.summary)) {
    fail("TRACE_COLLECTION_INVALID", "Trace events, timeline, and summary have invalid shapes.");
    return { valid: false, issues };
  }

  const eventIds = new Set();
  let previousTick = -1;
  for (let index = 0; index < trace.events.length; index += 1) {
    const event = trace.events[index];
    if (!isRecord(event)) { fail("TRACE_EVENT_INVALID", "Every trace event must be an object."); continue; }
    if (!onlyFields(event, new Set(["eventId", "sequence", "tick", "kind", "scenarioStepId", "assertionId", "sourceNodeIds", "sourceRelationIds", "details"]))) {
      fail("TRACE_EVENT_FIELD_UNKNOWN", "Trace event contains unsupported fields.", [event.eventId].filter(value => typeof value === "string"));
    }
    if (event.eventId !== `evt-${String(index + 1).padStart(6, "0")}` || event.sequence !== index + 1 || eventIds.has(event.eventId)) {
      fail("TRACE_EVENT_SEQUENCE_INVALID", "Event IDs and sequence numbers must be unique, contiguous, and ordered.", [event.eventId].filter(value => typeof value === "string"));
    }
    eventIds.add(event.eventId);
    if (!Number.isInteger(event.tick) || event.tick < 0 || event.tick < previousTick) fail("TRACE_TICK_ORDER_INVALID", "Event ticks must be non-negative and non-decreasing.", [event.eventId]);
    if (Number.isInteger(event.tick)) previousTick = event.tick;
    if (!EVENT_KINDS.has(event.kind)) fail("TRACE_EVENT_KIND_INVALID", "Unsupported trace event kind.", [event.eventId]);
    if (!Array.isArray(event.sourceNodeIds) || event.sourceNodeIds.some(id => typeof id !== "string" || id.trim() === "") ||
        new Set(event.sourceNodeIds).size !== event.sourceNodeIds.length) fail("TRACE_NODE_REFERENCES_INVALID", "sourceNodeIds must be a unique string array.", [event.eventId]);
    if (!Array.isArray(event.sourceRelationIds) || event.sourceRelationIds.some(id => typeof id !== "string" || id.trim() === "") ||
        new Set(event.sourceRelationIds).size !== event.sourceRelationIds.length) fail("TRACE_RELATION_REFERENCES_INVALID", "sourceRelationIds must be a unique string array.", [event.eventId]);
    if (!isRecord(event.details) || !isJsonValue(event.details)) fail("TRACE_EVENT_DETAILS_INVALID", "Event details must be a plain JSON object.", [event.eventId]);
    if (event.scenarioStepId !== null && (typeof event.scenarioStepId !== "string" || event.scenarioStepId.trim() === "")) fail("TRACE_EVENT_STEP_INVALID", "scenarioStepId must be null or a non-empty string.", [event.eventId]);
    if (event.assertionId !== null && (typeof event.assertionId !== "string" || event.assertionId.trim() === "")) fail("TRACE_EVENT_ASSERTION_INVALID", "assertionId must be null or a non-empty string.", [event.eventId]);
    if (model && Array.isArray(event.sourceNodeIds)) {
      for (const id of event.sourceNodeIds) if (!model.nodes.some(node => node.id === id)) fail("TRACE_NODE_REFERENCE_MISSING", "Trace references a node that is absent from the model.", [event.eventId, id]);
    }
    if (model && Array.isArray(event.sourceRelationIds)) {
      for (const id of event.sourceRelationIds) if (!model.relations.some(relation => relation.id === id)) fail("TRACE_RELATION_REFERENCE_MISSING", "Trace references a relation that is absent from the model.", [event.eventId, id]);
    }
    if (scenario && event.scenarioStepId !== null && !scenario.when.some(step => step.stepId === event.scenarioStepId)) fail("TRACE_SCENARIO_STEP_REFERENCE_INVALID", "Trace event references an unknown scenario step.", [event.eventId, event.scenarioStepId]);
    if (scenario && event.assertionId !== null && !scenario.then.some(assertion => assertion.assertionId === event.assertionId)) fail("TRACE_ASSERTION_REFERENCE_INVALID", "Trace event references an unknown scenario assertion.", [event.eventId, event.assertionId]);
  }

  const timelineEventIds = [];
  let previousTimelineTick = -1;
  for (const item of trace.timeline) {
    if (!isRecord(item) || !onlyFields(item, new Set(["tick", "eventIds"])) ||
        !Number.isInteger(item.tick) || item.tick < 0 || item.tick < previousTimelineTick || !Array.isArray(item.eventIds) ||
        item.eventIds.some(id => typeof id !== "string") || new Set(item.eventIds).size !== item.eventIds.length) {
      fail("TRACE_TIMELINE_INVALID", "Timeline entries require ordered ticks and event ID arrays.");
      continue;
    }
    previousTimelineTick = item.tick;
    for (const id of item.eventIds) timelineEventIds.push(id);
    for (const id of item.eventIds) {
      const event = trace.events.find(entry => entry.eventId === id);
      if (!event || event.tick !== item.tick) fail("TRACE_TIMELINE_EVENT_MISMATCH", "Timeline event IDs must match their event tick.", [id]);
    }
  }
  if (eventIds.size !== trace.events.length ||
      timelineEventIds.length !== trace.events.length ||
      new Set(timelineEventIds).size !== timelineEventIds.length ||
      timelineEventIds.some(id => !eventIds.has(id))) {
    fail("TRACE_TIMELINE_COVERAGE_INVALID", "Timeline must include every event exactly once, and event IDs must be unique.");
  }
  if (timelineEventIds.length === trace.events.length &&
      timelineEventIds.some((id, index) => id !== trace.events[index]?.eventId)) {
    fail("TRACE_TIMELINE_ORDER_INVALID", "Timeline must preserve the canonical event sequence.");
  }
  const summaryFields = new Set(["eventCount", "tickCount", "startTick", "endTick", "transitionRequestCount", "activatedCount", "blockedCount", "indeterminateCount", "assertionPassCount", "assertionFailCount", "assertionIndeterminateCount"]);
  if (!onlyFields(trace.summary, summaryFields) ||
      Object.values(trace.summary).some(value => !Number.isInteger(value) || value < 0) ||
      trace.summary.eventCount !== trace.events.length || trace.summary.tickCount !== trace.timeline.length ||
      trace.summary.startTick !== 0 || trace.summary.endTick < 0) {
    fail("TRACE_SUMMARY_INVALID", "Trace summary fields/counts do not match events and timeline.");
  }
  if (model && (trace.modelRef?.id !== model.id || trace.modelRef?.schema !== model.schema ||
      trace.modelRef?.version !== model.version || trace.modelRef?.digest !== contentDigest(model))) {
    fail("TRACE_MODEL_REFERENCE_MISMATCH", "Trace modelRef ID/version/content digest does not match the supplied model.");
  }
  if (scenario && (trace.scenarioRef?.id !== scenario.id || trace.scenarioRef?.schema !== scenario.schema ||
      trace.scenarioRef?.version !== scenario.version || trace.scenarioRef?.digest !== contentDigest(scenario))) {
    fail("TRACE_SCENARIO_REFERENCE_MISMATCH", "Trace scenarioRef ID/version/content digest does not match the supplied scenario.");
  }
  return { valid: issues.length === 0, issues };
}
