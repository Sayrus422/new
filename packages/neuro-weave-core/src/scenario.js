import { NeuroWeaveError } from "./errors.js";
import { createDiagnostic } from "./diagnostics.js";
import { validateModel } from "./validator.js";

const SCHEMA = "neuro-weave/scenario@0.1";
const MODEL_SCHEMA = "neuro-weave/model@0.1";
const WHEN_KIND = "request-transition";
const ASSERTION_KINDS = new Set([
  "state-active", "state-inactive",
  "transition-activated", "transition-not-activated",
  "diagnostic-present", "diagnostic-absent"
]);

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function nonEmpty(value) { return typeof value === "string" && value.trim() !== ""; }
function onlyFields(value, allowed) { return Object.keys(value).every(key => allowed.has(key)); }
function isJsonValue(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  ancestors.add(value);
  let valid = isRecord(value);
  if (Array.isArray(value)) {
    valid = true;
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.hasOwn(value, index) || !isJsonValue(value[index], ancestors)) { valid = false; break; }
    }
  } else if (valid) valid = Object.values(value).every(item => isJsonValue(item, ancestors));
  ancestors.delete(value);
  return valid;
}
function addIssue(issues, code, explanation, affectedIds = [], remediation = "Correct the scenario specification and validate it again.") {
  issues.push(createDiagnostic({
    code, severity: "error", explanation, affectedIds,
    trace: { nodeIds: affectedIds, relationIds: [] }, remediation
  }));
}

export function createScenario(input) {
  if (!isRecord(input)) throw new NeuroWeaveError("SCENARIO_INPUT_INVALID", "createScenario expects a plain object.");
  const allowed = new Set(["schema", "id", "modelId", "modelSchema", "title", "version", "given", "when", "then", "options"]);
  if (!onlyFields(input, allowed)) throw new NeuroWeaveError("SCENARIO_FIELD_UNKNOWN", "Scenario input contains unsupported fields.");
  if (input.schema !== undefined && input.schema !== SCHEMA) throw new NeuroWeaveError("SCENARIO_SCHEMA_UNSUPPORTED", "Unsupported scenario schema identifier.");
  if (input.options !== undefined &&
      (!isRecord(input.options) || !onlyFields(input.options, new Set(["maxLogicalTicks", "maxTransitionRequests"])))) {
    throw new NeuroWeaveError("SCENARIO_OPTIONS_INVALID", "Scenario options contain unsupported fields or are not an object.");
  }
  const scenario = structuredClone({
    schema: SCHEMA,
    id: input.id,
    modelId: input.modelId,
    modelSchema: input.modelSchema ?? MODEL_SCHEMA,
    title: input.title,
    version: input.version ?? 1,
    given: input.given,
    when: input.when ?? [],
    then: input.then,
    options: {
      maxLogicalTicks: input.options?.maxLogicalTicks ?? 100,
      maxTransitionRequests: input.options?.maxTransitionRequests ?? 100
    }
  });
  const result = validateScenario(scenario);
  if (!result.valid) {
    throw new NeuroWeaveError("SCENARIO_INVALID", "Scenario does not satisfy the scenario 0.1 contract.", { issues: result.issues });
  }
  return scenario;
}

export function validateScenario(scenario, model) {
  const issues = [];
  if (!isRecord(scenario)) {
    addIssue(issues, "SCENARIO_SHAPE_INVALID", "Scenario must be a plain JSON object.");
    return { valid: false, issues };
  }
  const allowed = new Set(["schema", "id", "modelId", "modelSchema", "title", "version", "given", "when", "then", "options"]);
  if (scenario.schema !== SCHEMA) addIssue(issues, "SCENARIO_SCHEMA_UNSUPPORTED", "Unsupported scenario schema identifier.");
  if (!onlyFields(scenario, allowed)) addIssue(issues, "SCENARIO_FIELD_UNKNOWN", "Scenario contains unsupported fields.");
  for (const field of ["id", "modelId", "modelSchema", "title", "version", "given", "when", "then", "options"]) {
    if (!Object.hasOwn(scenario, field)) addIssue(issues, "SCENARIO_FIELD_MISSING", `Scenario is missing required field '${field}'.`);
  }
  for (const field of ["id", "modelId", "modelSchema", "title"]) {
    if (!nonEmpty(scenario[field])) addIssue(issues, "SCENARIO_FIELD_INVALID", `Scenario ${field} must be a non-empty string.`);
  }
  if (scenario.modelSchema !== MODEL_SCHEMA) addIssue(issues, "SCENARIO_MODEL_SCHEMA_UNSUPPORTED", "Scenario 0.1 must target neuro-weave/model@0.1.");
  if (!Number.isInteger(scenario.version) || scenario.version < 1) addIssue(issues, "SCENARIO_VERSION_INVALID", "Scenario version must be a positive integer.");

  const options = scenario.options;
  if (!isRecord(options) || !onlyFields(options, new Set(["maxLogicalTicks", "maxTransitionRequests"])) ||
      !Number.isInteger(options.maxLogicalTicks) || options.maxLogicalTicks < 1 ||
      !Number.isInteger(options.maxTransitionRequests) || options.maxTransitionRequests < 1) {
    addIssue(issues, "SCENARIO_OPTIONS_INVALID", "options requires positive integer maxLogicalTicks and maxTransitionRequests.");
  }

  const given = scenario.given;
  if (!isRecord(given) || !onlyFields(given, new Set(["initialStateIds", "context"])) ||
      !Array.isArray(given.initialStateIds) || given.initialStateIds.length === 0 ||
      given.initialStateIds.some(id => !nonEmpty(id)) ||
      !isRecord(given.context) || !isJsonValue(given.context)) {
    addIssue(issues, "SCENARIO_GIVEN_INVALID", "given requires non-empty initialStateIds and a plain JSON context object.");
  } else if (new Set(given.initialStateIds).size !== given.initialStateIds.length) {
    addIssue(issues, "SCENARIO_INITIAL_STATES_DUPLICATE", "given.initialStateIds must be unique.", given.initialStateIds);
  }

  if (!Array.isArray(scenario.when)) {
    addIssue(issues, "SCENARIO_WHEN_INVALID", "when must be an array.");
  } else {
    if (Number.isInteger(options?.maxTransitionRequests) && scenario.when.length > options.maxTransitionRequests) {
      addIssue(issues, "SCENARIO_REQUEST_LIMIT_EXCEEDED", "when contains more transition requests than maxTransitionRequests.");
    }
    const stepIds = new Set();
    let previousTick = -1;
    for (const step of scenario.when) {
      if (!isRecord(step) || !onlyFields(step, new Set(["stepId", "kind", "transitionId", "atTick"]))) {
        addIssue(issues, "SCENARIO_STEP_INVALID", "Each when step must be a supported request-transition object.");
        continue;
      }
      if (!nonEmpty(step.stepId) || stepIds.has(step.stepId)) addIssue(issues, "SCENARIO_STEP_ID_INVALID", "when step IDs must be unique non-empty strings.", [step.transitionId].filter(nonEmpty));
      stepIds.add(step.stepId);
      if (step.kind !== WHEN_KIND || !nonEmpty(step.transitionId) ||
          !Number.isInteger(step.atTick) || step.atTick < 0) {
        addIssue(issues, "SCENARIO_STEP_INVALID", "when step requires kind=request-transition, a transitionId, and a non-negative integer atTick.", [step.transitionId].filter(nonEmpty));
      }
      if (Number.isInteger(step.atTick) && step.atTick < previousTick) {
        addIssue(issues, "SCENARIO_TICK_ORDER_INVALID", "when steps must have non-decreasing atTick values.", [step.stepId]);
      }
      if (Number.isInteger(step.atTick)) previousTick = step.atTick;
      if (Number.isInteger(options?.maxLogicalTicks) && Number.isInteger(step.atTick) && step.atTick > options.maxLogicalTicks) {
        addIssue(issues, "SCENARIO_TICK_LIMIT_EXCEEDED", "when step exceeds maxLogicalTicks.", [step.stepId]);
      }
    }
  }

  if (!Array.isArray(scenario.then) || scenario.then.length === 0) {
    addIssue(issues, "SCENARIO_THEN_INVALID", "then must contain at least one assertion.");
  } else {
    const assertionIds = new Set();
    for (const assertion of scenario.then) {
      if (!isRecord(assertion)) {
        addIssue(issues, "SCENARIO_ASSERTION_INVALID", "Each then assertion must be an object.");
        continue;
      }
      const allowedAssertionFields = new Set(["assertionId", "kind", "stateId", "transitionId", "diagnosticCode", "withinTicks"]);
      if (!onlyFields(assertion, allowedAssertionFields)) addIssue(issues, "SCENARIO_ASSERTION_FIELD_UNKNOWN", "Assertion contains unsupported fields.");
      if (!nonEmpty(assertion.assertionId) || assertionIds.has(assertion.assertionId)) addIssue(issues, "SCENARIO_ASSERTION_ID_INVALID", "Assertion IDs must be unique non-empty strings.");
      assertionIds.add(assertion.assertionId);
      if (!ASSERTION_KINDS.has(assertion.kind)) addIssue(issues, "SCENARIO_ASSERTION_KIND_INVALID", "Unsupported assertion kind.", [assertion.assertionId].filter(nonEmpty));
      if (["state-active", "state-inactive"].includes(assertion.kind) && !nonEmpty(assertion.stateId)) {
        addIssue(issues, "SCENARIO_ASSERTION_TARGET_INVALID", "State assertions require stateId.", [assertion.assertionId].filter(nonEmpty));
      }
      if (["transition-activated", "transition-not-activated"].includes(assertion.kind) && !nonEmpty(assertion.transitionId)) {
        addIssue(issues, "SCENARIO_ASSERTION_TARGET_INVALID", "Transition assertions require transitionId.", [assertion.assertionId].filter(nonEmpty));
      }
      if (["diagnostic-present", "diagnostic-absent"].includes(assertion.kind) && !nonEmpty(assertion.diagnosticCode)) {
        addIssue(issues, "SCENARIO_ASSERTION_TARGET_INVALID", "Diagnostic assertions require diagnosticCode.", [assertion.assertionId].filter(nonEmpty));
      }
      if (assertion.withinTicks !== undefined &&
          (!Number.isInteger(assertion.withinTicks) || assertion.withinTicks < 0 ||
           (Number.isInteger(options?.maxLogicalTicks) && assertion.withinTicks > options.maxLogicalTicks))) {
        addIssue(issues, "SCENARIO_ASSERTION_TICK_INVALID", "withinTicks must be a non-negative integer no greater than maxLogicalTicks.", [assertion.assertionId].filter(nonEmpty));
      }
    }
  }

  if (model !== undefined) {
    const modelValidation = validateModel(model);
    if (!modelValidation.valid) {
      addIssue(issues, "SCENARIO_MODEL_INVALID", "Scenario target model fails canonical model validation.");
    } else {
      if (scenario.modelId !== model.id || scenario.modelSchema !== model.schema) {
        addIssue(issues, "SCENARIO_MODEL_MISMATCH", "Scenario modelId/modelSchema do not match the supplied model.");
      }
      const nodes = new Map(model.nodes.map(node => [node.id, node]));
      if (isRecord(given) && Array.isArray(given.initialStateIds)) {
        for (const id of given.initialStateIds) {
          if (nodes.get(id)?.type !== "state") addIssue(issues, "SCENARIO_INITIAL_STATE_NOT_FOUND", "Each initialStateId must reference a state node.", [id]);
        }
      }
      if (Array.isArray(scenario.when)) {
        for (const step of scenario.when) {
          if (!isRecord(step)) continue;
          const transition = nodes.get(step.transitionId);
          if (transition?.type !== "transition") {
            addIssue(issues, "SCENARIO_TRANSITION_NOT_FOUND", "Each transition request must reference a transition node.", [step.transitionId].filter(nonEmpty));
          } else if (!["any", "all"].includes(transition.properties.activation)) {
            addIssue(issues, "SCENARIO_TRANSITION_ACTIVATION_UNDEFINED", "Requested transition must declare activation as any or all.", [transition.id]);
          }
        }
      }
      if (Array.isArray(scenario.then)) {
        for (const assertion of scenario.then) {
          if (!isRecord(assertion)) continue;
          if (["state-active", "state-inactive"].includes(assertion.kind) && nodes.get(assertion.stateId)?.type !== "state") {
            addIssue(issues, "SCENARIO_ASSERTION_TARGET_NOT_FOUND", "State assertion must reference an existing state node.", [assertion.stateId].filter(nonEmpty));
          }
          if (["transition-activated", "transition-not-activated"].includes(assertion.kind) && nodes.get(assertion.transitionId)?.type !== "transition") {
            addIssue(issues, "SCENARIO_ASSERTION_TARGET_NOT_FOUND", "Transition assertion must reference an existing transition node.", [assertion.transitionId].filter(nonEmpty));
          }
        }
      }
    }
  }
  return { valid: issues.length === 0, issues };
}
