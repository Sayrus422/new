const EFFECT_CLASSES=new Set(["none","read-local","write-local","read-network","write-network","process-exec","device-control","financial","irreversible"]);
const PLAN_FIELDS=new Set(["executionId","principalId","projectId","modelId","modelVersion","tasks"]);
const TASK_FIELDS=new Set(["operationId","sequence","dependencies","effectClass","capabilityRequest","timeoutMs","maxRetries","idempotent","idempotencyKey","resources","retryDelayMs"]);
const DEFAULT_LIMITS=Object.freeze({maxOperations:100,maxConcurrent:2,maxDurationMs:30000,maxRetriesPerOperation:2,maxTotalRetries:5,maxMemoryBytes:268435456,maxCpuUnits:2});
function record(value){return value!==null&&typeof value==="object"&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)}
function nonEmpty(value){return typeof value==="string"&&value.trim().length>0}
function issue(code,message,operationId=null){return {code,message,operationId}}
function jsonValue(value,seen=new Set()){
 if(value===null||typeof value==="string"||typeof value==="boolean")return true;
 if(typeof value==="number")return Number.isFinite(value);
 if(typeof value!=="object"||seen.has(value))return false;
 seen.add(value);const valid=Array.isArray(value)?value.every(item=>jsonValue(item,seen)):record(value)&&Object.values(value).every(item=>jsonValue(item,seen));seen.delete(value);return valid;
}
function equalJson(a,b){return JSON.stringify(a)===JSON.stringify(b)}
function resolveLimits(input={}){
 if(!record(input)||Object.keys(input).some(key=>!Object.hasOwn(DEFAULT_LIMITS,key)))throw new TypeError("Unsupported scheduler limit field.");
 const limits={...DEFAULT_LIMITS,...input};
 for(const [key,value] of Object.entries(limits))if(!Number.isInteger(value)||value<0)throw new TypeError(key+" must be a non-negative integer.");
 for(const key of ["maxOperations","maxConcurrent","maxDurationMs","maxMemoryBytes","maxCpuUnits"])if(limits[key]<1)throw new TypeError(key+" must be positive.");
 if(limits.maxConcurrent>32||limits.maxOperations>10000||limits.maxDurationMs>300000||limits.maxRetriesPerOperation>5||limits.maxTotalRetries>100||limits.maxMemoryBytes>4294967296||limits.maxCpuUnits>32)throw new TypeError("Scheduler limit exceeds the hard safety ceiling.");
 return limits;
}
function hasCycle(tasks){
 const byId=new Map(tasks.map(task=>[task.operationId,task]));
 const indegree=new Map(tasks.map(task=>[task.operationId,task.dependencies.length]));
 const outgoing=new Map(tasks.map(task=>[task.operationId,[]]));
 for(const task of tasks)for(const dependency of task.dependencies)outgoing.get(dependency)?.push(task.operationId);
 const ready=[...indegree].filter(([,degree])=>degree===0).map(([id])=>id);
 let visited=0;
 while(ready.length){const id=ready.shift();visited++;for(const next of outgoing.get(id)){const degree=indegree.get(next)-1;indegree.set(next,degree);if(degree===0)ready.push(next)}}
 return visited!==byId.size;
}
export function validateSchedulePlan(plan,limitInput={}){
 const issues=[];
 let limits;
 try{limits=resolveLimits(limitInput)}catch(error){return {valid:false,issues:[issue("SCHEDULER_LIMITS_INVALID",error.message)],limits:null}}
 if(!record(plan))return {valid:false,issues:[issue("SCHEDULE_PLAN_INVALID","Execution plan must be a plain object.")],limits};
 if(Object.keys(plan).some(key=>!PLAN_FIELDS.has(key)))issues.push(issue("SCHEDULE_PLAN_FIELD_UNKNOWN","Execution plan contains unsupported fields."));
 for(const key of PLAN_FIELDS)if(!Object.hasOwn(plan,key))issues.push(issue("SCHEDULE_PLAN_FIELD_MISSING","Execution plan is missing "+key+"."));
 for(const key of ["executionId","principalId","projectId","modelId"])if(!nonEmpty(plan[key]))issues.push(issue("SCHEDULE_ID_INVALID",key+" must be a non-empty string."));
 if(!Number.isInteger(plan.modelVersion)||plan.modelVersion<1)issues.push(issue("SCHEDULE_MODEL_VERSION_INVALID","modelVersion must be a positive integer."));
 if(!Array.isArray(plan.tasks)||plan.tasks.length===0)issues.push(issue("SCHEDULE_TASKS_REQUIRED","At least one task is required."));
 else{
  if(plan.tasks.length>limits.maxOperations)issues.push(issue("SCHEDULE_OPERATION_LIMIT","Plan exceeds maxOperations."));
  const ids=new Set(),sequences=new Set();
  for(const task of plan.tasks){
   if(!record(task)){issues.push(issue("SCHEDULE_TASK_INVALID","Every task must be a plain object."));continue}
   const id=task.operationId;
   if(Object.keys(task).some(key=>!TASK_FIELDS.has(key)))issues.push(issue("SCHEDULE_TASK_FIELD_UNKNOWN","Task contains unsupported fields.",id??null));
   for(const key of ["operationId","sequence","dependencies","effectClass","timeoutMs","maxRetries","idempotent","resources"])if(!Object.hasOwn(task,key))issues.push(issue("SCHEDULE_TASK_FIELD_MISSING","Task is missing "+key+".",id??null));
   if(!nonEmpty(id)||ids.has(id))issues.push(issue("SCHEDULE_OPERATION_ID_INVALID","operationId must be unique and non-empty.",id??null));else ids.add(id);
   if(!Number.isInteger(task.sequence)||task.sequence<1||sequences.has(task.sequence))issues.push(issue("SCHEDULE_SEQUENCE_INVALID","Task sequence must be a unique positive integer.",id??null));else sequences.add(task.sequence);
   if(!Array.isArray(task.dependencies)||task.dependencies.some(dep=>!nonEmpty(dep))||new Set(task.dependencies).size!==(task.dependencies??[]).length)issues.push(issue("SCHEDULE_DEPENDENCIES_INVALID","dependencies must be unique non-empty operation IDs.",id??null));
   if(!EFFECT_CLASSES.has(task.effectClass))issues.push(issue("SCHEDULE_EFFECT_CLASS_INVALID","Unsupported effectClass.",id??null));
   if(!Number.isInteger(task.timeoutMs)||task.timeoutMs<1||task.timeoutMs>limits.maxDurationMs)issues.push(issue("SCHEDULE_TIMEOUT_INVALID","timeoutMs must be positive and within maxDurationMs.",id??null));
   if(!Number.isInteger(task.maxRetries)||task.maxRetries<0||task.maxRetries>limits.maxRetriesPerOperation)issues.push(issue("SCHEDULE_RETRIES_INVALID","maxRetries exceeds the configured per-operation limit.",id??null));
   if(typeof task.idempotent!=="boolean")issues.push(issue("SCHEDULE_IDEMPOTENCY_INVALID","idempotent must be boolean.",id??null));
   if(task.maxRetries>0&&(!task.idempotent||!nonEmpty(task.idempotencyKey)))issues.push(issue("SCHEDULE_RETRY_UNSAFE","Retries require declared idempotency and a non-empty idempotencyKey.",id??null));
   if(task.idempotencyKey!==undefined&&!nonEmpty(task.idempotencyKey))issues.push(issue("SCHEDULE_IDEMPOTENCY_KEY_INVALID","idempotencyKey must be non-empty when supplied.",id??null));
   if(!record(task.resources)||Object.keys(task.resources).some(key=>!["memoryBytes","cpuUnits"].includes(key))||!Number.isInteger(task.resources.memoryBytes)||task.resources.memoryBytes<0||!Number.isInteger(task.resources.cpuUnits)||task.resources.cpuUnits<1)
    issues.push(issue("SCHEDULE_RESOURCES_INVALID","resources requires non-negative memoryBytes and positive cpuUnits.",id??null));
   else if(task.resources.memoryBytes>limits.maxMemoryBytes||task.resources.cpuUnits>limits.maxCpuUnits)issues.push(issue("SCHEDULE_RESOURCE_REQUEST_EXCEEDS_LIMIT","Task resource reservation exceeds execution limits.",id??null));
   if(task.retryDelayMs!==undefined&&(!Number.isInteger(task.retryDelayMs)||task.retryDelayMs<0||task.retryDelayMs>limits.maxDurationMs))issues.push(issue("SCHEDULE_RETRY_DELAY_INVALID","retryDelayMs must be within maxDurationMs.",id??null));
   if(task.effectClass==="none"){
    if(task.capabilityRequest!==undefined)issues.push(issue("SCHEDULE_UNEXPECTED_CAPABILITY_REQUEST","No-effect tasks must not carry a capability request.",id??null));
   }else{
    const request=task.capabilityRequest;
    const budget=request?.budget;
    const validBudget=record(budget)&&Object.keys(budget).every(key=>["maxUses","maxBytes","maxDurationMs","maxConcurrent","maxCost"].includes(key))&&
     Number.isInteger(budget.maxUses)&&budget.maxUses>=1&&Number.isInteger(budget.maxBytes)&&budget.maxBytes>=0&&
     Number.isInteger(budget.maxDurationMs)&&budget.maxDurationMs>=1&&budget.maxDurationMs<=limits.maxDurationMs&&
     Number.isInteger(budget.maxConcurrent)&&budget.maxConcurrent>=1&&budget.maxConcurrent<=limits.maxConcurrent&&
     (budget.maxCost===null||(typeof budget.maxCost==="string"&&/^(0|[1-9][0-9]*)(\\.[0-9]+)?$/.test(budget.maxCost)));
    if(!record(request)||Object.keys(request).some(key=>!["capabilityId","action","resource","budget","effectClass"].includes(key))||
      !nonEmpty(request.capabilityId)||!nonEmpty(request.action)||request.action.includes("*")||
      !record(request.resource)||!["file","directory","https-origin","process","device","service","account","project"].includes(request.resource.resourceType)||
      !nonEmpty(request.resource.resourceId)||!validBudget)
     issues.push(issue("SCHEDULE_CAPABILITY_REQUEST_REQUIRED","External effects require an exact capability/action/resource and a finite valid budget.",id??null));
    else if(request.effectClass!==undefined&&request.effectClass!==task.effectClass)issues.push(issue("SCHEDULE_CAPABILITY_EFFECT_MISMATCH","Capability request effectClass must match the task.",id??null));
   }
  }
  for(const task of plan.tasks.filter(record))for(const dependency of Array.isArray(task.dependencies)?task.dependencies:[]){
   if(!ids.has(dependency))issues.push(issue("SCHEDULE_DEPENDENCY_MISSING","Dependency does not exist: "+dependency,task.operationId));
   if(dependency===task.operationId)issues.push(issue("SCHEDULE_DEPENDENCY_SELF","Task cannot depend on itself.",task.operationId));
  }
  if(!issues.length&&hasCycle(plan.tasks))issues.push(issue("SCHEDULE_DEPENDENCY_CYCLE","Execution dependency graph must be acyclic."));
 }
 return {valid:issues.length===0,issues,limits};
}
function leaseMatches(lease,request,now){
 return record(lease)&&lease.requestId===request.requestId&&lease.principalId===request.principalId&&
  lease.projectId===request.projectId&&lease.modelId===request.modelId&&lease.modelVersion===request.modelVersion&&
  lease.executionId===request.executionId&&lease.operationId===request.operationId&&
  lease.capabilityId===request.capabilityId&&lease.effectClass===request.effectClass&&lease.action===request.action&&
  equalJson(lease.resource,request.resource)&&lease.idempotencyKey===request.idempotencyKey&&
  Number.isFinite(Date.parse(lease.expiresAt))&&Date.parse(lease.expiresAt)>now&&
  Number.isInteger(lease.maxUses)&&lease.maxUses>=1&&lease.maxUses<=request.budget.maxUses&&
  Date.parse(lease.expiresAt)<=Date.parse(request.requestedAt)+request.budget.maxDurationMs;
}
function serialError(error){return {code:nonEmpty(error?.code)?error.code:"EXECUTOR_ERROR",message:nonEmpty(error?.message)?error.message:"Execution failed."}}
function event(events,clock,kind,operationId,details={}){events.push({sequence:events.length+1,occurredAt:new Date(clock()).toISOString(),kind,operationId,...details})}
function sleep(ms,signal){
 if(ms<=0)return Promise.resolve();
 return new Promise(resolve=>{const timer=setTimeout(done,ms);function done(){clearTimeout(timer);signal?.removeEventListener("abort",done);resolve()}if(signal?.aborted)done();else signal?.addEventListener("abort",done,{once:true})});
}
/**
 * Bounded DAG scheduler. Cancellation is cooperative: an executor must honor
 * AbortSignal. It is not a process sandbox and cannot kill a non-cooperative
 * callback; external effects still require a broker lease.
 */
export async function executeSchedule(plan,{execute,authorizeCapability,signal,limits:limitInput,clock=()=>Date.now()}={}){
 const checked=validateSchedulePlan(plan,limitInput);
 if(!checked.valid){const error=new Error("Execution plan validation failed.");error.name="ScheduleValidationError";error.code="SCHEDULE_PLAN_INVALID";error.issues=checked.issues;throw error}
 if(typeof execute!=="function")throw new TypeError("execute must be a trusted backend executor function.");
 if(typeof clock!=="function")throw new TypeError("clock must be a function.");
 const limits=checked.limits,start=clock(),globalController=new AbortController(),results=new Map(),events=[],pending=new Map(plan.tasks.map(task=>[task.operationId,task])),running=new Map();
 let usedMemory=0,usedCpu=0,totalRetries=0,globalTimedOut=false;
 const onExternalAbort=()=>globalController.abort(signal?.reason??new Error("Execution cancelled."));
 if(signal?.aborted)onExternalAbort();else signal?.addEventListener("abort",onExternalAbort,{once:true});
 const globalTimer=setTimeout(()=>{globalTimedOut=true;globalController.abort(new Error("Execution deadline exceeded."))},limits.maxDurationMs);
 const ordered=[...plan.tasks].sort((a,b)=>a.sequence-b.sequence||a.operationId.localeCompare(b.operationId));
 async function runTask(task){
  event(events,clock,"operation-started",task.operationId);
  for(let attempt=1;attempt<=task.maxRetries+1;attempt++){
   if(globalController.signal.aborted)return {operationId:task.operationId,status:globalTimedOut?"timed_out":"cancelled",attempts:attempt-1};
   const controller=new AbortController();let timedOut=false,timeoutHandle;
   const onAbort=()=>controller.abort(globalController.signal.reason);
   globalController.signal.addEventListener("abort",onAbort,{once:true});
   const aborted=new Promise(resolve=>controller.signal.addEventListener("abort",()=>resolve({status:timedOut||globalTimedOut?"timed_out":"cancelled"}),{once:true}));
   const timeout=new Promise(resolve=>{timeoutHandle=setTimeout(()=>{timedOut=true;controller.abort(new Error("Operation timeout."));resolve({status:"timed_out"})},task.timeoutMs)});
   const work=(async()=>{
    try{
     let capabilityLease=null;
     if(task.effectClass!=="none"){
      if(typeof authorizeCapability!=="function")return {status:"blocked",reason:"CAPABILITY_BROKER_UNAVAILABLE"};
      const request={...structuredClone(task.capabilityRequest),requestId:plan.executionId+":"+task.operationId+":attempt:"+attempt,
       principalId:plan.principalId,projectId:plan.projectId,modelId:plan.modelId,modelVersion:plan.modelVersion,
       executionId:plan.executionId,operationId:task.operationId,effectClass:task.effectClass,
       idempotencyKey:task.idempotencyKey??plan.executionId+":"+task.operationId,requestedAt:new Date(clock()).toISOString()};
      const decision=await authorizeCapability(request,{signal:controller.signal});
      if(!decision||decision.outcome!=="allow"||!nonEmpty(decision.grantId)||!leaseMatches(decision.lease,request,clock()))
       return {status:"blocked",reason:decision?.reasonCode??"CAPABILITY_DENIED"};
      capabilityLease=decision.lease;
     }
     if(controller.signal.aborted)return {status:timedOut?"timed_out":"cancelled"};
     const value=await execute(structuredClone(task),{signal:controller.signal,attempt,executionId:plan.executionId,capabilityLease,idempotencyKey:task.idempotencyKey??null});
     if(controller.signal.aborted)return {status:timedOut?"timed_out":"cancelled"};
     if(!jsonValue(value))return {status:"failed",error:{code:"EXECUTOR_RESULT_INVALID",message:"Executor result must be finite JSON data."}};
     return {status:"completed",value};
    }catch(error){return {status:"failed",error:serialError(error),retryable:error?.retryable===true,effectStatus:error?.effectStatus??"unknown"}}
   })();
   const outcome=await Promise.race([work,aborted,timeout]);
   clearTimeout(timeoutHandle);globalController.signal.removeEventListener("abort",onAbort);
   if(outcome.status==="completed")return {operationId:task.operationId,status:"completed",attempts:attempt,value:outcome.value};
   if(outcome.status==="blocked")return {operationId:task.operationId,status:"blocked",attempts:attempt,reason:outcome.reason};
   if(outcome.status==="cancelled"||outcome.status==="timed_out")return {operationId:task.operationId,status:outcome.status,attempts:attempt};
   const canRetry=outcome.status==="failed"&&outcome.retryable&&outcome.effectStatus==="not-applied"&&task.idempotent&&nonEmpty(task.idempotencyKey)&&attempt<=task.maxRetries&&totalRetries<limits.maxTotalRetries&&!globalController.signal.aborted;
   if(!canRetry)return {operationId:task.operationId,status:"failed",attempts:attempt,error:outcome.error};
   totalRetries++;event(events,clock,"operation-retry",task.operationId,{attempt:attempt+1,reason:outcome.error.code});
   await sleep(task.retryDelayMs??0,globalController.signal);
  }
  return {operationId:task.operationId,status:"failed",attempts:task.maxRetries+1,error:{code:"RETRY_LIMIT_REACHED",message:"Retry limit reached."}};
 }
 try{
  while(pending.size||running.size){
   if(globalController.signal.aborted){
    for(const [id] of pending){results.set(id,{operationId:id,status:"cancelled",attempts:0});pending.delete(id)}
    if(running.size)await Promise.all([...running.values()]);
    break;
   }
   let launched=false;
   for(const task of ordered){
    if(!pending.has(task.operationId))continue;
    const dependencyResults=task.dependencies.map(id=>results.get(id));
    if(dependencyResults.some(result=>result&&result.status!=="completed")){
     pending.delete(task.operationId);results.set(task.operationId,{operationId:task.operationId,status:"skipped",attempts:0,reason:"DEPENDENCY_NOT_COMPLETED"});event(events,clock,"operation-skipped",task.operationId);launched=true;continue;
    }
    if(!dependencyResults.every(result=>result?.status==="completed"))continue;
    if(running.size>=limits.maxConcurrent||usedMemory+task.resources.memoryBytes>limits.maxMemoryBytes||usedCpu+task.resources.cpuUnits>limits.maxCpuUnits)continue;
    pending.delete(task.operationId);usedMemory+=task.resources.memoryBytes;usedCpu+=task.resources.cpuUnits;
    const promise=runTask(task).then(result=>{
     results.set(task.operationId,result);
     event(events,clock,"operation-"+result.status,task.operationId,{attempts:result.attempts,reason:result.reason??result.error?.code??null});
     usedMemory-=task.resources.memoryBytes;usedCpu-=task.resources.cpuUnits;running.delete(task.operationId);
     return result;
    });
    running.set(task.operationId,promise);launched=true;
   }
   if(running.size)await Promise.race([...running.values()]);
   else if(pending.size&&!launched)throw new Error("Scheduler made no progress; dependency or resource state is inconsistent.");
  }
 }finally{
  clearTimeout(globalTimer);signal?.removeEventListener("abort",onExternalAbort);
 }
 const values=[...results.values()],completed=values.filter(x=>x.status==="completed").length;
 const failed=values.filter(x=>x.status==="failed").length,blocked=values.filter(x=>x.status==="blocked").length;
 const cancelled=values.filter(x=>x.status==="cancelled").length,timedOut=values.filter(x=>x.status==="timed_out").length;
 const skipped=values.filter(x=>x.status==="skipped").length;
 const status=globalTimedOut?"timed_out":signal?.aborted||cancelled?"cancelled":failed||blocked||timedOut||skipped?(completed?"partial":blocked?"blocked":timedOut?"timed_out":failed?"failed":"cancelled"):"completed";
 return {schema:"neuro-weave/schedule-result@0.1",executionId:plan.executionId,status,
  operations:ordered.map(task=>results.get(task.operationId)),events,
  summary:{total:plan.tasks.length,completed,failed,blocked,cancelled,timedOut,skipped,totalRetries,elapsedMs:Math.max(0,clock()-start)},
  limits:{...limits},resourceAccounting:{maxMemoryBytes:limits.maxMemoryBytes,maxCpuUnits:limits.maxCpuUnits,reservationsAreLogical:true}};
}
