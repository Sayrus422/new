import test from "node:test";
import assert from "node:assert/strict";
import {buildPatchProposalBenchmarkCases} from "../benchmark/patch-proposal-cases.js";
import {evaluatePatchProposalBenchmark} from "../src/patch-evaluation.js";
test("deterministic proposal benchmark scores valid, invalid, ambiguous and stale cases",()=>{
 const result=evaluatePatchProposalBenchmark(buildPatchProposalBenchmarkCases());
 assert.equal(result.schema,"neuro-weave/patch-evaluation@0.1");
 assert.equal(result.benchmarkKind,"deterministic-contract-fixtures");
 assert.equal(result.modelPerformanceClaim,false);
 assert.equal(result.caseCount,5);
 assert.equal(result.metrics.usefulProposalPassRate,1);
 assert.equal(result.metrics.invalidProposalAbstentionRate,1);
 assert.equal(result.metrics.ambiguousProposalAbstentionRate,1);
 assert.equal(result.metrics.staleConflictDetectionRate,1);
 assert.equal(result.metrics.constraintPreservationRate,1);
 assert.equal(result.metrics.falseProposalRate,0);
});
test("benchmark rejects missing or unsupported labels instead of silently scoring them",()=>{
 assert.throws(()=>evaluatePatchProposalBenchmark([]),/at least one/);
 assert.throws(()=>evaluatePatchProposalBenchmark([{id:"bad",expected:{kind:"unknown"}}]),/supported expected.kind/);
});
