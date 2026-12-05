const ACTOR_TYPES = new Set(["user", "agent", "system", "import", "migration"]);
const PROVENANCE_SOURCES = new Set(["user-input", "ai-proposal", "import", "migration", "system"]);
const CHANGE_OPERATIONS = new Set(["add", "replace", "remove"]);

import { NeuroWeaveError } from "./errors.js";
import { createDiagnostic } from "./diagnostics.js";

export class HistoryError extends NeuroWeaveError {
  constructor(code, message, details = {}) {
    super(code, message, details);
    this.name = "HistoryError";
  }
}

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim() !== "";
}

function clone(value) {
  return structuredClone(value);
}

function isJsonValue(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  ancestors.add(value);
  let valid = isRecord(value);
  if (Array.isArray(value)) {
    valid = true;
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.hasOwn(value, index) || !isJsonValue(value[index], ancestors)) {
        valid = false;
        break;
      }
    }
  } else if (valid) {
    valid = Object.values(value).every(item => isJsonValue(item, ancestors));
  }
  ancestors.delete(value);
  return valid;
}

function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function isCanonicalTimestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function validateChange(change, index) {
  const fail = message => {
    throw new HistoryError("HISTORY_CHANGE_INVALID", message, { index, targetId: change?.targetId });
  };
  if (!isRecord(change)) fail("Each change must be an object.");
  const allowed = new Set(["targetId", "path", "operation", "before", "after"]);
  if (Object.keys(change).some(key => !allowed.has(key))) fail("Change contains unsupported fields.");
  if (!nonEmpty(change.targetId) || !nonEmpty(change.path) || !change.path.startsWith("/") || !CHANGE_OPERATIONS.has(change.operation)) {
    fail("Change requires targetId, a JSON Pointer path, and a supported operation.");
  }
  if (change.path.split("/").slice(1).some(segment => /~(?![01])/.test(segment))) {
    fail("Change path contains an invalid JSON Pointer escape.");
  }
  const hasBefore = Object.hasOwn(change, "before");
  const hasAfter = Object.hasOwn(change, "after");
  if ((hasBefore && !isJsonValue(change.before)) || (hasAfter && !isJsonValue(change.after))) {
    fail("Change before/after values must be finite JSON values.");
  }
  if (change.operation === "add" && (hasBefore || !hasAfter)) fail("An add change requires after and forbids before.");
  if (change.operation === "remove" && (!hasBefore || hasAfter)) fail("A remove change requires before and forbids after.");
  if (change.operation === "replace" && (!hasBefore || !hasAfter)) fail("A replace change requires both before and after.");
}

export function createModelHistory({ modelId, initialVersion = 1 }) {
  if (!nonEmpty(modelId)) throw new HistoryError("HISTORY_MODEL_ID_INVALID", "History modelId must be a non-empty string.");
  if (!Number.isInteger(initialVersion) || initialVersion < 1) {
    throw new HistoryError("HISTORY_VERSION_INVALID", "History initialVersion must be a positive integer.");
  }
  return deepFreeze({
    schema: "neuro-weave/history@0.1",
    modelId,
    initialVersion,
    currentVersion: initialVersion,
    events: []
  });
}

export function createModelEvent(input) {
  const required = ["eventId", "sequence", "modelId", "baseVersion", "modelVersion", "occurredAt", "actor", "provenance", "action", "changes", "previousEventId"];
  const allowed = new Set(required);
  if (!isRecord(input) || required.some(key => !Object.hasOwn(input, key)) ||
      Object.keys(input).some(key => !allowed.has(key))) {
    throw new HistoryError("HISTORY_EVENT_SHAPE_INVALID", "Event is missing required fields or contains unsupported fields.");
  }
  const {
    eventId, sequence, modelId, baseVersion, modelVersion, occurredAt,
    actor, provenance, action, changes, previousEventId
  } = input;
  if (!nonEmpty(eventId) || !nonEmpty(modelId)) {
    throw new HistoryError("HISTORY_EVENT_ID_INVALID", "Event eventId and modelId must be non-empty strings.");
  }
  if (!Number.isInteger(sequence) || sequence < 1 ||
      !Number.isInteger(baseVersion) || baseVersion < 1 ||
      modelVersion !== baseVersion + 1) {
    throw new HistoryError("HISTORY_EVENT_VERSION_INVALID", "Event sequence/baseVersion must be positive integers and modelVersion must equal baseVersion + 1.");
  }
  if (!isCanonicalTimestamp(occurredAt)) {
    throw new HistoryError("HISTORY_TIMESTAMP_INVALID", "occurredAt must be a canonical UTC ISO timestamp with millisecond precision.");
  }
  if (!isRecord(actor) || Object.keys(actor).some(key => !["id", "type"].includes(key)) ||
      !nonEmpty(actor.id) || !ACTOR_TYPES.has(actor.type)) {
    throw new HistoryError("HISTORY_ACTOR_INVALID", "actor must contain a non-empty id and a supported type.");
  }
  if (!isRecord(provenance) || Object.keys(provenance).some(key => !["source", "reference"].includes(key)) ||
      !PROVENANCE_SOURCES.has(provenance.source) || !nonEmpty(provenance.reference)) {
    throw new HistoryError("HISTORY_PROVENANCE_INVALID", "provenance must contain a supported source and a non-empty reference.");
  }
  if (!nonEmpty(action)) throw new HistoryError("HISTORY_ACTION_INVALID", "Event action must be a non-empty string.");
  if (!Array.isArray(changes) || changes.length === 0) {
    throw new HistoryError("HISTORY_CHANGES_INVALID", "An event must contain at least one change.");
  }
  changes.forEach(validateChange);
  if (previousEventId !== null && !nonEmpty(previousEventId)) {
    throw new HistoryError("HISTORY_PREVIOUS_EVENT_INVALID", "previousEventId must be null or a non-empty string.");
  }

  return deepFreeze(clone({
    eventId, sequence, modelId, baseVersion, modelVersion, occurredAt,
    actor, provenance, action, changes, previousEventId
  }));
}

export function validateModelHistory(history) {
  const issues = [];
  if (!isRecord(history)) {
    const item = createDiagnostic({
      code: "HISTORY_SHAPE_INVALID", severity: "error",
      explanation: "History must be a plain JSON object.",
      remediation: "Provide a history envelope created by createModelHistory."
    });
    return { valid: false, issues: [{ ...item, message: item.explanation }] };
  }
  try {
    if (history.schema !== "neuro-weave/history@0.1") {
      throw new HistoryError("HISTORY_SCHEMA_UNSUPPORTED", "Unsupported history schema identifier.");
    }
    if (!nonEmpty(history.modelId)) {
      throw new HistoryError("HISTORY_MODEL_ID_INVALID", "History modelId must be a non-empty string.");
    }
    if (!Number.isInteger(history.initialVersion) || history.initialVersion < 1 ||
        !Number.isInteger(history.currentVersion) || history.currentVersion < history.initialVersion ||
        !Array.isArray(history.events)) {
      throw new HistoryError("HISTORY_SHAPE_INVALID", "History versions or events collection are invalid.");
    }
    const allowed = new Set(["schema", "modelId", "initialVersion", "currentVersion", "events"]);
    if (Object.keys(history).some(key => !allowed.has(key))) {
      throw new HistoryError("HISTORY_FIELD_UNKNOWN", "History contains unsupported fields.");
    }
    let expectedVersion = history.initialVersion;
    let previousEventId = null;
    const eventIds = new Set();
    for (let index = 0; index < history.events.length; index += 1) {
      const event = history.events[index];
      const rebuilt = createModelEvent(event);
      if (rebuilt.sequence !== index + 1) {
        throw new HistoryError("HISTORY_SEQUENCE_INVALID", "Event sequence must be contiguous and start at 1.", { index });
      }
      if (rebuilt.modelId !== history.modelId) {
        throw new HistoryError("HISTORY_MODEL_MISMATCH", "Event modelId does not match history modelId.", { index });
      }
      if (rebuilt.baseVersion !== expectedVersion) {
        throw new HistoryError("HISTORY_VERSION_GAP", "Event baseVersion does not match the previous modelVersion.", { index, expectedVersion });
      }
      if (rebuilt.previousEventId !== previousEventId) {
        throw new HistoryError("HISTORY_CHAIN_BROKEN", "previousEventId does not match the preceding event.", { index, expected: previousEventId });
      }
      if (eventIds.has(rebuilt.eventId)) {
        throw new HistoryError("HISTORY_EVENT_DUPLICATE", "Event identifiers must be unique.", { index, eventId: rebuilt.eventId });
      }
      eventIds.add(rebuilt.eventId);
      expectedVersion = rebuilt.modelVersion;
      previousEventId = rebuilt.eventId;
    }
    if (history.currentVersion !== expectedVersion) {
      throw new HistoryError("HISTORY_CURRENT_VERSION_MISMATCH", "currentVersion does not match the final event version.", { expectedVersion });
    }
  } catch (error) {
    const item = createDiagnostic({
      code: error.code ?? "HISTORY_VALIDATION_FAILED",
      severity: "error",
      explanation: error.message,
      affectedIds: [error.details?.eventId].filter(value => typeof value === "string"),
      trace: { nodeIds: [], relationIds: [] },
      remediation: "Repair the invalid history event/version chain and validate the history again."
    });
    issues.push({ ...item, message: item.explanation, details: error.details ?? {} });
  }
  return { valid: issues.length === 0, issues };
}

export function appendModelEvent(history, event) {
  const validation = validateModelHistory(history);
  if (!validation.valid) {
    throw new HistoryError("HISTORY_INVALID", "Cannot append to an invalid model history.", { issues: validation.issues });
  }
  const normalized = createModelEvent(event);
  if (normalized.modelId !== history.modelId) {
    throw new HistoryError("HISTORY_MODEL_MISMATCH", "Event modelId does not match history modelId.");
  }
  if (normalized.sequence !== history.events.length + 1) {
    throw new HistoryError("HISTORY_SEQUENCE_INVALID", "Event sequence must be the next contiguous sequence number.", { expected: history.events.length + 1 });
  }
  if (normalized.baseVersion !== history.currentVersion) {
    throw new HistoryError("HISTORY_VERSION_CONFLICT", "Event baseVersion is stale; reload history before appending.", { expected: history.currentVersion, received: normalized.baseVersion });
  }
  if (history.events.some(item => item.eventId === normalized.eventId)) {
    throw new HistoryError("HISTORY_EVENT_DUPLICATE", "Event identifiers must be unique.", { eventId: normalized.eventId });
  }
  const previousEventId = history.events.at(-1)?.eventId ?? null;
  if (normalized.previousEventId !== previousEventId) {
    throw new HistoryError("HISTORY_CHAIN_BROKEN", "Event previousEventId must reference the current history tail.", { expected: previousEventId });
  }
  const next = {
    ...clone(history),
    currentVersion: normalized.modelVersion,
    events: [...clone(history.events), normalized]
  };
  const result = validateModelHistory(next);
  if (!result.valid) throw new HistoryError("HISTORY_APPEND_INVALID", "Appended history failed validation.", { issues: result.issues });
  return deepFreeze(next);
}
