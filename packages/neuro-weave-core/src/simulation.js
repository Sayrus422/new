import { validateScenario } from "./scenario.js";
import { validateModel } from "./validator.js";
import { createDiagnostic } from "./diagnostics.js";
import { createExecutionTrace } from "./trace.js";
import { contentDigest } from "./fingerprint.js";

function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }
function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function matchesDigest(value, digest) {
  try { return typeof digest === "string" && contentDigest(value) === digest; }
  catch { return false; }
}
function matchesDigest(value, digest) {
  try { return typeof digest === "string" && contentDigest(value) === digest; }
  catch { return false; }
}
function validateCheckpoint(checkpoint, model, scenario) {
  if (!isRecord(checkpoint) || checkpoint.schema !== "neuro-weave/checkpoint@0.1") return false;
  const { checkpointDigest, ...payload } = checkpoint;
  if (!matchesDigest(payload, checkpointDigest)) return false;
  if (checkpoint.modelDigest !== contentDigest(model) ||
      checkpoint.simulationVersion !== "neuro-weave/simulation@0.1" ||
      !Array.isArray(checkpoint.initialStateIds) ||
      JSON.stringify(sorted(checkpoint.initialStateIds)) !== JSON.stringify(sorted(scenario.given.initialStateIds))) return false;
  if (!Array.isArray(checkpoint.prefixSteps) || !Array.isArray(checkpoint.prefixStepIds) ||
      checkpoint.prefixSteps.length !== checkpoint.prefixStepIds.length ||
      checkpoint.prefixStepIds.some((id, index) => id !== checkpoint.prefixSteps[index]?.stepId) ||
      checkpoint.prefixSteps.length > scenario.when.length ||
      !matchesDigest(checkpoint.prefixSteps, contentDigest(scenario.when.slice(0, checkpoint.prefixSteps.length)))) return false;
  if (!isRecord(checkpoint.scenarioOptions) || !matchesDigest(checkpoint.scenarioOptions, contentDigest(scenario.options))) return false;
  const expectedPrefix = contentDigest({
    modelDigest: checkpoint.modelDigest,
    simulationVersion: checkpoint.simulationVersion,
    initialStateIds: sorted(checkpoint.initialStateIds),
    scenarioOptions: checkpoint.scenarioOptions,
    prefixSteps: checkpoint.prefixSteps
  });
  if (checkpoint.prefixFingerprint !== expectedPrefix) return false;
  if (!Array.isArray(checkpoint.activeStateIds) || checkpoint.activeStateIds.some(id => typeof id !== "string") ||
      !isRecord(checkpoint.stateActivationTicks) || Object.values(checkpoint.stateActivationTicks).some(tick => !Number.isInteger(tick) || tick < 0) ||
      !isRecord(checkpoint.transitionActivationTicks) || Object.values(checkpoint.transitionActivationTicks).some(ticks => !Array.isArray(ticks) || ticks.some(tick => !Number.isInteger(tick) || tick < 0)) ||
      !Array.isArray(checkpoint.diagnosticTicks) || checkpoint.diagnosticTicks.some(item => !isRecord(item) || typeof item.code !== "string" || !Number.isInteger(item.tick) || item.tick < 0) ||
      !Array.isArray(checkpoint.prefixStepResults) ||
      checkpoint.prefixStepResults.length !== checkpoint.prefixSteps.length ||
      !Array.isArray(checkpoint.prefixDiagnostics) || !Array.isArray(checkpoint.uncertainTransitions) ||
      !Array.isArray(checkpoint.traceEventIds) || !Number.isInteger(checkpoint.logicalTick) || checkpoint.logicalTick < 0) return false;
  if (checkpoint.prefixStepResults.some((step, index) => step?.stepId !== checkpoint.prefixStepIds[index])) return false;
  if (checkpoint.uncertainTransitions.some(item => !isRecord(item) || typeof item.transitionId !== "string" || !Array.isArray(item.entries))) return false;
  return true;
}
function diagnostic(code, severity, explanation, affectedIds = [], relationIds = [], remediation = "Review the scenario request and model transition topology.") {
  return createDiagnostic({
    code, severity, explanation, affectedIds,
    trace: { nodeIds: affectedIds, relationIds },
    remediation
  });
}
function invalidResult(issues) {
  return {
    status: "invalid",
    analysisKind: "deterministic-scenario-simulation",
    stepResults: [],
    finalActiveStateIds: [],
    stateActivationTicks: {},
    transitionActivationTicks: {},
    assertionResults: [],
    diagnostics: issues,
    summary: { requestCount: 0, activatedCount: 0, blockedCount: 0, indeterminateCount: 0, finalLogicalTick: 0 }
  };
}

export function simulateScenario(model, scenario, options = {}) {
  const modelValidation = validateModel(model);
  if (!modelValidation.valid) {
    return invalidResult(modelValidation.issues.map(item => diagnostic(
      item.code, item.severity, item.message, item.elementIds,
      item.trace?.relationIds ?? [],
      "Correct the canonical model before simulation."
    )));
  }
  const scenarioValidation = validateScenario(scenario, model);
  if (!scenarioValidation.valid) return invalidResult(scenarioValidation.issues);
  if (!isRecord(options) || Object.keys(options).some(key => key !== "checkpoint")) {
    return invalidResult([diagnostic("SIMULATION_OPTIONS_INVALID", "error", "Simulation options may contain only a validated checkpoint.")]);
  }
  const checkpoint = options.checkpoint ?? null;
  if (checkpoint !== null && !validateCheckpoint(checkpoint, model, scenario)) {
    return invalidResult([diagnostic("SIMULATION_CHECKPOINT_INVALID", "error", "Checkpoint identity, prefix, digest, or state snapshot does not match this model/scenario.")]);
  }

  const nodesById = new Map(model.nodes.map(node => [node.id, node]));
  const causes = model.relations.filter(relation => relation.type === "causes");
  const inputRelations = new Map();
  const outputRelations = new Map();
  for (const transition of model.nodes.filter(node => node.type === "transition")) {
    inputRelations.set(transition.id, causes.filter(relation =>
      relation.target === transition.id && nodesById.get(relation.source)?.type === "state"
    ).sort((a, b) => a.id.localeCompare(b.id)));
    outputRelations.set(transition.id, causes.filter(relation =>
      relation.source === transition.id && nodesById.get(relation.target)?.type === "state"
    ).sort((a, b) => a.id.localeCompare(b.id)));
  }

  const activeStates = new Set(checkpoint?.activeStateIds ?? scenario.given.initialStateIds);
  const stateActivationTicks = new Map(checkpoint
    ? Object.entries(checkpoint.stateActivationTicks)
    : scenario.given.initialStateIds.map(id => [id, 0]));
  const transitionActivationTicks = new Map(checkpoint
    ? Object.entries(checkpoint.transitionActivationTicks).map(([id, ticks]) => [id, [...ticks]])
    : []);
  const diagnosticTicks = checkpoint ? structuredClone(checkpoint.diagnosticTicks) : [];
  const stepResults = checkpoint ? structuredClone(checkpoint.prefixStepResults) : [];
  const diagnostics = checkpoint ? structuredClone(checkpoint.prefixDiagnostics) : [];
  const uncertainTransitions = new Map(checkpoint
    ? checkpoint.uncertainTransitions.map(item => [item.transitionId, structuredClone(item.entries)])
    : []);
  let finalLogicalTick = checkpoint?.logicalTick ?? 0;
  const startIndex = checkpoint?.prefixSteps.length ?? 0;

  function recordDiagnostic(item, tick) {
    diagnostics.push(item);
    diagnosticTicks.push({ code: item.code, tick });
  }
  function recordUncertainty(transitionId, tick, possibleOutputIds) {
    if (!uncertainTransitions.has(transitionId)) uncertainTransitions.set(transitionId, []);
    uncertainTransitions.get(transitionId).push({ tick, possibleOutputIds: sorted(possibleOutputIds) });
  }
  function emitStepDiagnostic(step, code, explanation, relationIds, { severity = "warning", remediation } = {}) {
    const item = diagnostic(
      code, severity, explanation,
      [step.transitionId, ...step.inputStateIds, ...step.outputStateIds].filter(Boolean),
      relationIds,
      remediation ?? "Review the transition's causal inputs, constraints, and execution semantics."
    );
    recordDiagnostic(item, step.tick);
    return item;
  }

  for (let sequence = startIndex; sequence < scenario.when.length; sequence += 1) {
    const request = scenario.when[sequence];
    finalLogicalTick = Math.max(finalLogicalTick, request.atTick);
    const transition = nodesById.get(request.transitionId);
    const inputs = inputRelations.get(transition.id) ?? [];
    const outputs = outputRelations.get(transition.id) ?? [];
    const inputStateIds = sorted(new Set(inputs.map(relation => relation.source)));
    const outputStateIds = sorted(new Set(outputs.map(relation => relation.target)));
    const activeInputStateIds = inputStateIds.filter(id => activeStates.has(id));
    const base = {
      sequence,
      stepId: request.stepId,
      transitionId: transition.id,
      tick: request.atTick,
      status: "blocked",
      inputStateIds,
      activeInputStateIds,
      witnessStateIds: [],
      outputStateIds: [],
      newlyActivatedStateIds: [],
      relationIds: [],
      causalWitness: null,
      diagnosticCodes: []
    };

    const blockRelations = model.relations.filter(relation =>
      relation.type === "blocks" && relation.target === transition.id &&
      nodesById.get(relation.source)?.type === "constraint"
    ).sort((a, b) => a.id.localeCompare(b.id));
    const unconditionalBlocks = blockRelations.filter(relation => relation.guard === null);
    if (unconditionalBlocks.length > 0) {
      const item = emitStepDiagnostic(
        { ...base, outputStateIds }, "SIM_TRANSITION_BLOCKED_BY_CONSTRAINT",
        `Transition ${transition.id} is blocked by unconditional constraint relation(s).`,
        unconditionalBlocks.map(relation => relation.id),
        { severity: "error", remediation: "Resolve the blocking constraint or choose a scenario whose transition is not prohibited." }
      );
      stepResults.push({ ...base, status: "blocked", relationIds: unconditionalBlocks.map(relation => relation.id), diagnosticCodes: [item.code] });
      continue;
    }
    const conditionalBlocks = blockRelations.filter(relation => relation.guard !== null);
    if (conditionalBlocks.length > 0) {
      const item = emitStepDiagnostic(
        { ...base, outputStateIds }, "SIM_BLOCK_GUARD_UNRESOLVED",
        `Transition ${transition.id} is subject to guarded block relation(s); their truth values are unknown.`,
        conditionalBlocks.map(relation => relation.id)
      );
      recordUncertainty(transition.id, request.atTick, outputStateIds);
      stepResults.push({ ...base, status: "indeterminate", relationIds: conditionalBlocks.map(relation => relation.id), diagnosticCodes: [item.code] });
      continue;
    }

    const requiredCapabilities = model.relations.filter(relation =>
      relation.type === "requires" && relation.source === transition.id &&
      nodesById.get(relation.target)?.type === "capability"
    ).sort((a, b) => a.id.localeCompare(b.id));
    if (requiredCapabilities.length > 0) {
      const item = emitStepDiagnostic(
        { ...base, outputStateIds }, "SIM_CAPABILITY_CONTEXT_MISSING",
        `Transition ${transition.id} requires capabilities, but scenario 0.1 has no capability-grant contract.`,
        requiredCapabilities.map(relation => relation.id),
        { severity: "error", remediation: "Provide explicit capability grants through a future capability-aware simulation contract; do not infer authorization." }
      );
      recordUncertainty(transition.id, request.atTick, outputStateIds);
      stepResults.push({ ...base, status: "indeterminate", relationIds: requiredCapabilities.map(relation => relation.id), diagnosticCodes: [item.code] });
      continue;
    }

    const semanticRelations = [...inputs, ...outputs];
    const unresolvedRelations = semanticRelations.filter(relation =>
      relation.guard !== null || relation.effect !== null || relation.temporalPolicy !== "once"
    );
    if (unresolvedRelations.length > 0) {
      const item = emitStepDiagnostic(
        { ...base, outputStateIds }, "SIM_RELATION_SEMANTICS_UNRESOLVED",
        `Transition ${transition.id} uses guarded, effectful, or non-once causal relation semantics that simulation 0.1 does not interpret.`,
        unresolvedRelations.map(relation => relation.id),
        { remediation: "Define versioned guard/effect/temporal-policy semantics in a trusted evaluator before simulating this transition." }
      );
      recordUncertainty(transition.id, request.atTick, outputStateIds);
      stepResults.push({ ...base, status: "indeterminate", relationIds: unresolvedRelations.map(relation => relation.id), diagnosticCodes: [item.code] });
      continue;
    }

    if (inputStateIds.length === 0) {
      const item = emitStepDiagnostic(
        { ...base, outputStateIds }, "SIM_TRANSITION_INPUTS_UNDEFINED",
        `Transition ${transition.id} has no incoming causes relation from a state.`,
        [],
        { remediation: "Add explicit state-to-transition causes relations or define a separate external-trigger contract." }
      );
      recordUncertainty(transition.id, request.atTick, outputStateIds);
      stepResults.push({ ...base, status: "indeterminate", diagnosticCodes: [item.code] });
      continue;
    }

    const activation = transition.properties.activation;
    const ready = activation === "any"
      ? activeInputStateIds.length > 0
      : activeInputStateIds.length === inputStateIds.length;
    if (!ready) {
      const item = emitStepDiagnostic(
        { ...base, outputStateIds }, "SIM_TRANSITION_NOT_READY",
        `Transition ${transition.id} was requested but its ${activation} input condition was not satisfied at logical tick ${request.atTick}.`,
        inputs.map(relation => relation.id),
        "warning",
        "Activate the required input states before requesting this transition."
      );
      stepResults.push({
        ...base,
        status: "blocked",
        relationIds: inputs.map(relation => relation.id),
        diagnosticCodes: [item.code]
      });
      continue;
    }

    // A causal witness is a minimal, deterministic certificate for why this
    // request was allowed to activate under the declared any/all semantics.
    const witnessStateIds = activation === "any" ? [activeInputStateIds[0]] : inputStateIds;
    const witnessRelationByState = new Map();
    for (const relation of inputs) {
      if (witnessStateIds.includes(relation.source) && !witnessRelationByState.has(relation.source)) {
        witnessRelationByState.set(relation.source, relation);
      }
    }
    const witnessRelations = [...witnessRelationByState.values()];
    const newlyActivatedStateIds = [];
    for (const stateId of outputStateIds) {
      if (!activeStates.has(stateId)) {
        activeStates.add(stateId);
        stateActivationTicks.set(stateId, request.atTick);
        newlyActivatedStateIds.push(stateId);
      }
    }
    if (!transitionActivationTicks.has(transition.id)) transitionActivationTicks.set(transition.id, []);
    transitionActivationTicks.get(transition.id).push(request.atTick);
    const outputRelationsUsed = outputs.map(relation => relation.id);
    const causalWitness = {
      rule: activation,
      logicalTick: request.atTick,
      transitionId: transition.id,
      inputStateIds: witnessStateIds,
      inputRelationIds: witnessRelations.map(relation => relation.id),
      outputStateIds,
      outputRelationIds: outputRelationsUsed
    };
    stepResults.push({
      ...base,
      status: "activated",
      witnessStateIds,
      outputStateIds,
      newlyActivatedStateIds: sorted(newlyActivatedStateIds),
      relationIds: [...witnessRelations.map(relation => relation.id), ...outputRelationsUsed],
      causalWitness,
      diagnosticCodes: []
    });
  }

  const hasOccurredBy = (ticks, withinTicks) =>
    ticks !== undefined && ticks.some(tick => withinTicks === undefined || tick <= withinTicks);
  const uncertaintyCanAffect = (transitionId, withinTicks, stateId) =>
    (uncertainTransitions.get(transitionId) ?? []).some(item =>
      (withinTicks === undefined || item.tick <= withinTicks) &&
      (stateId === undefined || item.possibleOutputIds.includes(stateId))
    );
  const assertionResults = scenario.then.map(assertion => {
    const withinTicks = assertion.withinTicks;
    let observed = false;
    let passed = false;
    let indeterminate = false;
    switch (assertion.kind) {
      case "state-active": {
        const tick = stateActivationTicks.get(assertion.stateId);
        observed = tick !== undefined && (withinTicks === undefined || tick <= withinTicks);
        passed = observed;
        indeterminate = !observed && [...uncertainTransitions.keys()].some(id =>
          uncertaintyCanAffect(id, withinTicks, assertion.stateId)
        );
        break;
      }
      case "state-inactive": {
        const tick = stateActivationTicks.get(assertion.stateId);
        observed = tick === undefined || (withinTicks !== undefined && tick > withinTicks);
        passed = observed;
        indeterminate = observed && [...uncertainTransitions.keys()].some(id =>
          uncertaintyCanAffect(id, withinTicks, assertion.stateId)
        );
        break;
      }
      case "transition-activated": {
        const ticks = transitionActivationTicks.get(assertion.transitionId);
        observed = hasOccurredBy(ticks, withinTicks);
        passed = observed;
        indeterminate = !observed && uncertaintyCanAffect(assertion.transitionId, withinTicks);
        break;
      }
      case "transition-not-activated": {
        const ticks = transitionActivationTicks.get(assertion.transitionId);
        observed = !hasOccurredBy(ticks, withinTicks);
        passed = observed;
        indeterminate = observed && uncertaintyCanAffect(assertion.transitionId, withinTicks);
        break;
      }
      case "diagnostic-present":
        observed = diagnosticTicks.some(item => item.code === assertion.diagnosticCode &&
          (withinTicks === undefined || item.tick <= withinTicks));
        passed = observed;
        break;
      case "diagnostic-absent":
        observed = !diagnosticTicks.some(item => item.code === assertion.diagnosticCode &&
          (withinTicks === undefined || item.tick <= withinTicks));
        passed = observed;
        break;
      default:
        indeterminate = true;
    }
    return {
      assertionId: assertion.assertionId,
      kind: assertion.kind,
      targetId: assertion.stateId ?? assertion.transitionId ?? assertion.diagnosticCode,
      withinTicks: withinTicks ?? null,
      observed,
      passed: indeterminate ? null : passed,
      status: indeterminate ? "indeterminate" : passed ? "passed" : "failed"
    };
  });

  const activatedCount = stepResults.filter(item => item.status === "activated").length;
  const blockedCount = stepResults.filter(item => item.status === "blocked").length;
  const indeterminateCount = stepResults.filter(item => item.status === "indeterminate").length;
  const stateTicks = Object.fromEntries(sorted(stateActivationTicks.keys()).map(id => [id, stateActivationTicks.get(id)]));
  const transitionTicks = Object.fromEntries(sorted(transitionActivationTicks.keys()).map(id => [id, transitionActivationTicks.get(id)]));
  const hasFailure = assertionResults.some(item => item.status === "failed");
  const hasIndeterminate = assertionResults.some(item => item.status === "indeterminate") || indeterminateCount > 0;
  const simulationResult = {
    status: hasFailure ? "failed" : hasIndeterminate ? "indeterminate" : "passed",
    analysisKind: "deterministic-scenario-simulation",
    simulationVersion: "neuro-weave/simulation@0.1",
    scenarioId: scenario.id,
    scenarioVersion: scenario.version,
    modelId: model.id,
    modelVersion: model.version,
    stepResults,
    finalActiveStateIds: sorted(activeStates),
    stateActivationTicks: stateTicks,
    transitionActivationTicks: transitionTicks,
    assertionResults,
    diagnostics,
    reusedPrefixStepCount: startIndex,
    summary: {
      requestCount: stepResults.length,
      activatedCount,
      blockedCount,
      indeterminateCount,
      finalLogicalTick,
      reusedPrefixStepCount: startIndex
    }
  };
  return { ...simulationResult, trace: createExecutionTrace(model, scenario, simulationResult) };
}
