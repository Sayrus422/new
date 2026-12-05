# Public API Contract

Package: `@vornexis/neuro-weave-core`  
Runtime: Node.js 20+  
Module format: JavaScript ESM  
Runtime dependencies: none

## Public exports

| Export | Contract |
|---|---|
| `createModel(input)` | Creates a canonical `neuro-weave/model@0.1` document. |
| `createNode(input)` | Creates a typed model node. |
| `createRelation(input)` | Creates a typed model relation. |
| `modelVocabulary` | Frozen node and relation vocabularies. |
| `validateModel(model)` | Validates model structure and semantics; returns `{ valid, issues, summary }`. |
| `buildAdjacency(relations, options?)` | Builds directed adjacency by relation type. |
| `findPath(relations, from, to, options?)` | Finds a shortest node-ID path or returns null. |
| `findCycles(relations, options?)` | Finds directed cycles for the requested relation types. |
| `analyzeReachability(model, { initialStateIds })` | Computes structural state reachability from explicit initial states. |
| `analyzeCausalCycles(model)` | Finds strongly connected causal components and classifies declared cycle policies. |
| `explainCausalPath(model, options)` | Returns shortest causal paths, relation/node details, alternatives, and selection rationale. |
| `analyzeImpact(model, options)` | Computes downstream node, constraint, and observation impact. |
| `analyzeConstraintConflicts(model)` | Checks supported constraints against structural paths and explicit blocks. |
| `createDiagnostic(input)` | Creates a canonical structured diagnostic. |
| `normalizeDiagnostic(input)` | Adapts legacy `message`/`elementIds` diagnostics to the canonical shape. |
| `validateDiagnostic(input)` | Returns a diagnostic validation report. |
| `createMigrationRegistry(options?)` | Creates an isolated directed model migration registry. |
| `MigrationError` | Migration error class with stable `code` and `details`. |
| `createModelHistory(input)` | Creates an immutable `neuro-weave/history@0.1` envelope. |
| `createModelEvent(input)` | Creates an attributable model-change event. |
| `appendModelEvent(history, event)` | Returns a new append-only history snapshot. |
| `validateModelHistory(history)` | Validates history event order, provenance, and version chain. |
| `HistoryError` | History error class with stable `code` and `details`. |
| `generateRemediationProposals(diagnostics, options?)` | Generates review-only remediation proposals; never applies changes. |
| `reviewRemediationProposal(proposal, decision)` | Records explicit approval or rejection; does not execute the proposal. |
| `validateRemediationProposal(proposal)` | Validates the proposal envelope and non-executable 0.1 contract. |
| `createScenario(input)` | Creates a typed Given/When/Then scenario specification. |
| `validateScenario(scenario, model?)` | Validates scenario structure and optional model cross-references. |
| `simulateScenario(model, scenario)` | Runs bounded deterministic simulation and returns state results, diagnostics, and an execution trace. |
| `createExecutionTrace(model, scenario, simulation)` | Builds an immutable provenance-linked execution trace and logical timeline. |
| `validateExecutionTrace(trace, model?, scenario?)` | Validates event order, timeline coverage, and optional source references. |
| `buildEvidenceMap(model, { scenarios, simulations, links })` | Maps Intent acceptance criteria to scenario assertions and immutable trace events; distinguishes covered, failed, indeterminate, and unproven. |
| `createResourceProfile(input)` | Creates an immutable, version-bound resource budget/measurement profile. |
| `validateResourceProfile(profile, model?, scenario?)` | Validates resource dimensions, intervals, provenance and source references. |
| `analyzeResourceBudget(model, scenario, simulation, profile)` | Computes interval resource envelopes and separates within/exceeded/indeterminate/unproven. |
| `createCounterfactualBranch(model, baseScenario, baseSimulation, options)` | Creates an isolated branch from typed scenario interventions and a validated shared-prefix checkpoint. |
| `validateCounterfactualCheckpoint(checkpoint, model, branchScenario, baseScenario?)` | Validates model/runtime/prefix identity and checkpoint digest. |
| `simulateCounterfactualBranch(model, branch)` | Reuses an exact shared prefix or safely falls back to full simulation. |
| `compareCounterfactualBranches(model, baseScenario, baseSimulation, branchResults)` | Compares first divergence, state/transition deltas, assertions and causal witnesses. |
| `buildUncertaintySurface(model, sources?)` | Aggregates typed uncertainty and exposes `true`/`false`/`unknown` assertion states with source uncertainty IDs; traces deterministic impact propagation without a confidence score. |
| `createIntentBaseline(model, sources?)` | Creates an immutable, content-addressed Intent contract/semantic/evidence baseline. |
| `validateIntentBaseline(baseline, model?)` | Verifies baseline identity/digest and optional model lineage. |
| `analyzeIntentDrift(baseline, currentModel, sources?)` | Reports per-Intent preservation, violation, uncertainty or out-of-scope status with typed drift events. |\n| `lowerModelToIR(model, options?)` | Lowers a validated canonical model, optional scenarios and resource profiles into deterministic Four-Rail IR; returns `lowered`, `analysis-only` or `failed` with structured diagnostics. |\n| `verifyIR(ir)` | Verifies IR 0.1 structural and cross-reference invariants; returns `{ valid, executable, status, issues, summary }`. It is not a complete JSON Schema validator. |
| `executeIR(ir, options?)` | Executes a verified, executable IR using the restricted side-effect-free reference backend; returns `completed`, `blocked` or `rejected`. |
| `getReferenceBackendCapabilities()` | Returns the immutable IR schema/opcode capability profile of the reference backend. |
| `createExecutionReplay(ir, executionResult)` | Creates a versioned, content-addressed replay envelope from a completed reference execution. |
| `verifyExecutionReplay(ir, replay)` | Verifies replay identity, digest, exact IR binding, deterministic result, event order and provenance. |
| `replayExecution(ir, replay)` | Reconstructs the recorded result using the side-effect-free reference profile; rejects divergence. |
| `NeuroWeaveError` | Shared base error class with stable `code` and `details`. |

## Diagnostic contract

Canonical diagnostics contain `code`, `severity`, `explanation`, `affectedIds`, `trace: { nodeIds, relationIds }`, and `remediation`. Model validation retains `message` and `elementIds` aliases for compatibility. Migration diagnostics additionally retain `path` and `migration`; history validation issues retain `details`.

## Important analysis boundaries

- Reachability and path search are structural; they do not prove runtime execution.
- Cycle declarations are not termination proofs.
- Impact analysis is a structural estimate.
- Guard/effect expressions are not evaluated by simulation 0.1. Affected cases are marked indeterminate.
- Capability presence is not authorization; transitions requiring capabilities remain indeterminate until an explicit grant contract exists.
- Remediation proposals require human approval. Schema 0.1 prohibits executable changes and the package has no apply API.
- Execution traces record simulator evidence, not proof of real-world causality.

## Stable diagnostic/error codes

### Graph
`GRAPH_RELATIONS_INVALID`, `GRAPH_RELATION_INVALID`, `GRAPH_RELATION_TYPES_INVALID`, `GRAPH_ENDPOINT_INVALID`.

### Causal analysis
`INITIAL_STATES_REQUIRED`, `INITIAL_STATES_INVALID`, `INITIAL_STATE_NOT_FOUND`, `TRANSITION_INPUTS_UNDEFINED`, `TRANSITION_ACTIVATION_UNDEFINED`, `CYCLE_POLICY_MISSING`, `CYCLE_POLICY_MIXED`, `CYCLE_POLICY_INVALID`, `CYCLE_TERMINATION_UNVERIFIED`, `PATH_ENDPOINT_INVALID`, `PATH_RELATION_TYPES_INVALID`, `PATH_ALTERNATIVE_LIMIT_INVALID`, `PATH_NOT_FOUND`.

### Impact and constraints
`IMPACT_TARGET_INVALID`, `IMPACT_RELATION_TYPES_INVALID`, `IMPACT_OPTIONS_INVALID`, `IMPACT_NODE_NOT_FOUND`, `IMPACT_RELATION_NOT_FOUND`, `CONSTRAINT_PATH_BLOCKED`, `CONSTRAINT_GUARD_UNRESOLVED`.

### Simulation
`SIM_TRANSITION_INPUTS_UNDEFINED`, `SIM_TRANSITION_NOT_READY`, `SIM_TRANSITION_BLOCKED_BY_CONSTRAINT`, `SIM_BLOCK_GUARD_UNRESOLVED`, `SIM_CAPABILITY_CONTEXT_MISSING`, `SIM_RELATION_SEMANTICS_UNRESOLVED`.

### Trace
`TRACE_INPUT_INVALID`, `TRACE_GENERATION_INVALID`, `TRACE_EVENT_SEQUENCE_INVALID`, `TRACE_TICK_ORDER_INVALID`, `TRACE_TIMELINE_COVERAGE_INVALID`, `TRACE_MODEL_REFERENCE_MISMATCH`, `TRACE_SCENARIO_REFERENCE_MISMATCH`.

## Compatibility policy

Public export names and error codes are stable within package minor version 0.1. Breaking API or data-contract changes require a documented version transition and migration. New optional API surface may be added without changing existing behavior. Unknown input properties are rejected by model/node/relation factories.

## Verification

Run `npm run check` and `npm test`. GitHub Actions runs syntax checks and the complete Node.js test suite.


## Reference backend

- `getReferenceBackendCapabilities()` returns the immutable backend profile, supported IR schema/opcodes, deterministic scheduling mode and side-effect declaration.
- `executeIR(ir, options?)` verifies IR before execution and returns a structured result. Options are `entrypointIds`, `grantedCapabilities` and `maxOperationCount`.
- The initial backend supports only `state.read`, `capability.require`, `relation.evaluate` and `observation.record`. It rejects the whole module if any operation uses an unsupported opcode.
- The backend is side-effect-free. It does not evaluate guards/effects, execute transitions, perform external I/O, or claim that a relation fact proves real-world causality.
- See [REFERENCE-BACKEND.md](./REFERENCE-BACKEND.md) for scheduling, capability and result semantics.


## Deterministic replay

- `createExecutionReplay(ir, executionResult)` creates a content-addressed replay record from a completed reference execution.
- `verifyExecutionReplay(ir, replay)` checks replay identity, digest, exact IR/backend binding and full deterministic result equivalence.
- `replayExecution(ir, replay)` reconstructs the result only when validation succeeds. The current reference profile performs no external I/O or side effects.
- Replay records intentionally contain no wall-clock timestamp; equal execution inputs produce equal replay IDs.
