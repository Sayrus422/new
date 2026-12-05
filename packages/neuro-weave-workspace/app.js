import { sampleModel } from "./sample-model.js";
import { createModelHistory } from "../neuro-weave-core/src/history.js";
import { modelVocabulary } from "../neuro-weave-core/src/model.js";
import { explainWorkspaceElement } from "./src/explanation.js";
import { createCommandHistoryController } from "./src/command-history.js";
import { createProjectEnvelope,serializeProject,parseProject,saveProjectToStorage,loadProjectFromStorage } from "./src/project-store.js";
import { validatePatchProposal } from "./src/patch-proposals.js";
import { previewPatchProposal } from "./src/patch-preview.js";
import { reviewPatchProposal,applyAcceptedPatchProposal } from "./src/patch-application.js";
import { analyzePatchConflict,rebasePatchProposal } from "./src/patch-conflicts.js";
import {
  createWorkspaceSession, projectLens, resolveLensRelay, switchWorkspaceLens,
  selectWorkspaceElements, navigateWorkspaceSelection, zoomWorkspaceView,
  panWorkspaceView, updateWorkspaceLensView, buildWorkspaceSpatialIndex, queryWorkspaceSpatialIndex
} from "./src/workspace.js";

const lensMeta = {
  intent: ["01 / INTENT FIELD", "Desired outcomes", "Explore the goals and the elements they depend on."],
  world: ["02 / WORLD MODEL", "Entities and states", "Inspect what exists and the states the model declares."],
  causality: ["03 / CAUSAL WEAVE", "Causal structure", "Follow declared causes, permissions, transformations and dependencies."],
  constraints: ["04 / CONSTRAINT FIELD", "Rules and boundaries", "Inspect constraints, capabilities and the elements they govern."],
  evidence: ["05 / EVIDENCE FIELD", "Evidence and observations", "Trace observations to the canonical elements they reference."]
};
let model = structuredClone(sampleModel);
let history = createModelHistory({modelId:model.id,initialVersion:model.version});
let historyController = createCommandHistoryController(model,history);
let commandSequence = 0;
let latestProposalPreview = null;
let latestProposalApproved = false;
let editorReturnFocus = null;
let session = createWorkspaceSession(model);
let projection = projectLens(model, session.activeLens);
const canvas = document.querySelector("#semantic-field");
const ctx = canvas.getContext("2d");
const wrap = document.querySelector("#field-wrap");
const positions = new Map();
let dragging = null, pointerMoved = false, searchTerm = "", spatialIndex = null;
const relationIdsByNode = new Map();
const projectionRelationIds = new Set();
const palette = { intent:"#79d9c4",entity:"#8eb7ff",state:"#9eacff",transition:"#e2b875",constraint:"#e79aab",capability:"#c3a0f4",observation:"#83cbd8" };
const relationPalette = { causes:"#71cbb8",permits:"#a3c6ff",requires:"#b0a5ed",blocks:"#e28b9b",transforms:"#d3b46e",observes:"#75c4d2",compensates:"#b9a1d9","depends-on":"#7f91a8" };
let nodeById = new Map(model.nodes.map(node => [node.id,node]));
let relationById = new Map(model.relations.map(relation => [relation.id,relation]));
function currentView(){ return session.lensViews[session.activeLens]; }
function currentSelection(){ return session.selection[0] ?? null; }
function makePositions(){
  const nodes = model.nodes;
  const cols = Math.max(3,Math.ceil(Math.sqrt(nodes.length)));
  nodes.forEach((node,index)=>{
    const col=index%cols,row=Math.floor(index/cols);
    positions.set(node.id,{x:150+col*205+(row%2)*30,y:105+row*145});
  });
  spatialIndex = buildWorkspaceSpatialIndex(positions, 256);
  for (const relation of model.relations) {
    for (const id of [relation.source, relation.target]) {
      if (!relationIdsByNode.has(id)) relationIdsByNode.set(id, []);
      relationIdsByNode.get(id).push(relation.id);
    }
  }
}
function resize(){
  const rect=wrap.getBoundingClientRect(),ratio=window.devicePixelRatio||1;
  canvas.width=Math.max(1,Math.floor(rect.width*ratio));
  canvas.height=Math.max(1,Math.floor(rect.height*ratio));
  ctx.setTransform(ratio,0,0,ratio,0,0);
  render();
}
function pointFor(id){
  const p=positions.get(id);if(!p)return null;
  const v=currentView();return {x:p.x*v.zoom+v.panX,y:p.y*v.zoom+v.panY};
}
function draw(){
  const rect=wrap.getBoundingClientRect(),w=rect.width,h=rect.height;
  ctx.clearRect(0,0,w,h);
  ctx.save();
  ctx.strokeStyle="#263547";ctx.lineWidth=1;
  for(let x=0;x<w;x+=44){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke()}
  for(let y=0;y<h;y+=44){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke()}
  const view=currentView();
  const visibleIds=queryWorkspaceSpatialIndex(spatialIndex,{minX:(0-view.panX)/view.zoom,minY:(0-view.panY)/view.zoom,maxX:(w-view.panX)/view.zoom,maxY:(h-view.panY)/view.zoom});
  const visibleNodeIds=new Set(visibleIds);
  const projectionNodeIds=new Set(projection.nodes.map(node=>node.id));
  const projectionRelationIds=new Set(projection.relations.map(relation=>relation.id));
  const candidateRelationIds=new Set();
  for(const id of visibleIds)for(const relationId of relationIdsByNode.get(id)||[])if(projectionRelationIds.has(relationId))candidateRelationIds.add(relationId);
  for(const relation of projection.relations){
    if(!candidateRelationIds.has(relation.id))continue;
    const a=pointFor(relation.source),b=pointFor(relation.target);if(!a||!b)continue;
    if((a.x<-100&&b.x<-100)||(a.x>w+100&&b.x>w+100)||(a.y<-100&&b.y<-100)||(a.y>h+100&&b.y>h+100))continue;
    const selected=currentSelection()===relation.id;
    ctx.strokeStyle=relationPalette[relation.type]||"#7f91a8";ctx.globalAlpha=selected?1:.62;ctx.lineWidth=(selected?2.8:1.4)*currentView().zoom;
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
    const angle=Math.atan2(b.y-a.y,b.x-a.x),size=7*currentView().zoom;
    ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(b.x-size*Math.cos(angle-.45),b.y-size*Math.sin(angle-.45));ctx.lineTo(b.x-size*Math.cos(angle+.45),b.y-size*Math.sin(angle+.45));ctx.closePath();ctx.fill();
    const mx=(a.x+b.x)/2,my=(a.y+b.y)/2;ctx.globalAlpha=.95;ctx.font=` ${Math.max(8,9*currentView().zoom)}px Segoe UI`;ctx.fillStyle="#a9b7c8";ctx.fillText(relation.type,mx+5,my-5);
  }
  for(const nodeId of visibleIds){
    if(!projectionNodeIds.has(nodeId))continue;
    const node=nodeById.get(nodeId);
    const p=pointFor(node.id);if(!p||p.x<-150||p.x>w+150||p.y<-70||p.y>h+70)continue;
    const focus=projection.focusIds.includes(node.id),selected=currentSelection()===node.id;
    const width=Math.max(112,Math.min(190,node.label.length*6.4+34))*Math.min(1.3,currentView().zoom);
    const height=focus?54:45;
    ctx.globalAlpha=focus?1:.7;
    ctx.fillStyle=selected?"#1b3d3a":focus?"#142433":"#111b27";
    ctx.strokeStyle=selected?"#75d9c2":palette[node.type]||"#91a2b8";ctx.lineWidth=selected?2.4:1;
    roundRect(ctx,p.x-width/2,p.y-height/2,width,height,9);ctx.fill();ctx.stroke();
    ctx.fillStyle=palette[node.type]||"#d4deea";ctx.font=`bold ${Math.max(8,9*currentView().zoom)}px Segoe UI`;ctx.fillText(node.type.toUpperCase(),p.x-width/2+10,p.y-5);
    ctx.fillStyle="#e4ebf3";ctx.font=`${Math.max(9,11*currentView().zoom)}px Segoe UI`;
    const label=node.label.length>26?node.label.slice(0,24)+"…":node.label;ctx.fillText(label,p.x-width/2+10,p.y+13);
    if(selected){ctx.globalAlpha=1;ctx.strokeStyle="#b5f6e8";ctx.setLineDash([3,3]);ctx.lineWidth=1;roundRect(ctx,p.x-width/2-5,p.y-height/2-5,width+10,height+10,12);ctx.stroke();ctx.setLineDash([])}
  }
  ctx.restore();
}
function roundRect(c,x,y,w,h,r){c.beginPath();c.roundRect(x,y,w,h,r)}
function renderList(){
  const list=document.querySelector("#element-list");list.replaceChildren();
  const items=[...projection.nodes.map(node=>({id:node.id,label:node.label,type:node.type})),...projection.relations.map(rel=>({id:rel.id,label:rel.id,type:rel.type}))].sort((a,b)=>a.id.localeCompare(b.id));
  const filtered=items.filter(item=>!searchTerm||`${item.id} ${item.label} ${item.type}`.toLowerCase().includes(searchTerm));
  for(const item of filtered){
    const button=document.createElement("button");button.className="element-button";button.type="button";button.setAttribute("role","option");button.setAttribute("aria-selected",String(session.selection.includes(item.id)));
    const strong=document.createElement("strong");strong.textContent=item.label;
    const small=document.createElement("small");small.textContent=`${item.type} · ${item.id}`;
    button.append(strong,small);button.addEventListener("click",()=>select(item.id));list.append(button);
  }
  document.querySelector("#list-count").textContent=`${filtered.length} items`;
}
function renderInspector(){
  const id=currentSelection(),node=nodeById.get(id),relation=relationById.get(id),item=node||relation;
  document.querySelector("#edit-selected").disabled=!item;
  document.querySelector("#delete-selected").disabled=!item;
  document.querySelector("#selection-empty").hidden=Boolean(item);
  document.querySelector("#selection-details").hidden=!item;
  if(!item){document.querySelector("#semantic-explanation").replaceChildren();document.querySelector("#selected-relations").replaceChildren();document.querySelector("#lens-context").replaceChildren();return;}
  document.querySelector("#selected-type").textContent=node?"CANONICAL NODE":"CANONICAL RELATION";
  document.querySelector("#selected-label").textContent=node?.label??`${relation.type}: ${relation.source} → ${relation.target}`;
  document.querySelector("#selected-id").textContent=id;
  document.querySelector("#selected-kind").textContent=node?.type??relation.type;
  document.querySelector("#selected-provenance").textContent=item.provenance??"declared relation";
  document.querySelector("#selected-properties").textContent=JSON.stringify(node?.properties??{guard:relation.guard,effect:relation.effect,scope:relation.scope,temporalPolicy:relation.temporalPolicy},null,2);
  const rels=model.relations.filter(rel=>rel.source===id||rel.target===id);
  const relHost=document.querySelector("#selected-relations");relHost.replaceChildren();
  for(const rel of rels){const div=document.createElement("div");div.className="relation-item";const a=document.createElement("span"),b=document.createElement("span");a.textContent=rel.type;b.textContent=rel.source===id?`→ ${rel.target}`:`← ${rel.source}`;div.append(a,b);relHost.append(div)}
  if(relation){const div=document.createElement("div");div.className="relation-item";div.textContent=`${relation.source} → ${relation.target}`;relHost.append(div)}
  const explanation=explainWorkspaceElement(model,id),host=document.querySelector("#semantic-explanation");host.replaceChildren();
  const addExplanation=(heading,values)=>{
    const h=document.createElement("strong");h.className="explanation-heading";h.textContent=heading;host.append(h);
    for(const value of values){const row=document.createElement("p");row.className="explanation-row";row.textContent=value;host.append(row)}
  };
  if(explanation.status==="complete"){
    addExplanation("DECLARED MEANING",explanation.facts.map(f=>f.label+": "+f.value));
    addExplanation("STRUCTURAL IMPACT",["Status: "+explanation.impact.status,"Affected nodes: "+explanation.impact.affectedNodeIds.join(", "),"Affected relations: "+explanation.impact.affectedRelationIds.join(", "),"Constraints: "+explanation.impact.affectedConstraints.join(", "),"Observations: "+explanation.impact.affectedObservations.join(", ")]);
    if(explanation.linkedConstraints.length)addExplanation("LINKED CONSTRAINTS",explanation.linkedConstraints.map(x=>x.id+" · "+x.label));
    if(explanation.linkedCapabilities.length)addExplanation("LINKED CAPABILITIES",explanation.linkedCapabilities.map(x=>x.id+" · "+x.label));
    if(explanation.constraintAnalysis.relatedResults.length)addExplanation("CONSTRAINT STATUS",explanation.constraintAnalysis.relatedResults.map(x=>x.constraintId+" · "+x.status));
    addExplanation("INTERPRETATION LIMITS",explanation.limitations);
  }else addExplanation("EXPLANATION UNAVAILABLE",explanation.issues.map(x=>x.message));
  const relay=resolveLensRelay(model,session),context=document.querySelector("#lens-context");context.replaceChildren();
  for(const lens of Object.keys(lensMeta)){const p=projectLens(model,lens);const status=p.elementIds.includes(id)?"visible": "outside scope";const row=document.createElement("div");row.className="context-item";const a=document.createElement("span"),b=document.createElement("span");a.textContent=lens;b.textContent=status;row.append(a,b);context.append(row)}
}
function closeEditor(restoreFocus=true){
  document.querySelector("#editor-panel").hidden=true;
  document.querySelector("#editor-form").replaceChildren();
  const target=editorReturnFocus;editorReturnFocus=null;
  if(restoreFocus&&target?.isConnected&&!target.disabled)target.focus();
}
function historyMeta(action){
  return {commandId:"workspace-"+action+"-"+model.version+"-"+(++commandSequence),
    actor:{id:"local-user",type:"user"},
    provenance:{source:"user-input",reference:"neuro-weave-workspace/"+action},
    occurredAt:new Date().toISOString()};
}
function refreshAfterHistory(result,status){
  model=result.model;history=result.history;
  nodeById=new Map(model.nodes.map(node=>[node.id,node]));
  relationById=new Map(model.relations.map(relation=>[relation.id,relation]));
  relationIdsByNode.clear();positions.clear();makePositions();
  const validIds=new Set([...nodeById.keys(),...relationById.keys()]);
  const selected=currentSelection();
  session=createWorkspaceSession(model,{activeLens:session.activeLens,
    selection:selected&&validIds.has(selected)?[selected]:[],
    lensViews:session.lensViews,layout:session.layout});
  render();
  document.querySelector("#edit-status").textContent=status+" · model v"+model.version+" · "+history.events.length+" events";
}
function commitCommand(kind,operation,targetId,value){
  const command={...historyMeta("edit"),expectedVersion:model.version,kind,operation,targetId};
  if(value!==undefined)command.value=value;
  const result=historyController.execute(command);
  refreshAfterHistory(result,"Saved");closeEditor();
}
function runHistoryAction(action){
  const active=document.activeElement;
  try{
    const result=historyController[action](historyMeta(action));
    refreshAfterHistory(result,action==="undo"?"Undo appended":"Redo appended");
    if(active?.disabled){
      const fallback=document.querySelector(action==="undo"?"#redo-command":"#undo-command");
      if(!fallback.disabled)fallback.focus();
    }
  }catch(error){document.querySelector("#edit-status").textContent="Rejected · "+(error.code||error.message)}
}
function openEditor(kind,operation,item=null){
  const panel=document.querySelector("#editor-panel"),form=document.querySelector("#editor-form");
  editorReturnFocus=document.activeElement;
  form.replaceChildren();panel.hidden=false;
  document.querySelector("#editor-title").textContent=(operation==="create"?"Create ":"Edit ")+kind;
  const addField=(label,name,value,options=null,readonly=false)=>{
    const wrap=document.createElement("label");wrap.className="editor-field";wrap.textContent=label;
    let input;
    if(options){input=document.createElement("select");for(const option of options){const choice=document.createElement("option");choice.value=option;choice.textContent=option;input.append(choice)}}
    else{input=document.createElement("input");input.type="text"}
    input.name=name;input.value=value??"";input.required=true;input.readOnly=readonly;wrap.append(input);form.append(wrap);return input;
  };
  const addJson=(label,name,value)=>{
    const wrap=document.createElement("label");wrap.className="editor-field";wrap.textContent=label;
    const input=document.createElement("textarea");input.name=name;input.rows=3;input.value=JSON.stringify(value??null,null,2);wrap.append(input);form.append(wrap);
  };
  if(kind==="node"){
    addField("Canonical ID","id",item?.id||("node-"+(model.version+1)+"-"+(model.nodes.length+1)),null,Boolean(item));
    addField("Semantic type","type",item?.type||"entity",modelVocabulary.nodeTypes);
    addField("Label","label",item?.label||"");
    addField("Provenance","provenance",item?.provenance||"user");
    addJson("Properties (JSON)","properties",item?.properties||{});
  }else{
    addField("Canonical ID","id",item?.id||("relation-"+(model.version+1)+"-"+(model.relations.length+1)),null,Boolean(item));
    addField("Source node","source",item?.source||model.nodes[0]?.id,model.nodes.map(x=>x.id));
    addField("Target node","target",item?.target||model.nodes[1]?.id,model.nodes.map(x=>x.id));
    addField("Relation type","type",item?.type||"requires",modelVocabulary.relationTypes);
    addField("Scope","scope",item?.scope||"model");
    addField("Temporal policy","temporalPolicy",item?.temporalPolicy||"once");
    addField("Provenance","provenance",item?.provenance||"user");
    addJson("Guard (JSON)","guard",item?.guard??null);addJson("Effect (JSON)","effect",item?.effect??null);
  }
  const actions=document.createElement("div");actions.className="editor-actions";
  const save=document.createElement("button");save.type="submit";save.textContent="Validate & save";save.className="editor-save";
  const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Cancel";cancel.className="quiet";cancel.addEventListener("click",closeEditor);
  actions.append(save,cancel);form.append(actions);
  form.onsubmit=event=>{
    event.preventDefault();
    try{
      const data=Object.fromEntries(new FormData(form).entries());
      if(kind==="node")data.properties=JSON.parse(data.properties);
      else{data.guard=JSON.parse(data.guard);data.effect=JSON.parse(data.effect)}
      commitCommand(kind,operation,item?.id||data.id,data);
    }catch(error){document.querySelector("#edit-status").textContent="Rejected · "+(error.code||error.message)}
  };
  form.querySelector("input,select,textarea")?.focus();
}
function deleteSelected(){
  const id=currentSelection(),node=nodeById.get(id),relation=relationById.get(id);
  if(!id||(!node&&!relation))return;
  if(!window.confirm("Delete "+(node?"node ":"relation ")+id+"?"))return;
  try{commitCommand(node?"node":"relation","delete",id,undefined)}
  catch(error){document.querySelector("#edit-status").textContent="Rejected · "+(error.code||error.message)}
}
async function saveProjectLocally(){
  try{
    const envelope=await createProjectEnvelope({model,history,workspace:session});
    const storageKey="neuro-weave/project@0.1/"+encodeURIComponent(model.id);
    const result=await saveProjectToStorage(window.localStorage,envelope,storageKey);
    window.localStorage.setItem("neuro-weave/last-project",storageKey);
    document.querySelector("#edit-status").textContent="Saved locally · model v"+model.version+" · "+history.events.length+" events";
    return result;
  }catch(error){document.querySelector("#edit-status").textContent="Save rejected · "+(error.code||error.message);return null}
}
async function exportProjectFile(){
  try{
    const envelope=await createProjectEnvelope({model,history,workspace:session});
    const text=await serializeProject(envelope),blob=new Blob([text],{type:"application/json"});
    const url=URL.createObjectURL(blob),link=document.createElement("a");
    link.href=url;link.download=(model.id.replace(/[^a-z0-9._-]/gi,"-")||"neuro-weave-project")+".nwx.json";
    document.body.append(link);link.click();link.remove();URL.revokeObjectURL(url);
    document.querySelector("#edit-status").textContent="Exported verified project · "+envelope.integrity.digest.slice(0,12);
  }catch(error){document.querySelector("#edit-status").textContent="Export rejected · "+(error.code||error.message)}
}
function applyImportedProject(restored,status="Imported"){
  model=restored.model;history=restored.history;
  historyController=createCommandHistoryController(model,history);
  nodeById=new Map(model.nodes.map(node=>[node.id,node]));
  relationById=new Map(model.relations.map(relation=>[relation.id,relation]));
  relationIdsByNode.clear();positions.clear();
  session=restored.workspace??createWorkspaceSession(model);
  makePositions();render();
  document.querySelector("#edit-status").textContent=status+" · model v"+model.version+" · "+history.events.length+" events";
}
async function importProjectFile(file){
  try{
    const restored=await parseProject(await file.text());
    applyImportedProject(restored,"Imported and verified");
  }catch(error){document.querySelector("#edit-status").textContent="Import rejected · "+(error.code||error.message)}
}
async function restoreSavedProject(){
  try{
    const storageKey=window.localStorage.getItem("neuro-weave/last-project")||"neuro-weave/project@0.1";
    const restored=await loadProjectFromStorage(window.localStorage,storageKey);
    if(restored)applyImportedProject(restored,"Restored saved project");
  }catch(error){document.querySelector("#edit-status").textContent="Saved project unavailable · "+(error.code||error.message)}
}

function addProposalLine(host,label,value){
  const row=document.createElement("p");row.className="proposal-line";
  const strong=document.createElement("strong");strong.textContent=label+": ";
  const span=document.createElement("span");span.textContent=String(value);
  row.append(strong,span);host.append(row);
}
function showProposalPreview(proposal,result){
  latestProposalPreview={proposal,result};
  const panel=document.querySelector("#proposal-preview");panel.replaceChildren();panel.hidden=false;
  const heading=document.createElement("h3");heading.textContent="Patch proposal · "+proposal.id;panel.append(heading);
  addProposalLine(panel,"Status",proposal.status==="draft"?result.status:proposal.status);
  addProposalLine(panel,"Target model",proposal.modelId+" · base v"+proposal.baseModelVersion);
  addProposalLine(panel,"Author",proposal.author.kind+" · "+proposal.author.id);
  addProposalLine(panel,"Generated by",proposal.generation.provider+" / "+proposal.generation.model);
  addProposalLine(panel,"Rationale",proposal.rationale);
  if(result.status==="stale"){
    const analysis=result.conflictAnalysis??analyzePatchConflict(model,history,proposal);
    addProposalLine(panel,"Conflict","Proposal base v"+result.proposalBaseVersion+" does not match current v"+result.currentModelVersion+".");
    addProposalLine(panel,"History analysis",analysis.status);
    addProposalLine(panel,"Changed canonical IDs",(analysis.changedElementIds??[]).join(", ")||"none recorded");
    addProposalLine(panel,"Overlapping IDs",(analysis.overlappingIds??[]).join(", ")||"none");
    addProposalLine(panel,"ID collisions",(analysis.collisions??[]).join(", ")||"none");
    if(analysis.status==="rebase-safe"){
      const actions=document.createElement("div");actions.className="proposal-actions";
      const rebase=document.createElement("button");rebase.type="button";rebase.id="rebase-proposal";rebase.className="editor-save";rebase.textContent="Rebase to current version";rebase.addEventListener("click",rebaseCurrentProposal);
      actions.append(rebase);panel.append(actions);
    }else addProposalLine(panel,"Recovery","Automatic rebase is blocked. Resolve overlapping IDs or restore complete history, then create a new proposal.");
    document.querySelector("#edit-status").textContent="Patch preview blocked · "+analysis.status;
    return;
  }
  const diffHeading=document.createElement("strong");diffHeading.className="proposal-section-title";diffHeading.textContent="PROPOSED CHANGES";panel.append(diffHeading);
  for(const item of result.diff){
    const block=document.createElement("div");block.className="proposal-change";
    addProposalLine(block,"Operation",item.operation+" "+item.kind);
    addProposalLine(block,"Canonical ID",item.targetId);
    if(item.before)addProposalLine(block,"Before",JSON.stringify(item.before));
    if(item.after)addProposalLine(block,"After",JSON.stringify(item.after));
    panel.append(block);
  }
  const impactHeading=document.createElement("strong");impactHeading.className="proposal-section-title";impactHeading.textContent="STRUCTURAL IMPACT";panel.append(impactHeading);
  for(const item of result.impact){
    const analysis=item.analysis;
    addProposalLine(panel,item.target.kind+" "+item.target.targetId,
      analysis.status+" · nodes: "+analysis.affectedNodeIds.join(", ")+" · relations: "+analysis.affectedRelationIds.join(", ")+" · constraints: "+analysis.affectedConstraints.join(", "));
  }
  addProposalLine(panel,"Constraint analysis",result.constraintAnalysis.status+" · "+(result.constraintAnalysis.diagnostics?.length??0)+" diagnostics");
  addProposalLine(panel,"Canonical validation",result.validation.valid?"passed":"failed · "+result.validation.issues.map(x=>x.code).join(", "));
  const planHeading=document.createElement("strong");planHeading.className="proposal-section-title";planHeading.textContent="VALIDATION PLAN";panel.append(planHeading);
  for(const step of proposal.validationPlan)addProposalLine(panel,(step.required?"Required":"Optional")+" · "+step.id,step.description);
  if(proposal.status==="draft"){
    const actions=document.createElement("div");actions.className="proposal-actions";
    const accept=document.createElement("button");accept.type="button";accept.id="accept-proposal";accept.className="editor-save";accept.textContent="Accept proposal";accept.addEventListener("click",()=>reviewProposal("accepted"));
    const reject=document.createElement("button");reject.type="button";reject.id="reject-proposal";reject.className="quiet danger";reject.textContent="Reject proposal";reject.addEventListener("click",()=>reviewProposal("rejected"));
    actions.append(accept,reject);panel.append(actions);
  }else if(proposal.status==="accepted"&&latestProposalApproved){
    const actions=document.createElement("div");actions.className="proposal-actions";
    const apply=document.createElement("button");apply.type="button";apply.id="apply-proposal";apply.className="editor-save";apply.textContent="Apply accepted patch";apply.addEventListener("click",applyCurrentProposal);
    actions.append(apply);panel.append(actions);
  }else if(proposal.status==="accepted"){
    addProposalLine(panel,"Review gate","Imported acceptance metadata is not trusted. Re-import as a draft and approve in this session.");
  }
  const safetyText=proposal.status==="applied"?"Applied to active workspace · no external effects":proposal.status==="rejected"?"Rejected · no changes applied":"Preview only · no model changes applied · no external effects";
  addProposalLine(panel,"Safety",safetyText);
  document.querySelector("#edit-status").textContent=proposal.status==="applied"?"Accepted patch applied · model v"+model.version:"Patch preview ready · "+result.diff.length+" operations · current model unchanged";
}
function rebaseCurrentProposal(){
  const current=latestProposalPreview;if(!current)return;
  try{
    const result=rebasePatchProposal(model,history,current.proposal,{newProposalId:current.proposal.id+"-r"+model.version,createdAt:new Date().toISOString()});
    if(result.status!=="rebased"){
      showProposalPreview(current.proposal,{status:"stale",proposalBaseVersion:current.proposal.baseModelVersion,currentModelVersion:model.version,conflictAnalysis:result.analysis});return;
    }
    latestProposalApproved=false;
    const preview=previewPatchProposal(model,history,result.proposal);
    showProposalPreview(result.proposal,preview);
    document.querySelector("#edit-status").textContent="Proposal rebased · original retained · new draft requires review";
  }catch(error){document.querySelector("#edit-status").textContent="Rebase blocked · "+(error.code||error.message)}
}
function reviewProposal(decision){
  const current=latestProposalPreview;if(!current)return;
  try{
    const reviewed=reviewPatchProposal(current.proposal,{decision,reviewer:{id:"local-workspace-user",kind:"human"},reviewedAt:new Date().toISOString(),notes:decision==="accepted"?"Accepted in the local workspace review flow.":"Rejected in the local workspace review flow."});
    latestProposalApproved=decision==="accepted";
    if(decision==="accepted"){
      const result=previewPatchProposal(model,history,reviewed);showProposalPreview(reviewed,result);
    }else showProposalPreview(reviewed,current.result);
    document.querySelector("#edit-status").textContent=decision==="accepted"?"Human review accepted · application requires a separate action":"Proposal rejected · active model unchanged";
  }catch(error){document.querySelector("#edit-status").textContent="Review rejected · "+(error.code||error.message)}
}
function applyCurrentProposal(){
  const current=latestProposalPreview;if(!current||!latestProposalApproved)return;
  try{
    const result=applyAcceptedPatchProposal(model,history,current.proposal,{appliedAt:new Date().toISOString()});
    if(result.status==="conflict"){
      showProposalPreview(current.proposal,{status:"stale",proposalBaseVersion:result.proposalBaseVersion,currentModelVersion:result.currentModelVersion,conflictAnalysis:analyzePatchConflict(model,history,current.proposal)});
      document.querySelector("#edit-status").textContent="Application blocked · stale model version";return;
    }
    latestProposalApproved=false;
    applyImportedProject({model:result.model,history:result.history,workspace:null},"Applied accepted Patch Proposal");
    showProposalPreview(result.proposal,{...result.preview,status:"applied"});
  }catch(error){
    const panel=document.querySelector("#proposal-preview");addProposalLine(panel,"Application blocked",(error.code||"ERROR")+" · "+error.message);
    document.querySelector("#edit-status").textContent="Application blocked · "+(error.code||error.message);
  }
}
async function previewProposalFile(file){
  try{
    let proposal=JSON.parse(await file.text());
    const structural=validatePatchProposal(proposal);
    if(!structural.valid){const error=new Error("Proposal schema validation failed.");error.code="PATCH_PROPOSAL_INVALID";error.issues=structural.issues;throw error}
    if(proposal.status==="accepted"){const {review,...draft}=proposal;proposal={...draft,status:"draft"};}
    latestProposalApproved=false;
    let result=previewPatchProposal(model,history,proposal);
    if(result.status==="stale")result={...result,conflictAnalysis:analyzePatchConflict(model,history,proposal)};
    showProposalPreview(proposal,result);
  }catch(error){
    const panel=document.querySelector("#proposal-preview");panel.replaceChildren();panel.hidden=false;
    const heading=document.createElement("h3");heading.textContent="Patch proposal rejected";panel.append(heading);
    const message=document.createElement("p");message.className="proposal-line";message.textContent=(error.code||"INVALID_JSON")+" · "+error.message;panel.append(message);
    if(error.issues)for(const issue of error.issues.slice(0,8))addProposalLine(panel,issue.code,issue.message);
    document.querySelector("#edit-status").textContent="Patch preview rejected · "+(error.code||error.message);
  }
}
function renderHistory(){
  const host=document.querySelector("#history-list");host.replaceChildren();
  const recent=history.events.slice(-8).reverse();
  if(!recent.length){const empty=document.createElement("p");empty.className="history-empty";empty.textContent="No changes in this session";host.append(empty)}
  for(const event of recent){
    const row=document.createElement("div");row.className="history-row";
    const action=document.createElement("span"),version=document.createElement("small");
    action.textContent=event.action;version.textContent="v"+event.modelVersion+" · "+event.provenance.reference;
    row.append(action,version);host.append(row);
  }
  document.querySelector("#history-count").textContent=history.events.length+" events";
}

function render(){
  projection=projectLens(model,session.activeLens);
  const meta=lensMeta[session.activeLens];document.querySelector("#lens-kicker").textContent=meta[0];document.querySelector("#lens-title").textContent=meta[1];document.querySelector("#lens-description").textContent=meta[2];
  document.querySelectorAll(".lens").forEach(button=>button.classList.toggle("active",button.dataset.lens===session.activeLens));
  document.querySelector("#zoom-value").textContent=`${Math.round(currentView().zoom*100)}%`;
  document.querySelector("#model-version").textContent="MODEL "+String(model.version).padStart(2,"0");
  document.querySelector("#undo-command").disabled=!historyController.canUndo;
  document.querySelector("#redo-command").disabled=!historyController.canRedo;
  document.querySelector("#element-count").textContent=`${projection.nodes.length} NODES · ${projection.relations.length} RELATIONS`;
  const relay=resolveLensRelay(model,session);document.querySelector("#relay-message").textContent=relay.message;
  document.querySelector("#empty-state").hidden=projection.focusIds.length>0;
  renderList();renderInspector();renderHistory();draw();
}
function select(id){session=selectWorkspaceElements(model,session,[id]);closeEditor(false);render()}
function changeLens(lens){session=switchWorkspaceLens(model,session,lens);render()}
function zoom(factor){session=zoomWorkspaceView(session,session.activeLens,factor);render()}
document.querySelectorAll(".lens").forEach(button=>button.addEventListener("click",()=>changeLens(button.dataset.lens)));
document.querySelector("#zoom-in").addEventListener("click",()=>zoom(1.2));
document.querySelector("#zoom-out").addEventListener("click",()=>zoom(1/1.2));
document.querySelector("#reset-view").addEventListener("click",()=>{session=updateWorkspaceLensView(session,session.activeLens,{zoom:1,panX:0,panY:0});render()});
document.querySelector("#search").addEventListener("input",event=>{searchTerm=event.target.value.trim().toLowerCase();renderList()});
document.querySelector("#undo-command").addEventListener("click",()=>runHistoryAction("undo"));
document.querySelector("#save-project").addEventListener("click",()=>saveProjectLocally());
document.querySelector("#export-project").addEventListener("click",()=>exportProjectFile());
document.querySelector("#import-project").addEventListener("change",event=>{const file=event.target.files?.[0];if(file)importProjectFile(file);event.target.value="";});
document.querySelector("#import-proposal").addEventListener("change",event=>{const file=event.target.files?.[0];if(file)previewProposalFile(file);event.target.value="";});
document.querySelector("#redo-command").addEventListener("click",()=>runHistoryAction("redo"));
document.querySelector("#add-node").addEventListener("click",()=>openEditor("node","create"));
document.querySelector("#add-relation").addEventListener("click",()=>openEditor("relation","create"));
document.querySelector("#edit-selected").addEventListener("click",()=>{const id=currentSelection(),item=nodeById.get(id)||relationById.get(id);if(item)openEditor(nodeById.has(id)?"node":"relation","update",item)});
document.querySelector("#delete-selected").addEventListener("click",deleteSelected);
canvas.addEventListener("keydown",event=>{
  if(["ArrowRight","ArrowDown","ArrowLeft","ArrowUp"].includes(event.key)){event.preventDefault();session=navigateWorkspaceSelection(model,session,event.key.replace("Arrow","").toLowerCase());render()}
  else if(event.key==="+"||event.key==="="){event.preventDefault();zoom(1.2)}
  else if(event.key==="-"){event.preventDefault();zoom(1/1.2)}
  else if(event.key==="0"){event.preventDefault();session=updateWorkspaceLensView(session,session.activeLens,{zoom:1,panX:0,panY:0});render()}
  else if(event.key>="1"&&event.key<="5"){event.preventDefault();changeLens(["intent","world","causality","constraints","evidence"][Number(event.key)-1])}
  else if(event.key==="Enter"&&projection.elementIds.length){event.preventDefault();select(projection.elementIds[0])}
});
canvas.addEventListener("wheel",event=>{event.preventDefault();zoom(event.deltaY<0?1.08:1/1.08)},{passive:false});
canvas.addEventListener("pointerdown",event=>{dragging={x:event.clientX,y:event.clientY,panX:currentView().panX,panY:currentView().panY};pointerMoved=false;canvas.setPointerCapture(event.pointerId)});
canvas.addEventListener("pointermove",event=>{if(!dragging)return;const dx=event.clientX-dragging.x,dy=event.clientY-dragging.y;if(Math.abs(dx)+Math.abs(dy)>3)pointerMoved=true;if(pointerMoved){session=panWorkspaceView(session,session.activeLens,dx-dragging.lastX||0,dy-dragging.lastY||0);dragging.lastX=dx;dragging.lastY=dy;render()}});
canvas.addEventListener("pointerup",event=>{
  if(dragging&&!pointerMoved){const rect=canvas.getBoundingClientRect(),v=currentView(),x=event.clientX-rect.left,y=event.clientY-rect.top;let nearest=null,distance=Infinity;
    for(const node of projection.nodes){const p=pointFor(node.id);const d=Math.hypot(p.x-x,p.y-y);if(d<distance&&d<95){distance=d;nearest=node.id}}
    for(const relation of projection.relations){const p1=pointFor(relation.source),p2=pointFor(relation.target);if(!p1||!p2)continue;
      const vx=p2.x-p1.x,vy=p2.y-p1.y,length=vx*vx+vy*vy;
      const ratio=length?Math.max(0,Math.min(1,((x-p1.x)*vx+(y-p1.y)*vy)/length)):0;
      const d=Math.hypot(x-(p1.x+ratio*vx),y-(p1.y+ratio*vy));
      if(d<distance&&d<10){distance=d;nearest=relation.id}
    }
    if(nearest)select(nearest);
  }dragging=null;
});
await restoreSavedProject();makePositions();new ResizeObserver(resize).observe(wrap);resize();render();
