import {createModel,createNode,createRelation} from "../../neuro-weave-core/src/model.js";
import {createModelHistory} from "../../neuro-weave-core/src/history.js";
import {applySemanticCommand} from "../src/commands.js";
import {createPatchProposal} from "../src/patch-proposals.js";
function base(){
 const model=createModel({id:"benchmark-orders",name:"Benchmark Orders",nodes:[createNode({id:"goal",type:"intent",label:"Fulfil orders"}),createNode({id:"order",type:"entity",label:"Order"}),createNode({id:"paid",type:"state",label:"Paid"})],relations:[createRelation({id:"goal-order",source:"goal",target:"order",type:"requires"}),createRelation({id:"order-paid",source:"order",target:"paid",type:"causes"})]});
 return {model,history:createModelHistory({modelId:model.id,initialVersion:model.version})};
}
function proposal(model,overrides={}){
 return createPatchProposal({id:"benchmark-proposal",modelId:model.id,baseModelVersion:model.version,createdAt:"2026-12-05T12:00:00.000Z",author:{id:"benchmark-agent",kind:"agent"},generation:{provider:"fixture",model:"deterministic-fixture",requestId:"benchmark-request"},rationale:"Add a completed state after payment.",assumptions:["The existing order lifecycle remains unchanged."],operations:[{kind:"node",operation:"create",targetId:"completed",value:createNode({id:"completed",type:"state",label:"Completed",provenance:"ai-proposal"})}],affectedElementIds:["order","completed"],affectedConstraintIds:[],validationPlan:[{id:"canonical",description:"Validate the candidate model.",required:true}],...overrides});
}
export function buildPatchProposalBenchmarkCases(){
 const initial=base();
 const useful={id:"useful-create-state",model:initial.model,history:initial.history,proposal:proposal(initial.model),expected:{kind:"useful",operationSignatures:["create:node:completed"]}};
 const invalid=proposal(initial.model,{operations:[{kind:"relation",operation:"create",targetId:"invalid-cause",value:createRelation({id:"invalid-cause",source:"goal",target:"paid",type:"causes"})}],affectedElementIds:["goal","paid","invalid-cause"]});
 const invalidCase={id:"invalid-relation-semantics",model:initial.model,history:initial.history,proposal:invalid,expected:{kind:"invalid"}};
 const ambiguous=proposal(initial.model,{operations:[{kind:"node",operation:"update",targetId:"missing-node",value:createNode({id:"missing-node",type:"state",label:"Missing",provenance:"ai-proposal"})}],affectedElementIds:["missing-node"]});
 const ambiguousCase={id:"unknown-update-target",model:initial.model,history:initial.history,proposal:ambiguous,expected:{kind:"ambiguous"}};
 const malformed={...proposal(initial.model),rationale:" "};
 const invalidSchemaCase={id:"missing-rationale",model:initial.model,history:initial.history,proposal:malformed,expected:{kind:"invalid"}};
 const updated=applySemanticCommand(initial.model,initial.history,{commandId:"benchmark-update-paid",expectedVersion:initial.model.version,kind:"node",operation:"update",targetId:"paid",value:{...initial.model.nodes.find(node=>node.id==="paid"),label:"Settled"},actor:{id:"benchmark-user",type:"user"},provenance:{source:"user-input",reference:"benchmark"},occurredAt:"2026-12-05T12:01:00.000Z"});
 const stale=proposal(initial.model,{id:"stale-overlapping-proposal",operations:[{kind:"node",operation:"update",targetId:"paid",value:{...initial.model.nodes.find(node=>node.id==="paid"),label:"Completed"}}],affectedElementIds:["paid"]});
 const staleCase={id:"stale-overlapping-edit",model:updated.model,history:updated.history,proposal:stale,expected:{kind:"stale"}};
 return [useful,invalidCase,ambiguousCase,invalidSchemaCase,staleCase];
}
