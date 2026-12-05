import { NeuroWeaveError } from "./errors.js";
import { validateDiagnostic } from "./diagnostics.js";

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

export function reviewRemediationProposal(proposal, {
  decision,
  reviewerId,
  reviewedAt,
  notes = ""
} = {}) {
  if (!proposal || proposal.schema !== "neuro-weave/remediation@0.1" ||
      proposal.requiresApproval !== true || !nonEmpty(proposal.proposalId)) {
    throw new NeuroWeaveError("REMEDIATION_PROPOSAL_INVALID", "A valid remediation proposal is required.");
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
