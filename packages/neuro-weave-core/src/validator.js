import { findCycles, findPath } from "./graph.js";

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

function issue(code, severity, message, elementIds = []) {
  return { code, severity, message, elementIds };
}

export function validateModel(model) {
  const issues = [];
  if (!model || model.schema !== "neuro-weave/model@0.1") {
    return {
      valid: false,
      issues: [issue("MODEL_SCHEMA_UNSUPPORTED", "error", "Unsupported or missing NeuroWeave model schema.")]
    };
  }
  if (!Array.isArray(model.nodes) || !Array.isArray(model.relations)) {
    return {
      valid: false,
      issues: [issue("MODEL_SHAPE_INVALID", "error", "Model nodes and relations must be arrays.")]
    };
  }

  const nodesById = new Map();
  for (const node of model.nodes) {
    if (!node || typeof node.id !== "string" || node.id.trim() === "") {
      issues.push(issue("NODE_ID_INVALID", "error", "Every node must have a non-empty string id."));
      continue;
    }
    if (nodesById.has(node.id)) {
      issues.push(issue("NODE_ID_DUPLICATE", "error", `Duplicate node id: ${node.id}`, [node.id]));
      continue;
    }
    nodesById.set(node.id, node);
  }

  const relationIds = new Set();
  for (const relation of model.relations) {
    if (!relation || typeof relation.id !== "string" || relation.id.trim() === "") {
      issues.push(issue("RELATION_ID_INVALID", "error", "Every relation must have a non-empty string id."));
      continue;
    }
    if (relationIds.has(relation.id)) {
      issues.push(issue("RELATION_ID_DUPLICATE", "error", `Duplicate relation id: ${relation.id}`, [relation.id]));
    }
    relationIds.add(relation.id);

    const source = nodesById.get(relation.source);
    const target = nodesById.get(relation.target);
    if (!source || !target) {
      issues.push(issue(
        "RELATION_ENDPOINT_MISSING",
        "error",
        `Relation ${relation.id} references a missing endpoint.`,
        [relation.id, ...(!source ? [relation.source] : []), ...(!target ? [relation.target] : [])]
      ));
      continue;
    }

    const compatible = COMPATIBLE_RELATIONS[relation.type];
    if (!compatible) {
      issues.push(issue("RELATION_TYPE_UNKNOWN", "error", `Unknown relation type: ${String(relation.type)}`, [relation.id]));
    } else if (!compatible.some(([from, to]) => from === source.type && to === target.type)) {
      issues.push(issue(
        "RELATION_TYPE_INCOMPATIBLE",
        "error",
        `Relation '${relation.type}' cannot connect ${source.type} to ${target.type}.`,
        [relation.id, source.id, target.id]
      ));
    }
  }

  for (const node of model.nodes) {
    if (node?.type === "constraint") {
      validateConstraint(node, nodesById, model.relations, issues);
    }
  }

  const cycles = findCycles(model.relations, { relationTypes: ["causes"] });
  for (const cycle of cycles) {
    issues.push(issue(
      "CAUSAL_CYCLE_REVIEW",
      "warning",
      `Causal cycle detected: ${cycle.join(" -> ")}. Define an explicit termination or bounded-repeat policy.`,
      cycle
    ));
  }

  const errors = issues.filter(item => item.severity === "error");
  const warnings = issues.filter(item => item.severity === "warning");
  return { valid: errors.length === 0, issues, summary: { errors: errors.length, warnings: warnings.length } };
}

function validateConstraint(node, nodesById, relations, issues) {
  const constraint = node.properties ?? {};

  if (constraint.kind === "requires-causal-path") {
    const { from, to } = constraint;
    if (!nodesById.has(from) || !nodesById.has(to)) {
      issues.push(issue(
        "CONSTRAINT_ENDPOINT_MISSING",
        "error",
        `Constraint ${node.id} references a missing path endpoint.`,
        [node.id, from, to].filter(Boolean)
      ));
      return;
    }
    if (!findPath(relations, from, to, { relationTypes: ["causes", "requires", "depends-on"] })) {
      issues.push(issue(
        "CONSTRAINT_CAUSAL_PATH_MISSING",
        "error",
        `Constraint ${node.id} requires a causal/dependency path from ${from} to ${to}.`,
        [node.id, from, to]
      ));
    }
    return;
  }

  if (constraint.kind === "requires-capability") {
    const capabilityId = constraint.capabilityId;
    if (!nodesById.has(capabilityId) || nodesById.get(capabilityId).type !== "capability") {
      issues.push(issue(
        "CONSTRAINT_CAPABILITY_MISSING",
        "error",
        `Constraint ${node.id} requires a capability node that does not exist.`,
        [node.id, capabilityId].filter(Boolean)
      ));
    }
    return;
  }

  if (constraint.kind === "max-retries") {
    if (!Number.isInteger(constraint.value) || constraint.value < 0) {
      issues.push(issue(
        "CONSTRAINT_VALUE_INVALID",
        "error",
        `Constraint ${node.id} max-retries value must be a non-negative integer.`,
        [node.id]
      ));
    }
    return;
  }

  issues.push(issue(
    "CONSTRAINT_KIND_UNSUPPORTED",
    "error",
    `Constraint ${node.id} has an unsupported kind: ${String(constraint.kind)}.`,
    [node.id]
  ));
}
