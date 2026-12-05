import { validateModel } from "./validator.js";
import { createDiagnostic } from "./diagnostics.js";

const DEFAULT_DEPENDENCY_TYPES = ["causes", "depends-on", "requires", "transforms"];
function diagnostic(code, severity, explanation, affectedIds = [], remediation = "Review the changed element and its dependency scope.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, remediation });
}
function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }

export function analyzeImpact(model, {
  nodeId,
  relationId,
  dependencyRelationTypes = DEFAULT_DEPENDENCY_TYPES,
  includeObservations = true,
  includeConstraints = true
} = {}) {
  const validation = validateModel(model);
  if (!validation.valid) {
    return {
      status: "invalid", changedElement: null, directlyAffectedNodeIds: [],
      downstreamNodeIds: [], affectedNodeIds: [], affectedRelationIds: [],
      affectedConstraints: [], affectedObservations: [], explanations: [],
      diagnostics: validation.issues.map(item => diagnostic(
        item.code, item.severity, item.message, item.elementIds,
        "Correct the model validation issue before impact analysis."
      ))
    };
  }
  if ((nodeId === undefined) === (relationId === undefined)) {
    return {
      status: "invalid", changedElement: null, directlyAffectedNodeIds: [],
      downstreamNodeIds: [], affectedNodeIds: [], affectedRelationIds: [],
      affectedConstraints: [], affectedObservations: [], explanations: [],
      diagnostics: [diagnostic("IMPACT_TARGET_INVALID", "error", "Provide exactly one of nodeId or relationId.")]
    };
  }
  if (!Array.isArray(dependencyRelationTypes) || dependencyRelationTypes.length === 0 ||
      dependencyRelationTypes.some(type => typeof type !== "string" || !DEFAULT_DEPENDENCY_TYPES.includes(type))) {
    return {
      status: "invalid", changedElement: null, directlyAffectedNodeIds: [],
      downstreamNodeIds: [], affectedNodeIds: [], affectedRelationIds: [],
      affectedConstraints: [], affectedObservations: [], explanations: [],
      diagnostics: [diagnostic("IMPACT_RELATION_TYPES_INVALID", "error", `dependencyRelationTypes must contain only: ${DEFAULT_DEPENDENCY_TYPES.join(", ")}.`)]
    };
  }
  if (typeof includeObservations !== "boolean" || typeof includeConstraints !== "boolean") {
    return {
      status: "invalid", changedElement: null, directlyAffectedNodeIds: [],
      downstreamNodeIds: [], affectedNodeIds: [], affectedRelationIds: [],
      affectedConstraints: [], affectedObservations: [], explanations: [],
      diagnostics: [diagnostic("IMPACT_OPTIONS_INVALID", "error", "includeObservations and includeConstraints must be booleans.")]
    };
  }

  const nodesById = new Map(model.nodes.map(node => [node.id, node]));
  const relationsById = new Map(model.relations.map(relation => [relation.id, relation]));
  let changedElement;
  let seeds;
  if (nodeId !== undefined) {
    if (typeof nodeId !== "string" || !nodesById.has(nodeId)) {
      return {
        status: "invalid", changedElement: null, directlyAffectedNodeIds: [],
        downstreamNodeIds: [], affectedNodeIds: [], affectedRelationIds: [],
        affectedConstraints: [], affectedObservations: [], explanations: [],
        diagnostics: [diagnostic("IMPACT_NODE_NOT_FOUND", "error", "nodeId must reference an existing model node.", [nodeId].filter(id => typeof id === "string"))]
      };
    }
    changedElement = { kind: "node", id: nodeId };
    seeds = [nodeId];
  } else {
    if (typeof relationId !== "string" || !relationsById.has(relationId)) {
      return {
        status: "invalid", changedElement: null, directlyAffectedNodeIds: [],
        downstreamNodeIds: [], affectedNodeIds: [], affectedRelationIds: [],
        affectedConstraints: [], affectedObservations: [], explanations: [],
        diagnostics: [diagnostic("IMPACT_RELATION_NOT_FOUND", "error", "relationId must reference an existing model relation.", [relationId].filter(id => typeof id === "string"))]
      };
    }
    const relation = relationsById.get(relationId);
    changedElement = { kind: "relation", id: relationId };
    seeds = [relation.source, relation.target];
  }

  const allowed = new Set(dependencyRelationTypes);
  const adjacency = new Map(model.nodes.map(node => [node.id, []]));
  for (const relation of model.relations) {
    if (allowed.has(relation.type)) adjacency.get(relation.source).push(relation);
  }
  for (const edges of adjacency.values()) edges.sort((a, b) => a.id.localeCompare(b.id));

  const direct = new Set(seeds);
  const affected = new Set(seeds);
  const visitedDepth = new Map(seeds.map(id => [id, 0]));
  const explanations = new Map(seeds.map(id => [id, {
    elementId: id, category: "direct", depth: 0, viaNodeId: null, viaRelationIds: [],
    reason: changedElement.kind === "node"
      ? "This node is the explicit change target."
      : "This node is an endpoint of the changed relation."
  }]));
  const affectedRelations = new Set(relationId ? [relationId] : []);
  const queue = [...seeds].sort((a, b) => a.localeCompare(b));
  let cursor = 0;
  while (cursor < queue.length) {
    const current = queue[cursor++];
    for (const relation of adjacency.get(current) ?? []) {
      const next = relation.target;
      affectedRelations.add(relation.id);
      if (affected.has(next)) continue;
      affected.add(next);
      visitedDepth.set(next, visitedDepth.get(current) + 1);
      explanations.set(next, {
        elementId: next,
        category: "downstream",
        depth: visitedDepth.get(next),
        viaNodeId: current,
        viaRelationIds: [relation.id],
        reason: `Reached through the directed '${relation.type}' relation ${relation.id} from ${current}.`
      });
      queue.push(next);
    }
  }

  const affectedConstraints = [];
  if (includeConstraints) {
    for (const node of model.nodes.filter(item => item.type === "constraint").sort((a, b) => a.id.localeCompare(b.id))) {
      const p = node.properties;
      const references = p.kind === "requires-causal-path" ? [p.from, p.to]
        : p.kind === "requires-capability" ? [p.capabilityId] : [];
      const matchedReferences = references.filter(id => affected.has(id));
      const linkedRelations = model.relations.filter(relation =>
        (relation.type === "permits" || relation.type === "blocks") &&
        ((relation.source === node.id && affected.has(relation.target)) ||
         (relation.target === node.id && affected.has(relation.source)))
      );
      if (matchedReferences.length === 0 && linkedRelations.length === 0) continue;
      for (const relation of linkedRelations) affectedRelations.add(relation.id);
      affectedConstraints.push(node.id);
      explanations.set(node.id, {
        elementId: node.id,
        category: "constraint",
        depth: 0,
        viaNodeId: matchedReferences[0] ?? (linkedRelations[0].source === node.id ? linkedRelations[0].target : linkedRelations[0].source),
        viaRelationIds: linkedRelations.map(relation => relation.id),
        reason: matchedReferences.length > 0
          ? `Constraint ${node.id} references affected element(s): ${sorted(matchedReferences).join(", ")}.`
          : `Constraint ${node.id} is linked to an affected element by permits/blocks relation.`
      });
    }
  }

  const affectedObservations = [];
  if (includeObservations) {
    for (const relation of model.relations.filter(item => item.type === "observes").sort((a, b) => a.id.localeCompare(b.id))) {
      if (!affected.has(relation.target)) continue;
      const observation = nodesById.get(relation.source);
      if (observation?.type !== "observation") continue;
      affectedRelations.add(relation.id);
      affectedObservations.push(observation.id);
      if (!explanations.has(observation.id)) {
        explanations.set(observation.id, {
          elementId: observation.id,
          category: "observation",
          depth: 0,
          viaNodeId: relation.target,
          viaRelationIds: [relation.id],
          reason: `Observation ${observation.id} observes affected element ${relation.target}.`
        });
      }
    }
  }

  const directIds = sorted(direct);
  const affectedIds = sorted(affected);
  const downstreamIds = sorted([...affected].filter(id => !direct.has(id)));
  const allExplanations = [...explanations.values()].sort((a, b) => a.elementId.localeCompare(b.elementId));
  return {
    status: "complete",
    changedElement,
    directlyAffectedNodeIds: directIds,
    downstreamNodeIds: downstreamIds,
    affectedNodeIds: affectedIds,
    affectedRelationIds: sorted(affectedRelations),
    affectedConstraints: sorted(affectedConstraints),
    affectedObservations: sorted(affectedObservations),
    explanations: allExplanations,
    diagnostics: []
  };
}
