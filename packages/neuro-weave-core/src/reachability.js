import { validateModel } from "./validator.js";
import { createDiagnostic } from "./diagnostics.js";

function diagnostic(code, severity, explanation, affectedIds = [], remediation = "Review the model and provide explicit transition semantics.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, remediation });
}
function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }

export function analyzeReachability(model, { initialStateIds } = {}) {
  const validation = validateModel(model);
  const stateNodes = Array.isArray(model?.nodes) ? model.nodes.filter(node => node?.type === "state") : [];
  const allStateIds = sorted(stateNodes.map(node => node.id).filter(id => typeof id === "string"));
  if (!validation.valid) {
    return {
      status: "invalid",
      analysisKind: "structural",
      initialStateIds: Array.isArray(initialStateIds) ? sorted(initialStateIds.filter(id => typeof id === "string")) : [],
      reachableStateIds: [],
      unreachableStateIds: [],
      unresolvedStateIds: allStateIds,
      activatedTransitionIds: [],
      blockedTransitions: [],
      stateTraces: [],
      diagnostics: validation.issues.map(item => diagnostic(
        item.code,
        item.severity,
        item.message,
        item.elementIds,
        "Correct the reported model validation issue before reachability analysis."
      ))
    };
  }
  if (initialStateIds !== undefined && !Array.isArray(initialStateIds)) {
    return {
      status: "invalid",
      analysisKind: "structural",
      initialStateIds: [],
      reachableStateIds: [],
      unreachableStateIds: [],
      unresolvedStateIds: allStateIds,
      activatedTransitionIds: [],
      blockedTransitions: [],
      stateTraces: [],
      diagnostics: [diagnostic("INITIAL_STATES_INVALID", "error", "initialStateIds must be an array of unique state IDs.", [])]
    };
  }
  if (!Array.isArray(initialStateIds) || initialStateIds.length === 0) {
    return {
      status: "indeterminate",
      analysisKind: "structural",
      initialStateIds: [],
      reachableStateIds: [],
      unreachableStateIds: [],
      unresolvedStateIds: allStateIds,
      activatedTransitionIds: [],
      blockedTransitions: [],
      stateTraces: [],
      diagnostics: [diagnostic(
        "INITIAL_STATES_REQUIRED",
        "warning",
        "Reachability cannot classify states until the caller supplies an explicit non-empty initialStateIds set.",
        allStateIds,
        "Provide the model's actual initial state IDs; do not infer them from node order or graph topology."
      )]
    };
  }
  if (new Set(initialStateIds).size !== initialStateIds.length ||
      initialStateIds.some(id => typeof id !== "string" || id.trim() === "")) {
    return {
      status: "invalid",
      analysisKind: "structural",
      initialStateIds: [],
      reachableStateIds: [],
      unreachableStateIds: [],
      unresolvedStateIds: allStateIds,
      activatedTransitionIds: [],
      blockedTransitions: [],
      stateTraces: [],
      diagnostics: [diagnostic("INITIAL_STATES_INVALID", "error", "initialStateIds must contain unique non-empty state IDs.", initialStateIds.filter(id => typeof id === "string"))]
    };
  }

  const nodesById = new Map(model.nodes.map(node => [node.id, node]));
  const invalidStarts = initialStateIds.filter(id => nodesById.get(id)?.type !== "state");
  if (invalidStarts.length > 0) {
    return {
      status: "invalid",
      analysisKind: "structural",
      initialStateIds: sorted(initialStateIds),
      reachableStateIds: [],
      unreachableStateIds: [],
      unresolvedStateIds: allStateIds,
      activatedTransitionIds: [],
      blockedTransitions: [],
      stateTraces: [],
      diagnostics: [diagnostic("INITIAL_STATE_NOT_FOUND", "error", "Every initialStateId must reference an existing state node.", invalidStarts, "Replace invalid IDs with existing nodes of type state.")]
    };
  }

  const causes = model.relations.filter(relation => relation.type === "causes");
  const transitions = model.nodes.filter(node => node.type === "transition").sort((a, b) => a.id.localeCompare(b.id));
  const inputRelations = new Map();
  const outputRelations = new Map();
  for (const transition of transitions) {
    inputRelations.set(transition.id, causes.filter(relation =>
      relation.target === transition.id && nodesById.get(relation.source)?.type === "state"
    ).sort((a, b) => a.id.localeCompare(b.id)));
    outputRelations.set(transition.id, causes.filter(relation =>
      relation.source === transition.id && nodesById.get(relation.target)?.type === "state"
    ).sort((a, b) => a.id.localeCompare(b.id)));
  }

  const diagnostics = [];
  const unresolvedTransitions = [];
  const reachable = new Set(initialStateIds);
  const traces = new Map(initialStateIds.map(id => [id, {
    stateId: id, initial: true, transitionId: null, inputStateIds: [], relationIds: []
  }]));
  const activated = new Set();
  const blocked = new Map();

  for (const transition of transitions) {
    if (outputRelations.get(transition.id).length === 0) continue;
    const inputs = inputRelations.get(transition.id);
    const activation = transition.properties.activation;
    if (inputs.length === 0) {
      unresolvedTransitions.push(transition.id);
      diagnostics.push(diagnostic(
        "TRANSITION_INPUTS_UNDEFINED", "warning",
        `Transition ${transition.id} produces states but has no incoming causes relation from a state.`,
        [transition.id],
        "Connect one or more source state nodes to this transition using causes relations."
      ));
    } else if (!["any", "all"].includes(activation)) {
      unresolvedTransitions.push(transition.id);
      diagnostics.push(diagnostic(
        "TRANSITION_ACTIVATION_UNDEFINED", "warning",
        `Transition ${transition.id} must declare properties.activation as 'any' or 'all'.`,
        [transition.id],
        "Set activation to 'any' for OR semantics or 'all' for AND semantics."
      ));
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const transition of transitions) {
      if (activated.has(transition.id) || unresolvedTransitions.includes(transition.id)) continue;
      const outputs = outputRelations.get(transition.id);
      if (outputs.length === 0) continue;
      const inputs = inputRelations.get(transition.id);
      const inputIds = sorted(inputs.map(relation => relation.source));
      const activation = transition.properties.activation;
      const ready = activation === "any"
        ? inputIds.some(id => reachable.has(id))
        : inputIds.every(id => reachable.has(id));
      if (!ready) {
        blocked.set(transition.id, {
          transitionId: transition.id,
          reason: "INPUT_STATES_NOT_REACHABLE",
          requiredInputStateIds: inputIds,
          reachableInputStateIds: inputIds.filter(id => reachable.has(id))
        });
        continue;
      }

      const usedInputs = activation === "any"
        ? [inputIds.find(id => reachable.has(id))]
        : inputIds;
      const inputRelationIds = inputs
        .filter(relation => usedInputs.includes(relation.source))
        .map(relation => relation.id);
      activated.add(transition.id);
      blocked.delete(transition.id);
      for (const output of outputs) {
        if (reachable.has(output.target)) continue;
        reachable.add(output.target);
        traces.set(output.target, {
          stateId: output.target,
          initial: false,
          transitionId: transition.id,
          inputStateIds: usedInputs,
          relationIds: [...inputRelationIds, output.id]
        });
        changed = true;
      }
    }
  }

  const reachableStateIds = sorted(reachable);
  const unresolvedStateIds = unresolvedTransitions.length > 0
    ? allStateIds.filter(id => !reachable.has(id))
    : [];
  const unreachableStateIds = unresolvedTransitions.length > 0
    ? []
    : allStateIds.filter(id => !reachable.has(id));

  return {
    status: unresolvedTransitions.length > 0 ? "incomplete" : "complete",
    analysisKind: "structural",
    initialStateIds: sorted(initialStateIds),
    reachableStateIds,
    unreachableStateIds,
    unresolvedStateIds: sorted(unresolvedStateIds),
    activatedTransitionIds: sorted(activated),
    blockedTransitions: [...blocked.values()].sort((a, b) => a.transitionId.localeCompare(b.transitionId)),
    stateTraces: [...traces.values()].sort((a, b) => a.stateId.localeCompare(b.stateId)),
    diagnostics
  };
}
