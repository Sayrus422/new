import { validateModel } from "./validator.js";
import { createDiagnostic } from "./diagnostics.js";

function diagnostic(code, severity, explanation, affectedIds = [], trace = {}, remediation = "Review the affected constraint and its connected relations.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, trace, remediation });
}
function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }

function findPathWithRelations(model, from, to, excludedTransitionIds = new Set()) {
  if (excludedTransitionIds.has(from) || excludedTransitionIds.has(to)) return null;
  if (from === to) return { nodeIds: [from], relationIds: [] };
  const allowed = new Set(["causes", "requires", "depends-on"]);
  const adjacency = new Map(model.nodes.map(node => [node.id, []]));
  for (const relation of model.relations) {
    if (!allowed.has(relation.type) || excludedTransitionIds.has(relation.source) || excludedTransitionIds.has(relation.target)) continue;
    adjacency.get(relation.source).push(relation);
  }
  for (const edges of adjacency.values()) edges.sort((a, b) => a.id.localeCompare(b.id));
  const queue = [from];
  const visited = new Set([from]);
  const predecessor = new Map();
  let cursor = 0;
  while (cursor < queue.length) {
    const current = queue[cursor++];
    for (const relation of adjacency.get(current) ?? []) {
      if (visited.has(relation.target)) continue;
      visited.add(relation.target);
      predecessor.set(relation.target, relation);
      if (relation.target === to) {
        const nodeIds = [to], relationIds = [];
        let nodeId = to;
        while (nodeId !== from) {
          const step = predecessor.get(nodeId);
          relationIds.push(step.id);
          nodeId = step.source;
          nodeIds.push(nodeId);
        }
        return { nodeIds: nodeIds.reverse(), relationIds: relationIds.reverse() };
      }
      queue.push(relation.target);
    }
  }
  return null;
}

export function analyzeConstraintConflicts(model) {
  const validation = validateModel(model);
  if (!validation.valid) {
    return {
      status: "invalid",
      analysisKind: "constraint-conflict",
      constraints: [],
      diagnostics: validation.issues.map(item => diagnostic(
        item.code, item.severity, item.message, item.elementIds,
        { nodeIds: [], relationIds: [] },
        "Correct model validation issues before running constraint conflict analysis."
      ))
    };
  }

  const constraints = model.nodes.filter(node => node.type === "constraint").sort((a, b) => a.id.localeCompare(b.id));
  const blockingRelations = model.relations.filter(relation =>
    relation.type === "blocks" && model.nodes.some(node => node.id === relation.source && node.type === "constraint")
  );
  const unconditionalBlocked = new Set(blockingRelations.filter(relation => relation.guard === null).map(relation => relation.target));
  const conditionalBlocked = new Set(blockingRelations.filter(relation => relation.guard !== null).map(relation => relation.target));
  const results = [];
  const diagnostics = [];

  for (const constraint of constraints) {
    const value = constraint.properties;
    if (value.kind === "requires-causal-path") {
      const baseline = findPathWithRelations(model, value.from, value.to);
      if (!baseline) {
        results.push({ constraintId: constraint.id, kind: value.kind, status: "invalid", path: null });
        diagnostics.push(diagnostic(
          "CONSTRAINT_PATH_UNSATISFIED", "error",
          `Constraint ${constraint.id} requires a path from ${value.from} to ${value.to}, but no structural path exists.`,
          [constraint.id, value.from, value.to],
          { nodeIds: [], relationIds: [] },
          "Add a valid directed causes/requires/depends-on path or revise the requirement."
        ));
        continue;
      }
      const unblocked = findPathWithRelations(model, value.from, value.to, new Set([...unconditionalBlocked, ...conditionalBlocked]));
      if (unblocked) {
        results.push({ constraintId: constraint.id, kind: value.kind, status: "satisfied", path: unblocked });
        continue;
      }
      const ignoringConditional = findPathWithRelations(model, value.from, value.to, unconditionalBlocked);
      if (ignoringConditional) {
        results.push({ constraintId: constraint.id, kind: value.kind, status: "conditional", path: ignoringConditional });
        diagnostics.push(diagnostic(
          "CONSTRAINT_GUARD_UNRESOLVED", "warning",
          `Constraint ${constraint.id} has no path that avoids guarded blocks; reachability depends on guards the analyzer does not evaluate.`,
          [constraint.id, ...ignoringConditional.nodeIds],
          ignoringConditional,
          "Evaluate the referenced guards in a dedicated policy/runtime analysis or provide an alternate path without guarded blocks."
        ));
        continue;
      }
      const blockedTransitions = baseline.nodeIds.filter(id => unconditionalBlocked.has(id));
      results.push({ constraintId: constraint.id, kind: value.kind, status: "conflict", path: baseline, blockedTransitionIds: sorted(blockedTransitions) });
      diagnostics.push(diagnostic(
        "CONSTRAINT_PATH_BLOCKED", "error",
        `Constraint ${constraint.id} requires a path from ${value.from} to ${value.to}, but every structural path crosses an unconditional blocked transition.`,
        [constraint.id, ...baseline.nodeIds, ...sorted(blockedTransitions)],
        baseline,
        "Remove or narrow an unconditional blocks relation, or provide an alternate path that avoids the blocked transitions."
      ));
      continue;
    }
    if (value.kind === "requires-capability") {
      results.push({ constraintId: constraint.id, kind: value.kind, status: "satisfied", capabilityId: value.capabilityId });
      continue;
    }
    if (value.kind === "max-retries") {
      results.push({ constraintId: constraint.id, kind: value.kind, status: "satisfied", maxRetries: value.value });
    }
  }

  const hasConflict = results.some(item => item.status === "conflict");
  const hasConditional = results.some(item => item.status === "conditional");
  return {
    status: hasConflict ? "conflict" : hasConditional ? "incomplete" : "complete",
    analysisKind: "constraint-conflict",
    constraints: results,
    diagnostics
  };
}
