import test from "node:test";
import assert from "node:assert/strict";
import {createModel,createNode,createRelation} from "../../neuro-weave-core/src/model.js";
import {createModelHistory} from "../../neuro-weave-core/src/history.js";
import {createPatchProposal} from "../src/patch-proposals.js";
import {previewPatchProposal} from "../src/patch-preview.js";
function fixture(withConstraint=false){
 const nodes=[createNode({id:"goal",type:"intent",label:"Fulfil orders"}),createNode({id:"order",type:"entity",label:"Order"}),createNode({id:"paid",type:"state",label:"Paid"})];
 if(withConstraint)nodes.push(createNode({id:"must-reach-paid",type:"constraint",label:"Paid must be reachable",properties:{kind:"requires-causal-path",from:"goal",to:"paid"}}));
 const model=createModel({id:"orders",name:"Orders",nodes,relations:[createRelation({id:"goal-order",source:"goal",target:"order",type:"requires"}),createRelation({id:"order-paid",source:"order",target:"paid",type:"causes"})]});
 return {model,history:createModelHistory({modelId:model.id,initialVersion:model.version})};
}
function proposal(model,overrides={}){
 return createPatchProposal({id:"proposal-001",modelId:model.id,baseModelVersion:model.version,createdAt:"2026-12-05T12:00:00.000Z",author:{id:"agent-1",kind:"agent"},generation:{provider:"local",model:"qwen3-coder",requestId:"req-001"},rationale:"Add a completed state.",assumptions:["The existing order remains the source entity."],operations:[{kind:"node",operation:"create",targetId:"completed",value:createNode({id:"completed",type:"state",label:"Completed",provenance:"ai-proposal"})}],affectedElementIds:["order","completed"],affectedConstraintIds:[],validationPlan:[{id:"canonical",description:"Validate canonical semantics.",required:true}],...overrides});
}
test("previews validated operations on an isolated candidate without mutating base model/history",()=>{
 const {model,history}=fixture(),before=structuredClone(model);
 const result=previewPatchProposal(model,history,proposal(model));
 assert.equal(result.status,"ready");assert.equal(result.applied,false);assert.equal(result.externalEffects,"none");
 assert.equal(result.base.modelVersion,1);assert.equal(result.candidate.modelVersion,2);
 assert.ok(result.candidateModel.nodes.some(node=>node.id==="completed"));
 assert.equal(result.diff[0].operation,"create");
 assert.deepEqual(model,before);assert.equal(history.currentVersion,1);assert.equal(history.events.length,0);
});
test("returns a stale conflict instead of rebasing silently",()=>{
 const {model,history}=fixture(),draft=proposal(model,{baseModelVersion:model.version+1});
 const result=previewPatchProposal(model,history,draft);
 assert.equal(result.status,"stale");assert.equal(result.requiresRebase,true);
 assert.equal(result.candidateModel,undefined);
});
test("rejects semantically invalid operations without returning a partial candidate",()=>{
 const {model,history}=fixture(),draft=proposal(model,{operations:[{kind:"relation",operation:"create",targetId:"bad",value:createRelation({id:"bad",source:"goal",target:"paid",type:"causes"})}],affectedElementIds:["goal","paid"]});
 assert.throws(()=>previewPatchProposal(model,history,draft),error=>error.code==="COMMAND_VALIDATION_FAILED");
 assert.equal(model.version,1);assert.equal(history.events.length,0);
});
test("rejects affected IDs that do not exist in base or candidate",()=>{
 const {model,history}=fixture(),draft=proposal(model,{affectedElementIds:["ghost"]});
 assert.throws(()=>previewPatchProposal(model,history,draft),error=>error.code==="PATCH_AFFECTED_ELEMENT_UNKNOWN");
});
test("requires every structurally affected constraint to be declared in the review scope",()=>{
 const {model,history}=fixture(true);
 const paid=model.nodes.find(node=>node.id==="paid");
 const draft=proposal(model,{operations:[{kind:"node",operation:"update",targetId:"paid",value:{...paid,label:"Settled"}}],affectedElementIds:["paid"],affectedConstraintIds:[]});
 assert.throws(()=>previewPatchProposal(model,history,draft),error=>error.code==="PATCH_CONSTRAINT_SCOPE_INCOMPLETE");
});
test("applies multiple operations only in isolated sequence and returns per-step versions",()=>{
 const {model,history}=fixture(),draft=proposal(model,{operations:[
  {kind:"node",operation:"create",targetId:"shipped",value:createNode({id:"shipped",type:"state",label:"Shipped",provenance:"ai-proposal"})},
  {kind:"relation",operation:"create",targetId:"paid-shipped",value:createRelation({id:"paid-shipped",source:"paid",target:"shipped",type:"transforms",provenance:"ai-proposal"})}
 ],affectedElementIds:["paid","shipped"]});
 const result=previewPatchProposal(model,history,draft);
 assert.deepEqual(result.diff.map(item=>item.modelVersion),[2,3]);
 assert.ok(result.candidateModel.relations.some(item=>item.id==="paid-shipped"));
 assert.equal(model.version,1);
});
