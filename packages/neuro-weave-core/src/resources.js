import { NeuroWeaveError } from "./errors.js";
import { createDiagnostic } from "./diagnostics.js";
import { validateModel } from "./validator.js";
import { validateScenario } from "./scenario.js";
import { validateExecutionTrace } from "./trace.js";

const PROFILE_SCHEMA = "neuro-weave/resource-profile@0.1";
const DIMENSIONS = new Set(["cpu", "memory", "network", "time", "cost", "energy", "storage", "custom"]);
const PROVENANCE = new Set(["measured", "estimated", "assumed", "unknown"]);
const CHARGE_ON = new Set(["requested", "activated"]);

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
function issue(code, explanation, affectedIds = [], severity = "error") {
  return createDiagnostic({
    code, severity, explanation, affectedIds,
    remediation: "Correct the resource profile or add explicit resource measurements/estimates and transition coverage."
  });
}
function validRange(value) {
  return isRecord(value) && Number.isFinite(value.lower) && Number.isFinite(value.upper) &&
    value.lower >= 0 && value.upper >= value.lower &&
    Object.keys(value).every(key => key === "lower" || key === "upper");
}
function onlyFields(value, allowed) { return Object.keys(value).every(key => allowed.has(key)); }

export function validateResourceProfile(profile, model, scenario) {
  const issues = [];
  const fail = (code, message, ids = [], severity = "error") => issues.push(issue(code, message, ids, severity));
  if (!isRecord(profile)) return { valid: false, issues: [issue("RESOURCE_PROFILE_SHAPE_INVALID", "Resource profile must be a plain object.")] };
  if (!onlyFields(profile, new Set(["schema", "id", "modelId", "modelSchema", "modelVersion", "scenarioId", "scenarioVersion", "resources"]))) {
    fail("RESOURCE_PROFILE_FIELD_UNKNOWN", "Resource profile contains unsupported fields.");
  }
  if (profile.schema !== PROFILE_SCHEMA) fail("RESOURCE_PROFILE_SCHEMA_UNSUPPORTED", "Unsupported resource profile schema.");
  for (const field of ["id", "modelId", "modelSchema", "scenarioId"]) {
    if (!nonEmpty(profile[field])) fail("RESOURCE_PROFILE_FIELD_INVALID", `Resource profile ${field} must be a non-empty string.`);
  }
  if (profile.modelSchema !== "neuro-weave/model@0.1") fail("RESOURCE_PROFILE_MODEL_SCHEMA_UNSUPPORTED", "Resource profile must target neuro-weave/model@0.1.");
  if (!Number.isInteger(profile.modelVersion) || profile.modelVersion < 1 ||
      !Number.isInteger(profile.scenarioVersion) || profile.scenarioVersion < 1) {
    fail("RESOURCE_PROFILE_VERSION_INVALID", "Resource profile modelVersion and scenarioVersion must be positive integers.");
  }
  if (!Array.isArray(profile.resources)) {
    fail("RESOURCE_PROFILE_RESOURCES_INVALID", "resources must be an array.");
    return { valid: false, issues };
  }
  const resourceIds = new Set();
  for (const resource of profile.resources) {
    if (!isRecord(resource)) { fail("RESOURCE_ENTRY_INVALID", "Every resource entry must be an object."); continue; }
    if (!onlyFields(resource, new Set(["resourceId", "dimension", "unit", "chargeOn", "capacity", "capacityProvenance", "coveredTransitionIds", "demands"]))) {
      fail("RESOURCE_ENTRY_FIELD_UNKNOWN", "Resource entry contains unsupported fields.", [resource.resourceId].filter(nonEmpty));
    }
    if (!nonEmpty(resource.resourceId) || resourceIds.has(resource.resourceId)) {
      fail("RESOURCE_ID_INVALID", "Resource IDs must be unique non-empty strings.", [resource.resourceId].filter(nonEmpty));
    }
    resourceIds.add(resource.resourceId);
    if (!DIMENSIONS.has(resource.dimension)) fail("RESOURCE_DIMENSION_INVALID", "Resource dimension is unsupported.", [resource.resourceId].filter(nonEmpty));
    if (!nonEmpty(resource.unit)) fail("RESOURCE_UNIT_INVALID", "Resource unit must be a non-empty string.", [resource.resourceId].filter(nonEmpty));
    if (!CHARGE_ON.has(resource.chargeOn)) fail("RESOURCE_CHARGE_POLICY_INVALID", "chargeOn must be requested or activated.", [resource.resourceId].filter(nonEmpty));
    if (!PROVENANCE.has(resource.capacityProvenance)) fail("RESOURCE_CAPACITY_PROVENANCE_INVALID", "capacityProvenance must be measured, estimated, assumed, or unknown.", [resource.resourceId].filter(nonEmpty));
    if (resource.capacityProvenance === "unknown") {
      if (resource.capacity !== null) fail("RESOURCE_UNKNOWN_CAPACITY_INVALID", "Unknown capacity must be represented as null, not a guessed number.", [resource.resourceId]);
    } else if (!validRange(resource.capacity)) {
      fail("RESOURCE_CAPACITY_RANGE_INVALID", "Known capacity requires a finite non-negative lower/upper interval.", [resource.resourceId]);
    }
    if (!Array.isArray(resource.coveredTransitionIds) ||
        resource.coveredTransitionIds.some(id => !nonEmpty(id)) ||
        new Set(resource.coveredTransitionIds).size !== resource.coveredTransitionIds.length) {
      fail("RESOURCE_TRANSITION_COVERAGE_INVALID", "coveredTransitionIds must contain unique non-empty transition IDs.", [resource.resourceId].filter(nonEmpty));
    }
    if (!Array.isArray(resource.demands)) {
      fail("RESOURCE_DEMANDS_INVALID", "demands must be an array.", [resource.resourceId].filter(nonEmpty));
      continue;
    }
    const demandIds = new Set();
    const demandTransitions = new Set();
    for (const demand of resource.demands) {
      if (!isRecord(demand) || !onlyFields(demand, new Set(["demandId", "transitionId", "amount", "provenance", "sourceRef"]))) {
        fail("RESOURCE_DEMAND_INVALID", "Every demand must be a supported object.", [resource.resourceId].filter(nonEmpty));
        continue;
      }
      if (!nonEmpty(demand.demandId) || demandIds.has(demand.demandId) ||
          !nonEmpty(demand.transitionId) || demandTransitions.has(demand.transitionId)) {
        fail("RESOURCE_DEMAND_ID_INVALID", "Demand IDs and per-resource transition demand declarations must be unique.", [resource.resourceId, demand.demandId, demand.transitionId].filter(nonEmpty));
      }
      demandIds.add(demand.demandId);
      demandTransitions.add(demand.transitionId);
      if (!PROVENANCE.has(demand.provenance)) fail("RESOURCE_DEMAND_PROVENANCE_INVALID", "Demand provenance must be measured, estimated, assumed, or unknown.", [resource.resourceId, demand.demandId].filter(nonEmpty));
      if (demand.provenance === "unknown") {
        if (demand.amount !== null) fail("RESOURCE_UNKNOWN_DEMAND_INVALID", "Unknown demand must be represented as null, not a guessed number.", [resource.resourceId, demand.demandId]);
      } else if (!validRange(demand.amount)) {
        fail("RESOURCE_DEMAND_RANGE_INVALID", "Known demand requires a finite non-negative lower/upper interval.", [resource.resourceId, demand.demandId].filter(nonEmpty));
      }
      if (demand.sourceRef !== undefined && !nonEmpty(demand.sourceRef)) fail("RESOURCE_SOURCE_REF_INVALID", "sourceRef must be a non-empty string when supplied.", [resource.resourceId, demand.demandId].filter(nonEmpty));
      if (Array.isArray(resource.coveredTransitionIds) && !resource.coveredTransitionIds.includes(demand.transitionId)) {
        fail("RESOURCE_DEMAND_OUTSIDE_COVERAGE", "Every declared demand transition must appear in coveredTransitionIds.", [resource.resourceId, demand.transitionId].filter(nonEmpty));
      }
    }
  }

  if (model) {
    const validation = validateModel(model);
    if (!validation.valid) fail("RESOURCE_MODEL_INVALID", "Resource profile target model is invalid.");
    else if (profile.modelId !== model.id || profile.modelSchema !== model.schema || profile.modelVersion !== model.version) {
      fail("RESOURCE_MODEL_MISMATCH", "Resource profile model reference does not match the supplied model.");
    } else {
      const nodes = new Map(model.nodes.map(node => [node.id, node]));
      for (const resource of profile.resources) {
        for (const transitionId of resource.coveredTransitionIds ?? []) {
          if (nodes.get(transitionId)?.type !== "transition") fail("RESOURCE_TRANSITION_NOT_FOUND", "coveredTransitionIds must reference transition nodes.", [resource.resourceId, transitionId]);
        }
        for (const demand of resource.demands ?? []) {
          if (nodes.get(demand.transitionId)?.type !== "transition") fail("RESOURCE_TRANSITION_NOT_FOUND", "Resource demand must reference a transition node.", [resource.resourceId, demand.transitionId]);
        }
      }
    }
  }
  if (scenario && (profile.scenarioId !== scenario.id || profile.scenarioVersion !== scenario.version)) {
    fail("RESOURCE_SCENARIO_MISMATCH", "Resource profile scenario reference does not match the supplied scenario.");
  }
  return { valid: issues.length === 0, issues };
}

export function createResourceProfile(input) {
  if (!isRecord(input)) throw new NeuroWeaveError("RESOURCE_PROFILE_INPUT_INVALID", "createResourceProfile expects a plain object.");
  const profile = structuredClone({ ...input, schema: input.schema ?? PROFILE_SCHEMA });
  const validation = validateResourceProfile(profile);
  if (!validation.valid) {
    throw new NeuroWeaveError("RESOURCE_PROFILE_INVALID", "Resource profile does not satisfy resource-profile 0.1.", { issues: validation.issues });
  }
  return freeze(profile);
}

export function analyzeResourceBudget(model, scenario, simulation, profile) {
  const validation = validateResourceProfile(profile, model, scenario);
  if (!validation.valid) {
    return {
      status: "invalid",
      schema: "neuro-weave/resource-analysis@0.1",
      resources: [],
      diagnostics: validation.issues,
      summary: { resourceCount: 0, within: 0, exceeded: 0, indeterminate: 0, unproven: 0, notApplicable: 0 }
    };
  }
  if (!isRecord(simulation) || simulation.modelId !== model.id ||
      simulation.modelVersion !== model.version || simulation.scenarioId !== scenario.id ||
      simulation.scenarioVersion !== scenario.version ||
      !validateExecutionTrace(simulation.trace, model, scenario).valid) {
    return {
      status: "invalid",
      schema: "neuro-weave/resource-analysis@0.1",
      resources: [],
      diagnostics: [issue("RESOURCE_SIMULATION_INVALID", "Resource analysis requires a simulation result and trace for the exact model/scenario versions.")],
      summary: { resourceCount: 0, within: 0, exceeded: 0, indeterminate: 0, unproven: 0, notApplicable: 0 }
    };
  }

  const diagnostics = [];
  const resources = profile.resources.map(resource => {
    const eventKind = resource.chargeOn === "requested" ? "transition-requested" : "transition-activated";
    const relevantEvents = simulation.trace.events.filter(event => event.kind === eventKind);
    const uncoveredTransitionIds = sorted(relevantEvents
      .map(event => event.details.transitionId)
      .filter(id => !resource.coveredTransitionIds.includes(id)));
    const applicableEvents = relevantEvents.filter(event => resource.coveredTransitionIds.includes(event.details.transitionId));
    let lower = 0;
    let upper = 0;
    let unknownDemand = false;
    const demandProvenance = new Set();
    const evidenceEventIds = [];
    for (const event of applicableEvents) {
      evidenceEventIds.push(event.eventId);
      const demand = resource.demands.find(item => item.transitionId === event.details.transitionId);
      if (!demand) continue;
      demandProvenance.add(demand.provenance);
      if (demand.provenance === "unknown") {
        unknownDemand = true;
        upper = null;
        continue;
      }
      lower += demand.amount.lower;
      if (upper !== null) upper += demand.amount.upper;
    }
    let status;
    let comparison = "not-comparable";
    if (applicableEvents.length === 0 && uncoveredTransitionIds.length === 0) {
      status = "not-applicable";
    } else if (resource.capacityProvenance === "unknown" || unknownDemand) {
      status = uncoveredTransitionIds.length > 0 ? "unproven" : "indeterminate";
    } else if (resource.capacity && lower > resource.capacity.upper) {
      status = "exceeded";
      comparison = "certain-overrun";
    } else if (uncoveredTransitionIds.length > 0) {
      status = "unproven";
    } else if (resource.capacity && upper !== null && upper <= resource.capacity.lower) {
      status = "within";
      comparison = "certain-within";
    } else {
      status = "indeterminate";
      comparison = "interval-overlap";
    }
    if (uncoveredTransitionIds.length > 0) {
      diagnostics.push(issue(
        "RESOURCE_PROFILE_INCOMPLETE",
        `Resource ${resource.resourceId} has no declared coverage for executed transition(s): ${uncoveredTransitionIds.join(", ")}.`,
        [resource.resourceId, ...uncoveredTransitionIds], "warning"
      ));
    }
    if (status === "exceeded") {
      diagnostics.push(issue(
        "RESOURCE_BUDGET_EXCEEDED",
        `Resource ${resource.resourceId} demand lower bound ${lower} ${resource.unit} exceeds capacity upper bound ${resource.capacity.upper} ${resource.unit}.`,
        [resource.resourceId], "error"
      ));
    } else if (status === "indeterminate") {
      diagnostics.push(issue(
        "RESOURCE_BUDGET_INDETERMINATE",
        `Resource ${resource.resourceId} cannot be classified with the supplied intervals/provenance.`,
        [resource.resourceId], "warning"
      ));
    }
    return {
      resourceId: resource.resourceId,
      dimension: resource.dimension,
      unit: resource.unit,
      chargeOn: resource.chargeOn,
      status,
      comparison,
      demand: { lower, upper },
      capacity: resource.capacity === null ? null : structuredClone(resource.capacity),
      capacityProvenance: resource.capacityProvenance,
      demandProvenance: sorted(demandProvenance),
      coveredTransitionIds: sorted(resource.coveredTransitionIds),
      uncoveredTransitionIds,
      eventCount: applicableEvents.length,
      evidenceEventIds: sorted(evidenceEventIds)
    };
  });
  const counts = {
    resourceCount: resources.length,
    within: resources.filter(item => item.status === "within").length,
    exceeded: resources.filter(item => item.status === "exceeded").length,
    indeterminate: resources.filter(item => item.status === "indeterminate").length,
    unproven: resources.filter(item => item.status === "unproven").length,
    notApplicable: resources.filter(item => item.status === "not-applicable").length
  };
  const status = counts.exceeded > 0 ? "exceeded"
    : counts.indeterminate > 0 ? "indeterminate"
    : counts.unproven > 0 ? "unproven"
    : counts.within > 0 ? "within"
    : "not-applicable";
  return freeze({
    schema: "neuro-weave/resource-analysis@0.1",
    status,
    modelRef: { id: model.id, schema: model.schema, version: model.version },
    scenarioRef: { id: scenario.id, schema: scenario.schema, version: scenario.version },
    traceId: simulation.trace.traceId,
    resources,
    diagnostics,
    summary: counts
  });
}
