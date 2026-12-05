# Approval-Gated Remediation Proposals

The remediation layer converts diagnostics into reviewable proposals. It does not modify the canonical model.

## Proposal generation

`generateRemediationProposals(diagnostics, { proposalIdPrefix })`:
- validates each source diagnostic;
- assigns deterministic proposal IDs;
- includes rationale, affected diagnostic, suggested actions, alternatives, risks, and expected outcome;
- marks every proposal `requiresApproval: true`;
- leaves `proposedChanges` empty in schema 0.1 because the system does not yet have a safe, typed patch-application contract.

Some actions deliberately require a domain decision (for example, choosing `any` vs `all`). The generator does not select semantics or invent model edits.

## Human review

`reviewRemediationProposal(proposal, { decision, reviewerId, reviewedAt, notes })` returns a new immutable proposal with status `approved` or `rejected`. Review does not execute a change. A proposal can be reviewed only once.

`validateRemediationProposal` checks the full proposal envelope. The JSON Schema is `schema/neuro-weave-remediation.schema.json`.

## Safety boundary

There is intentionally no `applyRemediationProposal` API in version 0.1. Approval records human authorization for a future implementation step; it does not grant this package permission to mutate a model or execute code.
