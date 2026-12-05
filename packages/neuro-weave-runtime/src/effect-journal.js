import { contentDigest } from "../../neuro-weave-core/src/fingerprint.js";
const EFFECT_CLASSES=new Set(["none","read-local","write-local","read-network","write-network","process-exec","device-control","financial","irreversible"]);
const ACTOR_TYPES=new Set(["user","agent","system","service"]);
const STATUSES=new Set(["planned","reserved","started","committed","failed","unknown","compensation-required","compensating","compensated","compensation-failed"]);
const TRANSITIONS={
 planned:new Set(["reserved","failed","unknown"]),
 reserved:new Set(["started","failed","unknown"]),
 started:new Set(["committed","failed","unknown","compensation-required"]),
 failed:new Set(["reserved"]),
 unknown:new Set(["committed","failed","compensation-required"]),
 committed:new Set(["compensation-required"]),
 "compensation-required":new Set(["compensating"]),
 compensating:new Set(["compensated","compensation-failed","unknown"]),
 "compensation-failed":new Set(["compensating"]),
 compensated:new Set()
};
function record(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)}
function nonEmpty(value){return typeof value==="string"&&value.trim().length>0}
function clone(value){return structuredClone(value)}
function freeze(value){if(value&&typeof value==="object"&&!Object.isFrozen(value)){for(const item of Object.values(value))freeze(item);Object.freeze(value)}return value}
function fail(code,message,details={}){const error=new Error(message);error.name="EffectJournalError";error.code=code;error.details=details;throw error}
function validJson(value,seen=new Set()){
 if(value===null||typeof value==="string"||typeof value==="boolean")return true;
 if(typeof value==="number")return Number.isFinite(value);
 if(typeof value!=="object"||seen.has(value))return false;
 seen.add(value);const ok=Array.isArray(value)?value.every(item=>validJson(item,seen)):record(value)&&Object.values(value).every(item=>validJson(item,seen));seen.delete(value);return ok;
}
function timestamp(value){return typeof value==="string"&&Number.isFinite(Date.parse(value))&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&new Date(value).toISOString()===value}
function validateActor(actor){return record(actor)&&Object.keys(actor).every(key=>["id","type"].includes(key))&&nonEmpty(actor.id)&&ACTOR_TYPES.has(actor.type)}
function lastByKey(journal,key){return [...journal.events].reverse().find(event=>event.idempotencyKey===key)??null}
function firstByKey(journal,key){return journal.events.find(event=>event.idempotencyKey===key)??null}
function recordFor(journal,key){
 const events=journal.events.filter(event=>event.idempotencyKey===key),first=events[0],last=events.at(-1);
 if(!first)return null;
 return {operationId:first.operationId,idempotencyKey:key,operationFingerprint:first.operationFingerprint,effectClass:first.details.effectClass,
  dependencies:first.details.dependencies,compensation:first.details.compensation,status:last.toStatus,
  attempts:events.filter(event=>event.toStatus==="started").length,
  result:last.toStatus==="committed"?last.details.result:undefined,
  lastEventId:last.eventId,lastDetails:last.details};
}
function append(journal,{operationId,idempotencyKey,operationFingerprint,fromStatus,toStatus,occurredAt,actor,details}){
 const sequence=journal.events.length+1,previousEventId=journal.events.at(-1)?.eventId??null;
 const event={eventId:journal.executionId+":effect:"+String(sequence).padStart(8,"0"),sequence,executionId:journal.executionId,
  operationId,idempotencyKey,operationFingerprint,fromStatus,toStatus,occurredAt,actor:clone(actor),details:clone(details),previousEventId};
 return freeze({...clone(journal),events:[...journal.events,event]});
}
function validateCompensation(value){
 if(value===null)return true;
 return record(value)&&Object.keys(value).every(key=>["action","effectClass","resource","operationPayload","idempotencyKey"].includes(key))&&
  nonEmpty(value.action)&&EFFECT_CLASSES.has(value.effectClass)&&record(value.resource)&&nonEmpty(value.resource.resourceType)&&nonEmpty(value.resource.resourceId)&&
  validJson(value.operationPayload)&&nonEmpty(value.idempotencyKey);
}
export function createEffectJournal({executionId,projectId,modelId,modelVersion}={}){
 if(!nonEmpty(executionId)||!nonEmpty(projectId)||!nonEmpty(modelId)||!Number.isInteger(modelVersion)||modelVersion<1)
  fail("EFFECT_JOURNAL_IDENTITY_INVALID","Journal requires executionId, projectId, modelId and positive modelVersion.");
 return freeze({schema:"neuro-weave/effect-journal@0.1",executionId,projectId,modelId,modelVersion,events:[]});
}
export function planEffect(journal,{operationId,idempotencyKey,effectClass,operationPayload,dependencies=[],compensation=null,occurredAt,actor}={}){
 const valid=validateEffectJournal(journal);
 if(!valid.valid)fail("EFFECT_JOURNAL_INVALID","Cannot append to an invalid effect journal.",{issues:valid.issues});
 if(!nonEmpty(operationId)||!nonEmpty(idempotencyKey)||!EFFECT_CLASSES.has(effectClass)||!validJson(operationPayload)||!Array.isArray(dependencies)||dependencies.some(id=>!nonEmpty(id))||new Set(dependencies).size!==dependencies.length)
  fail("EFFECT_PLAN_INVALID","Effect plan requires operation, idempotency key, effect class, JSON payload and unique dependencies.");
 if(!validateCompensation(compensation))fail("EFFECT_COMPENSATION_INVALID","Compensation descriptor is invalid.");
 if(!timestamp(occurredAt)||!validateActor(actor))fail("EFFECT_EVENT_METADATA_INVALID","Effect event requires canonical UTC timestamp and actor.");
 const fingerprint=contentDigest({operationId,effectClass,operationPayload,dependencies,compensation});
 const existing=recordFor(journal,idempotencyKey);
 if(existing){
  if(existing.operationFingerprint!==fingerprint||existing.operationId!==operationId)
   fail("IDEMPOTENCY_KEY_REUSE","An idempotency key cannot be reused for a different operation fingerprint.",{idempotencyKey,existingOperationId:existing.operationId,operationId});
  return {journal,duplicate:true,record:existing,replayAllowed:existing.status==="failed"&&existing.lastDetails.effectOutcome==="not-applied"&&existing.lastDetails.retryable===true};
 }
 const next=append(journal,{operationId,idempotencyKey,operationFingerprint:fingerprint,fromStatus:null,toStatus:"planned",occurredAt,actor,
  details:{effectClass,dependencies:[...dependencies],compensation:compensation===null?null:clone(compensation),payloadDigest:contentDigest(operationPayload)}});
 return {journal:next,duplicate:false,record:recordFor(next,idempotencyKey),replayAllowed:false};
}
export function transitionEffect(journal,{idempotencyKey,toStatus,occurredAt,actor,details={}}={}){
 const valid=validateEffectJournal(journal);
 if(!valid.valid)fail("EFFECT_JOURNAL_INVALID","Cannot transition an invalid effect journal.",{issues:valid.issues});
 const previous=lastByKey(journal,idempotencyKey);
 if(!previous)fail("EFFECT_NOT_PLANNED","No planned effect exists for this idempotency key.",{idempotencyKey});
 if(!STATUSES.has(toStatus)||!TRANSITIONS[previous.toStatus]?.has(toStatus))
  fail("EFFECT_TRANSITION_INVALID","Effect status transition is not permitted.",{fromStatus:previous.toStatus,toStatus,idempotencyKey});
 if(!timestamp(occurredAt)||!validateActor(actor)||!record(details)||!validJson(details))
  fail("EFFECT_EVENT_METADATA_INVALID","Transition requires canonical timestamp, actor and JSON details.");
 if(toStatus==="reserved"&&previous.toStatus==="failed"){
  if(previous.details.effectOutcome!=="not-applied"||previous.details.retryable!==true||
    !Number.isInteger(details.attempt)||details.attempt<=Number(previous.details.attempt??0))
   fail("EFFECT_RETRY_UNSAFE","Retry is allowed only after a known not-applied retryable failure and a higher attempt number.");
 }
 if(toStatus==="failed"&&details.effectOutcome!=="not-applied")
  fail("EFFECT_FAILURE_OUTCOME_REQUIRED","A failed effect must be confirmed not-applied; partial or uncertain outcomes use compensation-required or unknown.");
 if(toStatus==="unknown"&&!nonEmpty(details.reasonCode))
  fail("EFFECT_UNKNOWN_REASON_REQUIRED","Unknown outcome requires a reasonCode.");
 if(toStatus==="committed"&&!Object.hasOwn(details,"result"))
  fail("EFFECT_RESULT_REQUIRED","Committed effect must record its original result, including null when empty.");
 if(toStatus==="reserved"&&!nonEmpty(details.reservationId))
  fail("EFFECT_RESERVATION_REQUIRED","Reserved effect requires a reservationId.");
 if(toStatus==="started"&&(!Number.isInteger(details.attempt)||details.attempt<1))
  fail("EFFECT_ATTEMPT_INVALID","Started effect requires a positive attempt number.");
 if(toStatus==="compensation-required"&&!nonEmpty(details.reasonCode))
  fail("EFFECT_COMPENSATION_REASON_REQUIRED","Compensation-required state needs a reasonCode.");
 if(toStatus==="compensating"&&!nonEmpty(details.compensationId))
  fail("EFFECT_COMPENSATION_ID_REQUIRED","Compensating state requires a compensationId.");
 if(toStatus==="compensated"&&!Object.hasOwn(details,"result"))
  fail("EFFECT_COMPENSATION_RESULT_REQUIRED","Compensated state must record its result.");
 if(toStatus==="compensation-failed"&&!nonEmpty(details.errorCode))
  fail("EFFECT_COMPENSATION_ERROR_REQUIRED","Failed compensation requires an errorCode.");
 if(previous.toStatus==="unknown"&&toStatus!=="unknown"&&
  (actor.type!=="user"||!nonEmpty(details.reconciliationEvidenceRef)))
  fail("EFFECT_RECONCILIATION_REQUIRED","Unknown effects require a human reconciliation with evidence before state can be resolved.");
 const next=append(journal,{operationId:previous.operationId,idempotencyKey,operationFingerprint:previous.operationFingerprint,
  fromStatus:previous.toStatus,toStatus,occurredAt,actor,details});
 return {journal:next,record:recordFor(next,idempotencyKey)};
}
export function lookupIdempotency(journal,idempotencyKey,operationPayload,effectClass,operationId,dependencies=[],compensation=null){
 const existing=recordFor(journal,idempotencyKey);
 if(!existing)return {found:false};
 const fingerprint=contentDigest({operationId,effectClass,operationPayload,dependencies,compensation});
 if(existing.operationFingerprint!==fingerprint||existing.operationId!==operationId)
  fail("IDEMPOTENCY_KEY_REUSE","An idempotency key is already bound to another operation.",{idempotencyKey});
 return {found:true,record:existing,replayAllowed:existing.status==="failed"&&existing.lastDetails.effectOutcome==="not-applied"&&existing.lastDetails.retryable===true};
}
export function buildCompensationPlan(journal){
 const validation=validateEffectJournal(journal);
 if(!validation.valid)fail("EFFECT_JOURNAL_INVALID","Cannot build compensation plan from invalid journal.",{issues:validation.issues});
 const records=new Map();
 for(const event of journal.events)records.set(event.idempotencyKey,recordFor(journal,event.idempotencyKey));
 const entries=[...records.values()];
 const uncertain=entries.filter(item=>["started","reserved","unknown","compensating","compensation-failed"].includes(item.status));
 if(uncertain.length)return {status:"blocked",reason:"EFFECT_OUTCOME_UNCERTAIN_OR_UNSETTLED",operationIds:uncertain.map(item=>item.operationId)};
 const committed=entries.filter(item=>["committed","compensation-required"].includes(item.status));
 const nonCompensatable=committed.filter(item=>!["none","read-local","read-network"].includes(item.effectClass)&&!item.compensation);
 if(nonCompensatable.length)return {status:"blocked",reason:"COMMITTED_EFFECT_WITHOUT_COMPENSATION",operationIds:nonCompensatable.map(item=>item.operationId)};
 const candidates=committed.filter(item=>item.compensation);
 const byOperation=new Map(candidates.map(item=>[item.operationId,item]));
 const visited=new Set(),ordered=[];
 function visit(item){
  if(visited.has(item.operationId))return;visited.add(item.operationId);
  for(const dependency of item.dependencies)if(byOperation.has(dependency))visit(byOperation.get(dependency));
  ordered.push(item);
 }
 for(const item of candidates)visit(item);
 ordered.reverse();
 return {status:"ready",executionId:journal.executionId,compensations:ordered.map(item=>({
  operationId:item.operationId,idempotencyKey:item.idempotencyKey,operationFingerprint:item.operationFingerprint,
  compensation:clone(item.compensation),compensationId:item.operationId+":compensate"
 }))};
}
export function summarizeEffectJournal(journal){
 const validation=validateEffectJournal(journal);
 if(!validation.valid)fail("EFFECT_JOURNAL_INVALID","Cannot summarize invalid effect journal.",{issues:validation.issues});
 const records=new Map();for(const event of journal.events)records.set(event.idempotencyKey,recordFor(journal,event.idempotencyKey));
 const values=[...records.values()],count=status=>values.filter(item=>item.status===status).length;
 const unsettled=values.some(item=>["planned","reserved","started","unknown","compensation-required","compensating","compensation-failed"].includes(item.status));
 const failed=count("failed"),committed=count("committed"),compensated=count("compensated");
 return {status:unsettled?"in-progress":failed&&committed?"partial":failed?"failed":committed||compensated?"settled":"empty",
  effects:values.length,planned:count("planned"),reserved:count("reserved"),started:count("started"),committed,
  failed,unknown:count("unknown"),compensationRequired:count("compensation-required"),compensating:count("compensating"),
  compensated,compensationFailed:count("compensation-failed")};
}
export function validateEffectJournal(journal){
 const issues=[];
 if(!record(journal)||journal.schema!=="neuro-weave/effect-journal@0.1"||!nonEmpty(journal.executionId)||!nonEmpty(journal.projectId)||!nonEmpty(journal.modelId)||!Number.isInteger(journal.modelVersion)||journal.modelVersion<1||!Array.isArray(journal.events))
  return {valid:false,issues:[{code:"EFFECT_JOURNAL_SHAPE_INVALID",message:"Journal identity/schema/events are invalid."}]};
 let previousEventId=null,expectedSequence=1;const latest=new Map(),fingerprints=new Map();
 for(const event of journal.events){
  if(!record(event)||event.sequence!==expectedSequence||event.eventId!==journal.executionId+":effect:"+String(expectedSequence).padStart(8,"0")||
   event.executionId!==journal.executionId||event.previousEventId!==previousEventId||!nonEmpty(event.operationId)||!nonEmpty(event.idempotencyKey)||
   !/^[a-f0-9]{64}$/.test(event.operationFingerprint)||!timestamp(event.occurredAt)||!validateActor(event.actor)||!record(event.details)||!validJson(event.details)||
   !STATUSES.has(event.toStatus)){
   issues.push({code:"EFFECT_EVENT_INVALID",message:"Effect event sequence, chain, identity or shape is invalid."});break;
  }
  const old=latest.get(event.idempotencyKey);
  if(!old){
   if(event.fromStatus!==null||event.toStatus!=="planned"||fingerprints.has(event.idempotencyKey)){
    issues.push({code:"EFFECT_INITIAL_EVENT_INVALID",message:"Each idempotency key must start with one planned event."});break;
   }
   fingerprints.set(event.idempotencyKey,event.operationFingerprint);
  }else if(event.fromStatus!==old.toStatus||fingerprints.get(event.idempotencyKey)!==event.operationFingerprint||!TRANSITIONS[old.toStatus]?.has(event.toStatus)){
   issues.push({code:"EFFECT_TRANSITION_INVALID",message:"Effect event transition or fingerprint chain is invalid."});break;
  }
  latest.set(event.idempotencyKey,event);previousEventId=event.eventId;expectedSequence++;
 }
 return {valid:issues.length===0,issues};
}
