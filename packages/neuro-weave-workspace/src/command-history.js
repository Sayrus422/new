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
function inverseOf(descriptor,event){
  const change=event.changes[0];
  if(change.operation==="add")return {kind:descriptor.kind,operation:"delete",targetId:change.targetId};
  if(change.operation==="remove")return {kind:descriptor.kind,operation:"create",targetId:change.targetId,value:clone(change.before)};
  return {kind:descriptor.kind,operation:"update",targetId:change.targetId,value:clone(change.before)};
}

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
  const undoStack=initialHistory.events.map(descriptorFromEvent);
  const redoStack=[];
  function apply(descriptor,meta){
    if(!meta||typeof meta!=="object")fail("COMMAND_HISTORY_METADATA_REQUIRED","Undo/redo requires command metadata.");
    const command={...descriptor,commandId:meta.commandId,expectedVersion:model.version,actor:meta.actor,provenance:meta.provenance,occurredAt:meta.occurredAt};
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
      const descriptor={kind:command.kind,operation:command.operation,targetId:command.targetId,value:command.value===undefined?undefined:clone(command.value)};
      const result=applySemanticCommand(model,history,command);
      model=result.model;history=result.history;undoStack.push(descriptor);redoStack.length=0;
      return snapshot();
    },
    undo(meta){
      if(!undoStack.length)fail("COMMAND_UNDO_EMPTY","There is no command to undo.");
      const forward=undoStack[undoStack.length-1];
      const tail=history.events.at(-1);
      const inverse=inverseOf(forward,tail);
      const result=apply(inverse,meta);
      undoStack.pop();redoStack.push(forward);
      return result;
    },
    redo(meta){
      if(!redoStack.length)fail("COMMAND_REDO_EMPTY","There is no command to redo.");
      const forward=redoStack[redoStack.length-1];
      const result=apply(forward,meta);
      redoStack.pop();undoStack.push(forward);
      return result;
    }
  });
}
