import { NeuroWeaveError } from "./errors.js";

const NODE_TYPES = new Set([
  "intent", "entity", "state", "transition", "constraint", "observation", "capability"
]);
const RELATION_TYPES = new Set([
  "causes", "permits", "requires", "blocks", "transforms", "observes", "compensates", "depends-on"
]);

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function nonEmpty(value) { return typeof value === "string" && value.trim() !== ""; }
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
function rejectUnknown(input, allowed, code, label) {
  const unknown = Object.keys(input).filter(key => !allowed.has(key));
  if (unknown.length) throw new NeuroWeaveError(code, `${label} contains unsupported fields.`, { fields: unknown });
}

export function createModel(input) {
  if (!isRecord(input)) throw new NeuroWeaveError("MODEL_INPUT_INVALID", "createModel expects an object.");
  rejectUnknown(input, new Set(["id", "name", "version", "nodes", "relations", "metadata"]), "MODEL_FIELD_UNKNOWN", "Model input");
  const { id, name, version = 1, nodes = [], relations = [], metadata = {} } = input;
  if (!nonEmpty(id)) throw new NeuroWeaveError("MODEL_ID_INVALID", "Model id must be a non-empty string.");
  if (!nonEmpty(name)) throw new NeuroWeaveError("MODEL_NAME_INVALID", "Model name must be a non-empty string.");
  if (!Number.isInteger(version) || version < 1) throw new NeuroWeaveError("MODEL_VERSION_INVALID", "Model version must be a positive integer.");
  if (!Array.isArray(nodes)) throw new NeuroWeaveError("MODEL_NODES_INVALID", "Model nodes must be an array.");
  if (!Array.isArray(relations)) throw new NeuroWeaveError("MODEL_RELATIONS_INVALID", "Model relations must be an array.");
  if (!isRecord(metadata) || !isJsonValue(metadata)) throw new NeuroWeaveError("MODEL_METADATA_INVALID", "Model metadata must be a plain JSON object.");
  return structuredClone({ schema: "neuro-weave/model@0.1", id, name, version, nodes, relations, metadata });
}

export function createNode(input) {
  if (!isRecord(input)) throw new NeuroWeaveError("NODE_INPUT_INVALID", "createNode expects an object.");
  rejectUnknown(input, new Set(["id", "type", "label", "properties", "provenance"]), "NODE_FIELD_UNKNOWN", "Node input");
  const { id, type, label, properties = {}, provenance = "user" } = input;
  if (!nonEmpty(id)) throw new NeuroWeaveError("NODE_ID_INVALID", "Node id must be a non-empty string.");
  if (!NODE_TYPES.has(type)) throw new NeuroWeaveError("NODE_TYPE_UNSUPPORTED", `Unsupported node type: ${String(type)}`);
  if (!nonEmpty(label)) throw new NeuroWeaveError("NODE_LABEL_INVALID", "Node label must be a non-empty string.");
  if (!isRecord(properties) || !isJsonValue(properties)) throw new NeuroWeaveError("NODE_PROPERTIES_INVALID", "Node properties must be a plain JSON object.");
  if (!nonEmpty(provenance)) throw new NeuroWeaveError("NODE_PROVENANCE_INVALID", "Node provenance must be a non-empty string.");
  return structuredClone({ id, type, label, properties, provenance });
}

export function createRelation(input) {
  if (!isRecord(input)) throw new NeuroWeaveError("RELATION_INPUT_INVALID", "createRelation expects an object.");
  rejectUnknown(input, new Set(["id", "source", "target", "type", "guard", "effect", "scope", "temporalPolicy", "provenance"]), "RELATION_FIELD_UNKNOWN", "Relation input");
  const {
    id, source, target, type, guard = null, effect = null,
    scope = "model", temporalPolicy = "once", provenance = "user"
  } = input;
  for (const [field, value] of Object.entries({ id, source, target })) {
    if (!nonEmpty(value)) throw new NeuroWeaveError(`RELATION_${field.toUpperCase()}_INVALID`, `Relation ${field} must be a non-empty string.`);
  }
  if (!RELATION_TYPES.has(type)) throw new NeuroWeaveError("RELATION_TYPE_UNSUPPORTED", `Unsupported relation type: ${String(type)}`);
  if (!nonEmpty(scope)) throw new NeuroWeaveError("RELATION_SCOPE_INVALID", "Relation scope must be a non-empty string.");
  if (!nonEmpty(temporalPolicy)) throw new NeuroWeaveError("RELATION_TEMPORAL_POLICY_INVALID", "Relation temporalPolicy must be a non-empty string.");
  if (!nonEmpty(provenance)) throw new NeuroWeaveError("RELATION_PROVENANCE_INVALID", "Relation provenance must be a non-empty string.");
  if (!isJsonValue(guard)) throw new NeuroWeaveError("RELATION_GUARD_INVALID", "Relation guard must be a JSON value.");
  if (!isJsonValue(effect)) throw new NeuroWeaveError("RELATION_EFFECT_INVALID", "Relation effect must be a JSON value.");
  return structuredClone({ id, source, target, type, guard, effect, scope, temporalPolicy, provenance });
}

export const modelVocabulary = Object.freeze({
  nodeTypes: Object.freeze([...NODE_TYPES]),
  relationTypes: Object.freeze([...RELATION_TYPES])
});
