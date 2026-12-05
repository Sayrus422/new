import { sampleModel } from "./sample-model.js";
import { applySemanticCommand } from "./src/commands.js";
import { createModelHistory } from "../neuro-weave-core/src/history.js";
import { modelVocabulary } from "../neuro-weave-core/src/model.js";
import {
  createWorkspaceSession, projectLens, resolveLensRelay, switchWorkspaceLens,
  selectWorkspaceElements, navigateWorkspaceSelection, zoomWorkspaceView,
  panWorkspaceView, updateWorkspaceLensView, buildWorkspaceSpatialIndex, queryWorkspaceSpatialIndex
} from "./workspace.js";

const lensMeta = {
  intent: ["01 / INTENT FIELD", "Desired outcomes", "Explore the goals and the elements they depend on."],
  world: ["02 / WORLD MODEL", "Entities and states", "Inspect what exists and the states the model declares."],
  causality: ["03 / CAUSAL WEAVE", "Causal structure", "Follow declared causes, permissions, transformations and dependencies."],
  constraints: ["04 / CONSTRAINT FIELD", "Rules and boundaries", "Inspect constraints, capabilities and the elements they govern."],
  evidence: ["05 / EVIDENCE FIELD", "Evidence and observations", "Trace observations to the canonical elements they reference."]
};
let model = structuredClone(sampleModel);
let history = createModelHistory({ modelId: model.id, initialVersion: model.version });
let commandSequence = 0;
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
  document.querySelector("#selection-empty").hidden=Boolean(item);
  document.querySelector("#selection-details").hidden=!item;
  if(!item)return;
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
  const relay=resolveLensRelay(model,session),context=document.querySelector("#lens-context");context.replaceChildren();
  for(const lens of Object.keys(lensMeta)){const p=projectLens(model,lens);const status=p.elementIds.includes(id)?"visible": "outside scope";const row=document.createElement("div");row.className="context-item";const a=document.createElement("span"),b=document.createElement("span");a.textContent=lens;b.textContent=status;row.append(a,b);context.append(row)}
}
function render(){
  projection=projectLens(model,session.activeLens);
  const meta=lensMeta[session.activeLens];document.querySelector("#lens-kicker").textContent=meta[0];document.querySelector("#lens-title").textContent=meta[1];document.querySelector("#lens-description").textContent=meta[2];
  document.querySelectorAll(".lens").forEach(button=>button.classList.toggle("active",button.dataset.lens===session.activeLens));
  document.querySelector("#zoom-value").textContent=`${Math.round(currentView().zoom*100)}%`;
  document.querySelector("#model-version").textContent=`MODEL ${String(model.version).padStart(2,"0")}`;
  document.querySelector("#element-count").textContent=`${projection.nodes.length} NODES · ${projection.relations.length} RELATIONS`;
  const relay=resolveLensRelay(model,session);document.querySelector("#relay-message").textContent=relay.message;
  document.querySelector("#empty-state").hidden=projection.focusIds.length>0;
  renderList();renderInspector();draw();
}
function select(id){session=selectWorkspaceElements(model,session,[id]);closeEditor();render()}
function closeEditor(){document.querySelector("#editor-panel").hidden=true;document.querySelector("#editor-form").replaceChildren()}
function commitCommand(kind,operation,targetId,value){
  const result=applySemanticCommand(model,history,{commandId:"workspace-"+model.version+"-"+(++commandSequence),expectedVersion:model.version,kind,operation,targetId,value,actor:{id:"local-user",type:"user"},provenance:{source:"user-input",reference:"neuro-weave-workspace"},occurredAt:new Date().toISOString()});
  model=result.model;history=result.history;
  nodeById=new Map(model.nodes.map(node=>[node.id,node]));relationById=new Map(model.relations.map(relation=>[relation.id,relation]));
  relationIdsByNode.clear();for(const rel of model.relations)for(const id of [rel.source,rel.target]){if(!relationIdsByNode.has(id))relationIdsByNode.set(id,[]);relationIdsByNode.get(id).push(rel.id)}
  session=createWorkspaceSession(model,{activeLens:session.activeLens,selection:operation==="delete"?[]:[targetId||value.id],lensViews:session.lensViews,layout:session.layout});
  positions.clear();makePositions();render();document.querySelector("#edit-status").textContent="Saved · model v"+model.version+" · "+history.events.length+" history events";
}
function openEditor(kind,operation,item=null){
  const panel=document.querySelector("#editor-panel"),form=document.querySelector("#editor-form");form.replaceChildren();panel.hidden=false;
  document.querySelector("#editor-title").textContent=(operation==="create"?"Create ":"Edit ")+kind;
  const addField=(label,name,value,options,readonly=false)=>{
    const wrap=document.createElement("label");wrap.className="editor-field";wrap.textContent=label;
    let input;
    if(options){input=document.createElement("select");for(const option of options){const o=document.createElement("option");o.value=option;o.textContent=option;input.append(o)}}
    else{input=document.createElement("input");input.type="text"}
    input.name=name;input.value=value||"";input.required=true;input.readOnly=readonly;wrap.append(input);form.append(wrap);return input;
  };
  if(kind==="node"){
    addField("Canonical ID","id",item?.id||("node-"+(model.version+1)),null,Boolean(item));
    addField("Semantic type","type",item?.type||"entity",modelVocabulary.nodeTypes);
    addField("Label","label",item?.label||"",null);addField("Provenance","provenance",item?.provenance||"user",null);
  }else{
    addField("Canonical ID","id",item?.id||("relation-"+(model.version+1)),null,Boolean(item));
    addField("Source node","source",item?.source||model.nodes[0]?.id,model.nodes.map(x=>x.id));
    addField("Target node","target",item?.target||model.nodes[1]?.id,model.nodes.map(x=>x.id));
    addField("Relation type","type",item?.type||"requires",modelVocabulary.relationTypes);
    addField("Scope","scope",item?.scope||"model",null);addField("Temporal policy","temporalPolicy",item?.temporalPolicy||"once",null);
    addField("Provenance","provenance",item?.provenance||"user",null);
  }
  const actions=document.createElement("div");actions.className="editor-actions";
  const save=document.createElement("button");save.type="submit";save.textContent="Validate & save";save.className="editor-save";
  const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Cancel";cancel.className="quiet";cancel.addEventListener("click",closeEditor);actions.append(save,cancel);form.append(actions);
  form.onsubmit=event=>{event.preventDefault();try{const data=Object.fromEntries(new FormData(form).entries());
    if(kind==="node")data.properties=item?.properties||{};else Object.assign(data,{guard:item?.guard??null,effect:item?.effect??null});
    commitCommand(kind,operation,item?.id||data.id,data);closeEditor();
  }catch(error){document.querySelector("#edit-status").textContent="Rejected · "+(error.code||error.message)}};
}
function deleteSelected(){const id=currentSelection(),node=nodeById.get(id),relation=relationById.get(id);if(!id||(!node&&!relation))return;
  if(!window.confirm("Delete "+(node?"node ":"relation ")+id+"?"))return;
  try{commitCommand(node?"node":"relation","delete",id,null)}catch(error){document.querySelector("#edit-status").textContent="Rejected · "+(error.code||error.message)}
}
function changeLens(lens){session=switchWorkspaceLens(model,session,lens);render()}
function zoom(factor){session=zoomWorkspaceView(session,session.activeLens,factor);render()}
document.querySelectorAll(".lens").forEach(button=>button.addEventListener("click",()=>changeLens(button.dataset.lens)));
document.querySelector("#zoom-in").addEventListener("click",()=>zoom(1.2));
document.querySelector("#zoom-out").addEventListener("click",()=>zoom(1/1.2));
document.querySelector("#reset-view").addEventListener("click",()=>{session=updateWorkspaceLensView(session,session.activeLens,{zoom:1,panX:0,panY:0});render()});
document.querySelector("#search").addEventListener("input",event=>{searchTerm=event.target.value.trim().toLowerCase();renderList()});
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
makePositions();new ResizeObserver(resize).observe(wrap);resize();render();
