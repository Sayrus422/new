import test from "node:test";
import assert from "node:assert/strict";
import { sampleModel } from "../sample-model.js";
import { validateModel } from "../../neuro-weave-core/src/validator.js";
import { explainWorkspaceElement } from "../src/explanation.js";

test("demo model satisfies the canonical model contract",()=>{
  assert.equal(validateModel(sampleModel).valid,true);
});

test("explains a canonical node with declared role, provenance and directed relations",()=>{
  const result=explainWorkspaceElement(sampleModel,"charge-payment");
  assert.equal(result.status,"complete");
  assert.deepEqual(result.modelRef,{modelId:sampleModel.id,modelVersion:sampleModel.version});
  assert.equal(result.element.kind,"node");
  assert.equal(result.element.type,"transition");
  assert.ok(result.facts.some(item=>item.kind==="provenance"&&item.value==="user"));
  assert.ok(result.relations.incoming.some(item=>item.id==="reserved-charge"));
  assert.ok(result.relations.outgoing.some(item=>item.id==="charge-paid"));
  assert.equal(result.interpretationScope,"declared-structure-only");
  assert.ok(result.limitations.length>=3);
});

test("explains a canonical relation with direction and exact source references",()=>{
  const result=explainWorkspaceElement(sampleModel,"goal-order");
  assert.equal(result.status,"complete");
  assert.equal(result.element.kind,"relation");
  assert.equal(result.element.type,"requires");
  const endpoints=result.facts.find(item=>item.kind==="endpoints");
  assert.equal(endpoints.value,"goal-safe-order → order");
  assert.deepEqual(endpoints.sourceIds,["goal-order","goal-safe-order","order"]);
});

test("reports invalid targets and unknown IDs without fabricating an explanation",()=>{
  assert.equal(explainWorkspaceElement(sampleModel,"missing").status,"not-found");
  assert.equal(explainWorkspaceElement(sampleModel," ").status,"invalid-target");
  assert.equal(explainWorkspaceElement({...sampleModel,version:0},"goal-safe-order").status,"invalid-model");
});

test("does not claim capability presence is authorization",()=>{
  const result=explainWorkspaceElement(sampleModel,"payment-capability");
  assert.ok(result.limitations.some(item=>item.includes("not authorization")));
});
