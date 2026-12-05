import { contentDigest } from "../../neuro-weave-core/src/fingerprint.js";
const ROOT_FIELDS=new Set(["schema","pluginId","version","apiVersion","publisherId","runtime","artifact","operations","signature"]);
const RUNTIMES=new Set(["wasm32-wasi","isolated-process","in-process-test-only"]);
const EFFECTS=new Set(["none","read-local","write-local","read-network","write-network","process-exec","device-control","financial","irreversible"]);
const IDEMPOTENCY_MODES=new Set(["none","at-most-once","provider-key"]);
const RESOURCE_TYPES=new Set(["file","directory","https-origin","process","device","service","account","project"]);
function record(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)}
function nonEmpty(value){return typeof value==="string"&&value.trim().length>0}
function issue(code,message,path=""){return {code,message,path}}
function digest(value){try{return contentDigest(value)}catch{return null}}
function validBudget(budget){
 return record(budget)&&Object.keys(budget).every(key=>["maxUses","maxBytes","maxDurationMs","maxConcurrent","maxCost"].includes(key))&&
  Number.isInteger(budget.maxUses)&&budget.maxUses>=1&&budget.maxUses<=1000&&
  Number.isInteger(budget.maxBytes)&&budget.maxBytes>=0&&budget.maxBytes<=4294967296&&
  Number.isInteger(budget.maxDurationMs)&&budget.maxDurationMs>=1&&budget.maxDurationMs<=300000&&
  Number.isInteger(budget.maxConcurrent)&&budget.maxConcurrent>=1&&budget.maxConcurrent<=32&&
  (budget.maxCost===null||(typeof budget.maxCost==="string"&&/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(budget.maxCost)));
}
function validSchemaShape(schema){
 if(!record(schema)||Object.keys(schema).some(key=>!["type","properties","required","additionalProperties","items","enum","const","minimum","maximum","minLength","maxLength","pattern"].includes(key)))return false;
 if(!["object","array","string","integer","number","boolean"].includes(schema.type))return false;
 if(schema.type==="object"){
  if(schema.additionalProperties!==false||!record(schema.properties)||!Array.isArray(schema.required)||schema.required.some(key=>!Object.hasOwn(schema.properties,key)))return false;
  return Object.values(schema.properties).every(validSchemaShape);
 }
 if(schema.type==="array")return validSchemaShape(schema.items);
 if(schema.enum!==undefined&&(!Array.isArray(schema.enum)||schema.enum.length===0||schema.enum.some(value=>!["string","number","boolean"].includes(typeof value))))return false;
 return true;
}
export function validatePluginManifest(manifest){
 const issues=[];
 if(!record(manifest))return {valid:false,issues:[issue("PLUGIN_MANIFEST_INVALID","Manifest must be a plain object.")]};
 for(const key of Object.keys(manifest))if(!ROOT_FIELDS.has(key))issues.push(issue("PLUGIN_FIELD_UNKNOWN","Unknown manifest field: "+key,"/"+key));
 for(const key of ROOT_FIELDS)if(!Object.hasOwn(manifest,key))issues.push(issue("PLUGIN_FIELD_MISSING","Missing manifest field: "+key,"/"+key));
 if(manifest.schema!=="neuro-weave/plugin-manifest@0.1")issues.push(issue("PLUGIN_SCHEMA_UNSUPPORTED","Unsupported plugin manifest schema.","/schema"));
 if(!nonEmpty(manifest.pluginId)||!/^[a-z0-9][a-z0-9.-]{2,127}$/.test(manifest.pluginId))issues.push(issue("PLUGIN_ID_INVALID","pluginId must be a stable lowercase reverse-DNS-like identifier.","/pluginId"));
 if(!nonEmpty(manifest.version)||!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version))issues.push(issue("PLUGIN_VERSION_INVALID","version must be semantic version.","/version"));
 if(manifest.apiVersion!=="0.1")issues.push(issue("PLUGIN_API_VERSION_UNSUPPORTED","Only plugin API 0.1 is currently supported.","/apiVersion"));
 if(!nonEmpty(manifest.publisherId))issues.push(issue("PLUGIN_PUBLISHER_INVALID","publisherId is required.","/publisherId"));
 if(!RUNTIMES.has(manifest.runtime))issues.push(issue("PLUGIN_RUNTIME_INVALID","Unsupported runtime isolation declaration.","/runtime"));
 if(manifest.runtime==="in-process-test-only")issues.push(issue("PLUGIN_RUNTIME_NOT_PRODUCTION","In-process runtime is test-only and cannot be admitted for production.","/runtime"));
 const artifact=manifest.artifact;
 if(!record(artifact)||Object.keys(artifact).some(key=>!["sha256","mediaType","entrypoint"].includes(key))||!/^sha256:[a-f0-9]{64}$/.test(artifact.sha256??"")||!nonEmpty(artifact.mediaType)||!nonEmpty(artifact.entrypoint)||artifact.entrypoint.startsWith("/")||artifact.entrypoint.includes("..")||artifact.entrypoint.includes("\\"))issues.push(issue("PLUGIN_ARTIFACT_INVALID","Artifact must have SHA-256 digest, media type and safe relative entrypoint.","/artifact"));
 if(!Array.isArray(manifest.operations)||manifest.operations.length===0||manifest.operations.length>256)issues.push(issue("PLUGIN_OPERATIONS_INVALID","Manifest must declare 1–256 operations.","/operations"));
 else{
  const ids=new Set();
  for(let i=0;i<manifest.operations.length;i++){
   const op=manifest.operations[i],path="/operations/"+i;
   if(!record(op)){issues.push(issue("PLUGIN_OPERATION_INVALID","Operation must be an object.",path));continue}
   const allowed=new Set(["operationId","description","effectClass","inputSchema","outputSchema","capabilityRequirements","idempotency","timeoutMs","resources"]);
   for(const key of Object.keys(op))if(!allowed.has(key))issues.push(issue("PLUGIN_OPERATION_FIELD_UNKNOWN","Unknown operation field: "+key,path+"/"+key));
   if(!nonEmpty(op.operationId)||!/^[a-z][a-z0-9.-]{1,95}$/.test(op.operationId)||ids.has(op.operationId))issues.push(issue("PLUGIN_OPERATION_ID_INVALID","Operation IDs must be unique stable identifiers.",path+"/operationId"));
   ids.add(op.operationId);
   if(!nonEmpty(op.description))issues.push(issue("PLUGIN_OPERATION_DESCRIPTION_INVALID","Operation description is required.",path+"/description"));
   if(!EFFECTS.has(op.effectClass))issues.push(issue("PLUGIN_EFFECT_CLASS_INVALID","Unsupported effect class.",path+"/effectClass"));
   if(!validSchemaShape(op.inputSchema)||!validSchemaShape(op.outputSchema))issues.push(issue("PLUGIN_IO_SCHEMA_INVALID","Input/output must use the supported closed JSON Schema subset.",path));
   if(!Array.isArray(op.capabilityRequirements))issues.push(issue("PLUGIN_CAPABILITY_REQUIREMENTS_INVALID","capabilityRequirements must be an array.",path+"/capabilityRequirements"));
   else{
    for(let j=0;j<op.capabilityRequirements.length;j++){
     const req=op.capabilityRequirements[j],reqPath=path+"/capabilityRequirements/"+j;
     if(!record(req)||Object.keys(req).some(key=>!["capabilityId","action","resource","budget"].includes(key))||
      !nonEmpty(req.capabilityId)||!nonEmpty(req.action)||req.action.includes("*")||
      !record(req.resource)||Object.keys(req.resource).some(key=>!["resourceType","resourceId"].includes(key))||
      !RESOURCE_TYPES.has(req.resource.resourceType)||!nonEmpty(req.resource.resourceId)||req.resource.resourceId.includes("*")||!validBudget(req.budget))
      issues.push(issue("PLUGIN_CAPABILITY_REQUEST_INVALID","Capability requirement needs exact action/resource and a finite budget; it is a request, never a grant.",reqPath));
    }
    if(op.effectClass==="financial"&&op.capabilityRequirements.some(req=>req?.budget?.maxCost===null))issues.push(issue("PLUGIN_FINANCIAL_BUDGET_REQUIRED","Financial operations require a finite maxCost budget.",path+"/capabilityRequirements"));
   if(op.effectClass==="none"&&op.capabilityRequirements.length!==0)issues.push(issue("PLUGIN_UNEXPECTED_CAPABILITY","No-effect operations cannot request external capabilities.",path+"/capabilityRequirements"));
    if(op.effectClass!=="none"&&op.capabilityRequirements.length===0)issues.push(issue("PLUGIN_CAPABILITY_REQUIRED","Every external-effect operation must declare at least one capability requirement.",path+"/capabilityRequirements"));
   }
   if(!record(op.idempotency)||Object.keys(op.idempotency).some(key=>!["mode","providerKeyField"].includes(key))||!IDEMPOTENCY_MODES.has(op.idempotency.mode)||
    (op.idempotency.mode==="provider-key"&&!nonEmpty(op.idempotency.providerKeyField))||
    (op.idempotency.mode!=="provider-key"&&op.idempotency.providerKeyField!==undefined))
    issues.push(issue("PLUGIN_IDEMPOTENCY_INVALID","Operation must declare a valid idempotency mode; provider-key mode requires a field name.",path+"/idempotency"));
   if(!Number.isInteger(op.timeoutMs)||op.timeoutMs<1||op.timeoutMs>300000)issues.push(issue("PLUGIN_TIMEOUT_INVALID","timeoutMs must be between 1 and 300000.",path+"/timeoutMs"));
   if(!record(op.resources)||Object.keys(op.resources).some(key=>!["memoryBytes","cpuUnits"].includes(key))||!Number.isInteger(op.resources.memoryBytes)||op.resources.memoryBytes<0||op.resources.memoryBytes>4294967296||!Number.isInteger(op.resources.cpuUnits)||op.resources.cpuUnits<1||op.resources.cpuUnits>32)
    issues.push(issue("PLUGIN_RESOURCES_INVALID","Operation requires bounded memoryBytes and cpuUnits.",path+"/resources"));
  }
 }
 const signature=manifest.signature;
 if(!record(signature)||Object.keys(signature).some(key=>!["algorithm","keyId","manifestDigest","value"].includes(key))||
  signature.algorithm!=="ed25519"||!nonEmpty(signature.keyId)||!/^sha256:[a-f0-9]{64}$/.test(signature.manifestDigest??"")||!nonEmpty(signature.value))
  issues.push(issue("PLUGIN_SIGNATURE_INVALID","Manifest requires an Ed25519 signature envelope with key ID and SHA-256 digest.","/signature"));
 return {valid:issues.length===0,issues};
}
function budgetWithin(requested,declared){
 return requested.maxUses<=declared.maxUses&&requested.maxBytes<=declared.maxBytes&&
  requested.maxDurationMs<=declared.maxDurationMs&&requested.maxConcurrent<=declared.maxConcurrent&&
  (declared.maxCost===null?requested.maxCost===null:(requested.maxCost!==null&&Number(requested.maxCost)<=Number(declared.maxCost)));
}
export function createPluginOperationContext(manifest,operationId,{signal,deadlineAt,resourceBudget,requestEffect,emitDiagnostic,reportProgress}={}){
 const checked=validatePluginManifest(manifest);
 if(!checked.valid)throw Object.assign(new Error("Cannot create host context for invalid plugin manifest."),{code:"PLUGIN_MANIFEST_REJECTED",issues:checked.issues});
 const operation=manifest.operations.find(item=>item.operationId===operationId);
 if(!operation)throw Object.assign(new Error("Operation is not declared by this plugin."),{code:"PLUGIN_OPERATION_UNDECLARED"});
 if(!signal||typeof signal.aborted!=="boolean"||typeof signal.addEventListener!=="function")throw new TypeError("Host AbortSignal is required.");
 if(!nonEmpty(deadlineAt)||!Number.isFinite(Date.parse(deadlineAt)))throw new TypeError("A finite operation deadline is required.");
 if(!record(resourceBudget)||!Number.isInteger(resourceBudget.memoryBytes)||resourceBudget.memoryBytes<0||!Number.isInteger(resourceBudget.cpuUnits)||resourceBudget.cpuUnits<1||
  resourceBudget.memoryBytes>operation.resources.memoryBytes||resourceBudget.cpuUnits>operation.resources.cpuUnits)throw new TypeError("Host resource budget exceeds plugin operation declaration.");
 if(typeof emitDiagnostic!=="function"||typeof reportProgress!=="function")throw new TypeError("Host diagnostic and progress channels are required.");
 if(operation.effectClass!=="none"&&typeof requestEffect!=="function")throw new TypeError("Host-mediated effect channel is required.");
 const requestEffectMethod=operation.effectClass==="none"?undefined:async request=>{
  if(signal.aborted)throw Object.assign(new Error("Plugin operation cancelled."),{code:"PLUGIN_OPERATION_CANCELLED"});
  if(Date.now()>=Date.parse(deadlineAt))throw Object.assign(new Error("Plugin operation deadline exceeded."),{code:"PLUGIN_OPERATION_DEADLINE"});
  if(!record(request)||Object.keys(request).some(key=>!["capabilityId","action","resource","budget","payload","idempotencyKey"].includes(key))||
   !nonEmpty(request.capabilityId)||!nonEmpty(request.action)||!record(request.resource)||!validBudget(request.budget)||
   !validJsonPayload(request.payload)||!nonEmpty(request.idempotencyKey))throw new TypeError("Malformed host effect request.");
  const declaration=operation.capabilityRequirements.find(item=>item.capabilityId===request.capabilityId&&item.action===request.action&&
   digest(item.resource)===digest(request.resource));
  if(!declaration||!budgetWithin(request.budget,declaration.budget))throw Object.assign(new Error("Effect request exceeds the declared capability contract."),{code:"PLUGIN_EFFECT_OUT_OF_SCOPE"});
  return requestEffect({pluginId:manifest.pluginId,pluginVersion:manifest.version,operationId,effectClass:operation.effectClass,
   capabilityId:request.capabilityId,action:request.action,resource:cloneRecord(request.resource),budget:cloneRecord(request.budget),
   payload:cloneRecord(request.payload),idempotencyKey:request.idempotencyKey,signal,deadlineAt});
 };
 const context={signal,deadlineAt,resourceBudget:Object.freeze({...resourceBudget}),
  emitDiagnostic:diagnostic=>{
   if(!record(diagnostic)||!nonEmpty(diagnostic.code)||!nonEmpty(diagnostic.message)||diagnostic.code.length>128||diagnostic.message.length>2000)
    throw new TypeError("Diagnostic must contain bounded code and message strings.");
   emitDiagnostic({pluginId:manifest.pluginId,operationId,code:diagnostic.code,message:diagnostic.message});
  },
  reportProgress:progress=>{
   if(!record(progress)||typeof progress.fraction!=="number"||!Number.isFinite(progress.fraction)||progress.fraction<0||progress.fraction>1||
    typeof progress.message!=="string"||progress.message.length>500)throw new TypeError("Progress must have fraction 0..1 and a message up to 500 characters.");
   reportProgress({pluginId:manifest.pluginId,operationId,fraction:progress.fraction,message:progress.message});
  }};
 if(requestEffectMethod)context.requestEffect=requestEffectMethod;
 return Object.freeze(context);
}
function cloneRecord(value){return structuredClone(value)}
function validJsonPayload(value,seen=new Set()){
 if(value===null||typeof value==="string"||typeof value==="boolean")return true;
 if(typeof value==="number")return Number.isFinite(value);
 if(typeof value!=="object"||seen.has(value))return false;
 seen.add(value);const valid=Array.isArray(value)?value.every(item=>validJsonPayload(item,seen)):record(value)&&Object.values(value).every(item=>validJsonPayload(item,seen));seen.delete(value);return valid;
}
export function getPluginManifestDigest(manifest){
 if(!record(manifest))return null;
 const unsigned={...manifest};delete unsigned.signature;
 const value=digest(unsigned);
 return value? "sha256:"+value:null;
}
export async function evaluatePluginAdmission(manifest,{supportedApiVersion="0.1",verifySignature,resolvePublisher,resolveRuntime,isRevoked=async()=>false}={}){
 const checked=validatePluginManifest(manifest);
 if(!checked.valid)return {admitted:false,code:"PLUGIN_MANIFEST_REJECTED",issues:checked.issues};
 if(manifest.runtime==="in-process-test-only")return {admitted:false,code:"PLUGIN_RUNTIME_NOT_ISOLATED"};
 if(manifest.apiVersion!==supportedApiVersion)return {admitted:false,code:"PLUGIN_API_VERSION_MISMATCH"};
 if(typeof verifySignature!=="function"||typeof resolvePublisher!=="function")return {admitted:false,code:"PLUGIN_TRUST_SERVICES_UNAVAILABLE"};
 const digestValue=getPluginManifestDigest(manifest);
 if(manifest.signature.manifestDigest!==digestValue)return {admitted:false,code:"PLUGIN_MANIFEST_DIGEST_MISMATCH"};
 let publisher;
 try{publisher=await resolvePublisher({publisherId:manifest.publisherId,keyId:manifest.signature.keyId})}catch{return {admitted:false,code:"PLUGIN_PUBLISHER_LOOKUP_FAILED"}}
 if(!record(publisher)||publisher.trusted!==true||publisher.publisherId!==manifest.publisherId||publisher.keyId!==manifest.signature.keyId||publisher.revoked===true)
  return {admitted:false,code:"PLUGIN_PUBLISHER_UNTRUSTED"};
 let validSignature=false;
 try{validSignature=await verifySignature({algorithm:manifest.signature.algorithm,keyId:manifest.signature.keyId,signature:manifest.signature.value,digest:digestValue,publisherId:manifest.publisherId})===true}catch{}
 if(!validSignature)return {admitted:false,code:"PLUGIN_SIGNATURE_VERIFICATION_FAILED"};
 let revoked=false;
 try{revoked=await isRevoked({pluginId:manifest.pluginId,version:manifest.version,artifactDigest:manifest.artifact.sha256})===true}catch{return {admitted:false,code:"PLUGIN_REVOCATION_LOOKUP_FAILED"}}
 if(revoked)return {admitted:false,code:"PLUGIN_REVOKED"};
 if(typeof resolveRuntime!=="function")return {admitted:false,code:"PLUGIN_RUNTIME_UNAVAILABLE"};
 let runtime;
 try{runtime=await resolveRuntime({runtime:manifest.runtime,pluginId:manifest.pluginId,artifactDigest:manifest.artifact.sha256})}
 catch{return {admitted:false,code:"PLUGIN_RUNTIME_LOOKUP_FAILED"}}
 if(!record(runtime)||runtime.available!==true||runtime.isolationEnforced!==true||runtime.profile!==manifest.runtime)
  return {admitted:false,code:"PLUGIN_RUNTIME_ISOLATION_UNAVAILABLE"};
 if(manifest.runtime==="wasm32-wasi"&&(!Number.isInteger(runtime.fuelLimit)||runtime.fuelLimit<1||
  !Number.isInteger(runtime.memoryLimitBytes)||runtime.memoryLimitBytes<65536||
  !Array.isArray(runtime.allowedImports)||runtime.allowedImports.some(item=>typeof item!=="string"||!/^neuro-weave\\.host\\.v0\\.[a-z][a-z0-9.-]*$/.test(item))))
  return {admitted:false,code:"PLUGIN_WASM_POLICY_INVALID"};
 if(manifest.runtime==="isolated-process"&&(runtime.processBoundary!==true||runtime.identityIsolation!==true||
  runtime.filesystemPolicy!=="deny-by-default"||runtime.networkPolicy!=="deny-by-default"||runtime.resourceLimitsEnforced!==true||runtime.terminationEnforced!==true))
  return {admitted:false,code:"PLUGIN_PROCESS_POLICY_INVALID"};
 return {admitted:true,code:"PLUGIN_ADMITTED",pluginId:manifest.pluginId,version:manifest.version,apiVersion:manifest.apiVersion,
  artifactDigest:manifest.artifact.sha256,operations:manifest.operations.map(op=>op.operationId),authority:"none",runtimeProfile:manifest.runtime};
}
