const TOP_FIELDS=new Set(["schema","id","modelId","baseModelVersion","createdAt","author","generation","rationale","assumptions","operations","affectedElementIds","affectedConstraintIds","validationPlan","status","review","appliedAt","supersedesProposalId","rebase"]);
const AUTHOR_FIELDS=new Set(["id","kind"]);
const GENERATION_FIELDS=new Set(["provider","model","requestId"]);
const OPERATION_FIELDS=new Set(["kind","operation","targetId","value"]);
const VALIDATION_FIELDS=new Set(["id","description","required"]);
const KINDS=new Set(["node","relation"]),OPERATIONS=new Set(["create","update","delete"]);
const STATUSES=new Set(["draft","accepted","rejected","applied"]);
function record(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)}
function jsonValue(value,seen=new Set()){
 if(value===null||typeof value==="string"||typeof value==="boolean")return true;
 if(typeof value==="number")return Number.isFinite(value);
 if(typeof value!=="object"||seen.has(value))return false;
 seen.add(value);let valid;
 if(Array.isArray(value))valid=value.every(item=>jsonValue(item,seen));
 else valid=record(value)&&Object.values(value).every(item=>jsonValue(item,seen));
 seen.delete(value);return valid;
}
function issue(code,message,path=""){return {code,message,path}}
function uniqueStrings(value){return Array.isArray(value)&&value.every(item=>typeof item==="string"&&item.trim())&&new Set(value).size===value.length}
function isoDate(value){return typeof value==="string"&&Number.isFinite(Date.parse(value))&&/^\d{4}-\d{2}-\d{2}T/.test(value)}
function validateOperation(operation,index,issues){
 const path="/operations/"+index;
 if(!record(operation)){issues.push(issue("PATCH_OPERATION_INVALID","Operation must be an object.",path));return}
 if(Object.keys(operation).some(key=>!OPERATION_FIELDS.has(key)))issues.push(issue("PATCH_OPERATION_FIELD_UNKNOWN","Operation contains an unknown field.",path));
 if(!KINDS.has(operation.kind)||!OPERATIONS.has(operation.operation))issues.push(issue("PATCH_OPERATION_TYPE_INVALID","Operation kind or operation is unsupported.",path));
 if(typeof operation.targetId!=="string"||!operation.targetId.trim())issues.push(issue("PATCH_OPERATION_TARGET_INVALID","Operation targetId must be a non-empty string.",path+"/targetId"));
 if(operation.operation==="create"||operation.operation==="update"){
  if(!record(operation.value)||!jsonValue(operation.value))issues.push(issue("PATCH_OPERATION_VALUE_INVALID","Create/update requires a plain JSON element value.",path+"/value"));
  else{
   if(typeof operation.value.id!=="string"||!operation.value.id.trim())issues.push(issue("PATCH_OPERATION_VALUE_ID_INVALID","Element value must contain a non-empty id.",path+"/value/id"));
   if(operation.operation==="update"&&operation.value.id!==operation.targetId)issues.push(issue("PATCH_OPERATION_ID_MISMATCH","Update cannot change a canonical element ID.",path+"/value/id"));
   if(operation.operation==="create"&&operation.value.id!==operation.targetId)issues.push(issue("PATCH_OPERATION_ID_MISMATCH","Create targetId must equal the new element ID.",path+"/targetId"));
  }
 }else if(Object.hasOwn(operation,"value"))issues.push(issue("PATCH_DELETE_VALUE_FORBIDDEN","Delete operations must not carry a value.",path+"/value"));
}
export function validatePatchProposal(proposal){
 const issues=[];
 if(!record(proposal))return {valid:false,issues:[issue("PATCH_PROPOSAL_SHAPE_INVALID","Patch proposal must be a plain JSON object.")]};
 if(Object.keys(proposal).some(key=>!TOP_FIELDS.has(key)))issues.push(issue("PATCH_PROPOSAL_FIELD_UNKNOWN","Proposal contains an unknown top-level field."));
 for(const key of ["schema","id","modelId","baseModelVersion","createdAt","author","generation","rationale","assumptions","operations","affectedElementIds","affectedConstraintIds","validationPlan","status"])if(!Object.hasOwn(proposal,key))issues.push(issue("PATCH_PROPOSAL_FIELD_MISSING","Proposal is missing required field.", "/"+key));
 if(proposal.schema!=="neuro-weave/patch-proposal@0.1")issues.push(issue("PATCH_PROPOSAL_SCHEMA_UNSUPPORTED","Unsupported patch proposal schema.","/schema"));
 for(const key of ["id","modelId"])if(typeof proposal[key]!=="string"||!proposal[key].trim())issues.push(issue("PATCH_PROPOSAL_ID_INVALID",key+" must be a non-empty string.","/"+key));
 if(!Number.isInteger(proposal.baseModelVersion)||proposal.baseModelVersion<1)issues.push(issue("PATCH_BASE_VERSION_INVALID","baseModelVersion must be a positive integer.","/baseModelVersion"));
 if(!isoDate(proposal.createdAt))issues.push(issue("PATCH_TIMESTAMP_INVALID","createdAt must be an ISO 8601 timestamp.","/createdAt"));
 if(!record(proposal.author)||Object.keys(proposal.author).some(key=>!AUTHOR_FIELDS.has(key))||typeof proposal.author.id!=="string"||!proposal.author.id.trim()||!["human","agent","system"].includes(proposal.author.kind))issues.push(issue("PATCH_AUTHOR_INVALID","author requires id and kind human, agent or system.","/author"));
 if(!record(proposal.generation)||Object.keys(proposal.generation).some(key=>!GENERATION_FIELDS.has(key))||["provider","model","requestId"].some(key=>typeof proposal.generation[key]!=="string"||!proposal.generation[key].trim()))issues.push(issue("PATCH_GENERATION_INVALID","generation requires provider, model and requestId attribution.","/generation"));
 if(typeof proposal.rationale!=="string"||!proposal.rationale.trim())issues.push(issue("PATCH_RATIONALE_REQUIRED","A non-empty rationale is required.","/rationale"));
 if(!Array.isArray(proposal.assumptions)||!proposal.assumptions.every(item=>typeof item==="string"&&item.trim()))issues.push(issue("PATCH_ASSUMPTIONS_INVALID","assumptions must be an array of non-empty strings.","/assumptions"));
 if(!Array.isArray(proposal.operations)||proposal.operations.length===0)issues.push(issue("PATCH_OPERATIONS_REQUIRED","At least one operation is required.","/operations"));
 else proposal.operations.forEach((operation,index)=>validateOperation(operation,index,issues));
 for(const key of ["affectedElementIds","affectedConstraintIds"])if(!uniqueStrings(proposal[key]))issues.push(issue("PATCH_AFFECTED_IDS_INVALID",key+" must contain unique non-empty string IDs.","/"+key));
 if(!Array.isArray(proposal.validationPlan)||proposal.validationPlan.length===0)issues.push(issue("PATCH_VALIDATION_PLAN_REQUIRED","A non-empty validation plan is required.","/validationPlan"));
 else proposal.validationPlan.forEach((step,index)=>{
  if(!record(step)||Object.keys(step).some(key=>!VALIDATION_FIELDS.has(key))||typeof step.id!=="string"||!step.id.trim()||typeof step.description!=="string"||!step.description.trim()||typeof step.required!=="boolean")issues.push(issue("PATCH_VALIDATION_STEP_INVALID","Each validation step requires id, description and required boolean.","/validationPlan/"+index));
 });
 if(!STATUSES.has(proposal.status))issues.push(issue("PATCH_STATUS_INVALID","status must be draft, accepted, rejected or applied.","/status"));
 if(proposal.supersedesProposalId!==undefined&&(typeof proposal.supersedesProposalId!=="string"||!proposal.supersedesProposalId.trim()||proposal.supersedesProposalId===proposal.id))issues.push(issue("PATCH_SUPERSEDES_INVALID","supersedesProposalId must identify a different prior proposal.","/supersedesProposalId"));
 if(proposal.rebase!==undefined){
  const value=proposal.rebase;
  if(!record(value)||Object.keys(value).some(key=>!["fromProposalId","fromBaseVersion","fromModelVersion","rebasedAt"].includes(key))||
    value.fromProposalId!==proposal.supersedesProposalId||!Number.isInteger(value.fromBaseVersion)||value.fromBaseVersion<1||
    !Number.isInteger(value.fromModelVersion)||value.fromModelVersion<1||!isoDate(value.rebasedAt))
   issues.push(issue("PATCH_REBASE_METADATA_INVALID","Rebase metadata must preserve the source proposal and version lineage.","/rebase"));
 }else if(proposal.supersedesProposalId!==undefined)issues.push(issue("PATCH_REBASE_METADATA_MISSING","supersedesProposalId requires rebase metadata.","/rebase"));
 const review=proposal.review;
 if(proposal.status==="draft"&&(review!==undefined||proposal.appliedAt!==undefined))issues.push(issue("PATCH_DRAFT_REVIEW_FORBIDDEN","Draft proposals cannot contain review or appliedAt metadata."));
 if(["accepted","rejected","applied"].includes(proposal.status)){
  const expectedDecision=proposal.status==="applied"?"accepted":proposal.status;
  if(!record(review)||Object.keys(review).some(key=>!["decision","reviewer","reviewedAt","notes"].includes(key))||
    review.decision!==expectedDecision||!record(review.reviewer)||Object.keys(review.reviewer).some(key=>!AUTHOR_FIELDS.has(key))||
    typeof review.reviewer.id!=="string"||!review.reviewer.id.trim()||review.reviewer.kind!=="human"||
    !isoDate(review.reviewedAt)||typeof review.notes!=="string")
   issues.push(issue("PATCH_REVIEW_INVALID","Accepted/rejected/applied proposals require a matching review by an identified human reviewer.","/review"));
 }
 if(proposal.status==="applied"){if(!isoDate(proposal.appliedAt))issues.push(issue("PATCH_APPLIED_AT_INVALID","Applied proposals require an ISO 8601 appliedAt timestamp.","/appliedAt"))}
 else if(proposal.appliedAt!==undefined)issues.push(issue("PATCH_APPLIED_AT_FORBIDDEN","Only applied proposals may define appliedAt.","/appliedAt"));
 return {valid:issues.length===0,issues};
}
export function createPatchProposal(input){
 const proposal=structuredClone({...input,schema:"neuro-weave/patch-proposal@0.1",status:input?.status??"draft"});
 const validation=validatePatchProposal(proposal);
 if(!validation.valid){const error=new Error("Patch proposal does not satisfy its schema.");error.name="PatchProposalError";error.code="PATCH_PROPOSAL_INVALID";error.issues=validation.issues;throw error}
 return Object.freeze(proposal);
}
