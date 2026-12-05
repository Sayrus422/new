import { previewPatchProposal } from "./patch-preview.js";
import { validatePatchProposal } from "./patch-proposals.js";
function fail(code,message,details={}){const error=new Error(message);error.name="PatchApplicationError";error.code=code;error.details=details;throw error}
const HUMAN_ACCEPTED_PROPOSALS=new WeakSet();
function deepFreeze(value){if(value&&typeof value==="object"&&!Object.isFrozen(value)){for(const child of Object.values(value))deepFreeze(child);Object.freeze(value)}return value}
/**
 * Convert a draft into an accepted/rejected proposal only after an explicit
 * decision by a named human reviewer. This function never mutates its input.
 */
export function reviewPatchProposal(proposal,{decision,reviewer,reviewedAt,notes=""}={}){
 const current=validatePatchProposal(proposal);
 if(!current.valid)fail("PATCH_PROPOSAL_INVALID","Only a structurally valid proposal can be reviewed.",{issues:current.issues});
 if(proposal.status!=="draft")fail("PATCH_REVIEW_STATE_INVALID","Only draft proposals can receive a review decision.");
 if(!["accepted","rejected"].includes(decision))fail("PATCH_REVIEW_DECISION_INVALID","Review decision must be accepted or rejected.");
 if(!reviewer||typeof reviewer.id!=="string"||!reviewer.id.trim()||reviewer.kind!=="human")fail("PATCH_HUMAN_REVIEW_REQUIRED","A named human reviewer is required.");
 if(typeof reviewedAt!=="string"||!Number.isFinite(Date.parse(reviewedAt))||!/^\d{4}-\d{2}-\d{2}T/.test(reviewedAt))fail("PATCH_REVIEW_TIMESTAMP_INVALID","reviewedAt must be an ISO 8601 timestamp.");
 if(typeof notes!=="string")fail("PATCH_REVIEW_NOTES_INVALID","Review notes must be a string.");
 const reviewed={...structuredClone(proposal),status:decision,review:{decision,reviewer:structuredClone(reviewer),reviewedAt,notes}};
 const validation=validatePatchProposal(reviewed);
 if(!validation.valid)fail("PATCH_REVIEW_RESULT_INVALID","Review result failed proposal validation.",{issues:validation.issues});
 const frozen=deepFreeze(reviewed);if(decision==="accepted")HUMAN_ACCEPTED_PROPOSALS.add(frozen);return frozen;
}
/**
 * Revalidate and materialize an accepted proposal as a new model/history
 * snapshot. The caller must explicitly replace the active workspace with the
 * returned snapshot; the supplied model/history are never mutated.
 */
export function applyAcceptedPatchProposal(model,history,proposal,{appliedAt}={}){
 const validation=validatePatchProposal(proposal);
 if(!validation.valid)fail("PATCH_PROPOSAL_INVALID","Proposal must pass its schema before application.",{issues:validation.issues});
 if(proposal.status!=="accepted"||proposal.review?.decision!=="accepted"||proposal.review?.reviewer?.kind!=="human"||!HUMAN_ACCEPTED_PROPOSALS.has(proposal))
  fail("PATCH_HUMAN_ACCEPTANCE_REQUIRED","Only a proposal explicitly accepted by a human reviewer can be applied.");
 if(typeof appliedAt!=="string"||!Number.isFinite(Date.parse(appliedAt))||!/^\d{4}-\d{2}-\d{2}T/.test(appliedAt))
  fail("PATCH_APPLIED_AT_INVALID","appliedAt must be an ISO 8601 timestamp.");
 const preview=previewPatchProposal(model,history,proposal);
 if(preview.status==="stale")return {status:"conflict",reason:"stale-base-version",proposalId:proposal.id,currentModelVersion:preview.currentModelVersion,proposalBaseVersion:preview.proposalBaseVersion,applied:false};
 const impactedConstraints=new Set(preview.impact.flatMap(item=>item.analysis.affectedConstraints??[]));
 const omitted=[...impactedConstraints].filter(id=>!proposal.affectedConstraintIds.includes(id));
 if(omitted.length)fail("PATCH_CONSTRAINT_SCOPE_INCOMPLETE","Every structurally affected constraint must be included in the review scope.",{omittedConstraintIds:omitted});
 const conflicts=(preview.constraintAnalysis.constraints??[]).filter(item=>item.status==="conflict"&&impactedConstraints.has(item.constraintId));
 if(conflicts.length)fail("PATCH_CONSTRAINT_CONFLICT","Application is blocked because an affected constraint is in conflict.",{conflicts});
 const errorDiagnostics=(preview.constraintAnalysis.diagnostics??[]).filter(item=>item.severity==="error"&&(item.affectedIds??[]).some(id=>impactedConstraints.has(id)));
 if(errorDiagnostics.length)fail("PATCH_CONSTRAINT_VALIDATION_FAILED","Application is blocked by errors in affected constraints.",{issues:errorDiagnostics});
 const appliedProposal={...structuredClone(proposal),status:"applied",appliedAt};
 const appliedValidation=validatePatchProposal(appliedProposal);
 if(!appliedValidation.valid)fail("PATCH_APPLIED_PROPOSAL_INVALID","Applied proposal metadata failed validation.",{issues:appliedValidation.issues});
 return {status:"applied",proposal:appliedProposal,model:preview.candidateModel,history:preview.candidateHistory,preview,applied:true};
}
