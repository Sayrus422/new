import { createDiagnostic } from "./diagnostics.js";
import { contentDigest } from "./fingerprint.js";

const IR_SCHEMA = "neuro-weave/ir@0.1";
const TOP_LEVEL_FIELDS = new Set(["schema", "irId", "irDigest", "sourceModelRef", "sourceScenarioRefs", "types", "symbols", "operations", "entrypoints", "sourceMap", "executionPolicy", "executionReadiness"]);
const OPCODES = new Set([
  "state.read", "transition.request", "transition.evaluate", "transition.activate",
  "state.activate", "constraint.check", "capability.require", "resource.charge",
  "assert.evaluate", "observation.record", "diagnostic.emit", "effect.propose",
  "relation.evaluate"
]);
const SOURCE_KINDS = new Set([
  "model-node", "model-relation", "scenario", "scenario-step", "assertion",
  "resource-profile", "resource-demand"
]);
const EVENT_KINDS = new Set([
  "scenario-started", "initial-state-active", "transition-requested",
  "transition-activated", "transition-blocked", "transition-indeterminate",
  "state-activated", "diagnostic-emitted", "assertion-evaluated", "scenario-completed"
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function issue(code, message, elementIds = [], severity = "error") {
  const ids = [...new Set(elementIds.filter(value => typeof value === "string" && value.length > 0))].sort();
  const diagnostic = createDiagnostic({
    code, severity, explanation: message, affectedIds: ids,
    trace: { nodeIds: ids, relationIds: [] },
    remediation: "Correct the IR contract and run verifyIR again. Do not execute an invalid or analysis-only module."
  });
  return { ...diagnostic, message, elementIds: ids };
}
function uniqueIndex(items, key, code, label, issues) {
  const index = new Map();
  if (!Array.isArray(items)) return index;
  for (const item of items) {
    const value = item?.[key];
    if (typeof value !== "string" || value.trim() === "") continue;
    if (index.has(value)) issues.push(issue(code, `Duplicate ${label}: ${value}.`, [value]));
    else index.set(value, item);
  }
  return index;
}
function hasCycle(operations, byId) {
  const indegree = new Map(operations.map(item => [item.operationId, 0]));
  const outgoing = new Map(operations.map(item => [item.operationId, []]));
  for (const operation of operations) {
    for (const dependency of operation.executionDependencies ?? []) {
      if (!byId.has(dependency)) continue;
      indegree.set(operation.operationId, indegree.get(operation.operationId) + 1);
      outgoing.get(dependency).push(operation.operationId);
    }
  }
  const queue = [...indegree].filter(([, degree]) => degree === 0).map(([id]) => id);
  let visited = 0;
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const id = queue[cursor];
    visited += 1;
    for (const next of outgoing.get(id)) {
      const degree = indegree.get(next) - 1;
      indegree.set(next, degree);
      if (degree === 0) queue.push(next);
    }
  }
  return visited !== operations.length;
}
function unresolvedBindings(operation) {
  return ["guards", "effects", "temporalPolicies"].some(field =>
    Array.isArray(operation[field]) && operation[field].some(binding => binding?.status === "unresolved"));
}

/**
 * Verify structural and cross-reference invariants for NeuroWeave IR 0.1.
 * This is a semantic verifier, not a complete JSON Schema Draft 2020-12 validator.
 */
export function verifyIR(ir) {
  const issues = [];
  if (!isRecord(ir)) {
    issues.push(issue("IR_SHAPE_INVALID", "IR must be a plain JSON object."));
    return report(issues, false);
  }
  for (const key of Object.keys(ir)) {
    if (!TOP_LEVEL_FIELDS.has(key)) issues.push(issue("IR_FIELD_UNKNOWN", `Unknown IR 0.1 top-level field: ${key}.`));
  }
  const required = [
    "schema", "irId", "irDigest", "sourceModelRef", "sourceScenarioRefs",
    "types", "symbols", "operations", "entrypoints", "sourceMap",
    "executionPolicy", "executionReadiness"
  ];
  for (const field of required) {
    if (!Object.hasOwn(ir, field)) issues.push(issue("IR_FIELD_MISSING", `IR is missing required field '${field}'.`));
  }
  if (ir.schema !== IR_SCHEMA) issues.push(issue("IR_SCHEMA_UNSUPPORTED", "Unsupported IR schema identifier."));
  if (!isRecord(ir.sourceModelRef) || typeof ir.sourceModelRef.id !== "string" ||
      ir.sourceModelRef.schema !== "neuro-weave/model@0.1" ||
      !Number.isInteger(ir.sourceModelRef.version) || ir.sourceModelRef.version < 1 ||
      !/^[a-f0-9]{64}$/.test(ir.sourceModelRef.digest ?? "")) {
    issues.push(issue("IR_SOURCE_MODEL_REF_INVALID", "sourceModelRef does not satisfy the model reference contract."));
  }
  if (!Array.isArray(ir.sourceScenarioRefs) || !Array.isArray(ir.types) ||
      !Array.isArray(ir.symbols) || !Array.isArray(ir.operations) ||
      !Array.isArray(ir.entrypoints) || !Array.isArray(ir.sourceMap)) {
    issues.push(issue("IR_COLLECTION_INVALID", "IR types, symbols, operations, entrypoints, sourceScenarioRefs and sourceMap must be arrays."));
    return report(issues, false);
  }
  if (!isRecord(ir.executionPolicy) || ir.executionPolicy.deterministic !== true ||
      ir.executionPolicy.logicalClock !== "integer-ticks" ||
      ir.executionPolicy.sameTickOrder !== "stable-source-sequence" ||
      !Number.isInteger(ir.executionPolicy.maxOperationCount) || ir.executionPolicy.maxOperationCount < 1) {
    issues.push(issue("IR_EXECUTION_POLICY_INVALID", "Execution policy is missing or violates the deterministic IR 0.1 contract."));
  }
  if (!["candidate", "analysis-only"].includes(ir.executionReadiness)) {
    issues.push(issue("IR_READINESS_INVALID", "executionReadiness must be candidate or analysis-only."));
  }
  if (!/^ir-[a-f0-9]{20}$/.test(ir.irId ?? "") || !/^[a-f0-9]{64}$/.test(ir.irDigest ?? "")) {
    issues.push(issue("IR_IDENTITY_INVALID", "IR identity or digest has an invalid format."));
  }
  else {
    const { irId, irDigest, ...payload } = ir;
    const computedDigest = contentDigest(payload);
    if (computedDigest !== irDigest || irId !== `ir-${computedDigest.slice(0, 20)}`) {
      issues.push(issue("IR_DIGEST_MISMATCH", "IR digest or content-addressed identity does not match the payload."));
    }
  }

  const types = uniqueIndex(ir.types, "typeId", "IR_TYPE_ID_DUPLICATE", "type ID", issues);
  const symbols = uniqueIndex(ir.symbols, "symbolId", "IR_SYMBOL_ID_DUPLICATE", "symbol ID", issues);
  const operations = uniqueIndex(ir.operations, "operationId", "IR_OPERATION_ID_DUPLICATE", "operation ID", issues);
  const entries = uniqueIndex(ir.entrypoints, "entrypointId", "IR_ENTRYPOINT_ID_DUPLICATE", "entrypoint ID", issues);
  const mappings = uniqueIndex(ir.sourceMap, "irElementId", "IR_SOURCE_MAP_DUPLICATE", "source-map element ID", issues);
  const scenarioIds = new Set();
  for (const scenario of ir.sourceScenarioRefs) {
    if (!isRecord(scenario) || typeof scenario.id !== "string" ||
        scenario.schema !== "neuro-weave/scenario@0.1" ||
        !Number.isInteger(scenario.version) || scenario.version < 1 ||
        !/^[a-f0-9]{64}$/.test(scenario.digest ?? "")) {
      issues.push(issue("IR_SCENARIO_REF_INVALID", "A source scenario reference is malformed.", [scenario?.id]));
    } else if (scenarioIds.has(scenario.id)) {
      issues.push(issue("IR_SCENARIO_REF_DUPLICATE", "Source scenario IDs must be unique.", [scenario.id]));
    } else scenarioIds.add(scenario.id);
  }

  for (const symbol of ir.symbols) {
    if (!isRecord(symbol) || !types.has(symbol.typeId)) {
      issues.push(issue("IR_SYMBOL_TYPE_MISSING", "A symbol references an undefined type.", [symbol?.symbolId, symbol?.typeId]));
      continue;
    }
    const expectedKind = symbol.typeId.replace("nw.", "").replace("-ref", "");
    if (symbol.kind !== expectedKind || typeof symbol.sourceNodeId !== "string" || !symbol.sourceNodeId.trim()) {
      issues.push(issue("IR_SYMBOL_CONTRACT_INVALID", "Symbol kind, source node or declared type is inconsistent.", [symbol.symbolId, symbol.sourceNodeId]));
    }
  }

  const relationIds = new Set();
  for (const operation of ir.operations) {
    if (!isRecord(operation) || !OPCODES.has(operation.opcode)) {
      issues.push(issue("IR_OPCODE_UNSUPPORTED", "Operation has an unsupported or missing opcode.", [operation?.operationId]));
      continue;
    }
    for (const field of ["inputs", "outputs", "executionDependencies", "causalInputs", "causalOutputs", "capabilityRequirements", "resourceRequirements", "evidenceObligations", "sourceRefs", "observability", "guards", "effects", "temporalPolicies"]) {
      if (!Array.isArray(operation[field])) issues.push(issue("IR_OPERATION_FIELD_INVALID", `Operation ${operation.operationId} field ${field} must be an array.`, [operation.operationId]));
    }
    if (operation.opcode === "relation.evaluate" && !["causes", "permits", "requires", "blocks", "transforms", "observes", "compensates", "depends-on"].includes(operation.relationType)) {
      issues.push(issue("IR_RELATION_TYPE_INVALID", "relation.evaluate requires a supported relationType.", [operation.operationId]));
    }
    if (!Number.isInteger(operation.sequence) || operation.sequence < 0 ||
        operation.sequence >= ir.operations.length) {
      issues.push(issue("IR_OPERATION_SEQUENCE_INVALID", "Operation sequence must be a unique zero-based index within the operation list.", [operation.operationId]));
    }
    for (const field of ["inputs", "outputs"]) {
      if (!Array.isArray(operation[field])) {
        issues.push(issue("IR_PORTS_INVALID", `Operation ${operation.operationId} ${field} must be an array.`, [operation.operationId]));
        continue;
      }
      const portIds = new Set();
      for (const port of operation[field]) {
        if (!isRecord(port) || !symbols.has(port.symbolId) || !types.has(port.typeId) ||
            symbols.get(port.symbolId)?.typeId !== port.typeId ||
            !["read", "write", "consume", "produce"].includes(port.mode) ||
            typeof port.portId !== "string" || !port.portId.trim() || portIds.has(port.portId)) {
          issues.push(issue("IR_PORT_REFERENCE_INVALID", "Port has an invalid identity, mode, symbol or type reference.", [operation.operationId, port?.symbolId, port?.typeId]));
        }
        if (typeof port?.portId === "string") portIds.add(port.portId);
      }
    }
    for (const dependency of operation.executionDependencies ?? []) {
      if (!operations.has(dependency)) issues.push(issue("IR_DEPENDENCY_MISSING", "Execution dependency references a missing operation.", [operation.operationId, dependency]));
      if (dependency === operation.operationId) issues.push(issue("IR_DEPENDENCY_SELF", "An operation cannot depend on itself.", [operation.operationId]));
    }
    for (const binding of [...(operation.causalInputs ?? []), ...(operation.causalOutputs ?? [])]) {
      if (!symbols.has(binding?.symbolId) || typeof binding?.relationId !== "string" || !binding.relationId.trim()) {
        issues.push(issue("IR_CAUSAL_BINDING_INVALID", "Causal binding references a missing symbol or relation identity.", [operation.operationId, binding?.symbolId, binding?.relationId]));
      }
      if (binding?.relationId) relationIds.add(binding.relationId);
    }
    for (const capabilityId of operation.capabilityRequirements ?? []) {
      const capability = [...symbols.values()].find(symbol => symbol.sourceNodeId === capabilityId && symbol.kind === "capability");
      if (!capability) issues.push(issue("IR_CAPABILITY_MISSING", "Required capability does not resolve to a capability symbol.", [operation.operationId, capabilityId]));
    }
    for (const binding of [...(operation.guards ?? []), ...(operation.effects ?? []), ...(operation.temporalPolicies ?? [])]) {
      if (!binding || typeof binding.relationId !== "string" || !binding.relationId.trim()) {
        issues.push(issue("IR_SEMANTIC_BINDING_INVALID", "Guard, effect or temporal binding has no relation identity.", [operation.operationId]));
      } else if (binding.status === "unresolved") {
        issues.push(issue("IR_SEMANTICS_UNRESOLVED", "Unresolved semantic binding prevents execution readiness.", [operation.operationId, binding.relationId], "warning"));
      } else if (!["absent", "resolved", "supported"].includes(binding.status)) {
        issues.push(issue("IR_SEMANTIC_BINDING_STATUS_INVALID", "Semantic binding status is not recognized.", [operation.operationId, binding.relationId]));
      }
      if (binding?.relationId) relationIds.add(binding.relationId);
    }
    for (const resource of operation.resourceRequirements ?? []) {
      if (resource?.amount === null || resource?.capacity === null ||
          resource?.provenance === "unknown" || resource?.capacityProvenance === "unknown") {
        issues.push(issue("IR_RESOURCE_BOUND_UNKNOWN", "Unknown resource amount or capacity prevents execution readiness.", [operation.operationId, resource?.resourceId], "warning"));
      }
      if (resource?.amount && resource?.amount.lower > resource?.amount.upper ||
          resource?.capacity && resource?.capacity.lower > resource?.capacity.upper) {
        issues.push(issue("IR_RESOURCE_INTERVAL_INVALID", "Resource interval lower bound exceeds its upper bound.", [operation.operationId, resource?.resourceId]));
      }
    }
  }
  const sequences = ir.operations.map(item => item?.sequence);
  if (new Set(sequences).size !== sequences.length) {
    issues.push(issue("IR_OPERATION_SEQUENCE_DUPLICATE", "Operation sequence values must be unique."));
  }
  if (ir.operations.length > (ir.executionPolicy?.maxOperationCount ?? 0)) {
    issues.push(issue("IR_OPERATION_LIMIT_EXCEEDED", "Operation count exceeds the declared execution limit."));
  }
  if (hasCycle(ir.operations, operations)) issues.push(issue("IR_EXECUTION_CYCLE", "Execution dependency graph contains a cycle."));

  for (const entry of ir.entrypoints) {
    if (!isRecord(entry) || !operations.has(entry.operationId)) {
      issues.push(issue("IR_ENTRYPOINT_OPERATION_MISSING", "Entrypoint references a missing operation.", [entry?.entrypointId, entry?.operationId]));
    }
    if (!["scenario-start", "transition-request", "assertion", "external-invocation"].includes(entry?.kind)) {
      issues.push(issue("IR_ENTRYPOINT_KIND_INVALID", "Entrypoint kind is not supported.", [entry?.entrypointId]));
    }
    if (entry?.sourceScenarioId && !scenarioIds.has(entry.sourceScenarioId)) {
      issues.push(issue("IR_ENTRYPOINT_SCENARIO_MISSING", "Entrypoint references an undeclared source scenario.", [entry.entrypointId, entry.sourceScenarioId]));
    }
  }

  const mapped = new Set(mappings.keys());
  for (const operation of ir.operations) {
    if (!mapped.has(operation?.operationId)) issues.push(issue("IR_SOURCE_MAP_MISSING", "Every operation must have a source-map entry.", [operation?.operationId]));
  }
  for (const [elementId, mapping] of mappings) {
    if (!operations.has(elementId) && !symbols.has(elementId)) {
      issues.push(issue("IR_SOURCE_MAP_TARGET_MISSING", "Source map targets an unknown IR element.", [elementId]));
    }
    if (!Array.isArray(mapping.sourceRefs) || mapping.sourceRefs.length === 0) {
      issues.push(issue("IR_SOURCE_MAP_EMPTY", "Source map entries must contain at least one source reference.", [elementId]));
      continue;
    }
    for (const source of mapping.sourceRefs) {
      if (!isRecord(source) || !SOURCE_KINDS.has(source.kind) || typeof source.id !== "string" || !source.id.trim()) {
        issues.push(issue("IR_SOURCE_REF_INVALID", "Source map contains a malformed source reference.", [elementId, source?.id]));
      } else if (source.kind === "model-node" && ![...symbols.values()].some(symbol => symbol.sourceNodeId === source.id)) {
        issues.push(issue("IR_SOURCE_NODE_MISSING", "Source map references a model node without a corresponding IR symbol.", [elementId, source.id]));
      } else if (source.kind === "model-relation" && relationIds.size > 0 && !relationIds.has(source.id)) {
        issues.push(issue("IR_SOURCE_RELATION_MISSING", "Source map references a relation absent from causal bindings.", [elementId, source.id]));
      } else if (source.kind === "scenario" && !scenarioIds.has(source.id)) {
        issues.push(issue("IR_SOURCE_SCENARIO_MISSING", "Source map references an undeclared scenario.", [elementId, source.id]));
      }
    }
  }
  for (const operation of ir.operations) {
    for (const event of operation?.observability ?? []) {
      if (!EVENT_KINDS.has(event?.eventKind)) issues.push(issue("IR_OBSERVABILITY_EVENT_INVALID", "Operation declares an unsupported observability event.", [operation.operationId]));
      for (const obligationId of event?.evidenceObligationIds ?? []) {
        if (!(operation.evidenceObligations ?? []).some(item => item.obligationId === obligationId)) {
          issues.push(issue("IR_EVIDENCE_OBLIGATION_MISSING", "Observability references a missing evidence obligation.", [operation.operationId, obligationId]));
        }
      }
    }
  }

  const unresolved = ir.executionReadiness === "analysis-only" ||
    ir.operations.some(operation => unresolvedBindings(operation) ||
      (operation.resourceRequirements ?? []).some(resource => resource.amount === null || resource.capacity === null ||
        resource.provenance === "unknown" || resource.capacityProvenance === "unknown"));
  if (ir.executionReadiness === "candidate" && unresolved) {
    issues.push(issue("IR_READINESS_UNSAFE", "IR is marked candidate despite unresolved semantics or unknown resource bounds."));
  }
  if (ir.executionReadiness === "analysis-only" && !issues.some(item => item.code === "IR_SEMANTICS_UNRESOLVED" || item.code === "IR_RESOURCE_BOUND_UNKNOWN")) {
    // Analysis-only may be intentionally conservative; it remains non-executable without requiring a specific blocker.
  }
  return report(issues, ir.executionReadiness === "candidate" && issues.length === 0);
}

function report(issues, executable) {
  const errors = issues.filter(item => item.severity === "error").length;
  const warnings = issues.filter(item => item.severity === "warning").length;
  return {
    valid: errors === 0,
    executable: errors === 0 && executable,
    status: errors > 0 ? "invalid" : executable ? "verified" : "analysis-only",
    issues,
    summary: { errors, warnings }
  };
}
