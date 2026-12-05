import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sampleModel } from "../sample-model.js";
import { createModelHistory } from "../../neuro-weave-core/src/history.js";
import { createModel,createNode } from "../../neuro-weave-core/src/index.js";
import { createWorkspaceSession } from "../src/workspace.js";
import { applySemanticCommand } from "../src/commands.js";
import { createProjectEnvelope,verifyProjectEnvelope,importProjectEnvelope,serializeProject,parseProject,saveProjectToStorage,loadProjectFromStorage } from "../src/project-store.js";

function fixture(){
 const model=structuredClone(sampleModel);
 const history=createModelHistory({modelId:model.id,initialVersion:model.version});
 return {model,history};
}
function command(model,operation="update"){
 return {commandId:"project-test-"+model.version,expectedVersion:model.version,kind:"node",operation,targetId:"order",
  value:{...model.nodes.find(x=>x.id==="order"),label:"Order aggregate"},
  actor:{id:"test-user",type:"user"},provenance:{source:"user-input",reference:"project-store-test"},
  occurredAt:"2026-12-05T12:00:00.000Z"};
}

test("project envelope round-trips model and append-only history",async()=>{
 const {model,history}=fixture();
 const result=applySemanticCommand(model,history,command(model));
 const envelope=await createProjectEnvelope({model:result.model,history:result.history,exportedAt:"2026-12-05T12:01:00.000Z"});
 assert.equal(envelope.schema,"neuro-weave/project@0.1");
 assert.equal(envelope.formatVersion,1);
 assert.equal(envelope.integrity.algorithm,"sha-256");
 assert.equal(envelope.presentationIntegrity.algorithm,"sha-256");
 assert.equal((await verifyProjectEnvelope(envelope)).valid,true);
 const restored=await importProjectEnvelope(JSON.parse(await serializeProject(envelope)));
 assert.deepEqual(restored.model,result.model);
 assert.deepEqual(restored.history,result.history);
 assert.equal(restored.workspace,null);
 assert.deepEqual((await parseProject(await serializeProject(envelope))).history,result.history);
});

test("project history must reconstruct the supplied final model",async()=>{
 const {model,history}=fixture(),result=applySemanticCommand(model,history,command(model));
 const envelope=await createProjectEnvelope({model:result.model,history:result.history});
 const tampered=structuredClone(envelope);
 tampered.history.events[0].changes[0].after.label="Different historical value";
 await assert.rejects(()=>verifyProjectEnvelope(tampered),error=>error.code==="PROJECT_HISTORY_DIVERGED");
});

test("canonical model/history tampering is detected by integrity digest",async()=>{
 const {model,history}=fixture(),envelope=await createProjectEnvelope({model,history});
 const tampered=structuredClone(envelope);tampered.model.name="Tampered project";
 await assert.rejects(()=>verifyProjectEnvelope(tampered),error=>error.code==="PROJECT_INTEGRITY_MISMATCH");
});

test("unknown fields, unsupported versions and stale history are rejected",async()=>{
 const {model,history}=fixture(),envelope=await createProjectEnvelope({model,history});
 await assert.rejects(()=>verifyProjectEnvelope({...envelope,unexpected:true}),error=>error.code==="PROJECT_FIELD_UNKNOWN");
 await assert.rejects(()=>verifyProjectEnvelope({...envelope,formatVersion:2}),error=>error.code==="PROJECT_SCHEMA_UNSUPPORTED");
 const stale=structuredClone(envelope);stale.history.currentVersion+=1;
 await assert.rejects(()=>verifyProjectEnvelope(stale),error=>error.code==="PROJECT_HISTORY_INVALID");
});

test("workspace presentation state has a separate integrity domain",async()=>{
 const {model,history}=fixture(),workspace=createWorkspaceSession(model,{activeLens:"world"});
 const envelope=await createProjectEnvelope({model,history,workspace});
 const tampered=structuredClone(envelope);tampered.workspace=createWorkspaceSession(model,{activeLens:"evidence"});
 assert.equal(tampered.integrity.digest,envelope.integrity.digest);
 assert.equal(tampered.presentationIntegrity.digest,envelope.presentationIntegrity.digest);
 await assert.rejects(()=>verifyProjectEnvelope(tampered),error=>error.code==="PROJECT_PRESENTATION_INTEGRITY_MISMATCH");
 const restored=await importProjectEnvelope(envelope);
 assert.deepEqual(restored.workspace,workspace);
});

test("local storage adapter saves and validates projects before loading",async()=>{
 const {model,history}=fixture(),envelope=await createProjectEnvelope({model,history});
 const values=new Map(),storage={setItem:(key,value)=>values.set(key,value),getItem:key=>values.get(key)??null};
 const saved=await saveProjectToStorage(storage,envelope);
 assert.equal(saved.saved,true);
 assert.deepEqual((await loadProjectFromStorage(storage)).model,model);
 assert.equal(await loadProjectFromStorage({getItem:()=>null}),null);
 values.set("neuro-weave/project@0.1","{broken");
 await assert.rejects(()=>loadProjectFromStorage(storage),error=>error.code==="PROJECT_JSON_PARSE_FAILED");
});

test("project history validates deletion of a non-final element without changing canonical order",async()=>{
 const model=createModel({id:"ordered-project",name:"Ordered project",nodes:[
  createNode({id:"a",type:"entity",label:"A"}),createNode({id:"b",type:"entity",label:"B"}),createNode({id:"c",type:"entity",label:"C"})
 ],relations:[]});
 const history=createModelHistory({modelId:model.id,initialVersion:model.version});
 const result=applySemanticCommand(model,history,{commandId:"delete-middle",expectedVersion:1,kind:"node",operation:"delete",targetId:"b",
  actor:{id:"test-user",type:"user"},provenance:{source:"user-input",reference:"project-store-test"},occurredAt:"2026-12-05T12:00:00.000Z"});
 const envelope=await createProjectEnvelope({model:result.model,history:result.history});
 assert.equal((await verifyProjectEnvelope(envelope)).valid,true);
 assert.deepEqual((await importProjectEnvelope(envelope)).model.nodes.map(node=>node.id),["a","c"]);
});

test("export metadata is covered by the model-history integrity digest",async()=>{
 const {model,history}=fixture(),envelope=await createProjectEnvelope({model,history,exportedAt:"2026-12-05T12:00:00.000Z"});
 const tampered=structuredClone(envelope);tampered.exportedAt="2026-12-05T12:00:01.000Z";
 await assert.rejects(()=>verifyProjectEnvelope(tampered),error=>error.code==="PROJECT_INTEGRITY_MISMATCH");
});

test("project envelope validates a history containing undo and redo compensation events",async()=>{
 const {model,history}=fixture();
 const {createCommandHistoryController}=await import("../src/command-history.js");
 const controller=createCommandHistoryController(model,history);
 controller.execute(command(model));
 controller.undo({commandId:"project-undo",actor:{id:"test-user",type:"user"},provenance:{source:"user-input",reference:"project-store-test"},occurredAt:"2026-12-05T12:00:01.000Z"});
 controller.redo({commandId:"project-redo",actor:{id:"test-user",type:"user"},provenance:{source:"user-input",reference:"project-store-test"},occurredAt:"2026-12-05T12:00:02.000Z"});
 const envelope=await createProjectEnvelope({model:controller.model,history:controller.history});
 assert.equal((await verifyProjectEnvelope(envelope)).eventCount,3);
});

test("published project JSON Schema is strict and references canonical model and history schemas",()=>{
 const schema=JSON.parse(readFileSync(new URL("../schema/neuro-weave-project.schema.json",import.meta.url),"utf8"));
 assert.equal(schema.$id,"https://vornexis.dev/neuro-weave/schema/project-0.1.json");
 assert.equal(schema.additionalProperties,false);
 assert.equal(schema.properties.schema.const,"neuro-weave/project@0.1");
 assert.equal(schema.properties.formatVersion.const,1);
 assert.ok(schema.properties.model.$ref.endsWith("neuro-weave-model.schema.json"));
 assert.ok(schema.properties.history.$ref.endsWith("neuro-weave-history.schema.json"));
 assert.ok(schema.required.includes("presentationIntegrity"));
});
