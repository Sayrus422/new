import test from "node:test";
import assert from "node:assert/strict";
import {executeSchedule,validateSchedulePlan} from "../src/scheduler.js";
const base=(tasks,overrides={})=>({executionId:"exec-1",principalId:"user-1",projectId:"project-1",modelId:"model-1",modelVersion:3,tasks,...overrides});
const task=(operationId,overrides={})=>({operationId,sequence:1,dependencies:[],effectClass:"none",timeoutMs:1000,maxRetries:0,idempotent:false,resources:{memoryBytes:0,cpuUnits:1},...overrides});
const validLease=request=>({requestId:request.requestId,principalId:request.principalId,projectId:request.projectId,modelId:request.modelId,modelVersion:request.modelVersion,executionId:request.executionId,operationId:request.operationId,capabilityId:request.capabilityId,effectClass:request.effectClass,action:request.action,resource:request.resource,idempotencyKey:request.idempotencyKey,expiresAt:new Date(Date.parse(request.requestedAt)+request.budget.maxDurationMs-1).toISOString(),maxUses:1});
test("validates dependency graph, cycle, retry idempotency and hard resource limits",()=>{
 assert.equal(validateSchedulePlan(base([task("a"),task("b",{sequence:2,dependencies:["a"]})])).valid,true);
 assert.equal(validateSchedulePlan(base([task("a",{dependencies:["b"]}),task("b",{sequence:2,dependencies:["a"]})])).issues[0].code,"SCHEDULE_DEPENDENCY_CYCLE");
 assert.ok(validateSchedulePlan(base([task("a",{maxRetries:1})])).issues.some(x=>x.code==="SCHEDULE_RETRY_UNSAFE"));
 assert.ok(validateSchedulePlan(base([task("a",{resources:{memoryBytes:999,cpuUnits:1}})]),{maxMemoryBytes:100}).issues.some(x=>x.code==="SCHEDULE_RESOURCE_REQUEST_EXCEEDS_LIMIT"));
});
test("runs dependency DAG in deterministic order and skips dependants after failure",async()=>{
 const plan=base([task("b",{sequence:2}),task("a"),task("c",{sequence:3,dependencies:["a","b"]})]);
 const calls=[];
 const result=await executeSchedule(plan,{execute:async item=>{calls.push(item.operationId);if(item.operationId==="b")throw new Error("expected");return {ok:true}}});
 assert.equal(result.status,"partial");assert.deepEqual(calls,["a","b"]);assert.equal(result.operations.find(x=>x.operationId==="c").status,"skipped");
});
test("retries only declared idempotent operations after known not-applied failures",async()=>{
 let attempts=0;
 const plan=base([task("write",{maxRetries:1,idempotent:true,idempotencyKey:"idem-write"})]);
 const result=await executeSchedule(plan,{execute:async()=>{attempts++;if(attempts===1){const error=new Error("transient before effect");error.retryable=true;error.effectStatus="not-applied";throw error}return {written:true}}});
 assert.equal(result.status,"completed");assert.equal(attempts,2);assert.equal(result.summary.totalRetries,1);
});
test("does not retry unknown or possibly-applied failures",async()=>{
 let attempts=0;
 const plan=base([task("write",{maxRetries:2,idempotent:true,idempotencyKey:"idem-write"})]);
 const result=await executeSchedule(plan,{execute:async()=>{attempts++;const error=new Error("outcome uncertain");error.retryable=true;error.effectStatus="unknown";throw error}});
 assert.equal(result.status,"failed");assert.equal(attempts,1);assert.equal(result.summary.totalRetries,0);
});
test("enforces per-operation timeout with cooperative AbortSignal",async()=>{
 const plan=base([task("slow",{timeoutMs:15})]);
 const result=await executeSchedule(plan,{execute:(_task,{signal})=>new Promise(resolve=>signal.addEventListener("abort",()=>resolve({late:true}),{once:true}))});
 assert.equal(result.status,"timed_out");assert.equal(result.operations[0].status,"timed_out");
});
test("cancels running and pending operations through AbortSignal",async()=>{
 const controller=new AbortController(),plan=base([task("a"),task("b",{sequence:2,dependencies:["a"]})]);
 const promise=executeSchedule(plan,{signal:controller.signal,execute:(_task,{signal})=>new Promise(resolve=>signal.addEventListener("abort",()=>resolve({cancelled:true}),{once:true}))});
 setTimeout(()=>controller.abort(new Error("user cancelled")),10);
 const result=await promise;assert.equal(result.status,"cancelled");assert.ok(result.operations.every(item=>["cancelled","skipped"].includes(item.status)));
});
test("blocks external effects when broker is absent or lease does not exactly match",async()=>{
 const request={capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},budget:{maxUses:1,maxBytes:100,maxDurationMs:1000,maxConcurrent:1,maxCost:null}};
 const external=task("write",{effectClass:"write-local",capabilityRequest:request,idempotent:true,idempotencyKey:"write-1"});
 let executed=0;
 const denied=await executeSchedule(base([external]),{execute:async()=>{executed++;return {ok:true}}});
 assert.equal(denied.status,"blocked");assert.equal(executed,0);
 const mismatched=await executeSchedule(base([external]),{authorizeCapability:async req=>({outcome:"allow",grantId:"grant-1",lease:{...validLease(req),resource:{resourceType:"file",resourceId:"/other/file"}}}),execute:async()=>{executed++;return {ok:true}}});
 assert.equal(mismatched.status,"blocked");assert.equal(executed,0);
});
test("rejects malformed or unbounded capability request budgets",()=>{
 const request={capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},budget:{maxUses:1,maxBytes:100,maxDurationMs:1000,maxConcurrent:1,maxCost:null}};
 const invalid=task("write",{effectClass:"write-local",capabilityRequest:{...request,budget:{...request.budget,maxUses:0}}});
 assert.ok(validateSchedulePlan(base([invalid])).issues.some(x=>x.code==="SCHEDULE_CAPABILITY_REQUEST_REQUIRED"));
});
test("rejects a lease that exceeds the requested use budget",async()=>{
 const request={capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},budget:{maxUses:1,maxBytes:100,maxDurationMs:1000,maxConcurrent:1,maxCost:null}};
 const external=task("write",{effectClass:"write-local",capabilityRequest:request,idempotent:true,idempotencyKey:"write-budget"});
 let executed=0;
 const result=await executeSchedule(base([external]),{authorizeCapability:async req=>({outcome:"allow",grantId:"grant-1",lease:{...validLease(req),maxUses:2}}),execute:async()=>{executed++;return {ok:true}}});
 assert.equal(result.status,"blocked");assert.equal(executed,0);
});
test("requires a broker allow decision and exact lease before external executor call",async()=>{
 const request={capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},budget:{maxUses:1,maxBytes:100,maxDurationMs:1000,maxConcurrent:1,maxCost:null}};
 const external=task("write",{effectClass:"write-local",capabilityRequest:request,idempotent:true,idempotencyKey:"write-1"});
 let captured;
 const result=await executeSchedule(base([external]),{authorizeCapability:async req=>({outcome:"allow",grantId:"grant-1",lease:validLease(req)}),execute:async(_task,context)=>{captured=context.capabilityLease;return {ok:true}}});
 assert.equal(result.status,"completed");assert.equal(captured.operationId,"write");
});
test("does not start an external effect when a late broker response arrives after cancellation",async()=>{
 const controller=new AbortController(),request={capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},budget:{maxUses:1,maxBytes:100,maxDurationMs:1000,maxConcurrent:1,maxCost:null}};
 const external=task("write",{effectClass:"write-local",capabilityRequest:request,idempotent:true,idempotencyKey:"write-late"});
 let executed=0;
 const promise=executeSchedule(base([external]),{signal:controller.signal,authorizeCapability:async req=>{await new Promise(resolve=>setTimeout(resolve,30));return {outcome:"allow",grantId:"grant-1",lease:validLease(req)}},execute:async()=>{executed++;return {ok:true}}});
 setTimeout(()=>controller.abort(),5);
 const result=await promise;await new Promise(resolve=>setTimeout(resolve,40));
 assert.equal(result.status,"cancelled");assert.equal(executed,0);
});
test("reserves logical memory and CPU budgets across concurrent tasks",async()=>{
 let activeMemory=0,peakMemory=0,activeCpu=0,peakCpu=0;
 const plan=base([task("a",{resources:{memoryBytes:60,cpuUnits:1}}),task("b",{sequence:2,resources:{memoryBytes:60,cpuUnits:1}})]);
 const result=await executeSchedule(plan,{limits:{maxConcurrent:2,maxMemoryBytes:100,maxCpuUnits:2},execute:async()=>{activeMemory+=60;activeCpu++;peakMemory=Math.max(peakMemory,activeMemory);peakCpu=Math.max(peakCpu,activeCpu);await new Promise(resolve=>setTimeout(resolve,10));activeMemory-=60;activeCpu--;return {ok:true}}});
 assert.equal(result.status,"completed");assert.ok(peakMemory<=100);assert.ok(peakCpu<=2);assert.equal(result.resourceAccounting.reservationsAreLogical,true);
});
test("enforces the global execution deadline and cancels cooperative tasks",async()=>{
 const plan=base([task("quick",{timeoutMs:20}),task("long",{sequence:2,dependencies:["quick"],timeoutMs:20})]);
 const result=await executeSchedule(plan,{limits:{maxDurationMs:20},execute:async(item,{signal})=>{
  if(item.operationId==="quick"){await new Promise(resolve=>setTimeout(resolve,5));return {ok:true}}
  return new Promise(resolve=>signal.addEventListener("abort",()=>resolve({cancelled:true}),{once:true}));
 }});
 assert.equal(result.status,"timed_out");assert.equal(result.operations.find(item=>item.operationId==="quick").status,"completed");
 assert.equal(result.operations.find(item=>item.operationId==="long").status,"timed_out");
});
test("rejects scheduler ceilings that exceed hard safety bounds",()=>{
 const checked=validateSchedulePlan(base([task("a")]),{maxDurationMs:600000});
 assert.equal(checked.valid,false);assert.equal(checked.issues[0].code,"SCHEDULER_LIMITS_INVALID");
});
test("does not start dependent work after global cancellation",async()=>{
 const controller=new AbortController(),calls=[];
 const plan=base([task("a"),task("b",{sequence:2,dependencies:["a"]})]);
 const resultPromise=executeSchedule(plan,{signal:controller.signal,execute:async item=>{calls.push(item.operationId);controller.abort();return {ok:true}}});
 const result=await resultPromise;assert.equal(result.status,"cancelled");assert.ok(!calls.includes("b"));
});
