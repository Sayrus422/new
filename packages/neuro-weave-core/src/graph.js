import { NeuroWeaveError } from "./errors.js";

function validateRelations(relations) {
  if (!Array.isArray(relations)) throw new NeuroWeaveError("GRAPH_RELATIONS_INVALID", "Graph relations must be an array.");
  for (let index = 0; index < relations.length; index += 1) {
    const relation = relations[index];
    if (!relation || typeof relation !== "object" || Array.isArray(relation) ||
        typeof relation.source !== "string" || typeof relation.target !== "string" ||
        typeof relation.type !== "string") {
      throw new NeuroWeaveError("GRAPH_RELATION_INVALID", "Each graph relation requires source, target, and type strings.", { index });
    }
  }
}
function validateRelationTypes(relationTypes) {
  if (relationTypes !== undefined && (!Array.isArray(relationTypes) || relationTypes.some(type => typeof type !== "string"))) {
    throw new NeuroWeaveError("GRAPH_RELATION_TYPES_INVALID", "relationTypes must be an array of strings.");
  }
}

export function buildAdjacency(relations, { relationTypes } = {}) {
  validateRelations(relations);
  validateRelationTypes(relationTypes);
  const allowed = relationTypes ? new Set(relationTypes) : null;
  const adjacency = new Map();
  for (const relation of relations) {
    if (allowed && !allowed.has(relation.type)) continue;
    if (!adjacency.has(relation.source)) adjacency.set(relation.source, []);
    adjacency.get(relation.source).push(relation.target);
  }
  return adjacency;
}

export function findPath(relations, from, to, options = {}) {
  if (typeof from !== "string" || from.trim() === "" || typeof to !== "string" || to.trim() === "") {
    throw new NeuroWeaveError("GRAPH_ENDPOINT_INVALID", "findPath endpoints must be non-empty strings.");
  }
  if (from === to) return [from];
  const adjacency = buildAdjacency(relations, options);
  const queue = [[from]];
  const visited = new Set([from]);
  while (queue.length > 0) {
    const path = queue.shift();
    const current = path[path.length - 1];
    for (const next of adjacency.get(current) ?? []) {
      if (visited.has(next)) continue;
      const candidate = [...path, next];
      if (next === to) return candidate;
      visited.add(next);
      queue.push(candidate);
    }
  }
  return null;
}

export function findCycles(relations, options = {}) {
  const adjacency = buildAdjacency(relations, options);
  const visited = new Set();
  const active = new Set();
  const stack = [];
  const cycles = [];
  const signatures = new Set();
  function visit(node) {
    if (active.has(node)) {
      const start = stack.indexOf(node);
      const cycle = [...stack.slice(start), node];
      const body = cycle.slice(0, -1);
      const rotations = body.map((_, index) => [...body.slice(index), ...body.slice(0, index)].join("->"));
      const signature = rotations.sort()[0];
      if (!signatures.has(signature)) { signatures.add(signature); cycles.push(cycle); }
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    active.add(node);
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) visit(next);
    stack.pop();
    active.delete(node);
  }
  for (const node of adjacency.keys()) visit(node);
  return cycles;
}
