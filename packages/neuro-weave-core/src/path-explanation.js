import { validateModel } from "./validator.js";
import { createDiagnostic } from "./diagnostics.js";

function diagnostic(code, severity, explanation, affectedIds = [], remediation = "Review the requested endpoints and relation filter.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, remediation });
}
function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }

function pathFromRelationIds(relationIds, relations, from) {
  const byId = new Map(relations.map(relation => [relation.id, relation]));
  const steps = relationIds.map(relationId => byId.get(relationId));
  const nodeIds = [from];
  for (const step of steps) nodeIds.push(step.target);
  return { nodeIds, relationIds, steps };
}

export function explainCausalPath(model, {
  from,
  to,
  relationTypes = ["causes"],
  maxAlternatives = 5
} = {}) {
  const validation = validateModel(model);
  if (!validation.valid) {
    return {
      status: "invalid",
      path: null,
      alternatives: [],
      searchSummary: null,
      diagnostics: validation.issues.map(item => diagnostic(
        item.code, item.severity, item.message, item.elementIds,
        "Correct the model validation issue before requesting a path explanation."
      ))
    };
  }
  if (typeof from !== "string" || from.trim() === "" ||
      typeof to !== "string" || to.trim() === "" ||
      !model.nodes.some(node => node.id === from) ||
      !model.nodes.some(node => node.id === to)) {
    return {
      status: "invalid", path: null, alternatives: [], searchSummary: null,
      diagnostics: [diagnostic("PATH_ENDPOINT_INVALID", "error", "from and to must reference existing node IDs.", [from, to].filter(id => typeof id === "string"), "Use IDs of nodes in the validated model.")]
    };
  }
  const supportedRelationTypes = new Set(["causes", "permits", "requires", "blocks", "transforms", "observes", "compensates", "depends-on"]);
  if (!Array.isArray(relationTypes) || relationTypes.length === 0 ||
      relationTypes.some(type => typeof type !== "string" || type.trim() === "" || !supportedRelationTypes.has(type))) {
    return {
      status: "invalid", path: null, alternatives: [], searchSummary: null,
      diagnostics: [diagnostic("PATH_RELATION_TYPES_INVALID", "error", "relationTypes must be a non-empty array of relation type strings.")]
    };
  }
  if (!Number.isInteger(maxAlternatives) || maxAlternatives < 0 || maxAlternatives > 50) {
    return {
      status: "invalid", path: null, alternatives: [], searchSummary: null,
      diagnostics: [diagnostic("PATH_ALTERNATIVE_LIMIT_INVALID", "error", "maxAlternatives must be an integer from 0 to 50.")]
    };
  }

  if (from === to) {
    const node = model.nodes.find(item => item.id === from);
    return {
      status: "found",
      path: { nodeIds: [from], relationIds: [], nodes: [node], relations: [], steps: [] },
      alternatives: [],
      selectionReason: "The source and target are identical; the shortest path contains zero relations.",
      searchSummary: { eligibleRelationCount: 0, visitedNodeCount: 1, shortestDistance: 0, shortestPathCount: 1, alternativesReturned: 0, alternativesTruncated: false },
      diagnostics: []
    };
  }

  const allowed = new Set(relationTypes);
  const eligible = model.relations.filter(relation => allowed.has(relation.type)).sort((a, b) => a.id.localeCompare(b.id));
  const adjacency = new Map(model.nodes.map(node => [node.id, []]));
  for (const relation of eligible) adjacency.get(relation.source).push(relation);

  const distance = new Map([[from, 0]]);
  const predecessors = new Map();
  const queue = [from];
  let cursor = 0;
  while (cursor < queue.length) {
    const current = queue[cursor++];
    for (const relation of adjacency.get(current) ?? []) {
      const next = relation.target;
      const nextDistance = distance.get(current) + 1;
      if (!distance.has(next)) {
        distance.set(next, nextDistance);
        predecessors.set(next, [relation]);
        queue.push(next);
      } else if (distance.get(next) === nextDistance) {
        predecessors.get(next).push(relation);
      }
    }
  }

  if (!distance.has(to)) {
    return {
      status: "not-found",
      path: null,
      alternatives: [],
      searchSummary: {
        eligibleRelationCount: eligible.length,
        visitedNodeCount: distance.size,
        shortestDistance: null,
        shortestPathCount: 0,
        alternativesReturned: 0,
        alternativesTruncated: false
      },
      diagnostics: [diagnostic("PATH_NOT_FOUND", "warning", `No directed path was found from ${from} to ${to} using relation types: ${sorted(relationTypes).join(", ")}.`, [from, to], "Check relation direction and include only relation types whose semantics are appropriate for this question.")]
    };
  }

  const cap = maxAlternatives + 2;
  const foundPaths = [];
  function collect(current, reverseRelationIds) {
    if (foundPaths.length >= cap) return;
    if (current === from) {
      foundPaths.push([...reverseRelationIds].reverse());
      return;
    }
    const incoming = [...(predecessors.get(current) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    for (const relation of incoming) {
      collect(relation.source, [...reverseRelationIds, relation.id]);
      if (foundPaths.length >= cap) break;
    }
  }
  collect(to, []);
  foundPaths.sort((a, b) => a.join("\u0000").localeCompare(b.join("\u0000")));
  const truncated = foundPaths.length > maxAlternatives + 1;
  const primaryIds = foundPaths[0] ?? [];
  const alternativesIds = foundPaths.slice(1, maxAlternatives + 1);
  const nodesById = new Map(model.nodes.map(node => [node.id, node]));
  const details = relationIds => {
    const value = pathFromRelationIds(relationIds, eligible, from);
    return {
      ...value,
      nodes: value.nodeIds.map(id => nodesById.get(id)),
      relations: value.steps,
      steps: value.steps.map((relation, index) => ({
        index: index + 1,
        from: relation.source,
        relationId: relation.id,
        relationType: relation.type,
        to: relation.target,
        reason: "This directed relation is part of a shortest path under the selected relationTypes filter."
      }))
    };
  };
  const path = details(primaryIds);
  return {
    status: "found",
    path,
    alternatives: alternativesIds.map(details),
    selectionReason: "The primary path has the fewest relations. Ties are resolved lexicographically by relation ID sequence; alternatives contain other shortest paths only.",
    searchSummary: {
      eligibleRelationCount: eligible.length,
      visitedNodeCount: distance.size,
      shortestDistance: distance.get(to),
      shortestPathCount: foundPaths.length > maxAlternatives + 1 ? null : foundPaths.length,
      shortestPathCountLowerBound: foundPaths.length,
      shortestPathCountExact: foundPaths.length <= maxAlternatives + 1,
      alternativesReturned: alternativesIds.length,
      alternativesTruncated: foundPaths.length > maxAlternatives + 1
    },
    diagnostics: []
  };
}
