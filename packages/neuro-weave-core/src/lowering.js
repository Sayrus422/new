import { createDiagnostic } from "./diagnostics.js";
import { validateModel } from "./validator.js";
import { validateScenario } from "./scenario.js";
import { validateResourceProfile } from "./resources.js";
import { contentDigest } from "./fingerprint.js";

const NODE_TYPE_TO_IR = Object.freeze({
  intent: "nw.intent-ref",
  entity: "nw.entity-ref",
  state: "nw.state-ref",
  transition: "nw.transition-ref",
  constraint: "nw.constraint-ref",
  observation: "nw.observation-ref",
  capability: "nw.capability-ref"
});
const TYPE_DEFINITIONS = Object.freeze([
  { typeId: "nw.bool", kind: "primitive" },
  { typeId: "nw.decimal", kind: "primitive" },
  { typeId: "nw.int64", kind: "primitive" },
  { typeId: "nw.string", kind: "primitive" },
  { typeId: "nw.capability-ref", kind: "reference" },
  { typeId: "nw.constraint-ref", kind: "reference" },
  { typeId: "nw.entity-ref", kind: "reference" },
  { typeId: "nw.intent-ref", kind: "reference" },
  { typeId: "nw.observation-ref", kind: "reference" },
  { typeId: "nw.state-ref", kind: "reference" },
  { typeId: "nw.transition-ref", kind: "reference" }
]);
const TRACE_EVENTS = new Set([
  "scenario-started", "initial-state-active", "transition-requested",
  "transition-activated", "transition-blocked", "transition-indeterminate",
  "state-activated", "diagnostic-emitted", "assertion-evaluated", "scenario-completed"
]);

function sorted(values) { return [...new Set(values)].sort((a, b) => a.localeCompare(b)); }
function decimalString(value) {
  let text = String(value);
  if (!text.includes("e") && !text.includes("E")) {
    if (text.includes(".")) text = text.replace(/0+$/, "").replace(/\\.$/, "");
    return text;
  }
  const [mantissa, exponentText] = text.toLowerCase().split("e");
  const exponent = Number(exponentText);
  const negative = mantissa.startsWith("-");
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole, fraction = ""] = unsigned.split(".");
  const digits = whole + fraction;
  const point = whole.length + exponent;
  let result = point <= 0 ? `0.${"0".repeat(-point)}${digits}`
    : point >= digits.length ? `${digits}${"0".repeat(point - digits.length)}`
    : `${digits.slice(0, point)}.${digits.slice(point)}`;
  if (result.includes(".")) result = result.replace(/0+$/, "").replace(/\\.$/, "");
  result = result.replace(/^0+(?=\\d)/, "");
  return `${negative ? "-" : ""}${result}`;
}
function decimalRange(value) {
  return { lower: decimalString(value.lower), upper: decimalString(value.upper) };
}
function freeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value;
}
function diagnostic(code, severity, explanation, affectedIds = [], relationIds = [], remediation) {
  return createDiagnostic({
    code, severity, explanation, affectedIds,
    trace: { nodeIds: affectedIds, relationIds },
    remediation: remediation ?? "Correct the source model/scenario or resolve the unsupported semantic before lowering again."
  });
}
function failed(issues) {
  return { status: "failed", ir: null, diagnostics: issues };
}
function sourceRef(kind, id) { return { kind, id }; }
function normalizeRefs(refs) {
  const unique = new Map(refs.filter(item => item && typeof item.id === "string" && item.id.length > 0)
    .map(item => [`${item.kind}:${item.id}`, item]));
  return [...unique.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}
function operationId(modelDigest, kind, parts = {}) {
  return `op-${contentDigest({ modelDigest, kind, ...parts }).slice(0, 20)}`;
}
function entrypointId(opId, kind) {
  return `entry-${contentDigest({ opId, kind }).slice(0, 20)}`;
}
function evidenceObligationId(opId, assertionId) {
  return `evidence-${contentDigest({ opId, assertionId }).slice(0, 20)}`;
}
function unresolvedBinding(relation, field, reasonCode) {
  const value = relation[field];
  if (value === null) return { relationId: relation.id, status: "absent" };
  return {
    relationId: relation.id,
    status: "unresolved",
    sourceDigest: contentDigest(value),
    reasonCode
  };
}
function temporalBinding(relation) {
  if (relation.temporalPolicy === "once") {
    return { relationId: relation.id, status: "supported", kind: "once" };
  }
  return {
    relationId: relation.id,
    status: "unresolved",
    sourceDigest: contentDigest(relation.temporalPolicy),
    reasonCode: "IR_TEMPORAL_POLICY_UNSUPPORTED"
  };
}
function relationBindings(relations) {
  return {
    guards: relations.map(item => unresolvedBinding(item, "guard", "IR_GUARD_SEMANTICS_UNSUPPORTED")),
    effects: relations.map(item => unresolvedBinding(item, "effect", "IR_EFFECT_SEMANTICS_UNSUPPORTED")),
    temporalPolicies: relations.map(temporalBinding)
  };
}
function bindingDiagnostics(relations) {
  const issues = [];
  for (const relation of relations) {
    for (const [field, reasonCode, label] of [
      ["guard", "IR_GUARD_SEMANTICS_UNSUPPORTED", "guard"],
      ["effect", "IR_EFFECT_SEMANTICS_UNSUPPORTED", "effect"]
    ]) {
      if (relation[field] !== null) {
        issues.push(diagnostic(
          reasonCode, "warning",
          `Relation '${relation.id}' has a declared ${label} whose semantics are not executable in the current IR lowering profile.`,
          [relation.source, relation.target], [relation.id],
          "Resolve the declarative expression in a supported evaluator or keep this module analysis-only."
        ));
      }
    }
    if (relation.temporalPolicy !== "once") {
      issues.push(diagnostic(
        "IR_TEMPORAL_POLICY_UNSUPPORTED", "warning",
        `Relation '${relation.id}' uses unsupported temporal policy '${relation.temporalPolicy}'.`,
        [relation.source, relation.target], [relation.id],
        "Use the supported 'once' policy or add an explicit versioned temporal semantics contract."
      ));
    }
  }
  return issues;
}
function hasUnresolvedBindings(relations) {
  return relations.some(item => item.guard !== null || item.effect !== null || item.temporalPolicy !== "once");
}
function mapValidationIssues(issues, remediation) {
  return issues.map(item => diagnostic(
    item.code ?? "IR_SOURCE_INVALID",
    item.severity ?? "error",
    item.explanation ?? item.message ?? "Source validation failed.",
    item.affectedIds ?? item.elementIds ?? [],
    item.trace?.relationIds ?? [],
    remediation
  ));
}

export function lowerModelToIR(model, options = {}) {
  if (options === null || typeof options !== "object" || Array.isArray(options) ||
      Object.keys(options).some(key => !["scenarios", "resourceProfiles", "maxOperationCount"].includes(key))) {
    return failed([diagnostic("IR_LOWERING_OPTIONS_INVALID", "error", "Lowering options must contain only scenarios and maxOperationCount.")]);
  }
  const scenarios = options.scenarios ?? [];
  const resourceProfiles = options.resourceProfiles ?? [];
  const maxOperationCount = options.maxOperationCount ?? 10000;
  if (!Array.isArray(scenarios) || !Array.isArray(resourceProfiles) ||
      !Number.isInteger(maxOperationCount) || maxOperationCount < 1) {
    return failed([diagnostic("IR_LOWERING_OPTIONS_INVALID", "error", "scenarios and resourceProfiles must be arrays and maxOperationCount must be a positive integer.")]);
  }

  const modelValidation = validateModel(model);
  if (!modelValidation.valid) {
    return failed(mapValidationIssues(modelValidation.issues, "Correct the canonical model before lowering it to IR."));
  }

  const scenarioIds = new Set();
  const validScenarios = [];
  const scenarioIssues = [];
  for (const scenario of scenarios) {
    if (scenarioIds.has(scenario?.id)) {
      scenarioIssues.push(diagnostic("IR_SCENARIO_DUPLICATE", "error", "Scenario IDs must be unique within one lowering request.", [scenario.id]));
      continue;
    }
    const validation = validateScenario(scenario, model);
    if (!validation.valid) scenarioIssues.push(...mapValidationIssues(validation.issues, "Correct the scenario before lowering it to IR."));
    else {
      scenarioIds.add(scenario.id);
      validScenarios.push(scenario);
    }
  }
  if (scenarioIssues.length > 0) return failed(scenarioIssues);
  const scenariosById = new Map(validScenarios.map(scenario => [scenario.id, scenario]));
  const resourceProfilesByScenario = new Map();
  const resourceProfileIds = new Set();
  const resourceIdsByScenario = new Map();
  const resourceIssues = [];
  for (const profile of resourceProfiles) {
    const scenario = scenariosById.get(profile?.scenarioId);
    if (!scenario) {
      resourceIssues.push(diagnostic(
        "IR_RESOURCE_SCENARIO_MISSING", "error",
        "Every resource profile must reference a scenario included in the same lowering request.",
        [profile?.id, profile?.scenarioId].filter(value => typeof value === "string")
      ));
      continue;
    }
    const validation = validateResourceProfile(profile, model, scenario);
    if (!validation.valid) {
      resourceIssues.push(...mapValidationIssues(validation.issues, "Correct the resource profile and retry lowering."));
      continue;
    }
    if (resourceProfileIds.has(profile.id)) {
      resourceIssues.push(diagnostic("IR_RESOURCE_PROFILE_DUPLICATE", "error", "Resource profile IDs must be unique.", [profile.id]));
      continue;
    }
    resourceProfileIds.add(profile.id);
    const usedIds = resourceIdsByScenario.get(scenario.id) ?? new Set();
    for (const resource of profile.resources) {
      if (usedIds.has(resource.resourceId)) {
        resourceIssues.push(diagnostic("IR_RESOURCE_ID_DUPLICATE", "error",
          `Resource ID '${resource.resourceId}' is duplicated across profiles for scenario '${scenario.id}'.`,
          [profile.id, resource.resourceId, scenario.id]));
      }
      usedIds.add(resource.resourceId);
    }
    resourceIdsByScenario.set(scenario.id, usedIds);
    const list = resourceProfilesByScenario.get(scenario.id) ?? [];
    list.push(profile);
    resourceProfilesByScenario.set(scenario.id, list);
  }
  if (resourceIssues.length > 0) return failed(resourceIssues);

  const modelDigest = contentDigest(model);
  const nodesById = new Map(model.nodes.map(node => [node.id, node]));
  const relationsById = new Map(model.relations.map(relation => [relation.id, relation]));
  const symbolByNodeId = new Map();
  const symbols = model.nodes.map(node => {
    const symbolId = `sym-${contentDigest({ modelId: model.id, modelSchema: model.schema, nodeId: node.id }).slice(0, 20)}`;
    symbolByNodeId.set(node.id, symbolId);
    return { symbolId, kind: node.type, sourceNodeId: node.id, typeId: NODE_TYPE_TO_IR[node.type] };
  }).sort((a, b) => a.symbolId.localeCompare(b.symbolId));

  const operations = [];
  const operationById = new Map();
  const sourceMap = symbols.map(symbol => ({
    irElementId: symbol.symbolId,
    sourceRefs: [sourceRef("model-node", symbol.sourceNodeId)]
  }));
  const entrypoints = [];
  const diagnostics = bindingDiagnostics(model.relations);
  let hasUnknownResourceValues = false;
  function resourceRequirementsFor(transitionId, scenarioId, chargeOn) {
    if (!scenarioId) return [];
    const requirements = [];
    for (const profile of resourceProfilesByScenario.get(scenarioId) ?? []) {
      const profileDigest = contentDigest(profile);
      for (const resource of profile.resources) {
        if (resource.chargeOn !== chargeOn || !resource.coveredTransitionIds.includes(transitionId)) continue;
        const demand = resource.demands.find(item => item.transitionId === transitionId);
        const amount = demand
          ? demand.amount === null ? null : decimalRange(demand.amount)
          : { lower: "0", upper: "0" };
        const provenance = demand?.provenance ?? "assumed";
        if (resource.capacityProvenance === "unknown") {
          hasUnknownResourceValues = true;
          diagnostics.push(diagnostic("IR_RESOURCE_CAPACITY_UNKNOWN", "warning",
            `Resource '${resource.resourceId}' has unknown capacity.`, [transitionId, resource.resourceId]));
        }
        if (provenance === "unknown") {
          hasUnknownResourceValues = true;
          diagnostics.push(diagnostic("IR_RESOURCE_DEMAND_UNKNOWN", "warning",
            `Resource '${resource.resourceId}' has unknown demand for transition '${transitionId}'.`,
            [transitionId, resource.resourceId, demand.demandId]));
        }
        requirements.push({
          profileId: profile.id,
          profileDigest,
          demandId: demand?.demandId ?? null,
          resourceId: resource.resourceId,
          dimension: resource.dimension,
          unit: resource.unit,
          chargeOn: resource.chargeOn,
          amount,
          capacity: resource.capacity === null ? null : decimalRange(resource.capacity),
          capacityProvenance: resource.capacityProvenance,
          provenance
        });
      }
    }
    return requirements.sort((a, b) => a.resourceId.localeCompare(b.resourceId));
  }

  function addOperation(kind, parts, input) {
    const id = operationId(modelDigest, kind, parts);
    if (operationById.has(id)) return id;
    const refs = normalizeRefs(input.sourceRefs ?? []);
    const operation = {
      operationId: id,
      sequence: operations.length,
      opcode: input.opcode,
      ...(input.relationType ? { relationType: input.relationType } : {}),
      inputs: input.inputs ?? [],
      outputs: input.outputs ?? [],
      executionDependencies: sorted(input.executionDependencies ?? []),
      causalInputs: input.causalInputs ?? [],
      causalOutputs: input.causalOutputs ?? [],
      guards: input.guards ?? [],
      effects: input.effects ?? [],
      temporalPolicies: input.temporalPolicies ?? [],
      capabilityRequirements: sorted(input.capabilityRequirements ?? []),
      resourceRequirements: input.resourceRequirements ?? [],
      evidenceObligations: input.evidenceObligations ?? [],
      sourceRefs: refs,
      observability: input.observability ?? []
    };
    operations.push(operation);
    operationById.set(id, operation);
    if (refs.length > 0) sourceMap.push({ irElementId: id, sourceRefs: refs });
    return id;
  }
  function addEntrypoint(operationIdValue, kind, scenarioId, stepId) {
    const value = {
      entrypointId: entrypointId(operationIdValue, kind),
      operationId: operationIdValue,
      kind,
      ...(scenarioId ? { sourceScenarioId: scenarioId } : {}),
      ...(stepId ? { scenarioStepId: stepId } : {})
    };
    entrypoints.push(value);
  }
  function modelNodeRef(id) { return sourceRef("model-node", id); }
  function modelRelationRef(id) { return sourceRef("model-relation", id); }
  function scenarioRef(id) { return sourceRef("scenario", id); }
  function stepRef(id) { return sourceRef("scenario-step", id); }
  function assertionRef(id) { return sourceRef("assertion", id); }
  function symbolPort(portId, nodeId, mode) {
    const node = nodesById.get(nodeId);
    return { portId, symbolId: symbolByNodeId.get(nodeId), typeId: NODE_TYPE_TO_IR[node.type], mode };
  }
  function bindingsFor(relations) { return relationBindings(relations); }
  function causalInput(relation, role = "precondition") {
    return { symbolId: symbolByNodeId.get(relation.source), relationId: relation.id, role };
  }
  function causalOutput(relation, role = "output") {
    return { symbolId: symbolByNodeId.get(relation.target), relationId: relation.id, role };
  }

  const stateReadById = new Map();
  for (const node of model.nodes.filter(item => item.type === "state").sort((a, b) => a.id.localeCompare(b.id))) {
    const id = addOperation("state-read", { nodeId: node.id }, {
      opcode: "state.read",
      outputs: [symbolPort("state", node.id, "produce")],
      sourceRefs: [modelNodeRef(node.id)],
      observability: [{ eventKind: "state-activated", required: false, evidenceObligationIds: [] }]
    });
    stateReadById.set(node.id, id);
  }

  const capabilityRequireById = new Map();
  for (const node of model.nodes.filter(item => item.type === "capability").sort((a, b) => a.id.localeCompare(b.id))) {
    const id = addOperation("capability-require", { nodeId: node.id }, {
      opcode: "capability.require",
      outputs: [symbolPort("capability", node.id, "produce")],
      sourceRefs: [modelNodeRef(node.id)],
      observability: [{ eventKind: "diagnostic-emitted", required: true, evidenceObligationIds: [] }]
    });
    capabilityRequireById.set(node.id, id);
  }

  const relationOperationById = new Map();
  for (const relation of model.relations.slice().sort((a, b) => a.id.localeCompare(b.id))) {
    const source = nodesById.get(relation.source);
    const target = nodesById.get(relation.target);
    const deps = [
      stateReadById.get(source.id),
      stateReadById.get(target.id),
      capabilityRequireById.get(source.id),
      capabilityRequireById.get(target.id)
    ].filter(Boolean);
    const bindings = bindingsFor([relation]);
    const id = addOperation("relation-evaluate", { relationId: relation.id }, {
      opcode: "relation.evaluate",
      relationType: relation.type,
      inputs: [
        symbolPort("source", source.id, "read"),
        symbolPort("target", target.id, "read")
      ],
      executionDependencies: deps,
      causalInputs: [causalInput(relation)],
      causalOutputs: [causalOutput(relation)],
      ...bindings,
      capabilityRequirements: relation.type === "requires" && target.type === "capability" ? [target.id]
        : relation.type === "permits" && source.type === "capability" ? [source.id] : [],
      sourceRefs: [modelRelationRef(relation.id), modelNodeRef(source.id), modelNodeRef(target.id)],
      observability: [{ eventKind: "diagnostic-emitted", required: relation.type === "blocks", evidenceObligationIds: [] }]
    });
    relationOperationById.set(relation.id, id);
  }

  const constraintCheckById = new Map();
  for (const node of model.nodes.filter(item => item.type === "constraint").sort((a, b) => a.id.localeCompare(b.id))) {
    const related = model.relations.filter(item => item.source === node.id || item.target === node.id)
      .sort((a, b) => a.id.localeCompare(b.id));
    const id = addOperation("constraint-check", { nodeId: node.id }, {
      opcode: "constraint.check",
      executionDependencies: related.map(item => relationOperationById.get(item.id)).filter(Boolean),
      causalInputs: related.map(item => causalInput(item, "precondition")),
      sourceRefs: [modelNodeRef(node.id), ...related.map(item => modelRelationRef(item.id))],
      observability: [{ eventKind: "diagnostic-emitted", required: true, evidenceObligationIds: [] }]
    });
    constraintCheckById.set(node.id, id);
  }

  for (const node of model.nodes.filter(item => item.type === "observation").sort((a, b) => a.id.localeCompare(b.id))) {
    const related = model.relations.filter(item => item.source === node.id || item.target === node.id);
    addOperation("observation-record", { nodeId: node.id }, {
      opcode: "observation.record",
      inputs: related.map(item => symbolPort(`relation-${item.id}`, item.target === node.id ? item.source : item.target, "read")),
      executionDependencies: related.map(item => relationOperationById.get(item.id)).filter(Boolean),
      sourceRefs: [modelNodeRef(node.id), ...related.map(item => modelRelationRef(item.id))],
      observability: [{ eventKind: "diagnostic-emitted", required: false, evidenceObligationIds: [] }]
    });
  }

  const usedTransitionIds = new Set();
  const transitionOperationIds = new Map();
  const transitions = model.nodes.filter(item => item.type === "transition").sort((a, b) => a.id.localeCompare(b.id));
  const incomingFor = transitionId => model.relations.filter(item => item.target === transitionId);
  const outgoingFor = transitionId => model.relations.filter(item => item.source === transitionId);
  const capabilityIdsFor = transitionId => sorted(model.relations.flatMap(item => {
    if (item.source === transitionId && item.type === "requires" && nodesById.get(item.target)?.type === "capability") return [item.target];
    if (item.target === transitionId && item.type === "permits" && nodesById.get(item.source)?.type === "capability") return [item.source];
    return [];
  }));
  const makeTransitionChain = ({ transitionId, scenario, step, previousActivationId }) => {
    const transition = nodesById.get(transitionId);
    const incoming = incomingFor(transitionId).sort((a, b) => a.id.localeCompare(b.id));
    const outgoing = outgoingFor(transitionId).sort((a, b) => a.id.localeCompare(b.id));
    const causesIn = incoming.filter(item => item.type === "causes" && nodesById.get(item.source)?.type === "state");
    const causesOut = outgoing.filter(item => item.type === "causes" && nodesById.get(item.target)?.type === "state");
    const capabilities = capabilityIdsFor(transitionId);
    const relatedConstraints = sorted(incoming
      .filter(item => ["blocks", "permits"].includes(item.type) && nodesById.get(item.source)?.type === "constraint")
      .map(item => item.source));
    const scenarioId = scenario?.id ?? null;
    const stepId = step?.stepId ?? null;
    const sharedParts = { transitionId, scenarioId, stepId };
    const sourceRefs = [
      modelNodeRef(transitionId),
      ...incoming.map(item => modelRelationRef(item.id)),
      ...outgoing.map(item => modelRelationRef(item.id)),
      ...(scenario ? [scenarioRef(scenario.id)] : []),
      ...(step ? [stepRef(step.stepId)] : [])
    ];
    const requestId = addOperation("transition-request", sharedParts, {
      opcode: "transition.request",
      inputs: [symbolPort("transition", transitionId, "read")],
      executionDependencies: previousActivationId ? [previousActivationId] : [],
      sourceRefs: [
        ...sourceRefs,
        ...(scenarioId ? (resourceProfilesByScenario.get(scenarioId) ?? []).flatMap(profile =>
          profile.resources.filter(resource => resource.chargeOn === "requested" && resource.coveredTransitionIds.includes(transitionId))
            .flatMap(resource => [sourceRef("resource-profile", profile.id),
              ...(resource.demands.some(item => item.transitionId === transitionId)
                ? [sourceRef("resource-demand", resource.demands.find(item => item.transitionId === transitionId).demandId)] : [])]
        ) : [])
      ],
      resourceRequirements: resourceRequirementsFor(transitionId, scenarioId, "requested"),
      observability: [{ eventKind: "transition-requested", required: true, evidenceObligationIds: [] }]
    });
    const evaluateBindings = bindingsFor(causesIn);
    const evaluateId = addOperation("transition-evaluate", sharedParts, {
      opcode: "transition.evaluate",
      inputs: causesIn.map(item => symbolPort(`input-${item.id}`, item.source, "read")),
      outputs: [symbolPort("transition", transitionId, "produce")],
      executionDependencies: [
        requestId,
        ...incoming.map(item => relationOperationById.get(item.id)),
        ...relatedConstraints.map(id => constraintCheckById.get(id)),
        ...capabilities.map(id => capabilityRequireById.get(id))
      ].filter(Boolean),
      causalInputs: incoming.map(item => causalInput(item, item.type === "causes" ? "witness" : "precondition")),
      ...evaluateBindings,
      capabilityRequirements: capabilities,
      sourceRefs,
      observability: [
        { eventKind: "transition-blocked", required: true, evidenceObligationIds: [] },
        { eventKind: "transition-indeterminate", required: true, evidenceObligationIds: [] }
      ]
    });
    const activateBindings = bindingsFor(causesOut);
    const activateId = addOperation("transition-activate", sharedParts, {
      opcode: "transition.activate",
      inputs: [symbolPort("transition", transitionId, "consume")],
      outputs: causesOut.map(item => symbolPort(`output-${item.id}`, item.target, "produce")),
      executionDependencies: [evaluateId, ...outgoing.map(item => relationOperationById.get(item.id))].filter(Boolean),
      causalInputs: incoming.map(item => causalInput(item, item.type === "causes" ? "witness" : "precondition")),
      causalOutputs: causesOut.map(item => causalOutput(item)),
      ...activateBindings,
      capabilityRequirements: capabilities,
      resourceRequirements: resourceRequirementsFor(transitionId, scenarioId, "activated"),
      sourceRefs: [
        ...sourceRefs,
        ...(scenarioId ? (resourceProfilesByScenario.get(scenarioId) ?? []).flatMap(profile =>
          profile.resources.filter(resource => resource.chargeOn === "activated" && resource.coveredTransitionIds.includes(transitionId))
            .flatMap(resource => [sourceRef("resource-profile", profile.id),
              ...(resource.demands.some(item => item.transitionId === transitionId)
                ? [sourceRef("resource-demand", resource.demands.find(item => item.transitionId === transitionId).demandId)] : [])]
        ) : [])
      ],
      observability: [
        { eventKind: "transition-activated", required: true, evidenceObligationIds: [] },
        { eventKind: "state-activated", required: true, evidenceObligationIds: [] }
      ]
    });
    usedTransitionIds.add(transitionId);
    transitionOperationIds.set(`${scenarioId ?? "external"}:${stepId ?? transitionId}`, {
      requestId, evaluateId, activateId
    });
    return { requestId, evaluateId, activateId };
  };

  const scenarioRefs = [];
  for (const scenario of validScenarios.slice().sort((a, b) => a.id.localeCompare(b.id))) {
    scenarioRefs.push({ id: scenario.id, schema: scenario.schema, version: scenario.version, digest: contentDigest(scenario) });
    let previousActivationId = null;
    const activationIds = [];
    for (const step of scenario.when) {
      const chain = makeTransitionChain({
        transitionId: step.transitionId, scenario, step, previousActivationId
      });
      previousActivationId = chain.activateId;
      activationIds.push(chain.activateId);
      addEntrypoint(chain.requestId, "transition-request", scenario.id, step.stepId);
    }
    let previousAssertionId = null;
    for (const assertion of scenario.then) {
      const targetId = assertion.stateId ?? assertion.transitionId;
      const inputs = targetId ? [symbolPort("assertion-target", targetId, "read")] : [];
      const refs = [
        scenarioRef(scenario.id), assertionRef(assertion.assertionId),
        ...(targetId ? [modelNodeRef(targetId)] : [])
      ];
      const obligationId = evidenceObligationId(
        operationId(modelDigest, "assertion-evaluate", { scenarioId: scenario.id, assertionId: assertion.assertionId }),
        assertion.assertionId
      );
      const id = addOperation("assertion-evaluate", { scenarioId: scenario.id, assertionId: assertion.assertionId }, {
        opcode: "assert.evaluate",
        inputs,
        executionDependencies: [...activationIds, ...(previousAssertionId ? [previousAssertionId] : [])],
        evidenceObligations: [{
          obligationId, kind: "assertion", required: true, sourceAssertionId: assertion.assertionId
        }],
        sourceRefs: refs,
        observability: [{
          eventKind: "assertion-evaluated", required: true, evidenceObligationIds: [obligationId]
        }]
      });
      previousAssertionId = id;
      addEntrypoint(id, "assertion", scenario.id);
    }
  }

  for (const transition of transitions) {
    if (usedTransitionIds.has(transition.id)) continue;
    const chain = makeTransitionChain({ transitionId: transition.id, scenario: null, step: null, previousActivationId: null });
    addEntrypoint(chain.requestId, "external-invocation");
  }

  if (entrypoints.length === 0) {
    for (const operation of operations) {
      if (["relation.evaluate", "constraint.check", "observation.record"].includes(operation.opcode)) {
        addEntrypoint(operation.operationId, "external-invocation");
      }
    }
  }
  if (operations.length === 0 || entrypoints.length === 0) {
    return failed([diagnostic(
      "IR_LOWERING_NO_ENTRYPOINT",
      "error",
      "The validated model has no executable or analyzable entrypoint for IR 0.1.",
      [model.id],
      [],
      "Add a transition, constraint, relation or scenario assertion before lowering."
    )]);
  }
  if (operations.length > maxOperationCount) {
    return failed([diagnostic(
      "IR_OPERATION_LIMIT_EXCEEDED",
      "error",
      `Lowering produced ${operations.length} operations, exceeding maxOperationCount ${maxOperationCount}.`,
      [model.id],
      [],
      "Increase the explicit operation bound or reduce the model/scenario input."
    )]);
  }

  const unresolved = hasUnresolvedBindings(model.relations) || hasUnknownResourceValues;
  const sourceMapEntries = sourceMap.sort((a, b) => a.irElementId.localeCompare(b.irElementId));
  const payload = {
    schema: "neuro-weave/ir@0.1",
    sourceModelRef: { id: model.id, schema: model.schema, version: model.version, digest: modelDigest },
    sourceScenarioRefs: scenarioRefs.sort((a, b) => a.id.localeCompare(b.id)),
    executionReadiness: unresolved ? "analysis-only" : "candidate",
    types: [...TYPE_DEFINITIONS],
    symbols,
    operations,
    entrypoints: entrypoints.sort((a, b) => a.entrypointId.localeCompare(b.entrypointId)),
    sourceMap: sourceMapEntries,
    executionPolicy: {
      deterministic: true,
      logicalClock: "integer-ticks",
      sameTickOrder: "stable-source-sequence",
      maxOperationCount
    }
  };
  const irDigest = contentDigest(payload);
  const ir = freeze({
    ...payload,
    irId: `ir-${irDigest.slice(0, 20)}`,
    irDigest
  });
  return freeze({
    status: unresolved ? "analysis-only" : "lowered",
    ir,
    diagnostics
  });
}
