import { createModelHistory, validateModelHistory } from "../../neuro-weave-core/src/history.js";
import { validateModel } from "../../neuro-weave-core/src/validator.js";
import { analyzeImpact } from "../../neuro-weave-core/src/impact-analysis.js";
import { analyzeConstraintConflicts } from "../../neuro-weave-core/src/constraint-conflicts.js";
import { applySemanticCommand } from "./commands.js";
import { validatePatchProposal } from "./patch-proposals.js";
function fail(code,message,details={}){const error=new Error(message);error.name="PatchPreviewError";error.code=code;error.details=details;throw error}
function clone(value){return structuredClone(value)}
function findElement(model,kind,id){return (kind==="node"?model.nodes:model.relations).find(item=>item.id===id)??null}
function constraintIds(model){return new Set(model.nodes.filter(node=>node.type==="constraint").map(node=>node.id))}
function elementIds(model){return new Set([...model.nodes,...model.relations].map(item=>item.id))}
/**
 * Simulate a draft against an isolated model/history snapshot. No caller-owned
 * object is mutated and no proposal operation is committed to a live workspace.
 */
export function previewPatchProposal(model,history,proposal){
 const proposalValidation=validatePatchProposal(proposal);
 if(!proposalValidation.valid)fail("PATCH_PROPOSAL_INVALID","Proposal must pass its structural contract before preview.",{issues:proposalValidation.issues});
 if(proposal.status==="rejected"||proposal.status==="applied")fail("PATCH_PROPOSAL_NOT_PREVIEWABLE","Rejected or already-applied proposals cannot be previewed.");
 const baseValidation=validateModel(model);
 if(!baseValidation.valid)fail("PATCH_BASE_MODEL_INVALID","Preview requires a valid canonical base model.",{issues:baseValidation.issues});
 if(proposal.modelId!==model.id)fail("PATCH_MODEL_MISMATCH","Proposal belongs to a different canonical model.",{expected:model.id,received:proposal.modelId});
 if(proposal.baseModelVersion!==model.version)return {status:"stale",proposalId:proposal.id,modelId:model.id,proposalBaseVersion:proposal.baseModelVersion,currentModelVersion:model.version,requiresRebase:true};
 const baseHistory=history??createModelHistory({modelId:model.id,initialVersion:model.version});
 const historyValidation=validateModelHistory(baseHistory);
 if(!historyValidation.valid||baseHistory.modelId!==model.id||baseHistory.currentVersion!==model.version)fail("PATCH_BASE_HISTORY_INVALID","Preview history must be valid and pinned to the current model version.",{issues:historyValidation.issues??[]});
 const originalModel=clone(model),originalHistory=baseHistory;
 let candidate=clone(model),candidateHistory=baseHistory;
 const diffs=[];
 const impactTargets=[];
 for(let index=0;index<proposal.operations.length;index++){
  const operation=proposal.operations[index],before=clone(findElement(candidate,operation.kind,operation.targetId));
  const command={
   commandId:proposal.id+"-"+String(index+1).padStart(3,"0"),
   expectedVersion:candidate.version,kind:operation.kind,operation:operation.operation,
   targetId:operation.targetId,value:operation.value===undefined?undefined:clone(operation.value),
   actor:{id:proposal.author.id,type:proposal.author.kind==="human"?"user":proposal.author.kind},
   provenance:{source:"ai-proposal",reference:proposal.id},occurredAt:proposal.createdAt
  };
  const applied=applySemanticCommand(candidate,candidateHistory,command);
  candidate=applied.model;candidateHistory=applied.history;
  const after=clone(findElement(candidate,operation.kind,operation.targetId));
  diffs.push({index,kind:operation.kind,operation:operation.operation,targetId:operation.targetId,before,after,modelVersion:candidate.version});
  impactTargets.push({kind:operation.kind,operation:operation.operation,targetId:operation.targetId});
 }
 const baseElements=elementIds(originalModel),candidateElements=elementIds(candidate);
 const knownElements=new Set([...baseElements,...candidateElements]);
 const knownConstraints=new Set([...constraintIds(originalModel),...constraintIds(candidate)]);
 for(const id of proposal.affectedElementIds)if(!knownElements.has(id))fail("PATCH_AFFECTED_ELEMENT_UNKNOWN","Proposal references an affected element absent from both base and candidate models.",{id});
 for(const id of proposal.affectedConstraintIds)if(!knownConstraints.has(id))fail("PATCH_AFFECTED_CONSTRAINT_UNKNOWN","Proposal references a constraint absent from both base and candidate models.",{id});
 const impact=impactTargets.map(target=>{
  const targetModel=target.operation==="delete"?originalModel:candidate;
  const result=target.kind==="node"?analyzeImpact(targetModel,{nodeId:target.targetId}):analyzeImpact(targetModel,{relationId:target.targetId});
  return {target,analysis:result};
 });
 const impactedConstraintIds=new Set(impact.flatMap(item=>item.analysis.affectedConstraints??[]));
 const omittedConstraintIds=[...impactedConstraintIds].filter(id=>!proposal.affectedConstraintIds.includes(id));
 if(omittedConstraintIds.length)fail("PATCH_CONSTRAINT_SCOPE_INCOMPLETE","Every structurally affected constraint must be included in the proposal review scope.",{omittedConstraintIds});
 const constraintAnalysis=analyzeConstraintConflicts(candidate);
 const validation=validateModel(candidate);
 return Object.freeze({
  status:"ready",proposalId:proposal.id,modelId:model.id,
  base:{modelVersion:originalModel.version,historyVersion:originalHistory.currentVersion},
  candidate:{modelVersion:candidate.version,historyVersion:candidateHistory.currentVersion},
  diff:diffs,impact,constraintAnalysis,
  validation:{valid:validation.valid,issues:validation.issues},
  candidateModel:clone(candidate),candidateHistory,
  externalEffects:"none",applied:false
 });
}
