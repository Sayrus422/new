# Public API Contract

Package: `@vornexis/neuro-weave-core`
Runtime: Node.js 20+
Module format: JavaScript ESM
Runtime dependencies: none

## Public exports

| Export | Contract |
|---|---|
| `createModel(input)` | Creates a cloned `neuro-weave/model@0.1` document. |
| `createNode(input)` | Creates a cloned, typed node. |
| `createRelation(input)` | Creates a cloned, typed relation. |
| `modelVocabulary` | Frozen lists of supported node and relation types. |
| `validateModel(model)` | Returns `{ valid, issues, summary }`; does not mutate input. |
| `buildAdjacency(relations, options?)` | Returns a Map from source ID to target IDs. |
| `findPath(relations, from, to, options?)` | Returns a shortest node-ID path or null. |
| `findCycles(relations, options?)` | Returns detected directed cycles. |
| `analyzeReachability(model, { initialStateIds })` | Computes state reachability only from an explicit non-empty initial-state set. |
| `analyzeCausalCycles(model)` | Finds strongly connected causal components and classifies declared cycle policies without claiming termination proofs. |
| `explainCausalPath(model, options)` | Returns a shortest directed path, ordered relation/node details, deterministic shortest alternatives, and selection rationale. |
| `analyzeImpact(model, options)` | Computes downstream node, constraint, and observation impact for one changed node or relation. |
| `analyzeConstraintConflicts(model)` | Checks supported constraint kinds against structural paths and explicit block relations; guarded blocks remain unresolved. |
| `analyzeConstraintConflicts(model)` | Checks supported constraint kinds against structural paths and explicit block relations; guarded blocks remain unresolved. |
  
Impact-analysis error codes: `IMPACT_TARGET_INVALID`, `IMPACT_RELATION_TYPES_INVALID`, `IMPACT_OPTIONS_INVALID`, `IMPACT_NODE_NOT_FOUND`, `IMPACT_RELATION_NOT_FOUND`.
  
Reachability diagnostic codes: `INITIAL_STATES_REQUIRED`, `INITIAL_STATES_INVALID`, `INITIAL_STATE_NOT_FOUND`, `TRANSITION_INPUTS_UNDEFINED`, `TRANSITION_ACTIVATION_UNDEFINED`. Cycle-analysis diagnostic codes: `CYCLE_POLICY_MISSING`, `CYCLE_POLICY_MIXED`, `CYCLE_POLICY_INVALID`, `CYCLE_TERMINATION_UNVERIFIED`. Path-explanation diagnostic codes: `PATH_ENDPOINT_INVALID`, `PATH_RELATION_TYPES_INVALID`, `PATH_ALTERNATIVE_LIMIT_INVALID`, `PATH_NOT_FOUND`. The result includes `analysisKind: "structural"`; it does not evaluate guards, effects, timers, or runtime capabilities. Simulation diagnostic codes: `SIM_TRANSITION_INPUTS_UNDEFINED`, `SIM_TRANSITION_NOT_READY`, `SIM_TRANSITION_BLOCKED_BY_CONSTRAINT`, `SIM_BLOCK_GUARD_UNRESOLVED`, `SIM_CAPABILITY_CONTEXT_MISSING`, `SIM_RELATION_SEMANTICS_UNRESOLVED`.
| `createMigrationRegistry(options?)` | Creates an isolated directed migration registry. |
| `MigrationError` | Error class with stable `code` and `details`. |
| `createModelHistory(input)` | Creates an immutable `neuro-weave/history@0.1` envelope. |
| `createModelEvent(input)` | Creates an immutable, attributable model-change event. |
| `appendModelEvent(history, event)` | Returns a new immutable history snapshot; never mutates the source. |
| `validateModelHistory(history)` | Returns `{ valid, issues }`. |
| `HistoryError` | Error class with stable `code` and `details`. |
| `NeuroWeaveError` | Shared base error class with stable `code` and `details`. |
| `createDiagnostic(input)` | Creates a validated structured diagnostic. |
| `normalizeDiagnostic(input)` | Converts legacy message/elementIds diagnostics to the canonical contract. |
| `validateDiagnostic(input)` | Returns a validation report for a diagnostic object. |
| `generateRemediationProposals(diagnostics, options?)` | Generates review-only proposals; never applies model changes. |
| `reviewRemediationProposal(proposal, decision)` | Records explicit approval/rejection; does not execute the proposal. |
| `validateRemediationProposal(proposal)` | Validates the proposal envelope and enforces the non-executable 0.1 contract. |
| `createScenario(input)` | Creates a typed Given/When/Then scenario specification. |
| `validateScenario(scenario, model?)` | Validates scenario structure and, when supplied, cross-references against a model. |
| `simulateScenario(model, scenario)` | Runs bounded deterministic transition requests; emits causal witness certificates and distinguishes indeterminate semantics. |

## Error contract

All thrown core errors extend `NeuroWeaveError`. Consumers should branch on `error.code`, not localized or mutable message text.

### Model factory codes
`MODEL_INPUT_INVALID`, `MODEL_FIELD_UNKNOWN`, `MODEL_ID_INVALID`, `MODEL_NAME_INVALID`, `MODEL_VERSION_INVALID`, `MODEL_NODES_INVALID`, `MODEL_RELATIONS_INVALID`, `MODEL_METADATA_INVALID`, `NODE_INPUT_INVALID`, `NODE_FIELD_UNKNOWN`, `NODE_ID_INVALID`, `NODE_TYPE_UNSUPPORTED`, `NODE_LABEL_INVALID`, `NODE_PROPERTIES_INVALID`, `NODE_PROVENANCE_INVALID`, `RELATION_INPUT_INVALID`, `RELATION_FIELD_UNKNOWN`, `RELATION_ID_INVALID`, `RELATION_SOURCE_INVALID`, `RELATION_TARGET_INVALID`, `RELATION_TYPE_UNSUPPORTED`, `RELATION_SCOPE_INVALID`, `RELATION_TEMPORAL_POLICY_INVALID`, `RELATION_PROVENANCE_INVALID`, `RELATION_GUARD_INVALID`, `RELATION_EFFECT_INVALID`.

### Graph codes
`GRAPH_RELATIONS_INVALID`, `GRAPH_RELATION_INVALID`, `GRAPH_RELATION_TYPES_INVALID`, `GRAPH_ENDPOINT_INVALID`.

### Migration codes
`MIGRATION_DEFINITION_INVALID`, `MIGRATION_DUPLICATE`, `MIGRATION_SOURCE_INVALID`, `MIGRATION_TARGET_INVALID`, `MIGRATION_RESULT_INVALID`, `MIGRATION_TARGET_MISMATCH`, `MIGRATION_DIAGNOSTIC_INVALID`, `MIGRATION_DATA_LOSS_UNACKNOWLEDGED`, `MIGRATION_NOT_DETERMINISTIC`, `MIGRATION_OUTPUT_INVALID`, `MIGRATION_PATH_NOT_FOUND`, `MIGRATION_PATH_AMBIGUOUS`.

### History codes
`HISTORY_EVENT_SHAPE_INVALID`, `HISTORY_EVENT_ID_INVALID`, `HISTORY_EVENT_VERSION_INVALID`, `HISTORY_TIMESTAMP_INVALID`, `HISTORY_ACTOR_INVALID`, `HISTORY_PROVENANCE_INVALID`, `HISTORY_ACTION_INVALID`, `HISTORY_CHANGES_INVALID`, `HISTORY_CHANGE_INVALID`, `HISTORY_PREVIOUS_EVENT_INVALID`, `HISTORY_SCHEMA_UNSUPPORTED`, `HISTORY_MODEL_ID_INVALID`, `HISTORY_VERSION_INVALID`, `HISTORY_SHAPE_INVALID`, `HISTORY_FIELD_UNKNOWN`, `HISTORY_SEQUENCE_INVALID`, `HISTORY_MODEL_MISMATCH`, `HISTORY_VERSION_GAP`, `HISTORY_CHAIN_BROKEN`, `HISTORY_EVENT_DUPLICATE`, `HISTORY_CURRENT_VERSION_MISMATCH`, `HISTORY_INVALID`, `HISTORY_VERSION_CONFLICT`, `HISTORY_APPEND_INVALID`.

## Validation issue codes

`validateModel` returns stable issue codes including: `MODEL_SHAPE_INVALID`, `MODEL_SCHEMA_UNSUPPORTED`, `MODEL_FIELD_UNKNOWN`, `MODEL_FIELD_MISSING`, `MODEL_ID_INVALID`, `MODEL_NAME_INVALID`, `MODEL_VERSION_INVALID`, `MODEL_NODES_INVALID`, `MODEL_RELATIONS_INVALID`, `MODEL_METADATA_INVALID`, `NODE_SHAPE_INVALID`, `NODE_FIELD_UNKNOWN`, `NODE_FIELD_MISSING`, `NODE_ID_INVALID`, `NODE_TYPE_UNKNOWN`, `NODE_LABEL_INVALID`, `NODE_PROPERTIES_INVALID`, `NODE_PROVENANCE_INVALID`, `RELATION_SHAPE_INVALID`, `RELATION_FIELD_UNKNOWN`, `RELATION_FIELD_MISSING`, `RELATION_FIELD_INVALID`, `RELATION_TYPE_UNKNOWN`, `RELATION_GUARD_INVALID`, `RELATION_EFFECT_INVALID`, `NODE_ID_DUPLICATE`, `RELATION_ID_DUPLICATE`, `RELATION_ENDPOINT_MISSING`, `RELATION_TYPE_INCOMPATIBLE`, `CONSTRAINT_SHAPE_INVALID`, `CONSTRAINT_ENDPOINT_MISSING`, `CONSTRAINT_CAUSAL_PATH_MISSING`, `CONSTRAINT_CAPABILITY_MISSING`, `CONSTRAINT_VALUE_INVALID`, `CAUSAL_CYCLE_REVIEW`.

## Compatibility policy

Public export names and error codes are stable within package minor version 0.1. Breaking API or data-contract changes require a documented version transition and migration. New optional API surface may be added without changing existing behavior. Unknown input properties are rejected by model/node/relation factories.

## Verification

Run `npm run check` and `npm test`. The API contract tests assert the complete export list, error inheritance, factory error codes, graph input errors, and model validation behavior.
\n| `createExecutionTrace(model, scenario, simulation)` | Builds an immutable provenance-linked execution trace and logical timeline. |\n| `validateExecutionTrace(trace, model?, scenario?)` | Validates event order, timeline coverage, and optional source references. |\n