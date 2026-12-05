import { validateModel } from "./validator.js";
import { createDiagnostic } from "./diagnostics.js";

function diagnostic(code, severity, explanation, affectedIds = [], remediation = "Review the cycle policy and causal topology.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, remediation });
}
function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }

function classifyComponent(nodeIds, nodesById) {
  const transitionNodes = nodeIds.map(id => nodesById.get(id)).filter(node => node.type === "transition");
  const policies = transitionNodes.map(node => ({ transitionId: node.id, policy: node.properties.cyclePolicy ?? null }));
  if (transitionNodes.length === 0) return { classification: "unclassified", policies, code: "CYCLE_POLICY_MISSING" };

  const invalid = policies.filter(({ policy }) => policy !== null && (
    !policy || typeof policy !== "object" || Array.isArray(policy) ||
    (policy.kind === "bounded-repeat" && (
      Object.keys(policy).some(key => !["kind", "maxIterations"].includes(key)) ||
      !Number.isInteger(policy.maxIterations) || policy.maxIterations < 1
    )) ||
    (policy.kind === "termination-declared" && (
      Object.keys(policy).some(key => !["kind", "reference"].includes(key)) ||
      typeof policy.reference !== "string" || policy.reference.trim() === ""
    )) ||
    !["bounded-repeat", "termination-declared"].includes(policy.kind)
  ));
  if (invalid.length > 0) return { classification: "invalid-policy", policies, code: "CYCLE_POLICY_INVALID" };

  const kinds = policies.map(item => item.policy?.kind ?? "missing");
  if (kinds.every(kind => kind === "bounded-repeat")) {
    return { classification: "bounded", policies, code: null };
  }
  if (kinds.every(kind => kind === "termination-declared")) {
    return { classification: "termination-declared-unverified", policies, code: "CYCLE_TERMINATION_UNVERIFIED" };
  }
  if (kinds.every(kind => kind === "missing")) {
    return { classification: "unclassified", policies, code: "CYCLE_POLICY_MISSING" };
  }
  return { classification: "mixed", policies, code: "CYCLE_POLICY_MIXED" };
}

export function analyzeCausalCycles(model) {
  const validation = validateModel(model);
  if (!validation.valid) {
    return {
      status: "invalid",
      analysisKind: "causal-topology",
      components: [],
      diagnostics: validation.issues.map(item => diagnostic(
        item.code, item.severity, item.message, item.elementIds,
        "Correct the model validation issue before cycle analysis."
      ))
    };
  }

  const nodesById = new Map(model.nodes.map(node => [node.id, node]));
  const adjacency = new Map(model.nodes.map(node => [node.id, []]));
  const causes = model.relations.filter(relation => relation.type === "causes");
  for (const relation of causes) adjacency.get(relation.source).push(relation.target);
  for (const [nodeId, targets] of adjacency) adjacency.set(nodeId, sorted(targets));

  let nextIndex = 0;
  const indices = new Map();
  const lowLinks = new Map();
  const stack = [];
  const onStack = new Set();
  const stronglyConnected = [];

  function connect(nodeId) {
    indices.set(nodeId, nextIndex);
    lowLinks.set(nodeId, nextIndex);
    nextIndex += 1;
    stack.push(nodeId);
    onStack.add(nodeId);

    for (const target of adjacency.get(nodeId) ?? []) {
      if (!indices.has(target)) {
        connect(target);
        lowLinks.set(nodeId, Math.min(lowLinks.get(nodeId), lowLinks.get(target)));
      } else if (onStack.has(target)) {
        lowLinks.set(nodeId, Math.min(lowLinks.get(nodeId), indices.get(target)));
      }
    }

    if (lowLinks.get(nodeId) === indices.get(nodeId)) {
      const component = [];
      let current;
      do {
        current = stack.pop();
        onStack.delete(current);
        component.push(current);
      } while (current !== nodeId);
      stronglyConnected.push(sorted(component));
    }
  }

  for (const nodeId of sorted(adjacency.keys())) if (!indices.has(nodeId)) connect(nodeId);

  const cyclic = stronglyConnected.filter(component =>
    component.length > 1 || (adjacency.get(component[0]) ?? []).includes(component[0])
  );
  const components = cyclic.map(nodeIds => {
    const classified = classifyComponent(nodeIds, nodesById);
    return {
      nodeIds,
      transitionIds: nodeIds.filter(id => nodesById.get(id).type === "transition"),
      classification: classified.classification,
      transitionPolicies: classified.policies.sort((a, b) => a.transitionId.localeCompare(b.transitionId)),
      diagnosticCode: classified.code
    };
  }).sort((a, b) => a.nodeIds[0].localeCompare(b.nodeIds[0]));

  const diagnostics = [];
  for (const component of components) {
    if (!component.diagnosticCode) continue;
    const descriptions = {
      CYCLE_POLICY_MISSING: "A causal cycle has no explicit policy on every transition in its strongly connected component.",
      CYCLE_POLICY_MIXED: "Transitions in this causal cycle declare missing or incompatible cycle policies.",
      CYCLE_POLICY_INVALID: "At least one transition declares an invalid cycle policy.",
      CYCLE_TERMINATION_UNVERIFIED: "A termination condition is declared, but this structural analyzer does not prove that it will terminate."
    };
    const remediation = component.diagnosticCode === "CYCLE_POLICY_MISSING"
      ? "Declare bounded-repeat with maxIterations or termination-declared with a stable evidence reference on every transition in the component."
      : component.diagnosticCode === "CYCLE_POLICY_MIXED"
        ? "Make cycle policies explicit and consistent for every transition in the component."
        : component.diagnosticCode === "CYCLE_POLICY_INVALID"
          ? "Use bounded-repeat with a positive integer maxIterations, or termination-declared with a non-empty reference."
          : "Provide formal termination evidence and verify it in a dedicated analysis; this declaration is not a proof.";
    diagnostics.push(diagnostic(component.diagnosticCode, "warning", descriptions[component.diagnosticCode], component.nodeIds, remediation));
  }

  return { status: "complete", analysisKind: "causal-topology", components, diagnostics };
}
