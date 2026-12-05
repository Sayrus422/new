import { validateModel } from "../../neuro-weave-core/src/validator.js";
import { validateModelHistory } from "../../neuro-weave-core/src/history.js";
import { applySemanticCommand } from "./commands.js";

function fail(code,message){const error=new Error(message);error.name="CommandHistoryError";error.code=code;throw error}
function clone(value){return structuredClone(value)}
function descriptorFromEvent(event){
  if(!Array.isArray(event.changes)||event.changes.length!==1)fail("COMMAND_HISTORY_UNSUPPORTED_EVENT","Undo/redo currently requires one semantic change per event.");
  const change=event.changes[0],kind=change.path.startsWith("/nodes/")?"node":change.path.startsWith("/relations/")?"relation":null;
  if(!kind)fail("COMMAND_HISTORY_PATH_INVALID","History event path does not identify a canonical node or relation.");
  if(change.operation==="add")return {kind,operation:"create",targetId:change.targetId,value:clone(change.after)};
  if(change.operation==="remove")return {kind,operation:"delete",targetId:change.targetId};
  if(change.operation==="replace")return {kind,operation:"update",targetId:change.targetId,value:clone(change.after)};
  fail("COMMAND_HISTORY_OPERATION_INVALID","History event contains an unsupported change operation.");
}
function inverseFromEvent(event){
  const change=event.changes[0],forward=descriptorFromEvent(event);
  if(change.operation==="add")return {kind:forward.kind,operation:"delete",targetId:change.targetId};
  if(change.operation==="remove")return {kind:forward.kind,operation:"create",targetId:change.targetId,value:clone(change.before)};
  if(change.operation==="replace")return {kind:forward.kind,operation:"update",targetId:change.targetId,value:clone(change.before)};
  fail("COMMAND_HISTORY_OPERATION_INVALID","History event contains an unsupported change operation.");
}
function pairFromEvent(event){return {forward:descriptorFromEvent(event),inverse:inverseFromEvent(event)}}
function isUndo(event){return event.provenance?.reference?.endsWith("/undo")===true}
function isRedo(event){return event.provenance?.reference?.endsWith("/redo")===true}

/**
 * In-memory undo/redo controller. It never rewrites or removes history events:
 * every undo and redo is a new validated compensating command.
 */
export function createCommandHistoryController(initialModel,initialHistory){
  const modelValidation=validateModel(initialModel),historyValidation=validateModelHistory(initialHistory);
  if(!modelValidation.valid)fail("COMMAND_HISTORY_MODEL_INVALID","Initial model must satisfy the canonical model contract.");
  if(!historyValidation.valid||initialHistory.modelId!==initialModel.id||initialHistory.currentVersion!==initialModel.version)
    fail("COMMAND_HISTORY_ENVELOPE_INVALID","Initial history must be valid and pinned to the current model version.");
  let model=clone(initialModel),history=initialHistory;
  const undoStack=[],redoStack=[];
  for(const event of initialHistory.events){
    const pair=pairFromEvent(event);
    if(isUndo(event)){if(!undoStack.length)fail("COMMAND_HISTORY_BRANCH_INVALID","History contains an undo without an available command.");redoStack.push(undoStack.pop());}
    else if(isRedo(event)){if(!redoStack.length)fail("COMMAND_HISTORY_BRANCH_INVALID","History contains a redo without an available undo.");undoStack.push(redoStack.pop());}
    else{undoStack.push(pair);redoStack.length=0;}
  }
  function apply(descriptor,meta,action="execute"){
    if(!meta||typeof meta!=="object")fail("COMMAND_HISTORY_METADATA_REQUIRED","Undo/redo requires command metadata.");
    const provenance={...meta.provenance};
    if(action==="undo"||action==="redo")provenance.reference=String(provenance.reference||"command-history")+"/"+action;
    const command={...descriptor,commandId:meta.commandId,expectedVersion:model.version,actor:meta.actor,provenance,occurredAt:meta.occurredAt};
    const result=applySemanticCommand(model,history,command);
    model=result.model;history=result.history;
    return snapshot();
  }
  function snapshot(){return {model:clone(model),history,canUndo:undoStack.length>0,canRedo:redoStack.length>0,undoDepth:undoStack.length,redoDepth:redoStack.length};}
  return Object.freeze({
    get model(){return clone(model)},
    get history(){return history},
    get canUndo(){return undoStack.length>0},
    get canRedo(){return redoStack.length>0},
    get undoDepth(){return undoStack.length},
    get redoDepth(){return redoStack.length},
    snapshot,
    execute(command){
      const result=applySemanticCommand(model,history,command);
      const pair=pairFromEvent(result.event);
      model=result.model;history=result.history;undoStack.push(pair);redoStack.length=0;
      return snapshot();
    },
    undo(meta){
      if(!undoStack.length)fail("COMMAND_UNDO_EMPTY","There is no command to undo.");
      const pair=undoStack[undoStack.length-1];
      const result=apply(pair.inverse,meta,"undo");
      undoStack.pop();redoStack.push(pair);
      return result;
    },
    redo(meta){
      if(!redoStack.length)fail("COMMAND_REDO_EMPTY","There is no command to redo.");
      const pair=redoStack[redoStack.length-1];
      const result=apply(pair.forward,meta,"redo");
      redoStack.pop();undoStack.push(pair);
      return result;
    }
  });
}
