import { findCycles, findPath } from "./graph.js";
import { createDiagnostic } from "./diagnostics.js";

const MODEL_FIELDS = new Set(["schema", "id", "name", "version", "nodes", "relations", "metadata"]);
const NODE_FIELDS = new Set(["id", "type", "label", "properties", "provenance"]);
const RELATION_FIELDS = new Set(["id", "source", "target", "type", "guard", "effect", "scope", "temporalPolicy", "provenance"]);
const NODE_TYPES = new Set(["intent", "entity", "state", "transition", "constraint", "observation", "capability"]);
const RELATION_TYPES = new Set(["causes", "permits", "requires", "blocks", "transforms", "observes", "compensates", "depends-on"]);

const COMPATIBLE_RELATIONS = {
  causes: [["intent", "entity"], ["entity", "state"], ["state", "transition"], ["transition", "state"], ["entity", "entity"], ["state", "entity"]],
  permits: [["intent", "transition"], ["constraint", "transition"], ["capability", "transition"], ["entity", "transition"]],
  requires: [["intent", "entity"], ["intent", "constraint"], ["transition", "capability"], ["transition", "state"], ["entity", "entity"]],
  blocks: [["constraint", "transition"], ["constraint", "state"], ["entity", "transition"]],
  transforms: [["entity", "entity"], ["state", "state"], ["transition", "entity"]],
  observes: [["observation", "entity"], ["observation", "state"], ["observation", "transition"], ["intent", "observation"]],
  compensates: [["transition", "transition"], ["entity", "entity"]],
  "depends-on": [["intent", "intent"], ["entity", "entity"], ["transition", "transition"], ["capability", "capability"]]
};

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function nonEmpty(value) { return typeof value === "string" && value.trim() !== ""; }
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
function issue(code, severity, message, elementIds = []) {
  const diagnostic = createDiagnostic({
    code, severity, explanation: message, affectedIds: elementIds,
    trace: { nodeIds: elementIds, relationIds: [] },
    remediation: "Resolve this model contract or semantic issue, then validate the model again."
  });
  return { ...diagnostic, message, elementIds: diagnostic.affectedIds };
}
function report(issues) {
  const errors = issues.filter(item => item.severity === "error");
  const warnings = issues.filter(item => item.severity === "warning");
  return { valid: errors.length === 0, issues, summary: { errors: errors.length, warnings: warnings.length } };
}

function validateConstraintShape(node, issues) {
  const value = node.properties;
  const shapes = {
    "requires-causal-path": ["kind", "from", "to"],
    "requires-capability": ["kind", "capabilityId"],
    "max-retries": ["kind", "value"]
  };
  if (!isRecord(value) || !nonEmpty(value.kind)) {
    issues.push(issue("CONSTRAINT_SHAPE_INVALID", "error", `Constraint ${node.id} must define a supported properties.kind.`, [node.id]));
    return;
  }
  const expected = shapes[value.kind];
  const valuesValid = value.kind === "requires-causal-path" ? nonEmpty(value.from) && nonEmpty(value.to)
    : value.kind === "requires-capability" ? nonEmpty(value.capabilityId)
    : value.kind === "max-retries" ? Number.isInteger(value.value) : false;
  if (!expected || !onlyFields(value, new Set(expected)) || expected.some(key => !Object.hasOwn(value, key)) || !valuesValid) {
    issues.push(issue("CONSTRAINT_SHAPE_INVALID", "error", `Constraint ${node.id} does not match the declared shape for '${value.kind}'.`, [node.id]));
  }
}

function validateModelShape(model, issues) {
  if (!isRecord(model)) {
    issues.push(issue("MODEL_SHAPE_INVALID", "error", "Model must be a plain JSON object."));
    return false;
  }
  if (!onlyFields(model, MODEL_FIELDS)) issues.push(issue("MODEL_FIELD_UNKNOWN", "error", "Model contains fields not defined by schema 0.1."));
  for (const field of ["schema", "id", "name", "version", "nodes", "relations", "metadata"]) {
    if (!Object.hasOwn(model, field)) issues.push(issue("MODEL_FIELD_MISSING", "error", `Model is missing required field '${field}'.`));
  }
  if (!nonEmpty(model.id)) issues.push(issue("MODEL_ID_INVALID", "error", "Model id must be a non-empty string."));
  if (!nonEmpty(model.name)) issues.push(issue("MODEL_NAME_INVALID", "error", "Model name must be a non-empty string."));
  if (!Number.isInteger(model.version) || model.version < 1) issues.push(issue("MODEL_VERSION_INVALID", "error", "Model version must be a positive integer."));
  if (!Array.isArray(model.nodes)) issues.push(issue("MODEL_NODES_INVALID", "error", "Model nodes must be an array."));
  if (!Array.isArray(model.relations)) issues.push(issue("MODEL_RELATIONS_INVALID", "error", "Model relations must be an array."));
  if (!isRecord(model.metadata) || !isJsonValue(model.metadata)) issues.push(issue("MODEL_METADATA_INVALID", "error", "Model metadata must be a plain JSON object."));
  if (!Array.isArray(model.nodes) || !Array.isArray(model.relations)) return false;

  for (const node of model.nodes) {
    if (!isRecord(node)) { issues.push(issue("NODE_SHAPE_INVALID", "error", "Every node must be a plain object.")); continue; }
    if (!onlyFields(node, NODE_FIELDS)) issues.push(issue("NODE_FIELD_UNKNOWN", "error", `Node ${String(node.id)} contains fields not defined by schema 0.1.`, [node.id].filter(nonEmpty)));
    for (const field of ["id", "type", "label", "properties", "provenance"]) {
      if (!Object.hasOwn(node, field)) issues.push(issue("NODE_FIELD_MISSING", "error", `Node ${String(node.id)} is missing '${field}'.`, [node.id].filter(nonEmpty)));
    }
    if (!nonEmpty(node.id)) issues.push(issue("NODE_ID_INVALID", "error", "Node id must be a non-empty string."));
    if (!NODE_TYPES.has(node.type)) issues.push(issue("NODE_TYPE_UNKNOWN", "error", `Unknown node type: ${String(node.type)}.`, [node.id].filter(nonEmpty)));
    if (!nonEmpty(node.label)) issues.push(issue("NODE_LABEL_INVALID", "error", `Node ${String(node.id)} label must be a non-empty string.`, [node.id].filter(nonEmpty)));
    if (!isRecord(node.properties) || !isJsonValue(node.properties)) issues.push(issue("NODE_PROPERTIES_INVALID", "error", `Node ${String(node.id)} properties must be a plain JSON object.`, [node.id].filter(nonEmpty)));
    if (!nonEmpty(node.provenance)) issues.push(issue("NODE_PROVENANCE_INVALID", "error", `Node ${String(node.id)} provenance must be a non-empty string.`, [node.id].filter(nonEmpty)));
    if (node.type === "constraint" && isRecord(node.properties)) validateConstraintShape(node, issues);
  }

  for (const relation of model.relations) {
    if (!isRecord(relation)) { issues.push(issue("RELATION_SHAPE_INVALID", "error", "Every relation must be a plain object.")); continue; }
    if (!onlyFields(relation, RELATION_FIELDS)) issues.push(issue("RELATION_FIELD_UNKNOWN", "error", `Relation ${String(relation.id)} contains fields not defined by schema 0.1.`, [relation.id].filter(nonEmpty)));
    for (const field of ["id", "source", "target", "type", "guard", "effect", "scope", "temporalPolicy", "provenance"]) {
      if (!Object.hasOwn(relation, field)) issues.push(issue("RELATION_FIELD_MISSING", "error", `Relation ${String(relation.id)} is missing '${field}'.`, [relation.id].filter(nonEmpty)));
    }
    for (const field of ["id", "source", "target", "scope", "temporalPolicy", "provenance"]) {
      if (!nonEmpty(relation[field])) issues.push(issue("RELATION_FIELD_INVALID", "error", `Relation ${String(relation.id)} has an invalid ${field}.`, [relation.id].filter(nonEmpty)));
    }
    if (!RELATION_TYPES.has(relation.type)) issues.push(issue("RELATION_TYPE_UNKNOWN", "error", `Unknown relation type: ${String(relation.type)}.`, [relation.id].filter(nonEmpty)));
    if (!isJsonValue(relation.guard)) issues.push(issue("RELATION_GUARD_INVALID", "error", `Relation ${String(relation.id)} guard must be a JSON value.`, [relation.id].filter(nonEmpty)));
    if (!isJsonValue(relation.effect)) issues.push(issue("RELATION_EFFECT_INVALID", "error", `Relation ${String(relation.id)} effect must be a JSON value.`, [relation.id].filter(nonEmpty)));
  }
  return true;
}

export function validateModel(model) {
  const issues = [];
  if (!isRecord(model)) {
    issues.push(issue("MODEL_SHAPE_INVALID", "error", "Model must be a plain JSON object."));
    return report(issues);
  }
  if (model.schema !== "neuro-weave/model@0.1") {
    issues.push(issue("MODEL_SCHEMA_UNSUPPORTED", "error", "Unsupported or missing NeuroWeave model schema."));
    return report(issues);
  }
  if (!validateModelShape(model, issues)) return report(issues);
  if (issues.some(item => item.severity === "error")) return report(issues);

  const nodesById = new Map();
  for (const node of model.nodes) {
    if (nodesById.has(node.id)) issues.push(issue("NODE_ID_DUPLICATE", "error", `Duplicate node id: ${node.id}`, [node.id]));
    else nodesById.set(node.id, node);
  }
  const relationIds = new Set();
  for (const relation of model.relations) {
    if (relationIds.has(relation.id)) issues.push(issue("RELATION_ID_DUPLICATE", "error", `Duplicate relation id: ${relation.id}`, [relation.id]));
    relationIds.add(relation.id);
    const source = nodesById.get(relation.source), target = nodesById.get(relation.target);
    if (!source || !target) {
      issues.push(issue("RELATION_ENDPOINT_MISSING", "error", `Relation ${relation.id} references a missing endpoint.`, [relation.id, ...(!source ? [relation.source] : []), ...(!target ? [relation.target] : [])]));
      continue;
    }
    const compatible = COMPATIBLE_RELATIONS[relation.type];
    if (!compatible.some(([from, to]) => from === source.type && to === target.type)) {
      issues.push(issue("RELATION_TYPE_INCOMPATIBLE", "error", `Relation '${relation.type}' cannot connect ${source.type} to ${target.type}.`, [relation.id, source.id, target.id]));
    }
  }
  for (const node of model.nodes) if (node.type === "constraint") validateConstraint(node, nodesById, model.relations, issues);
  const cycles = findCycles(model.relations, { relationTypes: ["causes"] });
  for (const cycle of cycles) issues.push(issue("CAUSAL_CYCLE_REVIEW", "warning", `Causal cycle detected: ${cycle.join(" -> ")}. Define an explicit termination or bounded-repeat policy.`, cycle));
  return report(issues);
}

function validateConstraint(node, nodesById, relations, issues) {
  const constraint = node.properties;
  if (constraint.kind === "requires-causal-path") {
    const { from, to } = constraint;
    if (!nodesById.has(from) || !nodesById.has(to)) {
      issues.push(issue("CONSTRAINT_ENDPOINT_MISSING", "error", `Constraint ${node.id} references a missing path endpoint.`, [node.id, from, to]));
      return;
    }
    if (!findPath(relations, from, to, { relationTypes: ["causes", "requires", "depends-on"] })) {
      issues.push(issue("CONSTRAINT_CAUSAL_PATH_MISSING", "error", `Constraint ${node.id} requires a causal/dependency path from ${from} to ${to}.`, [node.id, from, to]));
    }
    return;
  }
  if (constraint.kind === "requires-capability") {
    const capabilityId = constraint.capabilityId;
    if (!nodesById.has(capabilityId) || nodesById.get(capabilityId).type !== "capability") {
      issues.push(issue("CONSTRAINT_CAPABILITY_MISSING", "error", `Constraint ${node.id} requires a capability node that does not exist.`, [node.id, capabilityId]));
    }
    return;
  }
  if (constraint.kind === "max-retries" && (!Number.isInteger(constraint.value) || constraint.value < 0)) {
    issues.push(issue("CONSTRAINT_VALUE_INVALID", "error", `Constraint ${node.id} max-retries value must be a non-negative integer.`, [node.id]));
  }
}
