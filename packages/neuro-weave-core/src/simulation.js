import { validateScenario } from "./scenario.js";
import { validateModel } from "./validator.js";
import { createDiagnostic } from "./diagnostics.js";

function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }
function diagnostic(code, severity, explanation, affectedIds = [], remediation = "Review the scenario request and model transition topology.") {
  return createDiagnostic({ code, severity, explanation, affectedIds, remediation });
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
    summary: { requestCount: 0, activatedCount: 0, blockedCount: 0, finalLogicalTick: 0 }
  };
}

export function simulateScenario(model, scenario) {
  const modelValidation = validateModel(model);
  if (!modelValidation.valid) {
    return invalidResult(modelValidation.issues.map(item => diagnostic(
      item.code, item.severity, item.message, item.elementIds,
      "Correct the canonical model before simulation."
    )));
  }
  const scenarioValidation = validateScenario(scenario, model);
  if (!scenarioValidation.valid) return invalidResult(scenarioValidation.issues);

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

  const activeStates = new Set(scenario.given.initialStateIds);
  const stateActivationTicks = new Map(scenario.given.initialStateIds.map(id => [id, 0]));
  const transitionActivationTicks = new Map();
  const diagnosticTicks = [];
  const stepResults = [];
  let finalLogicalTick = 0;

  for (const step of scenario.when) {
    finalLogicalTick = Math.max(finalLogicalTick, step.atTick);
    const transition = nodesById.get(step.transitionId);
    const inputs = inputRelations.get(transition.id) ?? [];
    const outputs = outputRelations.get(transition.id) ?? [];
    const inputStateIds = sorted(inputs.map(relation => relation.source));
    const activeInputStateIds = inputStateIds.filter(id => activeStates.has(id));
    const hasInputs = inputStateIds.length > 0;
    const ready = hasInputs && (transition.properties.activation === "any"
      ? activeInputStateIds.length > 0
      : activeInputStateIds.length === inputStateIds.length);

    if (!hasInputs) {
      const item = diagnostic(
        "SIM_TRANSITION_INPUTS_UNDEFINED", "warning",
        `Transition ${transition.id} has no incoming causes relation from a state and cannot be activated by this simulator.`,
        [transition.id],
        "Add explicit state-to-transition causes relations or model the external trigger in a future scenario/runtime contract."
      );
      diagnosticTicks.push({ code: item.code, tick: step.atTick });
      stepResults.push({
        stepId: step.stepId, transitionId: transition.id, tick: step.atTick,
        status: "blocked", inputStateIds, activeInputStateIds, outputStateIds: [],
        diagnosticCodes: [item.code]
      });
      continue;
    }
    if (!ready) {
      const item = diagnostic(
        "SIM_TRANSITION_NOT_READY", "warning",
        `Transition ${transition.id} was requested but its ${transition.properties.activation} input condition was not satisfied.`,
        [transition.id, ...inputStateIds],
        "Activate the required input states before requesting this transition."
      );
      diagnosticTicks.push({ code: item.code, tick: step.atTick });
      stepResults.push({
        stepId: step.stepId, transitionId: transition.id, tick: step.atTick,
        status: "blocked", inputStateIds, activeInputStateIds, outputStateIds: [],
        diagnosticCodes: [item.code]
      });
      continue;
    }

    const newlyActivatedStates = [];
    const outputStateIds = sorted(outputs.map(relation => relation.target));
    for (const stateId of outputStateIds) {
      if (!activeStates.has(stateId)) {
        activeStates.add(stateId);
        stateActivationTicks.set(stateId, step.atTick);
        newlyActivatedStates.push(stateId);
      }
    }
    if (!transitionActivationTicks.has(transition.id)) transitionActivationTicks.set(transition.id, []);
    transitionActivationTicks.get(transition.id).push(step.atTick);
    stepResults.push({
      stepId: step.stepId, transitionId: transition.id, tick: step.atTick,
      status: "activated", inputStateIds, activeInputStateIds,
      outputStateIds, newlyActivatedStateIds: newlyActivatedStates,
      diagnosticCodes: []
    });
  }

  const hasOccurredBy = (ticks, withinTicks) =>
    ticks !== undefined && ticks.some(tick => withinTicks === undefined || tick <= withinTicks);
  const assertionResults = scenario.then.map(assertion => {
    const withinTicks = assertion.withinTicks;
    let observed;
    let expected;
    switch (assertion.kind) {
      case "state-active":
        observed = hasOccurredBy(stateActivationTicks.has(assertion.stateId) ? [stateActivationTicks.get(assertion.stateId)] : undefined, withinTicks);
        expected = true;
        break;
      case "state-inactive":
        observed = !hasOccurredBy(stateActivationTicks.has(assertion.stateId) ? [stateActivationTicks.get(assertion.stateId)] : undefined, withinTicks);
        expected = true;
        break;
      case "transition-activated":
        observed = hasOccurredBy(transitionActivationTicks.get(assertion.transitionId), withinTicks);
        expected = true;
        break;
      case "transition-not-activated":
        observed = !hasOccurredBy(transitionActivationTicks.get(assertion.transitionId), withinTicks);
        expected = true;
        break;
      case "diagnostic-present":
        observed = diagnosticTicks.some(item => item.code === assertion.diagnosticCode &&
          (withinTicks === undefined || item.tick <= withinTicks));
        expected = true;
        break;
      case "diagnostic-absent":
        observed = !diagnosticTicks.some(item => item.code === assertion.diagnosticCode &&
          (withinTicks === undefined || item.tick <= withinTicks));
        expected = true;
        break;
      default:
        observed = false;
        expected = true;
    }
    return {
      assertionId: assertion.assertionId,
      kind: assertion.kind,
      targetId: assertion.stateId ?? assertion.transitionId ?? assertion.diagnosticCode,
      withinTicks: withinTicks ?? null,
      observed,
      expected,
      passed: observed === expected
    };
  });

  const activatedCount = stepResults.filter(item => item.status === "activated").length;
  const blockedCount = stepResults.filter(item => item.status === "blocked").length;
  const stateTicks = Object.fromEntries(sorted(stateActivationTicks.keys()).map(id => [id, stateActivationTicks.get(id)]));
  const transitionTicks = Object.fromEntries(sorted(transitionActivationTicks.keys()).map(id => [id, transitionActivationTicks.get(id)]));
  return {
    status: assertionResults.every(item => item.passed) ? "passed" : "failed",
    analysisKind: "deterministic-scenario-simulation",
    scenarioId: scenario.id,
    modelId: model.id,
    stepResults,
    finalActiveStateIds: sorted(activeStates),
    stateActivationTicks: stateTicks,
    transitionActivationTicks: transitionTicks,
    assertionResults,
    diagnostics: stepResults.flatMap(step => step.diagnosticCodes.map(code => {
      const found = diagnosticTicks.find(item => item.code === code && item.tick === step.tick);
      return diagnostic(
        code, "warning",
        code === "SIM_TRANSITION_INPUTS_UNDEFINED"
          ? `Transition ${step.transitionId} has no state inputs.`
          : `Transition ${step.transitionId} was not activated because its input condition was not met.`,
        [step.transitionId, ...step.inputStateIds],
        "Review the input states and transition activation policy."
      );
    })),
    summary: {
      requestCount: stepResults.length,
      activatedCount,
      blockedCount,
      finalLogicalTick
    }
  };
}
