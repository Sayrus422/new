import { NeuroWeaveError } from "./errors.js";
import { createDiagnostic } from "./diagnostics.js";
import { createScenario, validateScenario } from "./scenario.js";
import { validateModel } from "./validator.js";
import { validateExecutionTrace } from "./trace.js";
import { simulateScenario } from "./simulation.js";
import { contentDigest } from "./fingerprint.js";

const BRANCH_SCHEMA = "neuro-weave/counterfactual-branch@0.1";
const CHECKPOINT_SCHEMA = "neuro-weave/checkpoint@0.1";
const SIMULATION_VERSION = "neuro-weave/simulation@0.1";

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function nonEmpty(value) { return typeof value === "string" && value.trim() !== ""; }
function sorted(values) { return [...new Set(values)].sort((a, b) => a.localeCompare(b)); }
function freeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value;
}
function issue(code, message, affectedIds = []) {
  return createDiagnostic({
    code, severity: "error", explanation: message, affectedIds,
    trace: { nodeIds: affectedIds, relationIds: [] },
    remediation: "Rebuild the branch from the exact base model/scenario or execute it without a stale checkpoint."
  });
}
function sameSet(left, right) {
  return JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));
}
function sameContent(left, right) {
  try { return contentDigest(left) === contentDigest(right); }
  catch { return false; }
}
function matchesDigest(value, digest) {
  try { return typeof digest === "string" && contentDigest(value) === digest; }
  catch { return false; }
}
function validateCheckpointInternal(checkpoint, model, branchScenario, baseScenario) {
  const issues = [];
  if (!isRecord(checkpoint) || checkpoint.schema !== CHECKPOINT_SCHEMA) {
    return { valid: false, issues: [issue("COUNTERFACTUAL_CHECKPOINT_INVALID", "Checkpoint schema is invalid.")] };
  }
  const { checkpointDigest, ...payload } = checkpoint;
  if (!matchesDigest(payload, checkpointDigest)) {
    issues.push(issue("COUNTERFACTUAL_CHECKPOINT_DIGEST_INVALID", "Checkpoint digest does not match its content."));
  }
  if (checkpoint.modelDigest !== contentDigest(model)) {
    issues.push(issue("COUNTERFACTUAL_MODEL_IDENTITY_MISMATCH", "Checkpoint model content digest does not match the current model.", [model.id]));
  }
  if (checkpoint.simulationVersion !== SIMULATION_VERSION) {
    issues.push(issue("COUNTERFACTUAL_RUNTIME_IDENTITY_MISMATCH", "Checkpoint simulation semantics version does not match the current runtime."));
  }
  if (baseScenario && checkpoint.baseScenarioDigest !== contentDigest(baseScenario)) {
    issues.push(issue("COUNTERFACTUAL_BASE_SCENARIO_MISMATCH", "Checkpoint was created from a different base scenario.", [baseScenario.id]));
  }
  if (!Array.isArray(checkpoint.initialStateIds) ||
      !sameSet(checkpoint.initialStateIds, branchScenario.given.initialStateIds)) {
    issues.push(issue("COUNTERFACTUAL_INITIAL_STATE_MISMATCH", "Checkpoint initial states differ from the branch scenario.", [branchScenario.id]));
  }
  if (!Array.isArray(checkpoint.prefixSteps) || !Array.isArray(checkpoint.prefixStepIds) ||
      checkpoint.prefixSteps.length !== checkpoint.prefixStepIds.length ||
      checkpoint.prefixStepIds.some((id, index) => id !== checkpoint.prefixSteps[index]?.stepId) ||
      checkpoint.prefixSteps.length > branchScenario.when.length ||
      !sameContent(checkpoint.prefixSteps, branchScenario.when.slice(0, checkpoint.prefixSteps.length))) {
    issues.push(issue("COUNTERFACTUAL_PREFIX_MISMATCH", "Branch scenario does not preserve the exact checkpoint prefix.", [branchScenario.id]));
  }
  if (!isRecord(checkpoint.scenarioOptions) ||
      !matchesDigest(checkpoint.scenarioOptions, contentDigest(branchScenario.options))) {
    issues.push(issue("COUNTERFACTUAL_SCENARIO_OPTIONS_MISMATCH", "Checkpoint scenario execution limits differ from the branch."));
  }
  const expectedPrefixPayload = {
    modelDigest: checkpoint.modelDigest,
    simulationVersion: checkpoint.simulationVersion,
    initialStateIds: Array.isArray(checkpoint.initialStateIds) ? sorted(checkpoint.initialStateIds) : [],
    scenarioOptions: checkpoint.scenarioOptions,
    prefixSteps: Array.isArray(checkpoint.prefixSteps) ? checkpoint.prefixSteps : []
  };
  if (!matchesDigest(expectedPrefixPayload, checkpoint.prefixFingerprint)) {
    issues.push(issue("COUNTERFACTUAL_PREFIX_FINGERPRINT_INVALID", "Checkpoint prefix fingerprint is invalid."));
  }
  if (!Array.isArray(checkpoint.activeStateIds) || !isRecord(checkpoint.stateActivationTicks) ||
      !isRecord(checkpoint.transitionActivationTicks) || !Array.isArray(checkpoint.diagnosticTicks) ||
      !Array.isArray(checkpoint.prefixStepResults) || checkpoint.prefixStepResults.length !== (checkpoint.prefixSteps?.length ?? -1) ||
      !Array.isArray(checkpoint.prefixDiagnostics) || !Array.isArray(checkpoint.uncertainTransitions) ||
      !Array.isArray(checkpoint.traceEventIds) || !Number.isInteger(checkpoint.logicalTick) || checkpoint.logicalTick < 0) {
    issues.push(issue("COUNTERFACTUAL_CHECKPOINT_STATE_INVALID", "Checkpoint state snapshot is incomplete or malformed."));
  } else {
    if (checkpoint.prefixStepResults.some((step, index) => step?.stepId !== checkpoint.prefixStepIds[index])) {
      issues.push(issue("COUNTERFACTUAL_CHECKPOINT_STEPS_INVALID", "Checkpoint step results do not match prefix step IDs."));
    }
    if (checkpoint.uncertainTransitions.some(item => !isRecord(item) || !nonEmpty(item.transitionId) || !Array.isArray(item.entries))) {
      issues.push(issue("COUNTERFACTUAL_CHECKPOINT_UNCERTAINTY_INVALID", "Checkpoint uncertainty state is malformed."));
    }
  }
  return { valid: issues.length === 0, issues };
}

function applyInterventions(baseScenario, interventions) {
  const next = structuredClone(baseScenario);
  let initialStatesReplaced = false;
  for (const intervention of interventions) {
    if (!isRecord(intervention) || !nonEmpty(intervention.kind)) {
      throw new NeuroWeaveError("COUNTERFACTUAL_INTERVENTION_INVALID", "Every intervention must be a typed object.");
    }
    switch (intervention.kind) {
      case "replace-initial-states":
        if (Object.keys(intervention).some(key => !["kind", "initialStateIds"].includes(key)) ||
            initialStatesReplaced || !Array.isArray(intervention.initialStateIds) ||
            intervention.initialStateIds.length === 0 ||
            intervention.initialStateIds.some(id => !nonEmpty(id)) ||
            new Set(intervention.initialStateIds).size !== intervention.initialStateIds.length) {
          throw new NeuroWeaveError("COUNTERFACTUAL_INITIAL_STATES_INVALID", "replace-initial-states requires one unique non-empty state ID list per branch.");
        }
        next.given.initialStateIds = [...intervention.initialStateIds];
        initialStatesReplaced = true;
        break;
      case "insert-transition-request":
        if (Object.keys(intervention).some(key => !["kind", "index", "step"].includes(key)) ||
            !Number.isInteger(intervention.index) || intervention.index < 0 ||
            intervention.index > next.when.length || !isRecord(intervention.step)) {
          throw new NeuroWeaveError("COUNTERFACTUAL_INSERT_INVALID", "insert-transition-request requires an in-range index and step object.");
        }
        next.when.splice(intervention.index, 0, structuredClone(intervention.step));
        break;
      case "remove-transition-request": {
        if (Object.keys(intervention).some(key => !["kind", "stepId"].includes(key)) || !nonEmpty(intervention.stepId)) {
          throw new NeuroWeaveError("COUNTERFACTUAL_REMOVE_INVALID", "remove-transition-request requires a stepId.");
        }
        const index = next.when.findIndex(step => step.stepId === intervention.stepId);
        if (index < 0) throw new NeuroWeaveError("COUNTERFACTUAL_STEP_NOT_FOUND", "Cannot remove a transition request that does not exist.");
        next.when.splice(index, 1);
        break;
      }
      case "replace-transition-request": {
        if (Object.keys(intervention).some(key => !["kind", "stepId", "step"].includes(key)) ||
            !nonEmpty(intervention.stepId) || !isRecord(intervention.step) ||
            intervention.step.stepId !== intervention.stepId) {
          throw new NeuroWeaveError("COUNTERFACTUAL_REPLACE_INVALID", "replace-transition-request requires a step with the same stable stepId.");
        }
        const index = next.when.findIndex(step => step.stepId === intervention.stepId);
        if (index < 0) throw new NeuroWeaveError("COUNTERFACTUAL_STEP_NOT_FOUND", "Cannot replace a transition request that does not exist.");
        next.when[index] = structuredClone(intervention.step);
        break;
      }
      default:
        throw new NeuroWeaveError("COUNTERFACTUAL_INTERVENTION_UNSUPPORTED", `Unsupported intervention kind '${intervention.kind}'.`);
    }
  }
  return next;
}

function buildCheckpoint(model, baseScenario, baseSimulation, prefixLength) {
  const prefixSteps = baseScenario.when.slice(0, prefixLength);
  const prefixStepIds = prefixSteps.map(step => step.stepId);
  const prefixSet = new Set(prefixStepIds);
  const trace = baseSimulation.trace;
  const initialStateIds = sorted(baseScenario.given.initialStateIds);
  const activeStateIds = new Set(initialStateIds);
  const stateActivationTicks = Object.fromEntries(initialStateIds.map(id => [id, 0]));
  const transitionActivationTicks = {};
  const diagnosticTicks = [];
  const traceEventIds = [];
  for (const event of trace.events) {
    if (event.kind === "scenario-started" || event.kind === "initial-state-active") {
      traceEventIds.push(event.eventId);
      continue;
    }
    if (event.scenarioStepId === null || !prefixSet.has(event.scenarioStepId)) continue;
    traceEventIds.push(event.eventId);
    if (event.kind === "state-activated") {
      activeStateIds.add(event.details.stateId);
      stateActivationTicks[event.details.stateId] = event.details.activationTick;
    } else if (event.kind === "transition-activated") {
      const transitionId = event.details.transitionId;
      if (!transitionActivationTicks[transitionId]) transitionActivationTicks[transitionId] = [];
      transitionActivationTicks[transitionId].push(event.tick);
    } else if (event.kind === "diagnostic-emitted") {
      diagnosticTicks.push({ code: event.details.code, tick: event.tick });
    }
  }
  const prefixStepResults = structuredClone(baseSimulation.stepResults.slice(0, prefixLength));
  const diagnosticCount = prefixStepResults.reduce((sum, step) => sum + step.diagnosticCodes.length, 0);
  const prefixDiagnostics = structuredClone(baseSimulation.diagnostics.slice(0, diagnosticCount));
  const uncertainByTransition = new Map();
  for (const step of prefixStepResults.filter(item => item.status === "indeterminate")) {
    const possibleOutputIds = model.relations
      .filter(relation => relation.type === "causes" && relation.source === step.transitionId &&
        model.nodes.some(node => node.id === relation.target && node.type === "state"))
      .map(relation => relation.target);
    if (!uncertainByTransition.has(step.transitionId)) uncertainByTransition.set(step.transitionId, []);
    uncertainByTransition.get(step.transitionId).push({ tick: step.tick, possibleOutputIds: sorted(possibleOutputIds) });
  }
  const uncertainTransitions = [...uncertainByTransition.entries()].map(([transitionId, entries]) => ({ transitionId, entries }));
  const modelDigest = contentDigest(model);
  const simulationVersion = baseSimulation.simulationVersion;
  const scenarioOptions = structuredClone(baseScenario.options);
  const prefixFingerprint = contentDigest({
    modelDigest, simulationVersion, initialStateIds, scenarioOptions, prefixSteps
  });
  const logicalTick = prefixSteps.length > 0 ? prefixSteps[prefixSteps.length - 1].atTick : 0;
  const payload = {
    schema: CHECKPOINT_SCHEMA,
    modelDigest,
    baseScenarioDigest: contentDigest(baseScenario),
    simulationVersion,
    initialStateIds,
    scenarioOptions,
    prefixStepIds,
    prefixSteps,
    prefixFingerprint,
    activeStateIds: sorted(activeStateIds),
    stateActivationTicks,
    transitionActivationTicks,
    diagnosticTicks,
    prefixStepResults,
    prefixDiagnostics,
    uncertainTransitions,
    logicalTick,
    traceEventIds: sorted(traceEventIds)
  };
  return { ...payload, checkpointDigest: contentDigest(payload) };
}

export function createCounterfactualBranch(model, baseScenario, baseSimulation, { branchId, interventions } = {}) {
  if (!nonEmpty(branchId) || !Array.isArray(interventions) || interventions.length === 0) {
    throw new NeuroWeaveError("COUNTERFACTUAL_BRANCH_INPUT_INVALID", "branchId and at least one typed intervention are required.");
  }
  if (!validateModel(model).valid || !validateScenario(baseScenario, model).valid ||
      !isRecord(baseSimulation) || baseSimulation.modelId !== model.id ||
      baseSimulation.modelVersion !== model.version || baseSimulation.scenarioId !== baseScenario.id ||
      baseSimulation.scenarioVersion !== baseScenario.version ||
      !validateExecutionTrace(baseSimulation.trace, model, baseScenario).valid) {
    throw new NeuroWeaveError("COUNTERFACTUAL_BASE_INVALID", "A valid base model, scenario, and trace-backed simulation are required.");
  }
  const scenarioInput = applyInterventions(baseScenario, interventions);
  scenarioInput.id = `counterfactual:${baseScenario.id}:${branchId}`;
  scenarioInput.title = `${baseScenario.title} / ${branchId}`;
  const scenario = createScenario(scenarioInput);
  const initialStatesMatch = sameSet(baseScenario.given.initialStateIds, scenario.given.initialStateIds);
  let prefixLength = 0;
  if (initialStatesMatch) {
    while (prefixLength < baseScenario.when.length && prefixLength < scenario.when.length &&
      contentDigest(baseScenario.when[prefixLength]) === contentDigest(scenario.when[prefixLength])) {
      prefixLength += 1;
    }
  }
  const checkpoint = buildCheckpoint(model, baseScenario, baseSimulation, prefixLength);
  const sharedPrefix = {
    stepIds: checkpoint.prefixStepIds,
    length: prefixLength,
    fingerprint: checkpoint.prefixFingerprint,
    reusable: initialStatesMatch,
    reason: initialStatesMatch ? "exact-model-runtime-and-scenario-prefix-match" : "initial-state-set-changed"
  };
  return freeze({
    schema: BRANCH_SCHEMA,
    branchId,
    baseModelRef: { id: model.id, schema: model.schema, version: model.version, digest: contentDigest(model) },
    baseScenarioRef: { id: baseScenario.id, schema: baseScenario.schema, version: baseScenario.version, digest: contentDigest(baseScenario) },
    scenario,
    scenarioDigest: contentDigest(scenario),
    interventions: structuredClone(interventions),
    interventionsDigest: contentDigest(interventions),
    sharedPrefix,
    checkpoint
  });
}

export function validateCounterfactualCheckpoint(checkpoint, model, branchScenario, baseScenario) {
  const modelValidation = validateModel(model);
  const scenarioValidation = validateScenario(branchScenario, model);
  if (!modelValidation.valid || !scenarioValidation.valid) {
    return { valid: false, issues: [...modelValidation.issues, ...scenarioValidation.issues] };
  }
  return validateCheckpointInternal(checkpoint, model, branchScenario, baseScenario);
}

export function simulateCounterfactualBranch(model, branch) {
  if (!isRecord(branch) || branch.schema !== BRANCH_SCHEMA ||
      !isRecord(branch.baseModelRef) || !isRecord(branch.baseScenarioRef) ||
      !isRecord(branch.scenario) || !isRecord(branch.sharedPrefix) || !isRecord(branch.checkpoint) ||
      !Array.isArray(branch.interventions)) {
    throw new NeuroWeaveError("COUNTERFACTUAL_BRANCH_INVALID", "A valid counterfactual branch is required.");
  }
  if (!validateModel(model).valid || branch.baseModelRef.id !== model.id ||
      branch.baseModelRef.schema !== model.schema || branch.baseModelRef.version !== model.version) {
    throw new NeuroWeaveError("COUNTERFACTUAL_MODEL_MISMATCH", "Branch targets a different model identity or version.");
  }
  const scenarioValidation = validateScenario(branch.scenario, model);
  if (!scenarioValidation.valid) throw new NeuroWeaveError("COUNTERFACTUAL_SCENARIO_INVALID", "Branch scenario is invalid.", { issues: scenarioValidation.issues });
  const scenarioIdentityMatches = matchesDigest(branch.scenario, branch.scenarioDigest) &&
    matchesDigest(branch.interventions, branch.interventionsDigest);
  const checkpointValidation = validateCheckpointInternal(branch.checkpoint, model, branch.scenario);
  const branchLineageMatches = Array.isArray(branch.sharedPrefix.stepIds) &&
    Number.isInteger(branch.sharedPrefix.length) &&
    branch.baseScenarioRef.digest === branch.checkpoint.baseScenarioDigest &&
    branch.sharedPrefix.length === branch.checkpoint.prefixSteps.length &&
    sameContent(branch.sharedPrefix.stepIds, branch.checkpoint.prefixStepIds);
  const canReuse = branch.sharedPrefix.reusable === true && scenarioIdentityMatches &&
    branchLineageMatches && checkpointValidation.valid;
  const simulation = canReuse
    ? simulateScenario(model, branch.scenario, { checkpoint: branch.checkpoint })
    : simulateScenario(model, branch.scenario);
  return freeze({
    branchId: branch.branchId,
    simulation,
    reusedPrefixStepCount: canReuse ? branch.checkpoint.prefixSteps.length : 0,
    checkpointRejected: branch.sharedPrefix.reusable === true &&
      (!scenarioIdentityMatches || !checkpointValidation.valid || !branchLineageMatches),
    checkpointIssues: !scenarioIdentityMatches
      ? [issue("COUNTERFACTUAL_BRANCH_DIGEST_INVALID", "Branch scenario or intervention content changed after branch creation.")]
      : branchLineageMatches ? checkpointValidation.issues
      : [issue("COUNTERFACTUAL_BRANCH_LINEAGE_INVALID", "Branch lineage does not match its checkpoint.")]
  });
}

function firstDivergence(baseSteps, branchSteps) {
  const max = Math.max(baseSteps.length, branchSteps.length);
  for (let index = 0; index < max; index += 1) {
    const base = baseSteps[index] ?? null;
    const branch = branchSteps[index] ?? null;
    if (!base || !branch || base.stepId !== branch.stepId ||
        base.transitionId !== branch.transitionId || base.status !== branch.status ||
        contentDigest(base.activeInputStateIds) !== contentDigest(branch.activeInputStateIds) ||
        contentDigest(base.causalWitness) !== contentDigest(branch.causalWitness) ||
        contentDigest(base.newlyActivatedStateIds) !== contentDigest(branch.newlyActivatedStateIds) ||
        contentDigest(base.diagnosticCodes) !== contentDigest(branch.diagnosticCodes)) {
      return {
        index,
        baseStepId: base?.stepId ?? null,
        branchStepId: branch?.stepId ?? null,
        baseStatus: base?.status ?? "absent",
        branchStatus: branch?.status ?? "absent",
        baseWitness: base?.causalWitness ?? null,
        branchWitness: branch?.causalWitness ?? null
      };
    }
  }
  return null;
}

export function compareCounterfactualBranches(model, baseScenario, baseSimulation, branchResults) {
  if (!Array.isArray(branchResults) || !validateExecutionTrace(baseSimulation?.trace, model, baseScenario).valid) {
    throw new NeuroWeaveError("COUNTERFACTUAL_COMPARISON_INPUT_INVALID", "Comparison requires a valid base simulation and branch result array.");
  }
  const comparisons = branchResults.map(item => {
    const branch = item?.branch;
    const simulation = item?.simulation;
    if (!isRecord(branch) || branch.schema !== BRANCH_SCHEMA ||
        branch.baseModelRef?.digest !== contentDigest(model) ||
        branch.baseScenarioRef?.digest !== contentDigest(baseScenario) ||
        !matchesDigest(branch.scenario, branch.scenarioDigest) ||
        !matchesDigest(branch.interventions, branch.interventionsDigest) ||
        !isRecord(simulation) || !validateExecutionTrace(simulation.trace, model, branch.scenario).valid) {
      throw new NeuroWeaveError("COUNTERFACTUAL_BRANCH_RESULT_INVALID", "Every compared branch must have matching source fingerprints and a valid simulation trace.");
    }
    const baseStateSet = new Set(baseSimulation.finalActiveStateIds);
    const branchStateSet = new Set(simulation.finalActiveStateIds);
    const baseTransitions = new Set(Object.keys(baseSimulation.transitionActivationTicks));
    const branchTransitions = new Set(Object.keys(simulation.transitionActivationTicks));
    const baseAssertions = new Map(baseSimulation.assertionResults.map(result => [result.assertionId, result.status]));
    const branchAssertions = new Map(simulation.assertionResults.map(result => [result.assertionId, result.status]));
    const assertionChanges = [];
    for (const assertionId of sorted(new Set([...baseAssertions.keys(), ...branchAssertions.keys()]))) {
      const baseStatus = baseAssertions.get(assertionId) ?? "absent";
      const branchStatus = branchAssertions.get(assertionId) ?? "absent";
      if (baseStatus !== branchStatus) assertionChanges.push({ assertionId, baseStatus, branchStatus });
    }
    const baseDiagnosticCodes = new Set(baseSimulation.diagnostics.map(item => item.code));
    const branchDiagnosticCodes = new Set(simulation.diagnostics.map(item => item.code));
    const diagnosticCodeDelta = {
      added: sorted([...branchDiagnosticCodes].filter(code => !baseDiagnosticCodes.has(code))),
      removed: sorted([...baseDiagnosticCodes].filter(code => !branchDiagnosticCodes.has(code)))
    };
    const baseSteps = new Map(baseSimulation.stepResults.map(step => [step.stepId, step]));
    const branchSteps = new Map(simulation.stepResults.map(step => [step.stepId, step]));
    const causalWitnessDeltas = [];
    for (const stepId of sorted(new Set([...baseSteps.keys(), ...branchSteps.keys()]))) {
      const base = baseSteps.get(stepId);
      const next = branchSteps.get(stepId);
      if (base && next && contentDigest(base.causalWitness) !== contentDigest(next.causalWitness)) {
        causalWitnessDeltas.push({ stepId, baseWitness: base.causalWitness, branchWitness: next.causalWitness });
      }
    }
    return {
      branchId: branch.branchId,
      simulationStatus: simulation.status,
      reusedPrefixStepCount: item.reusedPrefixStepCount ?? 0,
      firstDivergence: firstDivergence(baseSimulation.stepResults, simulation.stepResults),
      finalStateDelta: {
        added: sorted([...branchStateSet].filter(id => !baseStateSet.has(id))),
        removed: sorted([...baseStateSet].filter(id => !branchStateSet.has(id)))
      },
      activatedTransitionDelta: {
        added: sorted([...branchTransitions].filter(id => !baseTransitions.has(id))),
        removed: sorted([...baseTransitions].filter(id => !branchTransitions.has(id)))
      },
      assertionChanges,
      diagnosticCodeDelta,
      causalWitnessDeltas
    };
  });
  return freeze({
    schema: "neuro-weave/counterfactual-comparison@0.1",
    baseModelRef: { id: model.id, schema: model.schema, version: model.version, digest: contentDigest(model) },
    baseScenarioRef: { id: baseScenario.id, schema: baseScenario.schema, version: baseScenario.version, digest: contentDigest(baseScenario) },
    comparisons
  });
}
