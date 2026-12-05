export { createModel, createNode, createRelation, modelVocabulary } from "./model.js";
export { NeuroWeaveError } from "./errors.js";
export { createDiagnostic, normalizeDiagnostic, validateDiagnostic } from "./diagnostics.js";
export { generateRemediationProposals, reviewRemediationProposal, validateRemediationProposal } from "./remediation.js";
export { createScenario, validateScenario } from "./scenario.js";
export { simulateScenario } from "./simulation.js";
export { validateModel } from "./validator.js";
export { createMigrationRegistry, MigrationError } from "./migrations.js";
export { createModelHistory, createModelEvent, appendModelEvent, validateModelHistory, HistoryError } from "./history.js";
export { buildAdjacency, findPath, findCycles } from "./graph.js";
export { analyzeReachability } from "./reachability.js";
export { analyzeCausalCycles } from "./cycle-analysis.js";
export { explainCausalPath } from "./path-explanation.js";
export { analyzeImpact } from "./impact-analysis.js";
export { analyzeConstraintConflicts } from "./constraint-conflicts.js";
export { createExecutionTrace, validateExecutionTrace } from "./trace.js";
export { buildEvidenceMap } from "./evidence.js";
export { createResourceProfile, validateResourceProfile, analyzeResourceBudget } from "./resources.js";
export { createCounterfactualBranch, validateCounterfactualCheckpoint, simulateCounterfactualBranch, compareCounterfactualBranches } from "./counterfactual.js";
export { buildUncertaintySurface } from "./uncertainty.js";
export { createIntentBaseline, validateIntentBaseline, analyzeIntentDrift } from "./intent-drift.js";
export { lowerModelToIR } from "./lowering.js";

export { verifyIR } from "./ir-verifier.js";

export { executeIR, getReferenceBackendCapabilities } from "./reference-backend.js";

export { createExecutionReplay, verifyExecutionReplay, replayExecution } from "./replay.js";
