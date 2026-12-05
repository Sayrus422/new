# NeuroWeave Semantic Core

Zero-dependency JavaScript reference implementation of the initial NeuroWeave semantic model.

## Requirements
- Node.js 20+

## Run checks
```bash
npm run check
npm test
```

## Canonical model contract
The current format is `neuro-weave/model@0.1`. Its normative JSON Schema uses JSON Schema Draft 2020-12: `schema/neuro-weave-model.schema.json`. Compatibility rules are in `schema/COMPATIBILITY.md`.

The schema closes model, node, and relation objects to unknown fields. `metadata` and `node.properties` remain extensible JSON objects, except constraint payloads, which use three declared variants. `model.version` is the revision number of an individual model, not the schema version. An incompatible format change requires a new `schema` identifier and an explicit migration.

## API
```js
import { createModel, createNode, createRelation, validateModel } from "./src/index.js";
const model = createModel({
 id: "example", name: "Example Intent Field",
 nodes: [createNode({ id: "goal", type: "intent", label: "Deliver a safe result" }), createNode({ id: "resource", type: "entity", label: "Resource" })],
 relations: [createRelation({ id: "goal-resource", source: "goal", target: "resource", type: "requires" })]
});
console.log(validateModel(model));
```

The semantic validator remains dependency-free. The JSON Schema is the normative interchange contract for external schema validators; its vocabulary and structure are covered by the core test suite.

## Model migrations
The explicit migration registry is exported as `createMigrationRegistry` and `MigrationError`. See [MIGRATIONS.md](./MIGRATIONS.md) for path resolution, deterministic execution, data-loss diagnostics, and examples. No production migration is registered until a previous released schema exists.

## Provenance and change history
Model history is stored in a separate `neuro-weave/history@0.1` envelope so the canonical `neuro-weave/model@0.1` contract remains backward-compatible. Use `createModelHistory`, `createModelEvent`, `appendModelEvent`, and `validateModelHistory`; see `schema/neuro-weave-history.schema.json`.

## Public API
See [API.md](./API.md) for the stable export surface, method contracts, and error-code catalog.

## Causal intelligence
The first analysis API is `analyzeReachability(model, { initialStateIds })`. It never infers initial states. Transition nodes that produce states must declare `properties.activation` as `any` (OR) or `all` (AND); unresolved semantics yield an `incomplete` result instead of false unreachable claims.

Detailed assumptions and limits are in [REACHABILITY.md](./REACHABILITY.md).

The next causal-analysis API is `analyzeCausalCycles(model)`; it reports SCCs and distinguishes bounded cycles, unverified termination declarations, missing policies, mixed policies, and invalid policies.

Detailed SCC classification and cycle policy semantics are in [CYCLES.md](./CYCLES.md).

The path explanation API is `explainCausalPath(model, { from, to, relationTypes, maxAlternatives })`; it returns deterministic shortest paths and explains the tie-break rule. Default relation filter is `causes`, keeping causation distinct from dependency.

Detailed path selection, alternative limits, and interpretation boundaries are in [PATHS.md](./PATHS.md).

The impact analysis API is `analyzeImpact(model, { nodeId })` or `analyzeImpact(model, { relationId })`; it traces downstream dependency relations and separately reports affected constraints and observations.

Detailed traversal rules and interpretation limits are in [IMPACT.md](./IMPACT.md).

The constraint analyzer is `analyzeConstraintConflicts(model)`. It checks required causal paths against explicit blocks and does not execute or guess guard expressions.

Formal constraint rules and guard limitations are in [CONSTRAINTS.md](./CONSTRAINTS.md).

All model, analysis, migration, and history diagnostics follow the shared contract documented in [DIAGNOSTICS.md](./DIAGNOSTICS.md).

Remediation is proposal-only: `generateRemediationProposals` creates suggestions requiring approval, and `reviewRemediationProposal` records a decision. Neither function changes the model or executes patches.

Proposal generation and review boundaries are documented in [REMEDIATION.md](./REMEDIATION.md).

Scenario contracts now use `createScenario` and `validateScenario` with explicit Given initial states, ordered When transition requests, Then assertions, and logical tick limits. The schema and semantics are documented in [SCENARIOS.md](./SCENARIOS.md).

Scenario authoring rules are documented in [SCENARIOS.md](./SCENARIOS.md).

The first simulation runtime is `simulateScenario(model, scenario)`. It executes only declared transition requests against in-memory state sets, uses logical ticks, and performs no external side effects. See [SIMULATION.md](./SIMULATION.md).

Simulation semantics and execution limits are documented in [SIMULATION.md](./SIMULATION.md).

Simulation results now include an immutable provenance-linked execution trace and logical timeline. Standalone trace construction and validation are available through `createExecutionTrace` and `validateExecutionTrace`. See [TRACE.md](./TRACE.md).

Execution trace schema and provenance semantics are documented in [TRACE.md](./TRACE.md).

Intent-to-test evidence coverage is provided by `buildEvidenceMap`; see [EVIDENCE.md](./EVIDENCE.md) and `schema/neuro-weave-evidence-map.schema.json`.

Resource budgets and interval analysis are documented in [RESOURCES.md](./RESOURCES.md).

Counterfactual exploration is documented in [COUNTERFACTUAL.md](./COUNTERFACTUAL.md).

The Uncertainty Surface combines simulation, evidence, resource and constraint uncertainty without collapsing unknown, indeterminate, unproven, conflicting and stale into one score. See [UNCERTAINTY.md](./UNCERTAINTY.md).

Intent preservation and semantic drift detection are provided by `createIntentBaseline`, `validateIntentBaseline` and `analyzeIntentDrift`. The design, API boundaries and limitations are documented in [INTENT-DRIFT.md](./INTENT-DRIFT.md), with normative baseline and result schemas under `schema/`.

The platform-neutral compiler boundary is specified in [IR.md](./IR.md) with the normative [NeuroWeave IR 0.1 schema](./schema/neuro-weave-ir.schema.json). Four-Rail IR keeps dataflow, execution order, causal justification and evidence/provenance independently addressable. `lowerModelToIR(model, options?)` provides the initial deterministic, fail-closed lowering implementation; `verifyIR(ir)` checks the IR 0.1 structural contract and cross-references, including dependency acyclicity and fail-closed execution readiness. It does not claim complete JSON Schema Draft 2020-12 validation. A restricted side-effect-free reference backend is available through `executeIR(ir, options?)` and `getReferenceBackendCapabilities()`; see [REFERENCE-BACKEND.md](./REFERENCE-BACKEND.md). It is not a full transition runtime and rejects unsupported opcodes.


Deterministic execution replay is provided by `createExecutionReplay`, `verifyExecutionReplay` and `replayExecution`. Replay envelopes bind the exact IR, backend, execution configuration, event sequence and provenance. The current reference profile is side-effect-free, so replay can recompute and compare the result without external actions. See [REPLAY.md](./REPLAY.md).
