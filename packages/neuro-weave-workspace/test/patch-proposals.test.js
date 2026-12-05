import test from "node:test";
import assert from "node:assert/strict";
import {createNode} from "../../neuro-weave-core/src/model.js";
import {createPatchProposal,validatePatchProposal} from "../src/patch-proposals.js";
function proposal(overrides={}){
 return {
  id:"proposal-001",modelId:"orders",baseModelVersion:4,createdAt:"2026-12-05T12:00:00.000Z",
  author:{id:"agent-session-1",kind:"agent"},
  generation:{provider:"local",model:"qwen3-coder",requestId:"req-001"},
  rationale:"Add an explicit paid state for the order lifecycle.",
  assumptions:["The order entity already exists.","The new state is descriptive and has no external side effects."],
  operations:[{kind:"node",operation:"create",targetId:"paid",value:createNode({id:"paid",type:"state",label:"Paid",provenance:"ai-proposal"})}],
  affectedElementIds:["order","paid"],affectedConstraintIds:[],
  validationPlan:[{id:"canonical-model",description:"Validate the resulting canonical model.",required:true}],
  status:"draft",...overrides
 };
}
test("creates a valid attributed draft proposal without mutating its input",()=>{
 const input=proposal(),before=structuredClone(input),created=createPatchProposal(input);
 assert.equal(created.schema,"neuro-weave/patch-proposal@0.1");
 assert.equal(created.status,"draft");
 assert.deepEqual(input,before);
 assert.equal(validatePatchProposal(created).valid,true);
});
test("rejects unknown fields, missing rationale and malformed attribution",()=>{
 for(const bad of [
  proposal({unreviewed:true}),
  proposal({rationale:" "}),
  proposal({generation:{provider:"local",model:"qwen"}}),
  proposal({baseModelVersion:0})
 ])assert.equal(validatePatchProposal(bad).valid,false);
});
test("rejects canonical ID changes and delete payloads",()=>{
 const changed=proposal({operations:[{kind:"node",operation:"update",targetId:"order",value:{...createNode({id:"other",type:"state",label:"Other"} )}}]});
 const deleted=proposal({operations:[{kind:"node",operation:"delete",targetId:"order",value:{id:"order"}}]});
 assert.ok(validatePatchProposal(changed).issues.some(item=>item.code==="PATCH_OPERATION_ID_MISMATCH"));
 assert.ok(validatePatchProposal(deleted).issues.some(item=>item.code==="PATCH_DELETE_VALUE_FORBIDDEN"));
});
test("rejects duplicate affected IDs and incomplete validation steps",()=>{
 const bad=proposal({affectedElementIds:["order","order"],validationPlan:[{id:"check",description:" ",required:true}]});
 const result=validatePatchProposal(bad);
 assert.ok(result.issues.some(item=>item.code==="PATCH_AFFECTED_IDS_INVALID"));
 assert.ok(result.issues.some(item=>item.code==="PATCH_VALIDATION_STEP_INVALID"));
});
test("createPatchProposal fails closed when the proposal is invalid",()=>{
 assert.throws(()=>createPatchProposal(proposal({operations:[]})),error=>error.code==="PATCH_PROPOSAL_INVALID"&&error.issues.length>0);
});
