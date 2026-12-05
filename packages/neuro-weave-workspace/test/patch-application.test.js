import test from "node:test";
import assert from "node:assert/strict";
import {createModel,createNode,createRelation} from "../../neuro-weave-core/src/model.js";
import {createModelHistory} from "../../neuro-weave-core/src/history.js";
import {createPatchProposal} from "../src/patch-proposals.js";
import {reviewPatchProposal,applyAcceptedPatchProposal} from "../src/patch-application.js";
function fixture(withConstraint=false){
 const nodes=[createNode({id:"goal",type:"intent",label:"Fulfil orders"}),createNode({id:"order",type:"entity",label:"Order"}),createNode({id:"paid",type:"state",label:"Paid"})];
 if(withConstraint)nodes.push(createNode({id:"must-reach-paid",type:"constraint",label:"Order must reach paid",properties:{kind:"requires-causal-path",from:"goal",to:"paid"}}));
 const model=createModel({id:"orders",name:"Orders",nodes,relations:[createRelation({id:"goal-order",source:"goal",target:"order",type:"requires"}),createRelation({id:"order-paid",source:"order",target:"paid",type:"causes"})]});
 return {model,history:createModelHistory({modelId:model.id,initialVersion:model.version})};
}
function draft(model,withConstraint=false){
 return createPatchProposal({id:"proposal-apply",modelId:model.id,baseModelVersion:model.version,createdAt:"2026-12-05T12:00:00.000Z",author:{id:"agent-1",kind:"agent"},generation:{provider:"local",model:"qwen3-coder",requestId:"req-1"},rationale:"Add a completed state.",assumptions:["No external effects are requested."],operations:withConstraint?[{kind:"relation",operation:"delete",targetId:"order-paid"}]:[{kind:"node",operation:"create",targetId:"completed",value:createNode({id:"completed",type:"state",label:"Completed",provenance:"ai-proposal"})}],affectedElementIds:withConstraint?["order-paid","goal","paid"]:["order","completed"],affectedConstraintIds:withConstraint?["must-reach-paid"]:[],validationPlan:[{id:"canonical",description:"Validate the resulting model.",required:true}]});
}
const review=(proposal,decision="accepted")=>reviewPatchProposal(proposal,{decision,reviewer:{id:"human-reviewer",kind:"human"},reviewedAt:"2026-12-05T12:05:00.000Z",notes:"Reviewed in workspace."});
test("only an identified human can accept or reject a draft proposal",()=>{
 const {model}=fixture(),proposal=draft(model);
 assert.throws(()=>reviewPatchProposal(proposal,{decision:"accepted",reviewer:{id:"agent-2",kind:"agent"},reviewedAt:"2026-12-05T12:05:00.000Z"}),error=>error.code==="PATCH_HUMAN_REVIEW_REQUIRED");
 const accepted=review(proposal);
 assert.equal(accepted.status,"accepted");
 assert.equal(Object.isFrozen(accepted.review),true);
 assert.equal(review(proposal,"rejected").status,"rejected");
});
test("application is blocked until explicit human acceptance",()=>{
 const {model,history}=fixture(),proposal=draft(model);
 assert.throws(()=>applyAcceptedPatchProposal(model,history,proposal,{appliedAt:"2026-12-05T12:06:00.000Z"}),error=>error.code==="PATCH_HUMAN_ACCEPTANCE_REQUIRED");
 const forged={...proposal,status:"accepted",review:{decision:"accepted",reviewer:{id:"forged-user",kind:"human"},reviewedAt:"2026-12-05T12:05:00.000Z",notes:"Imported metadata"}};
 assert.throws(()=>applyAcceptedPatchProposal(model,history,forged,{appliedAt:"2026-12-05T12:06:00.000Z"}),error=>error.code==="PATCH_HUMAN_ACCEPTANCE_REQUIRED");
 assert.equal(model.version,1);assert.equal(history.events.length,0);
});
test("accepted proposal returns a new validated model and append-only history snapshot",()=>{
 const {model,history}=fixture(),proposal=review(draft(model));
 const result=applyAcceptedPatchProposal(model,history,proposal,{appliedAt:"2026-12-05T12:06:00.000Z"});
 assert.equal(result.status,"applied");assert.equal(result.proposal.status,"applied");
 assert.equal(result.model.version,2);assert.equal(result.history.currentVersion,2);
 assert.equal(result.history.events.length,1);assert.equal(result.history.events[0].provenance.source,"ai-proposal");
 assert.ok(result.model.nodes.some(node=>node.id==="completed"));
 assert.equal(model.version,1);assert.equal(history.events.length,0);
});
test("stale accepted proposal returns a conflict without producing a candidate",()=>{
 const {model,history}=fixture(),proposal=review(draft(model));
 const newer={...model,version:2};
 const result=applyAcceptedPatchProposal(newer,history,proposal,{appliedAt:"2026-12-05T12:06:00.000Z"});
 assert.equal(result.status,"conflict");assert.equal(result.applied,false);assert.equal(result.reason,"stale-base-version");
});
test("application blocks an accepted proposal that violates an affected constraint",()=>{
 const {model,history}=fixture(true),proposal=review(draft(model,true));
 assert.throws(()=>applyAcceptedPatchProposal(model,history,proposal,{appliedAt:"2026-12-05T12:06:00.000Z"}),error=>error.code==="COMMAND_VALIDATION_FAILED");
 assert.equal(model.version,1);assert.equal(history.events.length,0);
});
test("applied lifecycle metadata is required and validated",()=>{
 const {model}=fixture(),proposal=review(draft(model));
 const invalid={...proposal,status:"applied"};
 assert.throws(()=>applyAcceptedPatchProposal(model,createModelHistory({modelId:model.id,initialVersion:model.version}),invalid,{appliedAt:"not-a-date"}),error=>error.code==="PATCH_PROPOSAL_INVALID");
});
