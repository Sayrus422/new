import test from "node:test";
import assert from "node:assert/strict";
import {createModel,createNode,createRelation} from "../../neuro-weave-core/src/model.js";
import {createModelHistory} from "../../neuro-weave-core/src/history.js";
import {applySemanticCommand} from "../src/commands.js";
import {createPatchProposal} from "../src/patch-proposals.js";
import {analyzePatchConflict,rebasePatchProposal} from "../src/patch-conflicts.js";
function fixture(){
 const model=createModel({id:"orders",name:"Orders",nodes:[createNode({id:"goal",type:"intent",label:"Fulfil orders"}),createNode({id:"order",type:"entity",label:"Order"}),createNode({id:"paid",type:"state",label:"Paid"})],relations:[createRelation({id:"goal-order",source:"goal",target:"order",type:"requires"}),createRelation({id:"order-paid",source:"order",target:"paid",type:"causes"})]});
 return {model,history:createModelHistory({modelId:model.id,initialVersion:model.version})};
}
function draft(model,overrides={}){
 return createPatchProposal({id:"proposal-original",modelId:model.id,baseModelVersion:model.version,createdAt:"2026-12-05T12:00:00.000Z",author:{id:"agent-1",kind:"agent"},generation:{provider:"local",model:"qwen3-coder",requestId:"req-1"},rationale:"Add a completed state.",assumptions:["The paid state is unchanged."],operations:[{kind:"node",operation:"create",targetId:"completed",value:createNode({id:"completed",type:"state",label:"Completed",provenance:"ai-proposal"})}],affectedElementIds:["order","completed"],affectedConstraintIds:[],validationPlan:[{id:"canonical",description:"Validate canonical semantics.",required:true}],...overrides});
}
function changePaid(model,history){
 const value={...model.nodes.find(node=>node.id==="paid"),label:"Settled"};
 return applySemanticCommand(model,history,{commandId:"human-change-paid",expectedVersion:model.version,kind:"node",operation:"update",targetId:"paid",value,actor:{id:"user-1",type:"user"},provenance:{source:"user-input",reference:"workspace"},occurredAt:"2026-12-05T12:01:00.000Z"});
}
test("non-overlapping history suffix is classified as safely rebaseable",()=>{
 const {model,history}=fixture(),changed=changePaid(model,history);
 const proposal=draft(model);
 const result=analyzePatchConflict(changed.model,changed.history,proposal);
 assert.equal(result.status,"rebase-safe");assert.deepEqual(result.changedElementIds,["paid"]);assert.deepEqual(result.overlappingIds,[]);
});
test("overlapping edits are reported and never silently rebased",()=>{
 const {model,history}=fixture(),changed=changePaid(model,history);
 const proposal=draft(model,{operations:[{kind:"node",operation:"update",targetId:"paid",value:{...model.nodes.find(node=>node.id==="paid"),label:"Complete"}}],affectedElementIds:["paid"]});
 const result=rebasePatchProposal(changed.model,changed.history,proposal,{newProposalId:"proposal-rebased",createdAt:"2026-12-05T12:02:00.000Z"});
 assert.equal(result.status,"conflict");assert.deepEqual(result.analysis.overlappingIds,["paid"]);assert.equal(result.proposal,null);
});
test("safe rebase creates a new draft with explicit source lineage and current base version",()=>{
 const {model,history}=fixture(),changed=changePaid(model,history),proposal=draft(model);
 const result=rebasePatchProposal(changed.model,changed.history,proposal,{newProposalId:"proposal-rebased",createdAt:"2026-12-05T12:02:00.000Z"});
 assert.equal(result.status,"rebased");assert.equal(result.proposal.status,"draft");
 assert.equal(result.proposal.baseModelVersion,changed.model.version);
 assert.equal(result.proposal.supersedesProposalId,proposal.id);
 assert.deepEqual(result.proposal.rebase,{fromProposalId:proposal.id,fromBaseVersion:1,fromModelVersion:2,rebasedAt:"2026-12-05T12:02:00.000Z"});
 assert.equal(proposal.baseModelVersion,1);
});
test("rebase refuses incomplete history and create-ID collisions",()=>{
 const {model,history}=fixture(),proposal=draft(model);
 const advanced={...model,version:2},truncated=createModelHistory({modelId:model.id,initialVersion:2});
 assert.equal(analyzePatchConflict(advanced,truncated,proposal).status,"history-gap");
 const collision=applySemanticCommand(model,history,{commandId:"create-collision",expectedVersion:model.version,kind:"node",operation:"create",targetId:"completed",value:createNode({id:"completed",type:"state",label:"Existing"}),actor:{id:"user-1",type:"user"},provenance:{source:"user-input",reference:"workspace"},occurredAt:"2026-12-05T12:01:00.000Z"});
 const result=rebasePatchProposal(collision.model,collision.history,proposal,{newProposalId:"proposal-rebased",createdAt:"2026-12-05T12:02:00.000Z"});
 assert.equal(result.status,"conflict");assert.deepEqual(result.analysis.collisions,["completed"]);
});
test("future versions, wrong model IDs and missing targets fail closed",()=>{
 const {model,history}=fixture(),proposal=draft(model,{baseModelVersion:2});
 assert.equal(analyzePatchConflict(model,history,proposal).status,"future-base");
 const wrong=draft(model,{modelId:"other"});
 assert.equal(analyzePatchConflict(model,history,wrong).status,"model-mismatch");
});
