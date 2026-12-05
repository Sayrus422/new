import { buildPatchProposalBenchmarkCases } from "../benchmark/patch-proposal-cases.js";
import { evaluatePatchProposalBenchmark } from "../src/patch-evaluation.js";
const result=evaluatePatchProposalBenchmark(buildPatchProposalBenchmarkCases());
process.stdout.write(JSON.stringify(result,null,2)+"\n");
if(Object.values(result.metrics).some(value=>value!==null&&value<1))process.exitCode=1;
