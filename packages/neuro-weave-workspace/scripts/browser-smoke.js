import assert from "node:assert/strict";
import { spawn,spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp,mkdir,readFile,writeFile,readdir,rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createModel,createNode,createRelation,createModelHistory } from "../../neuro-weave-core/src/index.js";
import { createWorkspaceSession } from "../src/workspace.js";
import { createProjectEnvelope } from "../src/project-store.js";
import { createPatchProposal } from "../src/patch-proposals.js";

const packageRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function pressEnter(cdp){
 await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",unmodifiedText:"\r",windowsVirtualKeyCode:13});
 await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
}
async function freePort(){
 const server=createServer();await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
function findChrome(){
 if(process.env.CHROME_BIN)return process.env.CHROME_BIN;
 for(const candidate of ["google-chrome","google-chrome-stable","chromium","chromium-browser"]){
  const found=spawnSync("which",[candidate],{encoding:"utf8"});if(found.status===0)return found.stdout.trim();
 }
 throw new Error("Chrome/Chromium executable not found. Set CHROME_BIN.");
}
class DevTools{
 constructor(url){this.url=url;this.socket=null;this.sequence=0;this.pending=new Map();this.errors=[];this.badResponses=[];this.fileChooserEvents=[]}
 async connect(){
  this.socket=new WebSocket(this.url);
  await new Promise((resolve,reject)=>{this.socket.addEventListener("open",resolve,{once:true});this.socket.addEventListener("error",reject,{once:true})});
  this.socket.addEventListener("message",event=>{
   const message=JSON.parse(event.data);
   if(message.method==="Page.fileChooserOpened")this.fileChooserEvents.push(message.params);
   if(message.id){const pending=this.pending.get(message.id);if(pending){this.pending.delete(message.id);message.error?pending.reject(new Error(message.error.message)):pending.resolve(message.result)}}
   if(message.method==="Runtime.exceptionThrown")this.errors.push(message.params.exceptionDetails?.exception?.description||message.params.exceptionDetails?.text||"Runtime exception");
   if(message.method==="Runtime.consoleAPICalled"&&message.params.type==="error")this.errors.push({text:message.params.args?.map(x=>x.value??x.description).join(" ")||"console.error",url:message.params.stackTrace?.callFrames?.[0]?.url,lineNumber:message.params.stackTrace?.callFrames?.[0]?.lineNumber,source:"console"});
   if(message.method==="Log.entryAdded"&&message.params.entry?.level==="error"){const entry=message.params.entry;this.errors.push({text:entry.text,url:entry.url,lineNumber:entry.lineNumber,source:entry.source})}
   if(message.method==="Network.loadingFailed")this.badResponses.push(message.params.errorText);
   if(message.method==="Network.responseReceived"&&message.params.response.status>=400&&!message.params.response.url.includes("favicon"))this.badResponses.push(message.params.response.status+" "+message.params.response.url);
  });
 }
 send(method,params={}){
  const id=++this.sequence;return new Promise((resolve,reject)=>{this.pending.set(id,{resolve,reject});this.socket.send(JSON.stringify({id,method,params}))});
 }
 async evaluate(expression){
  const result=await this.send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true,userGesture:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  return result.result?.value;
 }
 async waitFor(expression,timeout=10000){
  const until=Date.now()+timeout;let last;
  while(Date.now()<until){try{last=await this.evaluate(expression);if(last)return last}catch(error){last=error.message}await sleep(100)}
  throw new Error("Timed out waiting for browser condition: "+expression+"; last="+last);
 }
 async setFile(selector,file){
  const doc=await this.send("DOM.getDocument",{depth:-1});
  const found=await this.send("DOM.querySelector",{nodeId:doc.root.nodeId,selector});
  if(!found.nodeId)throw new Error("File input not found: "+selector);
  await this.send("DOM.setFileInputFiles",{nodeId:found.nodeId,files:[file]});
 }
 close(){try{this.socket?.close()}catch{}}
}
async function createBenchmarkProject(file,{nodeCount=1000,relationCount=0}={}){
 const nodes=Array.from({length:nodeCount},(_,index)=>createNode({id:"bench-"+String(index).padStart(4,"0"),type:"entity",label:"Benchmark entity "+index,properties:{index},provenance:"browser-benchmark"}));
 const relations=Array.from({length:relationCount},(_,index)=>createRelation({
  id:"bench-rel-"+String(index).padStart(5,"0"),
  source:nodes[index%nodeCount].id,
  target:nodes[(index*17+1)%nodeCount].id,
  type:index%2===0?"causes":"requires",
  scope:"model",temporalPolicy:"once",provenance:"browser-benchmark"
 }));
 const model=createModel({id:"neuro-weave-browser-benchmark-"+nodeCount+"-"+relationCount,name:"Browser graph benchmark · "+nodeCount+" nodes · "+relationCount+" relations",nodes,relations});
 const history=createModelHistory({modelId:model.id,initialVersion:model.version});
 const workspace=createWorkspaceSession(model,{activeLens:"world"});
 const envelope=await createProjectEnvelope({model,history,workspace});
 await writeFile(file,JSON.stringify(envelope,null,2));
}
async function main(){
 const chrome=findChrome(),serverPort=await freePort();let debugPort=await freePort();while(debugPort===serverPort)debugPort=await freePort();
 const temp=await mkdtemp(path.join(os.tmpdir(),"neuro-weave-browser-"));
 const downloadDir=path.join(temp,"downloads"),profileDir=path.join(temp,"chrome-profile");
 await mkdir(downloadDir);await mkdir(profileDir);
 let server, browser, cdp;
 try{
  server=spawn(process.execPath,["server.js"],{cwd:packageRoot,env:{...process.env,PORT:String(serverPort)},stdio:"ignore"});
  await new Promise((resolve,reject)=>{
   const deadline=Date.now()+10000;
   const poll=async()=>{try{const response=await fetch("http://127.0.0.1:"+serverPort);if(response.ok){resolve();return}}catch{}
    if(Date.now()>deadline){reject(new Error("Workspace server did not start"));return}setTimeout(poll,100)};
   poll();
  });
  browser=spawn(chrome,["--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--no-first-run","--no-default-browser-check","--remote-debugging-port="+debugPort,"--user-data-dir="+profileDir,"http://127.0.0.1:"+serverPort],{stdio:"ignore"});
  let targets;
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){
   try{const response=await fetch("http://127.0.0.1:"+debugPort+"/json");targets=await response.json();if(targets.some(x=>x.type==="page"&&x.webSocketDebuggerUrl))break}catch{}
   await sleep(150);
  }
  const page=targets?.find(x=>x.type==="page"&&x.webSocketDebuggerUrl);
  if(!page)throw new Error("Chrome DevTools page target did not become available");
  cdp=new DevTools(page.webSocketDebuggerUrl);await cdp.connect();
  await cdp.send("Runtime.enable");await cdp.send("Page.enable");await cdp.send("Network.enable");await cdp.send("DOM.enable");await cdp.send("Log.enable");
  await cdp.send("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:downloadDir});
  try{await cdp.waitFor('document.querySelector("#model-version")?.textContent==="MODEL 01"&&document.querySelectorAll("#element-list button").length>0',8000)}catch(error){const state=await cdp.evaluate('(()=>({url:location.href,ready:document.readyState,body:document.body.innerText.slice(0,500),resources:performance.getEntriesByType("resource").map(x=>x.name).filter(x=>x.includes("app.js")||x.includes("neuro-weave-core"))}))()');throw new Error(error.message+"; state="+JSON.stringify(state)+"; runtime="+JSON.stringify(cdp.errors)+"; network="+JSON.stringify(cdp.badResponses))}
  assert.equal(await cdp.evaluate('document.querySelector("#history-count").textContent'),"0 events");

  // Create a node and verify the semantic editor commits a new canonical version.
  await cdp.evaluate('document.querySelector("#add-node").click()');
  const editorState=await cdp.evaluate(`(()=>({hidden:document.querySelector("#editor-panel").hidden,html:document.querySelector("#editor-form").innerHTML,fields:[...document.querySelector("#editor-form").querySelectorAll("input,select,textarea")].map(x=>x.name)}))()`);
  if(!editorState.fields.includes("id"))throw new Error("Node editor did not render fields: "+JSON.stringify(editorState)+"; runtime="+JSON.stringify(cdp.errors));
  await cdp.evaluate(`(()=>{const f=document.querySelector("#editor-form");f.querySelector('[name="id"]').value="browser-smoke-state";f.querySelector('[name="type"]').value="state";f.querySelector('[name="label"]').value="Browser smoke state";f.querySelector('[name="provenance"]').value="browser-test";f.querySelector('[name="properties"]').value='{"stage":"create"}';f.requestSubmit();return true})()`);
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 02"');
  await cdp.evaluate('document.querySelector(".lens[data-lens=world]").click()');
  await cdp.waitFor('document.querySelector("#element-list").textContent.includes("Browser smoke state")');

  // Lens Relay must preserve the selected canonical ID outside the active lens.
  await cdp.evaluate('(()=>{const b=[...document.querySelectorAll("#element-list button")].find(x=>x.textContent.includes("Browser smoke state"));b.click();document.querySelector(".lens[data-lens=intent]").click();return document.querySelector("#selected-id").textContent})()');
  assert.equal(await cdp.evaluate('document.querySelector("#selected-id").textContent'),"browser-smoke-state");
  await cdp.evaluate('document.querySelector(".lens[data-lens=world]").click();document.querySelector("#edit-selected").click()');
  await cdp.evaluate(`(()=>{const f=document.querySelector("#editor-form");f.querySelector('[name="label"]').value="Browser smoke state edited";f.requestSubmit();return true})()`);
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 03"');
  await cdp.evaluate('document.querySelector("#undo-command").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 04"');
  assert.equal(await cdp.evaluate('document.querySelector("#element-list").textContent.includes("Browser smoke state edited")'),false);
  await cdp.evaluate('document.querySelector("#redo-command").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 05"');
  assert.equal(await cdp.evaluate('document.querySelector("#element-list").textContent.includes("Browser smoke state edited")'),true);
  await cdp.evaluate('window.confirm=()=>true;document.querySelector("#delete-selected").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 06"');
  assert.equal(await cdp.evaluate('document.querySelector("#element-list").textContent.includes("Browser smoke state edited")'),false);

  // A malformed JSON properties payload is rejected without advancing the model.
  await cdp.evaluate('document.querySelector("#add-node").click()');
  await cdp.evaluate(`(()=>{const f=document.querySelector("#editor-form");f.querySelector('[name="id"]').value="browser-invalid-node";f.querySelector('[name="type"]').value="entity";f.querySelector('[name="label"]').value="Invalid JSON";f.querySelector('[name="properties"]').value="{";f.requestSubmit();return true})()`);
  await cdp.waitFor('document.querySelector("#edit-status").textContent.startsWith("Rejected")');
  assert.equal(await cdp.evaluate('document.querySelector("#model-version").textContent'),"MODEL 06");
  await cdp.evaluate('document.querySelector("#editor-panel .quiet").click()');

  // Create, edit, undo/redo and delete a valid causal relation.
  await cdp.evaluate('document.querySelector("#add-relation").click()');
  await cdp.evaluate(`(()=>{const f=document.querySelector("#editor-form");f.querySelector('[name="id"]').value="browser-smoke-relation";f.querySelector('[name="source"]').value="pending";f.querySelector('[name="target"]').value="reserve-stock";f.querySelector('[name="type"]').value="causes";f.querySelector('[name="scope"]').value="model";f.querySelector('[name="temporalPolicy"]').value="once";f.querySelector('[name="provenance"]').value="browser-test";f.querySelector('[name="guard"]').value="null";f.querySelector('[name="effect"]').value="null";f.requestSubmit();return true})()`);
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 07"');
  await cdp.evaluate('document.querySelector(".lens[data-lens=causality]").click()');
  await cdp.waitFor('document.querySelector("#element-list").textContent.includes("browser-smoke-relation")');
  await cdp.evaluate(`(()=>{const b=[...document.querySelectorAll("#element-list button")].find(x=>x.textContent.includes("browser-smoke-relation"));b.click();document.querySelector("#edit-selected").click();const f=document.querySelector("#editor-form");f.querySelector('[name="scope"]').value="browser-smoke";f.requestSubmit();return true})()`);
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 08"');
  await cdp.evaluate('document.querySelector("#undo-command").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 09"');
  await cdp.evaluate('document.querySelector("#redo-command").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 10"');
  await cdp.evaluate('window.confirm=()=>true;document.querySelector("#delete-selected").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 11"');
  assert.equal(await cdp.evaluate('document.querySelector("#element-list").textContent.includes("browser-smoke-relation")'),false);

  // Save, export, reject a tampered import, then import the original envelope.
  await cdp.evaluate('document.querySelector("#save-project").click()');
  await cdp.waitFor('document.querySelector("#edit-status").textContent.startsWith("Saved locally")');
  assert.ok(await cdp.evaluate('localStorage.getItem("neuro-weave/last-project")'));
  await cdp.evaluate('document.querySelector("#export-project").click()');
  await cdp.waitFor('document.querySelector("#edit-status").textContent.startsWith("Exported verified project")');
  const expectedExport=path.join(downloadDir,"neuro-weave-demo.nwx.json");
  const downloadDeadline=Date.now()+10000;
  while(Date.now()<downloadDeadline){try{await readFile(expectedExport);break}catch{await sleep(100)}}
  const exported=JSON.parse(await readFile(expectedExport,"utf8"));
  exported.model.name="Tampered browser import";
  const tamperedFile=path.join(temp,"tampered-project.json");
  await writeFile(tamperedFile,JSON.stringify(exported));
  // Keyboard activation must invoke Chromium's native file chooser before automation selects the test file.
  await cdp.send("Page.setInterceptFileChooserDialog",{enabled:true});
  await cdp.evaluate('document.querySelector("#import-project").focus()');
  assert.equal(await cdp.evaluate('document.activeElement.id'),"import-project","Import input must receive keyboard focus");
  await pressEnter(cdp);
  const chooserDeadline=Date.now()+5000;
  while(!cdp.fileChooserEvents.length&&Date.now()<chooserDeadline)await sleep(50);
  assert.ok(cdp.fileChooserEvents.length>0,"Enter on the focused Import input must open the native file chooser");
  await cdp.setFile("#import-project",tamperedFile);
  await cdp.send("Page.setInterceptFileChooserDialog",{enabled:false});
  await cdp.waitFor('document.querySelector("#edit-status").textContent.includes("PROJECT_INTEGRITY_MISMATCH")');
  assert.equal(await cdp.evaluate('document.querySelector("#model-version").textContent'),"MODEL 11");
  await cdp.setFile("#import-project",expectedExport);
  await cdp.waitFor('document.querySelector("#edit-status").textContent.startsWith("Imported and verified")');
  await cdp.send("Page.reload",{ignoreCache:true});
  await cdp.waitFor('document.querySelector("#edit-status").textContent.startsWith("Restored saved project")');
  // Import and preview an attributed AI patch; it must not mutate the active model.
  const proposal=createPatchProposal({
   id:"browser-smoke-proposal",modelId:exported.model.id,baseModelVersion:exported.model.version,
   createdAt:"2026-12-05T12:00:00.000Z",
   author:{id:"browser-smoke-agent",kind:"agent"},
   generation:{provider:"test",model:"fixture-model",requestId:"browser-smoke-request"},
   rationale:"Propose one additional modeled state without applying it.",
   assumptions:["The proposal is illustrative and has no external effects."],
   operations:[{kind:"node",operation:"create",targetId:"proposal-preview-node",value:createNode({id:"proposal-preview-node",type:"state",label:"Proposed preview state",provenance:"ai-proposal"})}],
   affectedElementIds:[exported.model.nodes[0].id,"proposal-preview-node"],
   affectedConstraintIds:[],
   validationPlan:[{id:"canonical-model",description:"Validate the candidate model.",required:true}],
   status:"draft"
  });
  const proposalFile=path.join(temp,"patch-proposal.json");
  await writeFile(proposalFile,JSON.stringify(proposal));
  await cdp.setFile("#import-proposal",proposalFile);
  await cdp.waitFor('document.querySelector("#edit-status").textContent.startsWith("Patch preview ready")');
  const proposalPreview=await cdp.evaluate('(()=>({visible:!document.querySelector("#proposal-preview").hidden,text:document.querySelector("#proposal-preview").innerText,version:document.querySelector("#model-version").textContent,containsProposedNode:document.querySelector("#element-list").textContent.includes("proposal-preview-node")}))()');
  assert.equal(proposalPreview.visible,true);
  assert.ok(proposalPreview.text.includes("Proposed preview state"));
  assert.ok(proposalPreview.text.includes("no model changes applied"));
  assert.equal(proposalPreview.version,"MODEL 11");
  assert.equal(proposalPreview.containsProposedNode,false,"preview must not add proposed elements to the active model");
  await cdp.evaluate('document.querySelector("#accept-proposal").click()');
  await cdp.waitFor('document.querySelector("#proposal-preview").textContent.includes("accepted")');
  assert.equal(await cdp.evaluate('document.querySelector("#model-version").textContent'),"MODEL 11","human acceptance alone must not apply the proposal");
  await cdp.evaluate('document.querySelector("#apply-proposal").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 12"');
  await cdp.evaluate('document.querySelector(".lens[data-lens=world]").click()');
  await cdp.waitFor('document.querySelector("#element-list").textContent.includes("proposal-preview-node")');
  assert.ok(await cdp.evaluate('document.querySelector("#proposal-preview").textContent.includes("Applied to active workspace")'));
  const staleProposal=createPatchProposal({
   id:"browser-stale-proposal",modelId:exported.model.id,baseModelVersion:exported.model.version,
   createdAt:"2026-12-05T12:00:00.000Z",
   author:{id:"browser-smoke-agent",kind:"agent"},
   generation:{provider:"test",model:"fixture-model",requestId:"browser-stale-request"},
   rationale:"Add another state after a non-overlapping intervening change.",
   assumptions:["The existing order entity remains unchanged."],
   operations:[{kind:"node",operation:"create",targetId:"rebased-preview-node",value:createNode({id:"rebased-preview-node",type:"state",label:"Rebased preview state",provenance:"ai-proposal"})}],
   affectedElementIds:["order","rebased-preview-node"],affectedConstraintIds:[],
   validationPlan:[{id:"canonical-model",description:"Validate the rebased candidate model.",required:true}],
   status:"draft"
  });
  const staleProposalFile=path.join(temp,"stale-patch-proposal.json");
  await writeFile(staleProposalFile,JSON.stringify(staleProposal));
  await cdp.setFile("#import-proposal",staleProposalFile);
  await cdp.waitFor('document.querySelector("#proposal-preview").textContent.includes("rebase-safe")');
  assert.equal(await cdp.evaluate('document.querySelector("#model-version").textContent'),"MODEL 12");
  await cdp.evaluate('document.querySelector("#rebase-proposal").click()');
  await cdp.waitFor('document.querySelector("#proposal-preview").textContent.includes("browser-stale-proposal-r12")');
  assert.equal(await cdp.evaluate('document.querySelector("#model-version").textContent'),"MODEL 12","rebasing must not apply the proposal");
  await cdp.evaluate('document.querySelector("#accept-proposal").click()');
  await cdp.waitFor('document.querySelector("#proposal-preview").textContent.includes("accepted")');
  await cdp.evaluate('document.querySelector("#apply-proposal").click()');
  await cdp.waitFor('document.querySelector("#model-version").textContent==="MODEL 13"');
  await cdp.evaluate('document.querySelector(".lens[data-lens=world]").click()');
  await cdp.waitFor('document.querySelector("#element-list").textContent.includes("rebased-preview-node")');



  // Browser-scale import/list readiness across empty and relation-bearing graphs.
  const benchmarkCases=[
   {nodeCount:1000,relationCount:0},
   {nodeCount:250,relationCount:500},
   {nodeCount:1000,relationCount:2000}
  ];
  const benchmarkResults=[];
  for(const [index,benchmarkCase] of benchmarkCases.entries()){
   const benchmarkFile=path.join(temp,"benchmark-"+index+".json");
   await createBenchmarkProject(benchmarkFile,benchmarkCase);
   await cdp.evaluate("window.__nwBenchmarkStart=performance.now()");
   await cdp.setFile("#import-project",benchmarkFile);
   const expectedItems=benchmarkCase.nodeCount+benchmarkCase.relationCount;
   await cdp.waitFor('document.querySelector("#list-count").textContent==="'+expectedItems+' items"',30000);
   const elapsed=await cdp.evaluate("performance.now()-window.__nwBenchmarkStart");
   benchmarkResults.push({...benchmarkCase,listedItems:expectedItems,importToListReadyMs:Number(elapsed.toFixed(2))});
  }
  const renderMs=benchmarkResults[0].importToListReadyMs;

  // Responsive and keyboard smoke checks.
  await cdp.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const responsive=await cdp.evaluate("document.documentElement.scrollWidth<=window.innerWidth");
  assert.equal(responsive,true,"mobile viewport must not introduce horizontal page overflow");
  await cdp.evaluate('document.querySelector("#save-project").focus()');
  const tabTargets=[];
  for(let i=0;i<24;i++){
   await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
   await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
   tabTargets.push(await cdp.evaluate('(()=>{const e=document.activeElement;return e.id||e.dataset.lens||e.getAttribute("aria-label")||e.tagName})()'));
  }
  for(const target of ["export-project","import-project","add-node","add-relation","reset-view","search","zoom-out","zoom-in","semantic-field"])
   assert.ok(tabTargets.includes(target),"Tab navigation must reach "+target+"; visited="+JSON.stringify(tabTargets));

  // Complete a node creation using native keyboard input only, then Undo/Redo.
  const versionBeforeKeyboard=await cdp.evaluate('document.querySelector("#model-version").textContent');
  await cdp.evaluate('document.querySelector("#add-node").focus()');
  assert.equal(await cdp.evaluate('document.activeElement.id'),"add-node","Add Node must receive keyboard focus");
  await pressEnter(cdp);
  await cdp.waitFor('!document.querySelector("#editor-panel").hidden');
  assert.equal(await cdp.evaluate('document.activeElement.name'),"id","editor must focus its first field");
  for(let i=0;i<2;i++){
   await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
   await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
  }
  assert.equal(await cdp.evaluate('document.activeElement.name'),"label","keyboard focus must reach the node label field");
  await cdp.send("Input.insertText",{text:"Keyboard-created node"});
  for(let i=0;i<3;i++){
   await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
   await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
  }
  assert.equal(await cdp.evaluate('document.activeElement.classList.contains("editor-save")'),true,"Tab order must reach Validate & save");
  await pressEnter(cdp);
  await cdp.waitFor('document.querySelector("#element-list").textContent.includes("Keyboard-created node")');
  assert.equal(await cdp.evaluate('document.activeElement.id'),"add-node","saving must restore focus to the invoking control");
  assert.notEqual(await cdp.evaluate('document.querySelector("#model-version").textContent'),versionBeforeKeyboard);
  await cdp.evaluate('document.querySelector("#undo-command").focus()');
  await pressEnter(cdp);
  await cdp.waitFor('!document.querySelector("#element-list").textContent.includes("Keyboard-created node")');
  await cdp.evaluate('document.querySelector("#redo-command").focus()');
  await pressEnter(cdp);
  await cdp.waitFor('document.querySelector("#element-list").textContent.includes("Keyboard-created node")');
  assert.equal(await cdp.evaluate('document.activeElement.id'),"undo-command","focus must move to the available history action when Redo becomes disabled");

  await cdp.evaluate('document.querySelector("#semantic-field").focus()');
  await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"3",code:"Digit3",windowsVirtualKeyCode:51});
  await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"3",code:"Digit3",windowsVirtualKeyCode:51});
  const keyboardLens=await cdp.evaluate('document.querySelector(".lens.active").dataset.lens');
  assert.equal(keyboardLens,"causality");
  const statusLive=await cdp.evaluate('document.querySelector("#edit-status").getAttribute("aria-live")');
  assert.equal(statusLive,"polite");
  const unnamed=await cdp.evaluate('[...document.querySelectorAll("button")].filter(button=>!button.textContent.trim()&&!button.getAttribute("aria-label")).length');
  assert.equal(unnamed,0,"all visible buttons must have a text or aria label");
  const contrast=await cdp.evaluate(`(()=>{const parse=s=>s.match(/[\\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)});const lum=v=>.2126*v[0]+.7152*v[1]+.0722*v[2];const fg=lum(parse(getComputedStyle(document.querySelector(".bottom")).color)),bg=lum(parse(getComputedStyle(document.body).backgroundColor));return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)})()`);
  assert.ok(contrast>=4.5,"footer text contrast must meet WCAG AA for normal text");
  const accessibility=await cdp.evaluate(`(()=>{const parse=s=>{const m=s.match(/[\\d.]+/g);return m?m.slice(0,3).map(Number):null};const linear=v=>{v/=255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)};const luminance=c=>.2126*linear(c[0])+.7152*linear(c[1])+.0722*linear(c[2]);const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};const visible=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=="none"&&s.visibility!=="hidden"&&Number(s.opacity)>0&&r.width>0&&r.height>0};const bgFor=e=>{for(let n=e;n;n=n.parentElement){const c=parse(getComputedStyle(n).backgroundColor);if(c&&getComputedStyle(n).backgroundColor!=="rgba(0, 0, 0, 0)")return c}return parse(getComputedStyle(document.body).backgroundColor)||[0,0,0]};const textElements=[...document.querySelectorAll("body *")].filter(e=>visible(e)&&[...e.childNodes].some(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim()));const samples=textElements.map(e=>{const s=getComputedStyle(e),fg=parse(s.color),bg=bgFor(e);if(!fg||!bg)return null;const size=parseFloat(s.fontSize),large=size>=24||(size>=18.66&&Number(s.fontWeight)>=700);return {tag:e.tagName,id:e.id||"",text:(e.innerText||e.textContent||"").trim().slice(0,60),ratio:Number(ratio(fg,bg).toFixed(2)),required:large?3:4.5}}).filter(Boolean);const controls=[...document.querySelectorAll("button,input,select,textarea,[role=button],[role=option],canvas")].filter(visible);const unnamed=controls.filter(e=>!(e.getAttribute("aria-label")||e.getAttribute("title")||e.labels?.length||e.innerText?.trim()||e.textContent?.trim()||(e.id&&document.querySelector('label[for="'+CSS.escape(e.id)+'"]')))).map(e=>e.id||e.tagName);return {visibleTextSamples:samples.length,contrastFailures:samples.filter(x=>x.ratio<x.required),minimumContrast:Math.min(...samples.map(x=>x.ratio)),interactiveControls:controls.length,unnamedControls:unnamed}})()`);
  assert.deepEqual(accessibility.unnamedControls,[],"interactive controls must expose an accessible name: "+JSON.stringify(accessibility.unnamedControls));
  assert.deepEqual(cdp.badResponses,[],"browser network failures: "+JSON.stringify(cdp.badResponses)+"; console="+JSON.stringify(cdp.errors));
  assert.deepEqual(cdp.errors,[],"browser runtime/console errors");
  process.stdout.write(JSON.stringify({result:"success",workspaceModelVersion:"MODEL 11",projectImportExport:"passed",keyboardFileChooser:"opened by Enter; file selection automated",tamperRejection:"passed",localRestore:"passed",undoRedo:"passed",lensRelay:"passed",benchmarkNodes:1000,benchmarkImportRenderMs:renderMs,relationBenchmarks:benchmarkResults.slice(1),mobileNoHorizontalOverflow:responsive,keyboardLensSwitch:keyboardLens,liveStatus:statusLive,footerContrast:Number(contrast.toFixed(2)),accessibility:{visibleTextSamples:accessibility.visibleTextSamples,contrastFailures:accessibility.contrastFailures,minimumContrast:accessibility.minimumContrast,interactiveControls:accessibility.interactiveControls,unnamedControls:accessibility.unnamedControls},browserErrors:cdp.errors.length,networkFailures:cdp.badResponses.length},null,2)+"\n");
 }finally{
  cdp?.close();browser?.kill("SIGTERM");server?.kill("SIGTERM");
  await sleep(250);await rm(temp,{recursive:true,force:true});
 }
}
main().catch(error=>{process.stderr.write((error.stack||error.message)+"\n");process.exitCode=1});
