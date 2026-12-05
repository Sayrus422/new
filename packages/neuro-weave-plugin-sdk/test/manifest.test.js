import { readFile } from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import {validatePluginManifest,getPluginManifestDigest,evaluatePluginAdmission,createPluginOperationContext} from "../src/manifest.js";
const base=()=>({
 schema:"neuro-weave/plugin-manifest@0.1",pluginId:"dev.vornexis.example",version:"1.0.0",apiVersion:"0.1",publisherId:"publisher-vornexis",
 runtime:"wasm32-wasi",artifact:{sha256:"sha256:"+"a".repeat(64),mediaType:"application/wasm",entrypoint:"plugin.wasm"},
 operations:[{operationId:"analyze",description:"Analyze an input document",effectClass:"none",
  inputSchema:{type:"object",properties:{text:{type:"string",minLength:1}},required:["text"],additionalProperties:false},
  outputSchema:{type:"object",properties:{summary:{type:"string"}},required:["summary"],additionalProperties:false},
  capabilityRequirements:[],idempotency:{mode:"none"},timeoutMs:1000,resources:{memoryBytes:1048576,cpuUnits:1}}],
 signature:{algorithm:"ed25519",keyId:"key-1",manifestDigest:"sha256:"+"0".repeat(64),value:"signature-placeholder"}
});
function signedManifest(){const manifest=base();manifest.signature.manifestDigest=getPluginManifestDigest(manifest);return manifest}
test("validates a closed plugin manifest and deterministic operation contracts",()=>{
 const manifest=signedManifest(),checked=validatePluginManifest(manifest);
 assert.equal(checked.valid,true);assert.match(getPluginManifestDigest(manifest),/^sha256:[a-f0-9]{64}$/);
});
test("rejects unknown fields, unsafe entrypoints and in-process runtime",()=>{
 const unknown=signedManifest();unknown.unreviewedPermission=true;
 assert.ok(validatePluginManifest(unknown).issues.some(x=>x.code==="PLUGIN_FIELD_UNKNOWN"));
 const traversal=signedManifest();traversal.artifact.entrypoint="../escape.wasm";
 assert.ok(validatePluginManifest(traversal).issues.some(x=>x.code==="PLUGIN_ARTIFACT_INVALID"));
 const runtime=signedManifest();runtime.runtime="in-process-test-only";
 assert.ok(validatePluginManifest(runtime).issues.some(x=>x.code==="PLUGIN_RUNTIME_NOT_PRODUCTION"));
});
test("rejects wildcard and unbounded capability requirements",()=>{
 const manifest=signedManifest();manifest.operations[0].effectClass="write-local";
 manifest.operations[0].capabilityRequirements=[{capabilityId:"file-write",action:"file.*",resource:{resourceType:"file",resourceId:"*"},budget:{maxUses:1,maxBytes:100,maxDurationMs:1000,maxConcurrent:1,maxCost:null}}];
 assert.ok(validatePluginManifest(manifest).issues.some(x=>x.code==="PLUGIN_CAPABILITY_REQUEST_INVALID"));
});
test("requires explicit capability requests for external effects and no requests for none",()=>{
 const missing=signedManifest();missing.operations[0].effectClass="write-local";
 assert.ok(validatePluginManifest(missing).issues.some(x=>x.code==="PLUGIN_CAPABILITY_REQUIRED"));
 const extra=signedManifest();extra.operations[0].capabilityRequirements=[{capabilityId:"read",action:"read",resource:{resourceType:"file",resourceId:"/project/input.txt"},budget:{maxUses:1,maxBytes:100,maxDurationMs:1000,maxConcurrent:1,maxCost:null}}];
 assert.ok(validatePluginManifest(extra).issues.some(x=>x.code==="PLUGIN_UNEXPECTED_CAPABILITY"));
});
test("parses the published JSON Schema and requires explicit finite financial cost",async()=>{
 const schema=JSON.parse(await readFile(new URL("../schema/plugin-manifest.schema.json",import.meta.url),"utf8"));
 assert.equal(schema.$id,"https://vornexis.dev/neuro-weave/schemas/plugin-manifest-0.1.json");
 const manifest=signedManifest();manifest.operations[0].effectClass="financial";
 manifest.operations[0].capabilityRequirements=[{capabilityId:"payments",action:"transfer",resource:{resourceType:"account",resourceId:"acct:merchant"},budget:{maxUses:1,maxBytes:0,maxDurationMs:1000,maxConcurrent:1,maxCost:null}}];
 assert.ok(validatePluginManifest(manifest).issues.some(x=>x.code==="PLUGIN_FINANCIAL_BUDGET_REQUIRED"));
});
test("admission fails closed without trust services, trusted publisher or valid signature",async()=>{
 const manifest=signedManifest();
 assert.equal((await evaluatePluginAdmission(manifest)).code,"PLUGIN_TRUST_SERVICES_UNAVAILABLE");
 const trust=async()=>({trusted:true,publisherId:manifest.publisherId,keyId:"key-1",revoked:false});
 const bad=await evaluatePluginAdmission(manifest,{resolvePublisher:trust,verifySignature:async()=>false});
 assert.equal(bad.code,"PLUGIN_SIGNATURE_VERIFICATION_FAILED");
 const untrusted=await evaluatePluginAdmission(manifest,{resolvePublisher:async()=>({trusted:false,publisherId:manifest.publisherId,keyId:"key-1"}),verifySignature:async()=>true});
 assert.equal(untrusted.code,"PLUGIN_PUBLISHER_UNTRUSTED");
});
test("admission requires digest integrity, trusted publisher, signature and non-revoked artifact",async()=>{
 const manifest=signedManifest(),trust=async()=>({trusted:true,publisherId:manifest.publisherId,keyId:"key-1",revoked:false});
 const runtime=async()=>({available:true,isolationEnforced:true,profile:"wasm32-wasi",fuelLimit:100000,memoryLimitBytes:1048576,allowedImports:["neuro-weave.host.v0.request-effect"]});
 assert.equal((await evaluatePluginAdmission(manifest,{resolvePublisher:trust,verifySignature:async()=>true})).code,"PLUGIN_RUNTIME_UNAVAILABLE");
 const accepted=await evaluatePluginAdmission(manifest,{resolvePublisher:trust,verifySignature:async()=>true,resolveRuntime:runtime});
 assert.equal(accepted.admitted,true);assert.equal(accepted.authority,"none");
 const unsafe=await evaluatePluginAdmission(manifest,{resolvePublisher:trust,verifySignature:async()=>true,resolveRuntime:async()=>({available:true,isolationEnforced:true,profile:"wasm32-wasi",fuelLimit:100000,memoryLimitBytes:1048576,allowedImports:["wasi_snapshot_preview1.fd_read"]})});
 assert.equal(unsafe.code,"PLUGIN_WASM_POLICY_INVALID");
 const changed=signedManifest();changed.operations[0].description="tampered";
 assert.equal((await evaluatePluginAdmission(changed,{resolvePublisher:trust,verifySignature:async()=>true})).code,"PLUGIN_MANIFEST_DIGEST_MISMATCH");
 const revoked=await evaluatePluginAdmission(manifest,{resolvePublisher:trust,verifySignature:async()=>true,isRevoked:async()=>true});
 assert.equal(revoked.code,"PLUGIN_REVOKED");
});
test("host context exposes no ambient I/O and mediates exact declared effects",async()=>{
 const manifest=signedManifest(),controller=new AbortController(),calls=[];
 const context=createPluginOperationContext(manifest,"analyze",{signal:controller.signal,deadlineAt:new Date(Date.now()+60000).toISOString(),
  resourceBudget:{memoryBytes:1024,cpuUnits:1},requestEffect:async request=>{calls.push(request);return {receipt:"host-result"}},
  emitDiagnostic:item=>calls.push(item),reportProgress:item=>calls.push(item)});
 assert.equal(Object.isFrozen(context),true);assert.equal("filesystem" in context,false);assert.equal("fetch" in context,false);assert.equal("process" in context,false);
 assert.equal("requestEffect" in context,false);
 assert.throws(()=>context.reportProgress({fraction:2,message:"bad"}),TypeError);
 const external=signedManifest();
 external.operations[0].effectClass="write-local";
 external.operations[0].capabilityRequirements=[{capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},budget:{maxUses:2,maxBytes:100,maxDurationMs:5000,maxConcurrent:1,maxCost:null}}];
 external.signature.manifestDigest=getPluginManifestDigest(external);
 const effects=[];
 const host=createPluginOperationContext(external,"analyze",{signal:controller.signal,deadlineAt:new Date(Date.now()+60000).toISOString(),
  resourceBudget:{memoryBytes:1024,cpuUnits:1},requestEffect:async request=>{effects.push(request);return {written:true}},
  emitDiagnostic:()=>{},reportProgress:()=>{}});
 const result=await host.requestEffect({capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},
  budget:{maxUses:1,maxBytes:50,maxDurationMs:1000,maxConcurrent:1,maxCost:null},payload:{text:"hello"},idempotencyKey:"idem-1"});
 assert.deepEqual(result,{written:true});assert.equal(effects.length,1);assert.equal(effects[0].pluginId,external.pluginId);
 await assert.rejects(()=>host.requestEffect({capabilityId:"file-write",action:"delete",resource:{resourceType:"file",resourceId:"/project/out.txt"},
  budget:{maxUses:1,maxBytes:50,maxDurationMs:1000,maxConcurrent:1,maxCost:null},payload:{},idempotencyKey:"idem-2"}),error=>error.code==="PLUGIN_EFFECT_OUT_OF_SCOPE");
 controller.abort();
 await assert.rejects(()=>host.requestEffect({capabilityId:"file-write",action:"write",resource:{resourceType:"file",resourceId:"/project/out.txt"},
  budget:{maxUses:1,maxBytes:50,maxDurationMs:1000,maxConcurrent:1,maxCost:null},payload:{},idempotencyKey:"idem-3"}),error=>error.code==="PLUGIN_OPERATION_CANCELLED");
});
test("rejects plugin host contexts that exceed declared resource budgets",()=>{
 const manifest=signedManifest(),controller=new AbortController();
 assert.throws(()=>createPluginOperationContext(manifest,"analyze",{signal:controller.signal,deadlineAt:new Date(Date.now()+60000).toISOString(),
  resourceBudget:{memoryBytes:999999999,cpuUnits:1},emitDiagnostic:()=>{},reportProgress:()=>{}}),/resource budget/);
});
test("rejects API version mismatch and signature digest mismatch",async()=>{
 const manifest=signedManifest(),trust=async()=>({trusted:true,publisherId:manifest.publisherId,keyId:"key-1"});
 assert.equal((await evaluatePluginAdmission(manifest,{supportedApiVersion:"0.2",resolvePublisher:trust,verifySignature:async()=>true})).code,"PLUGIN_API_VERSION_MISMATCH");
 manifest.signature.manifestDigest="sha256:"+"b".repeat(64);
 assert.ok(validatePluginManifest(manifest).valid);
 assert.equal((await evaluatePluginAdmission(manifest,{resolvePublisher:trust,verifySignature:async()=>true})).code,"PLUGIN_MANIFEST_DIGEST_MISMATCH");
});
