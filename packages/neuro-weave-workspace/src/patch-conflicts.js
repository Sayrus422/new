import { validateModel } from "../../neuro-weave-core/src/validator.js";
import { validateModelHistory } from "../../neuro-weave-core/src/history.js";
import { validatePatchProposal,createPatchProposal } from "./patch-proposals.js";
function fail(code,message,details={}){const error=new Error(message);error.name="PatchConflictError";error.code=code;error.details=details;throw error}
function sorted(values){return [...new Set(values)].sort((a,b)=>a.localeCompare(b))}
function findElement(model,id){return model.nodes.find(item=>item.id===id)||model.relations.find(item=>item.id===id)||null}
function referencedIds(proposal){
 const ids=new Set(proposal.affectedElementIds);
 for(const operation of proposal.operations){
  ids.add(operation.targetId);
  const value=operation.value;
  if(value&&typeof value==="object"){
   for(const key of ["source","target"])if(typeof value[key]==="string")ids.add(value[key]);
   const properties=value.properties;
   if(properties&&typeof properties==="object")for(const key of ["from","to","capabilityId"])if(typeof properties[key]==="string")ids.add(properties[key]);
  }
 }
 return sorted(ids);
}
/** Compare a proposal's pinned base against the complete append-only event suffix. */
export function analyzePatchConflict(model,history,proposal){
 const proposalCheck=validatePatchProposal(proposal);
 if(!proposalCheck.valid)return {status:"invalid-proposal",issues:proposalCheck.issues};
 const modelCheck=validateModel(model);
 if(!modelCheck.valid)return {status:"invalid-model",issues:modelCheck.issues};
 const historyCheck=validateModelHistory(history);
 if(!historyCheck.valid||history.modelId!==model.id||history.currentVersion!==model.version)
  return {status:"invalid-history",issues:historyCheck.issues??[]};
 if(proposal.modelId!==model.id)return {status:"model-mismatch",proposalModelId:proposal.modelId,currentModelId:model.id};
 if(proposal.baseModelVersion===model.version)return {status:"current",baseVersion:proposal.baseModelVersion,currentVersion:model.version,changedElementIds:[],overlappingIds:[],collisions:[]};
 if(proposal.baseModelVersion>model.version)return {status:"future-base",baseVersion:proposal.baseModelVersion,currentVersion:model.version,changedElementIds:[],overlappingIds:[],collisions:[]};
 if(proposal.baseModelVersion<history.initialVersion)return {status:"history-gap",baseVersion:proposal.baseModelVersion,historyInitialVersion:history.initialVersion,currentVersion:model.version};
 const suffix=history.events.filter(event=>event.modelVersion>proposal.baseModelVersion);
 const expectedVersions=Array.from({length:model.version-proposal.baseModelVersion},(_,index)=>proposal.baseModelVersion+index+1);
 const actualVersions=suffix.map(event=>event.modelVersion);
 if(actualVersions.length!==expectedVersions.length||actualVersions.some((version,index)=>version!==expectedVersions[index]))
  return {status:"history-gap",baseVersion:proposal.baseModelVersion,currentVersion:model.version,expectedVersions,actualVersions};
 const changed=[];
 for(const event of suffix)for(const change of event.changes??[])changed.push({id:change.targetId??null,operation:change.operation,modelVersion:event.modelVersion,path:change.path});
 const changedIds=sorted(changed.map(item=>item.id).filter(Boolean));
 const refs=referencedIds(proposal),overlappingIds=refs.filter(id=>changedIds.includes(id));
 const collisions=proposal.operations.filter(operation=>operation.operation==="create"&&findElement(model,operation.targetId)).map(operation=>operation.targetId);
 const missingTargets=proposal.operations.filter(operation=>["update","delete"].includes(operation.operation)&&!findElement(model,operation.targetId)).map(operation=>operation.targetId);
 const status=overlappingIds.length||collisions.length||missingTargets.length?"conflict":"rebase-safe";
 return {status,proposalId:proposal.id,baseVersion:proposal.baseModelVersion,currentVersion:model.version,
  changedElementIds:changedIds,changedElements:changed,proposalReferencedIds:refs,overlappingIds,collisions,missingTargets};
}
/**
 * Produce a new draft only when the complete intervening history proves that
 * proposal targets and dependencies did not change. Original proposal remains
 * intact and is referenced by explicit rebase lineage metadata.
 */
export function rebasePatchProposal(model,history,proposal,{newProposalId,createdAt}={}){
 if(!["draft","accepted"].includes(proposal?.status))fail("PATCH_REBASE_STATE_INVALID","Only draft or accepted proposals can be rebased.");
 if(typeof newProposalId!=="string"||!newProposalId.trim()||newProposalId===proposal.id)fail("PATCH_REBASE_ID_REQUIRED","A distinct newProposalId is required.");
 if(typeof createdAt!=="string"||!Number.isFinite(Date.parse(createdAt))||!/^\d{4}-\d{2}-\d{2}T/.test(createdAt))fail("PATCH_REBASE_TIMESTAMP_INVALID","createdAt must be an ISO 8601 timestamp.");
 const analysis=analyzePatchConflict(model,history,proposal);
 if(analysis.status!=="rebase-safe")return {status:"conflict",analysis,proposal:null};
 const {review,appliedAt,...base}=proposal;
 const rebased=createPatchProposal({...base,id:newProposalId,baseModelVersion:model.version,createdAt,status:"draft",
  supersedesProposalId:proposal.id,
  rebase:{fromProposalId:proposal.id,fromBaseVersion:proposal.baseModelVersion,fromModelVersion:model.version,rebasedAt:createdAt}});
 return {status:"rebased",analysis,proposal:rebased};
}
