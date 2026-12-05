const NODE_TYPES = new Set([
  "intent",
  "entity",
  "state",
  "transition",
  "constraint",
  "observation",
  "capability"
]);

const RELATION_TYPES = new Set([
  "causes",
  "permits",
  "requires",
  "blocks",
  "transforms",
  "observes",
  "compensates",
  "depends-on"
]);

export function createModel({ id, name, version = 1, nodes = [], relations = [], metadata = {} }) {
  if (typeof id !== "string" || id.trim() === "") {
    throw new TypeError("Model id must be a non-empty string.");
  }
  if (typeof name !== "string" || name.trim() === "") {
    throw new TypeError("Model name must be a non-empty string.");
  }
  if (!Number.isInteger(version) || version < 1) {
    throw new TypeError("Model version must be a positive integer.");
  }
  if (!Array.isArray(nodes) || !Array.isArray(relations)) {
    throw new TypeError("Model nodes and relations must be arrays.");
  }

  return structuredClone({
    schema: "neuro-weave/model@0.1",
    id,
    name,
    version,
    nodes,
    relations,
    metadata
  });
}

export function createNode({ id, type, label, properties = {}, provenance = "user" }) {
  if (typeof id !== "string" || id.trim() === "") {
    throw new TypeError("Node id must be a non-empty string.");
  }
  if (!NODE_TYPES.has(type)) {
    throw new TypeError(`Unsupported node type: ${String(type)}`);
  }
  if (typeof label !== "string" || label.trim() === "") {
    throw new TypeError("Node label must be a non-empty string.");
  }
  return structuredClone({ id, type, label, properties, provenance });
}

export function createRelation({
  id,
  source,
  target,
  type,
  guard = null,
  effect = null,
  scope = "model",
  temporalPolicy = "once",
  provenance = "user"
}) {
  for (const [field, value] of Object.entries({ id, source, target })) {
    if (typeof value !== "string" || value.trim() === "") {
      throw new TypeError(`Relation ${field} must be a non-empty string.`);
    }
  }
  if (!RELATION_TYPES.has(type)) {
    throw new TypeError(`Unsupported relation type: ${String(type)}`);
  }
  if (typeof scope !== "string" || scope.trim() === "") {
    throw new TypeError("Relation scope must be a non-empty string.");
  }
  if (typeof temporalPolicy !== "string" || temporalPolicy.trim() === "") {
    throw new TypeError("Relation temporalPolicy must be a non-empty string.");
  }
  return structuredClone({
    id, source, target, type, guard, effect, scope, temporalPolicy, provenance
  });
}

export const modelVocabulary = Object.freeze({
  nodeTypes: [...NODE_TYPES],
  relationTypes: [...RELATION_TYPES]
});
