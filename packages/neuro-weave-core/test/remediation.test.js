import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createDiagnostic, generateRemediationProposals, reviewRemediationProposal, validateRemediationProposal, NeuroWeaveError } from "../src/index.js";

const diagnostic = () => createDiagnostic({
  code: "TRANSITION_ACTIVATION_UNDEFINED",
  severity: "warning",
  explanation: "Transition t1 has no activation policy.",
  affectedIds: ["t1"],
  trace: { nodeIds: ["s0", "t1"], relationIds: ["r1"] },
  remediation: "Choose any or all based on domain semantics."
});

test("publishes a schema that forbids executable changes in remediation 0.1", async () => {
  const schema = JSON.parse(await readFile(new URL("../schema/neuro-weave-remediation.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.requiresApproval.const, true);
  assert.equal(schema.properties.proposedChanges.maxItems, 0);
});
test("generates a deterministic review proposal without a model patch", () => {
  const proposals = generateRemediationProposals([diagnostic()], { proposalIdPrefix: "review" });
  assert.equal(proposals[0].proposalId, "review-0001");
  assert.equal(proposals[0].schema, "neuro-weave/remediation@0.1");
  assert.equal(proposals[0].status, "proposed");
  assert.equal(proposals[0].requiresApproval, true);
  assert.deepEqual(proposals[0].proposedChanges, []);
  assert.deepEqual(proposals[0].suggestedActions[0].alternatives, ["any", "all"]);
  assert.equal(Object.isFrozen(proposals), true);
  assert.equal(Object.isFrozen(proposals[0]), true);
});
test("does not choose domain semantics on behalf of the user", () => {
  const proposal = generateRemediationProposals([diagnostic()])[0];
  assert.equal(proposal.suggestedActions[0].decisionRequired, true);
  assert.equal(proposal.proposedChanges.length, 0);
});
test("supports explicit human approval without applying any change", () => {
  const proposal = generateRemediationProposals([diagnostic()])[0];
  const reviewed = reviewRemediationProposal(proposal, {
    decision: "approved",
    reviewerId: "domain-owner-1",
    reviewedAt: "2026-12-05T12:00:00.000Z",
    notes: "Approved for a separate implementation review."
  });
  assert.equal(reviewed.status, "approved");
  assert.equal(reviewed.review.reviewerId, "domain-owner-1");
  assert.deepEqual(reviewed.proposedChanges, []);
  assert.equal(proposal.status, "proposed");
});
test("supports rejection and prevents a second review", () => {
  const proposal = generateRemediationProposals([diagnostic()])[0];
  const rejected = reviewRemediationProposal(proposal, {
    decision: "rejected", reviewerId: "reviewer", reviewedAt: "2026-12-05T12:01:00.000Z"
  });
  assert.equal(rejected.status, "rejected");
  assert.throws(() => reviewRemediationProposal(rejected, {
    decision: "approved", reviewerId: "reviewer", reviewedAt: "2026-12-05T12:02:00.000Z"
  }), error => error.code === "REMEDIATION_ALREADY_REVIEWED");
});
test("validates the full proposal envelope and rejects injected executable changes", () => {
  const proposal = generateRemediationProposals([diagnostic()])[0];
  assert.equal(validateRemediationProposal(proposal).valid, true);
  const tampered = { ...proposal, proposedChanges: [{ operation: "remove", path: "/nodes/0" }] };
  assert.equal(validateRemediationProposal(tampered).valid, false);
});
test("rejects malformed diagnostics and invalid review metadata", () => {
  assert.throws(() => generateRemediationProposals([{}]), error => error instanceof NeuroWeaveError && error.code === "REMEDIATION_DIAGNOSTIC_INVALID");
  const proposal = generateRemediationProposals([diagnostic()])[0];
  assert.throws(() => reviewRemediationProposal(proposal, { decision: "maybe", reviewerId: "x", reviewedAt: "2026-12-05T12:00:00.000Z" }), error => error.code === "REMEDIATION_DECISION_INVALID");
  assert.throws(() => reviewRemediationProposal(proposal, { decision: "approved", reviewerId: "", reviewedAt: "2026-12-05T12:00:00.000Z" }), error => error.code === "REMEDIATION_REVIEWER_INVALID");
  assert.throws(() => reviewRemediationProposal(proposal, { decision: "approved", reviewerId: "x", reviewedAt: "tomorrow" }), error => error.code === "REMEDIATION_TIMESTAMP_INVALID");
});
test("rejects invalid proposal generation arguments", () => {
  assert.throws(() => generateRemediationProposals("not-array"), error => error.code === "REMEDIATION_DIAGNOSTICS_INVALID");
  assert.throws(() => generateRemediationProposals([], { proposalIdPrefix: "" }), error => error.code === "REMEDIATION_PREFIX_INVALID");
});
