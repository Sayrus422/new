import test from "node:test";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation } from "../../neuro-weave-core/src/index.js";
import { createModelHistory } from "../../neuro-weave-core/src/history.js";
import { applySemanticCommand } from "../src/commands.js";

function fixture() {
  const model = createModel({
    id:"orders", name:"Orders",
    nodes:[
      createNode({id:"goal",type:"intent",label:"Fulfil orders"}),
      createNode({id:"order",type:"entity",label:"Order"}),
      createNode({id:"paid",type:"state",label:"Paid"}),
      createNode({id:"charge",type:"transition",label:"Charge"})
    ],
    relations:[
      createRelation({id:"goal-order",source:"goal",target:"order",type:"requires"}),
      createRelation({id:"order-paid",source:"order",target:"paid",type:"causes"}),
      createRelation({id:"paid-charge",source:"paid",target:"charge",type:"causes"})
    ]
  });
  return {model,history:createModelHistory({modelId:model.id,initialVersion:model.version})};
}
function command(model, overrides={}) {
  return {
    commandId:"cmd-001", expectedVersion:model.version, kind:"node", operation:"create",
    targetId:"new-state",
    value:createNode({id:"new-state",type:"state",label:"Ready"}),
    actor:{id:"user-1",type:"user"},
    provenance:{source:"user-input",reference:"workspace"},
    occurredAt:"2026-12-05T12:00:00.000Z",
    ...overrides
  };
}

test("creates a canonical node through a validated command and appends immutable history",()=>{
  const {model,history}=fixture(), before=structuredClone(model);
  const result=applySemanticCommand(model,history,command(model));
  assert.equal(result.model.version,2);
  assert.ok(result.model.nodes.some(node=>node.id==="new-state"));
  assert.equal(result.history.currentVersion,2);
  assert.equal(result.history.events[0].action,"create node");
  assert.deepEqual(model,before);
  assert.equal(history.events.length,0);
  assert.equal(Object.isFrozen(result.history),true);
});

test("updates a node only when its canonical ID is unchanged",()=>{
  const {model,history}=fixture();
  const result=applySemanticCommand(model,history,command(model,{
    commandId:"cmd-update",operation:"update",targetId:"goal",
    value:{...model.nodes[0],label:"Fulfil valid orders"}
  }));
  assert.equal(result.model.nodes[0].label,"Fulfil valid orders");
  assert.equal(result.model.version,2);
  assert.equal(result.event.changes[0].operation,"replace");
});

test("creates and deletes relations using typed relation factories",()=>{
  const {model,history}=fixture();
  const created=applySemanticCommand(model,history,command(model,{
    commandId:"cmd-rel",kind:"relation",operation:"create",targetId:"paid-order",
    value:createRelation({id:"paid-order",source:"paid",target:"order",type:"causes"})
  }));
  assert.ok(created.model.relations.some(item=>item.id==="paid-order"));
  const deleted=applySemanticCommand(created.model,created.history,command(created.model,{
    commandId:"cmd-delete-rel",kind:"relation",operation:"delete",targetId:"paid-order"
  }));
  assert.ok(!deleted.model.relations.some(item=>item.id==="paid-order"));
  assert.equal(deleted.model.version,3);
});

test("rejects stale versions and unknown command fields",()=>{
  const {model,history}=fixture();
  assert.throws(()=>applySemanticCommand(model,history,command(model,{expectedVersion:2})),error=>error.code==="COMMAND_VERSION_CONFLICT");
  assert.throws(()=>applySemanticCommand(model,history,{...command(model),unreviewed:true}),error=>error.code==="COMMAND_SHAPE_INVALID");
});

test("rejects invalid semantics atomically without changing model or history",()=>{
  const {model,history}=fixture(), before=structuredClone(model);
  assert.throws(()=>applySemanticCommand(model,history,command(model,{
    kind:"relation",operation:"create",targetId:"bad-relation",value:createRelation({id:"bad-relation",source:"goal",target:"paid",type:"causes"})
  })),error=>error.code==="COMMAND_VALIDATION_FAILED");
  assert.deepEqual(model,before);
  assert.equal(history.currentVersion,1);
});

test("requires relations to be removed before deleting a connected node",()=>{
  const {model,history}=fixture();
  assert.throws(()=>applySemanticCommand(model,history,command(model,{
    commandId:"cmd-delete-node",operation:"delete",targetId:"order"
  })),error=>error.code==="COMMAND_NODE_IN_USE");
});

test("rejects history that is not pinned to the base model version",()=>{
  const {model}=fixture();
  const history=createModelHistory({modelId:model.id,initialVersion:4});
  assert.throws(()=>applySemanticCommand(model,history,command(model)),error=>error.code==="COMMAND_HISTORY_MISMATCH");
});
