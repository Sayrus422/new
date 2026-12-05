import test from "node:test";
import assert from "node:assert/strict";
import * as api from "../src/index.js";
const expected = [
  "HistoryError", "MigrationError", "NeuroWeaveError",
  "analyzeReachability",
  "analyzeCausalCycles",
  "explainCausalPath",
  "analyzeImpact",
  "createDiagnostic", "normalizeDiagnostic", "validateDiagnostic",
  "generateRemediationProposals", "reviewRemediationProposal", "validateRemediationProposal",
  "createScenario", "validateScenario",
  "createExecutionTrace", "validateExecutionTrace",
  "buildEvidenceMap",
  "createResourceProfile", "validateResourceProfile", "analyzeResourceBudget",
  "createCounterfactualBranch", "validateCounterfactualCheckpoint", "simulateCounterfactualBranch", "compareCounterfactualBranches",
  "buildUncertaintySurface",
  "createIntentBaseline", "validateIntentBaseline", "analyzeIntentDrift",
  "lowerModelToIR", "verifyIR", "executeIR", "getReferenceBackendCapabilities", "createExecutionReplay", "verifyExecutionReplay", "replayExecution",
  "simulateScenario",
  "analyzeConstraintConflicts",
  "appendModelEvent", "buildAdjacency", "createMigrationRegistry",
  "createModel", "createModelEvent", "createModelHistory", "createNode",
  "createRelation", "findCycles", "findPath", "modelVocabulary",
  "validateModel", "validateModelHistory"
].sort();
test("public ESM export surface matches the documented API contract", () => assert.deepEqual(Object.keys(api).sort(), expected));
test("specialized public errors inherit the shared base error", () => {
  assert.equal(Object.getPrototypeOf(api.MigrationError.prototype), api.NeuroWeaveError.prototype);
  assert.equal(Object.getPrototypeOf(api.HistoryError.prototype), api.NeuroWeaveError.prototype);
});
test("public vocabulary is frozen and contains the declared node/relation types", () => {
  assert.equal(Object.isFrozen(api.modelVocabulary), true);
  assert.deepEqual(api.modelVocabulary.nodeTypes, ["intent","entity","state","transition","constraint","observation","capability"]);
  assert.deepEqual(api.modelVocabulary.relationTypes, ["causes","permits","requires","blocks","transforms","observes","compensates","depends-on"]);
});
