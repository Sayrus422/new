import { createNode, createRelation } from "../../neuro-weave-core/src/model.js";
import { validateModel } from "../../neuro-weave-core/src/validator.js";
import { appendModelEvent, createModelEvent, createModelHistory, validateModelHistory } from "../../neuro-weave-core/src/history.js";

const COMMAND_FIELDS = new Set(["commandId","expectedVersion","kind","operation","targetId","value","actor","provenance","occurredAt"]);
const KINDS = new Set(["node","relation"]);
const OPERATIONS = new Set(["create","update","delete"]);
const ACTORS = new Set(["user","agent","system","import","migration"]);
const SOURCES = new Set(["user-input","ai-proposal","import","migration","system"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function fail(code, message, details = {}) {
  const error = new Error(message);
  error.name = "SemanticCommandError";
  error.code = code;
  error.details = details;
  throw error;
}
function clone(value) { return structuredClone(value); }
function locate(items, id) { return items.findIndex(item => item.id === id); }
function normalizeHistory(model, history) {
  if (history === undefined || history === null) return createModelHistory({ modelId: model.id, initialVersion: model.version });
  const result = validateModelHistory(history);
  if (!result.valid || history.modelId !== model.id || history.currentVersion !== model.version) {
    fail("COMMAND_HISTORY_MISMATCH", "History must be valid and pinned to the current model version.", { issues: result.issues ?? [] });
  }
  return history;
}
function makeChange(kind, operation, targetId, before, after) {
  const path = `/${kind === "node" ? "nodes" : "relations"}/${targetId.replaceAll("~","~0").replaceAll("/","~1")}`;
  if (operation === "create") return { targetId, path, operation: "add", after };
  if (operation === "delete") return { targetId, path, operation: "remove", before };
  return { targetId, path, operation: "replace", before, after };
}

/**
 * Apply one validated semantic command to a canonical model.
 * The command is optimistic-concurrency checked and produces an append-only history event.
 * AI proposals are treated as commands only after explicit caller acceptance.
 */
export function applySemanticCommand(model, history, command) {
  if (!isRecord(command) || Object.keys(command).some(key => !COMMAND_FIELDS.has(key))) {
    fail("COMMAND_SHAPE_INVALID", "Command must be an object containing only declared fields.");
  }
  for (const key of ["commandId","expectedVersion","kind","operation","actor","provenance","occurredAt"]) {
    if (!Object.hasOwn(command,key)) fail("COMMAND_FIELD_MISSING", `Command is missing ${key}.`);
  }
  if (typeof command.commandId !== "string" || !command.commandId.trim() ||
      !Number.isInteger(command.expectedVersion) || command.expectedVersion < 1 ||
      !KINDS.has(command.kind) || !OPERATIONS.has(command.operation) ||
      !isRecord(command.actor) || typeof command.actor.id !== "string" || !command.actor.id.trim() ||
      !ACTORS.has(command.actor.type) || !isRecord(command.provenance) ||
      !SOURCES.has(command.provenance.source) || typeof command.provenance.reference !== "string" ||
      !command.provenance.reference.trim() || typeof command.occurredAt !== "string") {
    fail("COMMAND_FIELDS_INVALID", "Command identity, version, kind, operation, actor, provenance or timestamp is invalid.");
  }
  if (command.expectedVersion !== model?.version) {
    fail("COMMAND_VERSION_CONFLICT", "Command base version is stale; reload the model before applying it.", {
      expected: model?.version, received: command.expectedVersion
    });
  }
  const validation = validateModel(model);
  if (!validation.valid) fail("COMMAND_BASE_MODEL_INVALID", "Cannot edit an invalid canonical model.", { issues: validation.issues });

  const next = clone(model);
  const collection = command.kind === "node" ? next.nodes : next.relations;
  const index = locate(collection, command.targetId);
  let before, after, targetId = command.targetId;
  if (command.operation === "create") {
    if (!isRecord(command.value)) fail("COMMAND_VALUE_INVALID", "Create requires a complete element value.");
    const factory = command.kind === "node" ? createNode : createRelation;
    after = factory(command.value);
    targetId = after.id;
    if (locate(collection,targetId) !== -1 ||
        (command.kind === "node" ? next.relations : next.nodes).some(item => item.id === targetId)) {
      fail("COMMAND_TARGET_EXISTS", "Canonical element ID already exists.", { targetId });
    }
    collection.push(after);
  } else {
    if (typeof targetId !== "string" || !targetId.trim() || index < 0) {
      fail("COMMAND_TARGET_NOT_FOUND", "Update/delete requires an existing canonical element ID.", { targetId });
    }
    before = clone(collection[index]);
    if (command.operation === "update") {
      if (!isRecord(command.value) || command.value.id !== targetId) {
        fail("COMMAND_VALUE_INVALID", "Update requires a complete element with the unchanged canonical ID.");
      }
      const factory = command.kind === "node" ? createNode : createRelation;
      after = factory(command.value);
      collection[index] = after;
    } else {
      if (command.kind === "node" && next.relations.some(relation => relation.source === targetId || relation.target === targetId)) {
        fail("COMMAND_NODE_IN_USE", "Delete connected relations explicitly before deleting this node.", { targetId });
      }
      collection.splice(index,1);
    }
  }

  next.version = model.version + 1;
  const nextValidation = validateModel(next);
  if (!nextValidation.valid) {
    fail("COMMAND_VALIDATION_FAILED", "Proposed change violates canonical model semantics; no changes were committed.", {
      issues: nextValidation.issues
    });
  }

  const currentHistory = normalizeHistory(model, history);
  const event = createModelEvent({
    eventId: command.commandId,
    sequence: currentHistory.events.length + 1,
    modelId: model.id,
    baseVersion: model.version,
    modelVersion: next.version,
    occurredAt: command.occurredAt,
    actor: clone(command.actor),
    provenance: clone(command.provenance),
    action: `${command.operation} ${command.kind}`,
    changes: [makeChange(command.kind,command.operation,targetId,before,after)],
    previousEventId: currentHistory.events.at(-1)?.eventId ?? null
  });
  const nextHistory = appendModelEvent(currentHistory,event);
  return Object.freeze({
    model: clone(next),
    history: nextHistory,
    event,
    validation: nextValidation
  });
}
