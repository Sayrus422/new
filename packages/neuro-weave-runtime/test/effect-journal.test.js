import test from "node:test";
import assert from "node:assert/strict";
import {createEffectJournal,planEffect,transitionEffect,lookupIdempotency,buildCompensationPlan,summarizeEffectJournal,validateEffectJournal} from "../src/effect-journal.js";
const actor={id:"user-1",type:"user"},system={id:"runtime",type:"system"};
const stamp="2026-12-05T12:00:00.000Z";
const journal=()=>createEffectJournal({executionId:"exec-1",projectId:"project-1",modelId:"model-1",modelVersion:4});
const payload={action:"write",path:"/project/a.txt",contentDigest:"abc"};
const compensation={action:"restore",effectClass:"write-local",resource:{resourceType:"file",resourceId:"/project/a.txt"},operationPayload:{action:"restore",snapshot:"snapshot-1"},idempotencyKey:"idem-a:compensate"};
const plan=(j,overrides={})=>planEffect(j,{operationId:"write-a",idempotencyKey:"idem-a",effectClass:"write-local",operationPayload:payload,dependencies:[],compensation,occurredAt:stamp,actor,...overrides});
function transition(j,key,toStatus,details={}){return transitionEffect(j,{idempotencyKey:key,toStatus,occurredAt:stamp,actor:system,details})}
function commit(j,key="idem-a"){
 let result=transition(j,key,"reserved",{reservationId:"reservation-1"});
 result=transition(result.journal,key,"started",{attempt:1});
 return transition(result.journal,key,"committed",{result:{receiptId:"receipt-1"}});
}
test("plans an effect once and returns the original record for duplicate idempotency requests",()=>{
 const initial=journal(),first=plan(initial),duplicate=plan(first.journal);
 assert.equal(first.duplicate,false);assert.equal(duplicate.duplicate,true);
 assert.equal(duplicate.record.status,"planned");assert.equal(duplicate.journal.events.length,1);
 assert.equal(initial.events.length,0);
});
test("rejects reuse of an idempotency key for a different operation fingerprint",()=>{
 const first=plan(journal());
 assert.throws(()=>plan(first.journal,{operationPayload:{action:"delete",path:"/project/a.txt"}}),error=>error.code==="IDEMPOTENCY_KEY_REUSE");
});
test("idempotency fingerprint binds dependencies and compensation metadata",()=>{
 const first=plan(journal());
 assert.throws(()=>plan(first.journal,{dependencies:["different-prerequisite"]}),error=>error.code==="IDEMPOTENCY_KEY_REUSE");
 assert.throws(()=>plan(first.journal,{compensation:{...compensation,action:"different-restore"}}),error=>error.code==="IDEMPOTENCY_KEY_REUSE");
 assert.throws(()=>lookupIdempotency(first.journal,"idem-a",payload,"write-local","write-a",[],{...compensation,action:"different-restore"}),error=>error.code==="IDEMPOTENCY_KEY_REUSE");
});
test("committed duplicate returns the original result and never appends a second effect",()=>{
 const result=commit(plan(journal()).journal),duplicate=plan(result.journal);
 assert.equal(duplicate.duplicate,true);assert.equal(duplicate.record.status,"committed");
 assert.deepEqual(duplicate.record.result,{receiptId:"receipt-1"});assert.equal(duplicate.journal.events.length,4);
});
test("retry is allowed only after a known not-applied retryable failure",()=>{
 let current=plan(journal()).journal;
 current=transition(current,"idem-a","reserved",{reservationId:"r1"}).journal;
 current=transition(current,"idem-a","started",{attempt:1}).journal;
 current=transition(current,"idem-a","failed",{effectOutcome:"not-applied",retryable:true,attempt:1,errorCode:"TEMPORARY"}).journal;
 assert.equal(lookupIdempotency(current,"idem-a",payload,"write-local","write-a",[],compensation).replayAllowed,true);
 const retry=transition(current,"idem-a","reserved",{reservationId:"r2",attempt:2});
 assert.equal(retry.record.status,"reserved");
});
test("unknown outcomes are not replayed and require human evidence to reconcile",()=>{
 let current=plan(journal()).journal;
 current=transition(current,"idem-a","reserved",{reservationId:"r1"}).journal;
 current=transition(current,"idem-a","started",{attempt:1}).journal;
 current=transition(current,"idem-a","unknown",{reasonCode:"PROCESS_LOST"}).journal;
 assert.equal(plan(current).record.status,"unknown");
 assert.throws(()=>transition(current,"idem-a","committed",{result:{receiptId:"r"}}),error=>error.code==="EFFECT_RECONCILIATION_REQUIRED");
 const resolved=transitionEffect(current,{idempotencyKey:"idem-a",toStatus:"committed",occurredAt:stamp,actor,details:{result:{receiptId:"reconciled"},reconciliationEvidenceRef:"audit://incident/42"}});
 assert.equal(resolved.record.status,"committed");
});
test("partial outcomes require explicit compensation rather than failed/not-applied",()=>{
 let current=plan(journal()).journal;
 current=transition(current,"idem-a","reserved",{reservationId:"r1"}).journal;
 current=transition(current,"idem-a","started",{attempt:1}).journal;
 assert.throws(()=>transition(current,"idem-a","failed",{effectOutcome:"partial",retryable:true,attempt:1}),error=>error.code==="EFFECT_FAILURE_OUTCOME_REQUIRED");
 const result=transition(current,"idem-a","compensation-required",{reasonCode:"PARTIAL_WRITE"});
 assert.equal(result.record.status,"compensation-required");
});
test("compensation plan runs in reverse dependency order",()=>{
 let current=journal();
 const first=plan(current,{operationId:"create-file",idempotencyKey:"idem-create",dependencies:[],operationPayload:{action:"create",path:"a"},compensation:{action:"delete",effectClass:"write-local",resource:{resourceType:"file",resourceId:"a"},operationPayload:{action:"delete"},idempotencyKey:"idem-create:comp"}});current=first.journal;
 const second=plan(current,{operationId:"publish-file",idempotencyKey:"idem-publish",dependencies:["create-file"],operationPayload:{action:"publish",path:"a"},compensation:{action:"unpublish",effectClass:"write-network",resource:{resourceType:"service",resourceId:"publisher"},operationPayload:{action:"unpublish"},idempotencyKey:"idem-publish:comp"}});current=second.journal;
 current=commit(current,"idem-create").journal;current=commit(current,"idem-publish").journal;
 const result=buildCompensationPlan(current);
 assert.equal(result.status,"ready");assert.deepEqual(result.compensations.map(x=>x.operationId),["publish-file","create-file"]);
});
test("compensation is blocked for irreversible committed effects without a descriptor",()=>{
 let current=plan(journal(),{effectClass:"irreversible",compensation:null}).journal;
 current=transition(current,"idem-a","reserved",{reservationId:"r1"}).journal;
 current=transition(current,"idem-a","started",{attempt:1}).journal;
 current=transition(current,"idem-a","committed",{result:{sent:true}}).journal;
 assert.equal(buildCompensationPlan(current).status,"blocked");
});
test("journal summaries distinguish partial, in-progress and settled outcomes",()=>{
 let current=plan(journal()).journal;
 current=transition(current,"idem-a","reserved",{reservationId:"r1"}).journal;
 current=transition(current,"idem-a","started",{attempt:1}).journal;
 current=transition(current,"idem-a","committed",{result:{ok:true}}).journal;
 const second=plan(current,{operationId:"write-b",idempotencyKey:"idem-b",operationPayload:{action:"write-b"},compensation:null});
 current=second.journal;
 current=transition(current,"idem-b","reserved",{reservationId:"r2"}).journal;
 current=transition(current,"idem-b","started",{attempt:1}).journal;
 current=transition(current,"idem-b","failed",{effectOutcome:"not-applied",retryable:false,attempt:1,errorCode:"DENIED"}).journal;
 assert.equal(summarizeEffectJournal(current).status,"partial");
});
test("journal is immutable and validates its append-only chain",()=>{
 const initial=journal(),first=plan(initial);
 assert.equal(Object.isFrozen(first.journal),true);assert.equal(Object.isFrozen(first.journal.events[0]),true);
 assert.equal(validateEffectJournal(first.journal).valid,true);
 const tampered={...first.journal,events:[{...first.journal.events[0],previousEventId:"forged"}]};
 assert.equal(validateEffectJournal(tampered).valid,false);assert.equal(initial.events.length,0);
});
