import test from "node:test";
import assert from "node:assert/strict";
import { createModel,createNode,createRelation } from "../../neuro-weave-core/src/index.js";
import { createModelHistory,validateModelHistory } from "../../neuro-weave-core/src/history.js";
import { createCommandHistoryController } from "../src/command-history.js";

function fixture(){
 const model=createModel({id:"undo-test",name:"Undo test",nodes:[
  createNode({id:"intent",type:"intent",label:"Goal"}),
  createNode({id:"entity",type:"entity",label:"Order"}),
  createNode({id:"state",type:"state",label:"Ready"})
 ],relations:[createRelation({id:"requires",source:"intent",target:"entity",type:"requires"})]});
 return {model,history:createModelHistory({modelId:model.id,initialVersion:model.version})};
}
let sequence=0;
function meta(){return {commandId:"history-"+(++sequence),actor:{id:"user",type:"user"},provenance:{source:"user-input",reference:"undo-redo-test"},occurredAt:"2026-12-05T12:00:00.000Z"}}
function createNodeCommand(model){return {...meta(),expectedVersion:model.version,kind:"node",operation:"create",targetId:"new-state",value:createNode({id:"new-state",type:"state",label:"New state"}),actor:{id:"user",type:"user"},provenance:{source:"user-input",reference:"undo-redo-test"}}}

test("undo and redo node creation append compensating events without deleting history",()=>{
 const {model,history}=fixture(),controller=createCommandHistoryController(model,history);
 controller.execute(createNodeCommand(model));
 assert.ok(controller.model.nodes.some(x=>x.id==="new-state"));
 const undone=controller.undo(meta());
 assert.ok(!undone.model.nodes.some(x=>x.id==="new-state"));
 assert.equal(undone.history.events.length,2);
 assert.equal(undone.history.events[1].action,"delete node");
 const redone=controller.redo(meta());
 assert.ok(redone.model.nodes.some(x=>x.id==="new-state"));
 assert.equal(redone.history.events.length,3);
 assert.equal(validateModelHistory(redone.history).valid,true);
});

test("undo and redo update commands restore before and after values",()=>{
 const {model,history}=fixture(),controller=createCommandHistoryController(model,history);
 controller.execute({...meta(),expectedVersion:model.version,kind:"node",operation:"update",targetId:"intent",value:{...model.nodes[0],label:"Changed"},actor:{id:"user",type:"user"},provenance:{source:"user-input",reference:"test"}});
 assert.equal(controller.model.nodes[0].label,"Changed");
 controller.undo(meta());assert.equal(controller.model.nodes[0].label,"Goal");
 controller.redo(meta());assert.equal(controller.model.nodes[0].label,"Changed");
});

test("undo and redo relation deletion restore the exact relation",()=>{
 const {model,history}=fixture(),controller=createCommandHistoryController(model,history);
 controller.execute({...meta(),expectedVersion:model.version,kind:"relation",operation:"delete",targetId:"requires",actor:{id:"user",type:"user"},provenance:{source:"user-input",reference:"test"}});
 assert.equal(controller.model.relations.length,0);
 controller.undo(meta());assert.equal(controller.model.relations[0].id,"requires");
 controller.redo(meta());assert.equal(controller.model.relations.length,0);
});

test("new command clears redo branch and all operations preserve append-only history",()=>{
 const {model,history}=fixture(),controller=createCommandHistoryController(model,history);
 controller.execute(createNodeCommand(model));controller.undo(meta());
 assert.equal(controller.canRedo,true);
 const current=controller.model;
 controller.execute({...meta(),expectedVersion:current.version,kind:"node",operation:"update",targetId:"state",value:{...current.nodes.find(x=>x.id==="state"),label:"Changed after undo"},actor:{id:"user",type:"user"},provenance:{source:"user-input",reference:"test"}});
 assert.equal(controller.canRedo,false);
 assert.equal(controller.history.events.length,3);
 assert.equal(validateModelHistory(controller.history).valid,true);
});

test("rejects undo/redo on empty stacks and invalid initial history",()=>{
 const {model,history}=fixture(),controller=createCommandHistoryController(model,history);
 assert.throws(()=>controller.undo(meta()),e=>e.code==="COMMAND_UNDO_EMPTY");
 assert.throws(()=>controller.redo(meta()),e=>e.code==="COMMAND_REDO_EMPTY");
 assert.throws(()=>createCommandHistoryController(model,{...history,currentVersion:9}),e=>e.code==="COMMAND_HISTORY_ENVELOPE_INVALID");
});

test("multiple undo operations invert their own commands and rebuild redo branches",()=>{
 const {model,history}=fixture(),controller=createCommandHistoryController(model,history);
 controller.execute(createNodeCommand(model));
 const afterCreate=controller.model;
 controller.execute({...meta(),expectedVersion:afterCreate.version,kind:"node",operation:"update",targetId:"state",value:{...afterCreate.nodes.find(x=>x.id==="state"),label:"Updated"},actor:{id:"user",type:"user"},provenance:{source:"user-input",reference:"multi-step-test"}});
 controller.undo(meta());
 controller.undo(meta());
 assert.equal(controller.model.nodes.some(x=>x.id==="new-state"),false);
 assert.equal(controller.model.nodes.find(x=>x.id==="state").label,"Ready");
 const restored=createCommandHistoryController(controller.model,controller.history);
 assert.equal(restored.canRedo,true);
 restored.redo(meta());
 assert.equal(restored.model.nodes.some(x=>x.id==="new-state"),true);
 restored.redo(meta());
 assert.equal(restored.model.nodes.find(x=>x.id==="state").label,"Updated");
 assert.equal(validateModelHistory(restored.history).valid,true);
});
