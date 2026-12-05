import { buildPatchProposalBenchmarkCases } from "../benchmark/patch-proposal-cases.js";
import { evaluatePatchProposalBenchmark } from "../src/patch-evaluation.js";
const result=evaluatePatchProposalBenchmark(buildPatchProposalBenchmarkCases());
process.stdout.write(JSON.stringify(result,null,2)+"\n");
const requiredPerfect=["usefulProposalPassRate","invalidProposalAbstentionRate","ambiguousProposalAbstentionRate","staleConflictDetectionRate","constraintPreservationRate"];
if(requiredPerfect.some(key=>result.metrics[key]!==1)||result.metrics.falseProposalRate!==0)process.exitCode=1;
