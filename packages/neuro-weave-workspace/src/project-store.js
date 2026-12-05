import { validateModel } from "../../neuro-weave-core/src/validator.js";
import { validateModelHistory } from "../../neuro-weave-core/src/history.js";
import { validateWorkspaceSession } from "./workspace.js";

const PROJECT_SCHEMA="neuro-weave/project@0.1";
const FORMAT_VERSION=1;
const ENVELOPE_FIELDS=new Set(["schema","formatVersion","exportedAt","model","history","workspace","integrity","presentationIntegrity"]);

function fail(code,message,details={}){const error=new Error(message);error.name="ProjectStoreError";error.code=code;error.details=details;throw error}
function isRecord(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)}
function clone(value){return structuredClone(value)}
function canonical(value,ancestors=new Set()){
  if(value===null||typeof value==="string"||typeof value==="boolean")return JSON.stringify(value);
  if(typeof value==="number"&&Number.isFinite(value))return JSON.stringify(value);
  if(typeof value!=="object"||ancestors.has(value))fail("PROJECT_JSON_INVALID","Project content must be acyclic finite JSON data.");
  ancestors.add(value);
  let result;
  if(Array.isArray(value)){
    for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,i))fail("PROJECT_JSON_INVALID","Sparse arrays are not supported.");
    result="["+value.map(item=>canonical(item,ancestors)).join(",")+"]";
  }else if(isRecord(value)){
    result="{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+canonical(value[key],ancestors)).join(",")+"}";
  }else fail("PROJECT_JSON_INVALID","Project content must contain only plain JSON objects, arrays and primitive values.");
  ancestors.delete(value);return result;
}
async function sha256(value){
  const subtle=globalThis.crypto?.subtle;
  if(!subtle)fail("PROJECT_CRYPTO_UNAVAILABLE","SHA-256 Web Crypto is unavailable in this environment.");
  const bytes=new TextEncoder().encode(canonical(value));
  const digest=await subtle.digest("SHA-256",bytes);
  return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}
function timestamp(value){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return false;
  const date=new Date(value);return Number.isFinite(date.getTime())&&date.toISOString()===value;
}
function equal(left,right){return canonical(left)===canonical(right)}
function equalModel(left,right){const a=clone(left),b=clone(right);a.nodes.sort((x,y)=>x.id.localeCompare(y.id));b.nodes.sort((x,y)=>x.id.localeCompare(y.id));a.relations.sort((x,y)=>x.id.localeCompare(y.id));b.relations.sort((x,y)=>x.id.localeCompare(y.id));return equal(a,b)}
function locate(collection,id){return collection.findIndex(item=>item.id===id)}
function decodePointerSegment(value){if(/~(?![01])/.test(value))fail("PROJECT_HISTORY_PATH_INVALID","History path has an invalid JSON Pointer escape.");return value.replace(/~1/g,"/").replace(/~0/g,"~")}
function targetFor(model,change){
  const parts=change.path.split("/");
  if(parts.length!==3||!["nodes","relations"].includes(parts[1])||decodePointerSegment(parts[2])!==change.targetId)
    fail("PROJECT_HISTORY_PATH_INVALID","History changes must point to a canonical node or relation ID.");
  return {collection:parts[1]==="nodes"?model.nodes:model.relations,kind:parts[1]};
}
function applyHistoryChange(model,change,direction){
  const {collection}=targetFor(model,change),index=locate(collection,change.targetId);
  if(direction==="reverse"){
    if(change.operation==="add"){
      if(index<0||!equal(collection[index],change.after))fail("PROJECT_HISTORY_DIVERGED","Added element does not match the current model.",{targetId:change.targetId});
      collection.splice(index,1);
    }else if(change.operation==="remove"){
      if(index>=0)fail("PROJECT_HISTORY_DIVERGED","Removed element unexpectedly exists in the current model.",{targetId:change.targetId});
      collection.push(clone(change.before));
    }else{
      if(index<0||!equal(collection[index],change.after))fail("PROJECT_HISTORY_DIVERGED","Replaced element does not match the current model.",{targetId:change.targetId});
      collection[index]=clone(change.before);
    }
    return;
  }
  if(change.operation==="add"){
    if(index>=0)fail("PROJECT_HISTORY_DIVERGED","Added element already exists during history replay.",{targetId:change.targetId});
    collection.push(clone(change.after));
  }else if(change.operation==="remove"){
    if(index<0||!equal(collection[index],change.before))fail("PROJECT_HISTORY_DIVERGED","Removed element does not match the event before-value.",{targetId:change.targetId});
    collection.splice(index,1);
  }else{
    if(index<0||!equal(collection[index],change.before))fail("PROJECT_HISTORY_DIVERGED","Replaced element does not match the event before-value.",{targetId:change.targetId});
    collection[index]=clone(change.after);
  }
}
function verifyHistoryModel(model,history){
  const validation=validateModelHistory(history);
  if(!validation.valid)fail("PROJECT_HISTORY_INVALID","Project history failed validation.",{issues:validation.issues});
  if(history.modelId!==model.id||history.currentVersion!==model.version)
    fail("PROJECT_HISTORY_MODEL_MISMATCH","History model identity/version does not match the project model.");
  let initial=clone(model);
  for(let i=history.events.length-1;i>=0;i--){
    const event=history.events[i];
    if(!Array.isArray(event.changes)||event.changes.length!==1)fail("PROJECT_HISTORY_UNSUPPORTED","Project format 0.1 requires exactly one canonical element change per event.");
    for(let j=event.changes.length-1;j>=0;j--)applyHistoryChange(initial,event.changes[j],"reverse");
    initial.version=event.baseVersion;
  }
  initial.version=history.initialVersion;
  const baseValidation=validateModel(initial);
  if(!baseValidation.valid)fail("PROJECT_HISTORY_BASE_INVALID","Reconstructed initial model is invalid.",{issues:baseValidation.issues});
  let replayed=clone(initial);
  for(const event of history.events){
    for(const change of event.changes)applyHistoryChange(replayed,change,"forward");
    replayed.version=event.modelVersion;
    const stepValidation=validateModel(replayed);
    if(!stepValidation.valid)fail("PROJECT_HISTORY_STEP_INVALID","A historical model version is invalid.",{eventId:event.eventId,issues:stepValidation.issues});
  }
  if(!equalModel(replayed,model))fail("PROJECT_HISTORY_FINAL_MISMATCH","Replaying the event chain does not reconstruct the supplied final model.");
  return {initialVersion:initial.version,eventCount:history.events.length};
}
function validateEnvelopeShape(envelope){
  if(!isRecord(envelope))fail("PROJECT_ENVELOPE_INVALID","Project envelope must be a plain object.");
  for(const key of Object.keys(envelope))if(!ENVELOPE_FIELDS.has(key))fail("PROJECT_FIELD_UNKNOWN","Project envelope contains an unsupported field.",{field:key});
  for(const key of ENVELOPE_FIELDS)if(!Object.hasOwn(envelope,key))fail("PROJECT_FIELD_MISSING","Project envelope is missing a required field.",{field:key});
  if(envelope.schema!==PROJECT_SCHEMA||envelope.formatVersion!==FORMAT_VERSION)
    fail("PROJECT_SCHEMA_UNSUPPORTED","Project schema or format version is not supported.",{schema:envelope.schema,formatVersion:envelope.formatVersion});
  if(!timestamp(envelope.exportedAt))fail("PROJECT_TIMESTAMP_INVALID","exportedAt must be a canonical UTC timestamp.");
  for(const key of ["integrity","presentationIntegrity"]){const item=envelope[key];if(!isRecord(item)||Object.keys(item).some(field=>!["algorithm","digest"].includes(field))||item.algorithm!=="sha-256"||typeof item.digest!=="string"||! /^[a-f0-9]{64}$/.test(item.digest))fail("PROJECT_INTEGRITY_SHAPE_INVALID",key+" must contain algorithm sha-256 and a lowercase 64-character digest.")}
}
function integrityPayload(envelope){return {schema:envelope.schema,formatVersion:envelope.formatVersion,exportedAt:envelope.exportedAt,model:envelope.model,history:envelope.history}}
function presentationPayload(envelope){return {schema:envelope.schema,formatVersion:envelope.formatVersion,workspace:envelope.workspace}}

export async function createProjectEnvelope({model,history,workspace=null,exportedAt=new Date().toISOString()}){
  const modelValidation=validateModel(model);
  if(!modelValidation.valid)fail("PROJECT_MODEL_INVALID","Cannot export an invalid canonical model.",{issues:modelValidation.issues});
  verifyHistoryModel(model,history);
  if(workspace!==null){const result=validateWorkspaceSession(model,workspace);if(!result.valid)fail("PROJECT_WORKSPACE_INVALID","Workspace presentation state is invalid or stale.",{issues:result.issues})}
  if(!timestamp(exportedAt))fail("PROJECT_TIMESTAMP_INVALID","exportedAt must be a canonical UTC timestamp.");
  const envelope={schema:PROJECT_SCHEMA,formatVersion:FORMAT_VERSION,exportedAt,model:clone(model),history:clone(history),workspace:workspace===null?null:clone(workspace)};
  envelope.integrity={algorithm:"sha-256",digest:await sha256(integrityPayload(envelope))};
  envelope.presentationIntegrity={algorithm:"sha-256",digest:await sha256(presentationPayload(envelope))};
  return envelope;
}

export async function verifyProjectEnvelope(envelope){
  validateEnvelopeShape(envelope);
  const modelValidation=validateModel(envelope.model);
  if(!modelValidation.valid)fail("PROJECT_MODEL_INVALID","Imported model failed canonical validation.",{issues:modelValidation.issues});
  verifyHistoryModel(envelope.model,envelope.history);
  const expected=await sha256(integrityPayload(envelope));
  if(expected!==envelope.integrity.digest)fail("PROJECT_INTEGRITY_MISMATCH","Project model/history digest does not match the supplied integrity value.");
  const expectedPresentation=await sha256(presentationPayload(envelope));
  if(expectedPresentation!==envelope.presentationIntegrity.digest)fail("PROJECT_PRESENTATION_INTEGRITY_MISMATCH","Project workspace presentation digest does not match the supplied integrity value.");
  if(envelope.workspace!==null){
    const workspaceValidation=validateWorkspaceSession(envelope.model,envelope.workspace);
    if(!workspaceValidation.valid)fail("PROJECT_WORKSPACE_INVALID","Imported workspace presentation state is invalid or stale.",{issues:workspaceValidation.issues});
  }
  return {valid:true,modelId:envelope.model.id,modelVersion:envelope.model.version,eventCount:envelope.history.events.length,digest:expected};
}

export async function importProjectEnvelope(envelope){
  await verifyProjectEnvelope(envelope);
  return {model:clone(envelope.model),history:clone(envelope.history),workspace:envelope.workspace===null?null:clone(envelope.workspace),exportedAt:envelope.exportedAt};
}

export async function serializeProject(envelope){
  await verifyProjectEnvelope(envelope);
  return JSON.stringify(envelope,null,2)+"\n";
}

export async function parseProject(text){
  if(typeof text!=="string")fail("PROJECT_TEXT_INVALID","Project import expects JSON text.");
  let envelope;try{envelope=JSON.parse(text)}catch(error){fail("PROJECT_JSON_PARSE_FAILED","Project file is not valid JSON.",{cause:error.message})}
  return importProjectEnvelope(envelope);
}

export async function saveProjectToStorage(storage,envelope,key="neuro-weave/project@0.1"){
  if(!storage||typeof storage.setItem!=="function")fail("PROJECT_STORAGE_UNAVAILABLE","A compatible storage adapter is required.");
  await verifyProjectEnvelope(envelope);
  try{storage.setItem(key,JSON.stringify(envelope))}catch(error){fail("PROJECT_STORAGE_WRITE_FAILED","Project could not be saved to local storage.",{cause:error.message})}
  return {saved:true,key,digest:envelope.integrity.digest};
}

export async function loadProjectFromStorage(storage,key="neuro-weave/project@0.1"){
  if(!storage||typeof storage.getItem!=="function")fail("PROJECT_STORAGE_UNAVAILABLE","A compatible storage adapter is required.");
  let raw;try{raw=storage.getItem(key)}catch(error){fail("PROJECT_STORAGE_READ_FAILED","Project could not be read from local storage.",{cause:error.message})}
  if(raw===null)return null;
  return parseProject(raw);
}

export const projectFormat={schema:PROJECT_SCHEMA,formatVersion:FORMAT_VERSION,integrityAlgorithm:"sha-256"};
