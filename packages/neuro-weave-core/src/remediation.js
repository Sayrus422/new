import { NeuroWeaveError } from "./errors.js";
import { validateDiagnostic } from "./diagnostics.js";

function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function nonEmpty(value) { return typeof value === "string" && value.trim() !== ""; }
function freeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value;
}
function canonicalTimestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function playbook(item) {
  const actions = {
    TRANSITION_ACTIVATION_UNDEFINED: [{
      actionId: "choose-transition-activation",
      description: "Choose transition activation semantics from the domain rule.",
      alternatives: ["any", "all"],
      decisionRequired: true
    }],
    CYCLE_POLICY_MISSING: [{
      actionId: "declare-cycle-policy",
      description: "Declare a bounded-repeat limit or attach a termination-evidence reference for every transition in the component.",
      alternatives: ["bounded-repeat with approved maxIterations", "termination-declared with evidence reference"],
      decisionRequired: true
    }],
    CONSTRAINT_PATH_BLOCKED: [{
      actionId: "resolve-blocked-required-path",
      description: "Review the unconditional blocking constraints and either narrow/remove the block or design an alternate causal route.",
      alternatives: ["review block relation", "design alternate causal route"],
      decisionRequired: true
    }],
    CONSTRAINT_GUARD_UNRESOLVED: [{
      actionId: "resolve-guarded-path",
      description: "Evaluate the guard in a trusted policy engine or provide a path that does not depend on the unresolved guard.",
      alternatives: ["evaluate guard with trusted policy", "provide guard-independent path"],
      decisionRequired: true
    }],
    INITIAL_STATES_REQUIRED: [{
      actionId: "declare-initial-states",
      description: "Provide initial state IDs from the domain's actual starting conditions.",
      alternatives: ["select initial states from domain specification"],
      decisionRequired: true
    }],
    PATH_NOT_FOUND: [{
      actionId: "review-causal-path",
      description: "Review relation direction and the selected relation types; add a causal relation only when supported by domain evidence.",
      alternatives: ["correct relation direction", "add evidence-backed causal relation"],
      decisionRequired: true
    }]
  };
  return actions[item.code] ?? [{
    actionId: "review-diagnostic-remediation",
    description: item.remediation,
    alternatives: [],
    decisionRequired: true
  }];
}

export function generateRemediationProposals(diagnostics, { proposalIdPrefix = "remediation" } = {}) {
  if (!Array.isArray(diagnostics)) {
    throw new NeuroWeaveError("REMEDIATION_DIAGNOSTICS_INVALID", "diagnostics must be an array.");
  }
  if (!nonEmpty(proposalIdPrefix)) {
    throw new NeuroWeaveError("REMEDIATION_PREFIX_INVALID", "proposalIdPrefix must be a non-empty string.");
  }
  return freeze(diagnostics.map((item, index) => {
    const validation = validateDiagnostic(item);
    if (!validation.valid) {
      throw new NeuroWeaveError("REMEDIATION_DIAGNOSTIC_INVALID", "Cannot generate a proposal from an invalid diagnostic.", { index, issues: validation.issues });
    }
    const source = validation.diagnostic;
    return {
      schema: "neuro-weave/remediation@0.1",
      proposalId: `${proposalIdPrefix}-${String(index + 1).padStart(4, "0")}`,
      diagnostic: source,
      summary: `Review remediation for ${source.code}`,
      rationale: source.explanation,
      suggestedActions: playbook(source),
      proposedChanges: [],
      risks: [
        "No model changes are applied by proposal generation or review.",
        "Choosing an action may change model semantics and requires domain-owner review."
      ],
      expectedOutcome: source.remediation,
      requiresApproval: true,
      status: "proposed",
      review: null
    };
  }));
}

export function validateRemediationProposal(proposal) {
  const issues = [];
  const fail = (code, message) => issues.push({ code, message });
  if (!isRecord(proposal)) {
    fail("REMEDIATION_PROPOSAL_INVALID", "Proposal must be a plain object.");
    return { valid: false, issues };
  }
  if (proposal.schema !== "neuro-weave/remediation@0.1") fail("REMEDIATION_SCHEMA_UNSUPPORTED", "Unsupported remediation proposal schema.");
  if (!nonEmpty(proposal.proposalId)) fail("REMEDIATION_PROPOSAL_ID_INVALID", "proposalId must be a non-empty string.");
  if (!validateDiagnostic(proposal.diagnostic).valid) fail("REMEDIATION_DIAGNOSTIC_INVALID", "Proposal must contain a valid canonical diagnostic.");
  for (const field of ["summary", "rationale", "expectedOutcome"]) {
    if (!nonEmpty(proposal[field])) fail("REMEDIATION_FIELD_INVALID", `${field} must be a non-empty string.`);
  }
  if (!Array.isArray(proposal.suggestedActions) || proposal.suggestedActions.length === 0 ||
      proposal.suggestedActions.some(action => !isRecord(action) ||
        !nonEmpty(action.actionId) || !nonEmpty(action.description) ||
        !Array.isArray(action.alternatives) || action.alternatives.some(item => typeof item !== "string") ||
        action.decisionRequired !== true)) {
    fail("REMEDIATION_ACTIONS_INVALID", "Proposal must contain valid decision-required suggested actions.");
  }
  if (!Array.isArray(proposal.proposedChanges) || proposal.proposedChanges.length !== 0) {
    fail("REMEDIATION_CHANGES_UNSUPPORTED", "Remediation 0.1 is proposal-only and does not carry executable model changes.");
  }
  if (!Array.isArray(proposal.risks) || proposal.risks.length === 0 ||
      proposal.risks.some(risk => !nonEmpty(risk))) {
    fail("REMEDIATION_RISKS_INVALID", "Proposal must list at least one non-empty risk.");
  }
  if (proposal.requiresApproval !== true) fail("REMEDIATION_APPROVAL_REQUIRED", "Every remediation proposal requires explicit approval.");
  if (!["proposed", "approved", "rejected"].includes(proposal.status)) fail("REMEDIATION_STATUS_INVALID", "Proposal status is invalid.");
  if (proposal.status === "proposed" && proposal.review !== null) fail("REMEDIATION_REVIEW_INVALID", "An unreviewed proposal must have review=null.");
  if (["approved", "rejected"].includes(proposal.status)) {
    const review = proposal.review;
    if (!isRecord(review) || review.decision !== proposal.status ||
        !nonEmpty(review.reviewerId) || !canonicalTimestamp(review.reviewedAt) ||
        typeof review.notes !== "string") {
      fail("REMEDIATION_REVIEW_INVALID", "Reviewed proposals require matching decision, reviewer, canonical timestamp, and notes.");
    }
  }
  return { valid: issues.length === 0, issues };
}

export function reviewRemediationProposal(proposal, {
  decision,
  reviewerId,
  reviewedAt,
  notes = ""
} = {}) {
  const proposalValidation = validateRemediationProposal(proposal);
  if (!proposalValidation.valid) {
    throw new NeuroWeaveError("REMEDIATION_PROPOSAL_INVALID", "A valid remediation proposal is required.", { issues: proposalValidation.issues });
  }
  if (!["approved", "rejected"].includes(decision)) {
    throw new NeuroWeaveError("REMEDIATION_DECISION_INVALID", "decision must be approved or rejected.");
  }
  if (!nonEmpty(reviewerId)) {
    throw new NeuroWeaveError("REMEDIATION_REVIEWER_INVALID", "reviewerId must be a non-empty string.");
  }
  if (!canonicalTimestamp(reviewedAt)) {
    throw new NeuroWeaveError("REMEDIATION_TIMESTAMP_INVALID", "reviewedAt must be a canonical UTC ISO timestamp with millisecond precision.");
  }
  if (typeof notes !== "string") {
    throw new NeuroWeaveError("REMEDIATION_NOTES_INVALID", "notes must be a string.");
  }
  if (proposal.status !== "proposed" || proposal.review !== null) {
    throw new NeuroWeaveError("REMEDIATION_ALREADY_REVIEWED", "Only an unreviewed proposal can be reviewed.");
  }
  return freeze({
    ...structuredClone(proposal),
    status: decision,
    review: { decision, reviewerId, reviewedAt, notes }
  });
}
