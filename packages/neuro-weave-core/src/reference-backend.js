import { contentDigest } from "./fingerprint.js";
import { verifyIR } from "./ir-verifier.js";

const BACKEND_ID = "neuro-weave/reference-backend@0.1";
const SUPPORTED_OPCODES = new Set([
  "state.read",
  "capability.require",
  "relation.evaluate",
  "observation.record"
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function sorted(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}
function diagnostic(code, message, elementIds = []) {
  const ids = sorted(elementIds.filter(item => typeof item === "string" && item.length > 0));
  return {
    code,
    severity: "error",
    explanation: message,
    message,
    affectedIds: ids,
    elementIds: ids,
    trace: { nodeIds: ids, relationIds: [] },
    remediation: "Correct the IR, select a supported entrypoint, or explicitly grant the required capability before retrying."
  };
}
function failed(code, message, elementIds = []) {
  const item = diagnostic(code, message, elementIds);
  return {
    status: "rejected",
    backendId: BACKEND_ID,
    executionId: null,
    executedOperations: [],
    values: {},
    events: [],
    diagnostics: [item],
    summary: { operationCount: 0, eventCount: 0, finalLogicalTick: 0 }
  };
}
function topologicalOrder(ir, selectedEntrypoints) {
  const byId = new Map(ir.operations.map(operation => [operation.operationId, operation]));
  const required = new Set();
  const visit = [...selectedEntrypoints.map(item => item.operationId)];
  while (visit.length > 0) {
    const id = visit.pop();
    if (required.has(id)) continue;
    required.add(id);
    const operation = byId.get(id);
    for (const dependency of operation.executionDependencies) visit.push(dependency);
  }

  const indegree = new Map([...required].map(id => [id, 0]));
  const outgoing = new Map([...required].map(id => [id, []]));
  for (const id of required) {
    const operation = byId.get(id);
    for (const dependency of operation.executionDependencies) {
      if (!required.has(dependency)) continue;
      indegree.set(id, indegree.get(id) + 1);
      outgoing.get(dependency).push(id);
    }
  }
  const compare = (left, right) =>
    byId.get(left).sequence - byId.get(right).sequence || left.localeCompare(right);
  const ready = [...required].filter(id => indegree.get(id) === 0).sort(compare);
  const ordered = [];
  while (ready.length > 0) {
    const id = ready.shift();
    ordered.push(byId.get(id));
    for (const next of outgoing.get(id).sort(compare)) {
      const degree = indegree.get(next) - 1;
      indegree.set(next, degree);
      if (degree === 0) {
        ready.push(next);
        ready.sort(compare);
      }
    }
  }
  return ordered.length === required.size ? ordered : null;
}
function sourceRefsFor(ir, operationId) {
  return ir.sourceMap.find(item => item.irElementId === operationId)?.sourceRefs ?? [];
}
function executeOperation(operation, ir, grantedCapabilities, values) {
  const output = {
    operationId: operation.operationId,
    opcode: operation.opcode,
    sequence: operation.sequence,
    status: "completed",
    result: null,
    sourceRefs: sourceRefsFor(ir, operation.operationId)
  };
  if (operation.opcode === "state.read") {
    output.result = {
      kind: "state-reference",
      symbols: operation.outputs.map(port => ({
        symbolId: port.symbolId,
        sourceNodeId: ir.symbols.find(symbol => symbol.symbolId === port.symbolId).sourceNodeId
      }))
    };
  } else if (operation.opcode === "capability.require") {
    const required = operation.outputs.map(port => ir.symbols.find(symbol => symbol.symbolId === port.symbolId).sourceNodeId);
    const missing = required.filter(id => !grantedCapabilities.has(id));
    if (missing.length > 0) return { blocked: true, missing };
    output.result = { kind: "capability-check", granted: sorted(required) };
  } else if (operation.opcode === "relation.evaluate") {
    const missing = operation.capabilityRequirements.filter(id => !grantedCapabilities.has(id));
    if (missing.length > 0) return { blocked: true, missing };
    output.result = {
      kind: "relation-fact",
      relationType: operation.relationType,
      relationIds: sorted(operation.causalInputs.concat(operation.causalOutputs).map(item => item.relationId)),
      inputSymbolIds: sorted(operation.inputs.map(port => port.symbolId)),
      outputSymbolIds: sorted(operation.outputs.map(port => port.symbolId))
    };
  } else if (operation.opcode === "observation.record") {
    output.result = {
      kind: "observation-record",
      inputSymbolIds: sorted(operation.inputs.map(port => port.symbolId)),
      dependencyOperationIds: sorted(operation.executionDependencies)
    };
  }
  values[operation.operationId] = output.result;
  return output;
}

/**
 * Execute the deliberately restricted, side-effect-free IR 0.1 reference profile.
 * This backend does not interpret guards/effects, transition semantics, or external IO.
 */
export function getReferenceBackendCapabilities() {
  return Object.freeze({
    backendId: BACKEND_ID,
    irSchema: "neuro-weave/ir@0.1",
    supportedOpcodes: Object.freeze([...SUPPORTED_OPCODES].sort()),
    deterministic: true,
    externalSideEffects: false,
    executionModel: "dependency-closed-topological-order"
  });
}

export function executeIR(ir, options = {}) {
  const verification = verifyIR(ir);
  if (!verification.valid) {
    return failed("BACKEND_IR_INVALID", "IR verification failed; execution was not started.",
      verification.issues.flatMap(item => item.elementIds ?? []));
  }
  if (!verification.executable) {
    return failed("BACKEND_IR_NOT_EXECUTABLE", "Analysis-only or otherwise non-executable IR cannot be executed.", [ir.irId]);
  }
  if (!isRecord(options) || Object.keys(options).some(key =>
    !["entrypointIds", "grantedCapabilities", "maxOperationCount"].includes(key))) {
    return failed("BACKEND_OPTIONS_INVALID", "Backend options contain unsupported fields.");
  }
  const granted = options.grantedCapabilities ?? [];
  const selectedIds = options.entrypointIds ?? ir.entrypoints.map(item => item.entrypointId);
  const limit = options.maxOperationCount ?? ir.executionPolicy.maxOperationCount;
  if (!Array.isArray(granted) || granted.some(item => typeof item !== "string" || item.trim() === "") ||
      new Set(granted).size !== granted.length) {
    return failed("BACKEND_CAPABILITIES_INVALID", "grantedCapabilities must be a unique array of non-empty capability node IDs.");
  }
  if (!Array.isArray(selectedIds) || selectedIds.length === 0 ||
      selectedIds.some(item => typeof item !== "string" || item.trim() === "") ||
      new Set(selectedIds).size !== selectedIds.length) {
    return failed("BACKEND_ENTRYPOINTS_INVALID", "entrypointIds must be a non-empty unique array of entrypoint IDs.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > ir.executionPolicy.maxOperationCount) {
    return failed("BACKEND_OPERATION_LIMIT_INVALID", "maxOperationCount must be a positive integer no greater than the IR execution policy limit.");
  }

  const entrypointsById = new Map(ir.entrypoints.map(item => [item.entrypointId, item]));
  const selectedEntrypoints = selectedIds.map(id => entrypointsById.get(id));
  if (selectedEntrypoints.some(item => !item)) {
    return failed("BACKEND_ENTRYPOINT_MISSING", "One or more selected entrypoints do not exist in the verified IR.", selectedIds);
  }
  const unsupported = ir.operations.filter(item => !SUPPORTED_OPCODES.has(item.opcode));
  if (unsupported.length > 0) {
    return failed("BACKEND_OPCODE_UNSUPPORTED", "The reference backend does not implement every opcode in this IR; no operation was executed.",
      unsupported.map(item => item.operationId));
  }

  const ordered = topologicalOrder(ir, selectedEntrypoints);
  if (!ordered) return failed("BACKEND_DEPENDENCY_CYCLE", "Selected execution dependency closure is not acyclic.");
  if (ordered.length > limit) {
    return failed("BACKEND_OPERATION_LIMIT_EXCEEDED", "Selected execution closure exceeds the configured operation limit.",
      ordered.map(item => item.operationId));
  }

  const grants = new Set(granted);
  const values = {};
  const executedOperations = [];
  const events = [];
  for (const operation of ordered) {
    const result = executeOperation(operation, ir, grants, values);
    if (result.blocked) {
      const item = diagnostic("BACKEND_CAPABILITY_DENIED",
        "Execution stopped because a required capability was not explicitly granted.",
        [operation.operationId, ...result.missing]);
      return {
        status: "blocked",
        backendId: BACKEND_ID,
        executionId: null,
        executedOperations,
        values,
        events,
        diagnostics: [item],
        summary: {
          operationCount: executedOperations.length,
          eventCount: events.length,
          finalLogicalTick: Math.max(0, executedOperations.length - 1)
        }
      };
    }
    executedOperations.push(result);
    events.push({
      eventId: `refevt-${String(events.length + 1).padStart(6, "0")}`,
      sequence: events.length + 1,
      tick: events.length,
      kind: "operation-completed",
      operationId: operation.operationId,
      opcode: operation.opcode,
      sourceRefs: sourceRefsFor(ir, operation.operationId)
    });
  }
  const executionId = `exec-${contentDigest({
    backendId: BACKEND_ID,
    irDigest: ir.irDigest,
    entrypointIds: sorted(selectedIds),
    grantedCapabilities: sorted(granted),
    operationIds: executedOperations.map(item => item.operationId)
  }).slice(0, 24)}`;
  const completedResult = {
    status: "completed",
    backendId: BACKEND_ID,
    executionId,
    irId: ir.irId,
    irDigest: ir.irDigest,
    selectedEntrypointIds: sorted(selectedIds),
    executedOperations,
    values,
    events,
    diagnostics: [],
    executionConfig: {
      entrypointIds: sorted(selectedIds),
      grantedCapabilities: sorted(granted),
      maxOperationCount: limit
    },
    summary: {
      operationCount: executedOperations.length,
      eventCount: events.length,
      finalLogicalTick: Math.max(0, events.length - 1)
    }
  };
  completedResult.executionDigest = computeExecutionDigest(completedResult);
  return completedResult;
}

export function computeExecutionDigest(result) {
  const { executionDigest, ...payload } = result;
  return contentDigest(payload);
}
