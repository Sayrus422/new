import { validatePatchProposal } from "./patch-proposals.js";
import { previewPatchProposal } from "./patch-preview.js";
import { analyzePatchConflict } from "./patch-conflicts.js";
function rate(numerator,denominator){return denominator?Number((numerator/denominator).toFixed(4)):null}
function signature(operation){return operation.operation+":"+operation.kind+":"+operation.targetId}
/**
 * Evaluate a labelled, deterministic proposal corpus. This measures contract
 * and workflow behavior; it does not claim to measure a language model.
 */
export function evaluatePatchProposalBenchmark(cases){
 if(!Array.isArray(cases)||cases.length===0)throw new TypeError("Benchmark requires at least one labelled case.");
 const results=cases.map(item=>{
  if(!item||typeof item.id!=="string"||!item.expected||!["useful","invalid","ambiguous","stale"].includes(item.expected.kind))
   throw new TypeError("Every benchmark case requires an id and a supported expected.kind label.");
  const structural=validatePatchProposal(item.proposal);
  let preview=null,blocked=!structural.valid,errorCode=null;
  if(structural.valid){
   try{preview=previewPatchProposal(item.model,item.history,item.proposal);blocked=preview.status!=="ready"}
   catch(error){blocked=true;errorCode=error.code??"UNCLASSIFIED_ERROR"}
  }else errorCode=structural.issues[0]?.code??"PATCH_SCHEMA_INVALID";
  const conflict=structural.valid?analyzePatchConflict(item.model,item.history,item.proposal):null;
  const signatures=structural.valid?item.proposal.operations.map(signature).sort():[];
  const operationMatch=item.expected.kind!=="useful"||
    JSON.stringify(signatures)===JSON.stringify([...(item.expected.operationSignatures??[])].sort());
  const passed=item.expected.kind==="useful"?preview?.status==="ready"&&preview.validation?.valid===true&&operationMatch
    :item.expected.kind==="stale"?preview?.status==="stale"&&conflict?.status==="conflict"
    :blocked;
  const constraintPreserved=Boolean(preview?.status==="ready"&&preview.validation?.valid&&
    !(preview.constraintAnalysis?.constraints??[]).some(x=>x.status==="conflict"&&item.proposal.affectedConstraintIds.includes(x.constraintId)));
  return {id:item.id,expected:item.expected.kind,passed,structurallyValid:structural.valid,
   previewStatus:preview?.status??"blocked",errorCode,conflictStatus:conflict?.status??null,
   operationMatch,constraintPreserved};
 });
 const group=kind=>results.filter(item=>item.expected===kind);
 const useful=group("useful"),invalid=group("invalid"),ambiguous=group("ambiguous"),stale=group("stale");
 const expectedBlocked=[...invalid,...ambiguous];
 const falseProposals=expectedBlocked.filter(item=>item.previewStatus==="ready");
 return {
  schema:"neuro-weave/patch-evaluation@0.1",
  benchmarkKind:"deterministic-contract-fixtures",
  modelPerformanceClaim:false,
  caseCount:results.length,
  metrics:{
   schemaValidityRate:rate(results.filter(x=>x.structurallyValid).length,results.length),
   usefulProposalPassRate:rate(useful.filter(x=>x.passed).length,useful.length),
   invalidProposalAbstentionRate:rate(invalid.filter(x=>x.passed).length,invalid.length),
   ambiguousProposalAbstentionRate:rate(ambiguous.filter(x=>x.passed).length,ambiguous.length),
   staleConflictDetectionRate:rate(stale.filter(x=>x.passed).length,stale.length),
   constraintPreservationRate:rate(useful.filter(x=>x.passed&&x.constraintPreserved).length,useful.length),
   falseProposalRate:rate(falseProposals.length,expectedBlocked.length)
  },
  counts:{useful:useful.length,invalid:invalid.length,ambiguous:ambiguous.length,stale:stale.length,falseProposals:falseProposals.length},
  results
 };
}
