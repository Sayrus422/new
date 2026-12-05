# NeuroWeave Intermediate Representation — specification 0.1

**Status:** IR 0.1 specification and normative Draft 2020-12 schema are published. A deterministic model-to-IR lowering compiler is implemented as an initial candidate in `src/lowering.js`; its first test suite covers model validation, Four-Rail lowering, source references, scenarios, resources and fail-closed unresolved semantics. A fail-closed semantic verifier is implemented in `src/ir-verifier.js`; a restricted, side-effect-free reference backend is implemented in `src/reference-backend.js`; it executes only an explicitly declared opcode subset and rejects all unsupported opcodes before execution. The verifier checks IR 0.1 identity/digest, typed symbol/port references, operation and entrypoint uniqueness, dependency integrity and acyclicity, capability references, source maps, observability/evidence links, unresolved bindings and resource-bound readiness. It is not a full JSON Schema Draft 2020-12 validator. The schema is structurally tested; an independent Draft 2020-12 validator is not yet integrated.

## 1. Purpose

NeuroWeave IR is a deterministic, platform-neutral semantic execution contract between the canonical model and a backend/runtime. It is not a pretty-printed model, a generic AST, or generated source code.

The IR must preserve four independent forms of meaning. They must never be collapsed into one generic graph edge:

1. **Dataflow** — typed values read and produced by operations.
2. **Execution order** — which operations must complete before another operation may run.
3. **Causal justification** — which model states and causal relations justify an operation and which states/relations it may produce.
4. **Evidence and provenance** — which source model elements, scenario steps, assertions, observations and trace events explain or verify the operation.

This is the proposed **Four-Rail IR**. Its purpose is to prevent a backend optimization from preserving the output shape while silently discarding why an operation was permitted, what claim it was intended to satisfy, or how the result can be inspected.

## 2. Version and identity

- Schema identifier: `neuro-weave/ir@0.1`.
- IR schema version is independent from canonical model revision and scenario revision.
- Every module binds to an exact `sourceModelRef` containing model ID, schema, revision and canonical SHA-256 digest.
- Optional scenario references also include exact schema, revision and digest.
- `irDigest` is SHA-256 over canonical JSON for the complete module payload with `irId` and `irDigest` omitted.
- `irId` is derived from the module digest; it is not a mutable display name.
- Object and array order is deterministic where order is semantically meaningful. Unordered sets are sorted by stable ID before serialization.
- JSON numbers are not used for decimal resource quantities. Decimal quantities are canonical decimal strings plus an explicit unit.

A model with the same ID and revision but different content is a different source artifact. A backend must reject an IR whose source digest does not match the model it is asked to execute or debug.

## 3. Module envelope

The 0.1 module contains:

- `types` — the closed type vocabulary used by symbols and operation ports;
- `symbols` — stable references to Intent, Entity, State, Transition, Constraint, Observation and Capability declarations;
- `operations` — typed operation records;
- `entrypoints` — externally invokable or scenario-invokable operation boundaries;
- `sourceMap` — reversible links from IR elements to canonical model/scenario IDs;
- `executionPolicy` — deterministic ordering, logical clock and operation bounds;
- `sourceModelRef` and `sourceScenarioRefs` — exact source identity;
- `executionReadiness` — `candidate` when no unresolved semantics remain, otherwise `analysis-only`.

IR 0.1 is closed-world: unknown top-level fields, opcodes, types, effect kinds or policy variants are rejected. A future extension requires a new schema identifier or an explicitly versioned extension mechanism; a backend must not guess what an unknown field means.

## 4. Type and symbol system

The initial built-in types are:

- `nw.bool`, `nw.int64`, `nw.decimal`, `nw.string`;
- `nw.intent-ref`, `nw.entity-ref`, `nw.state-ref`, `nw.transition-ref`, `nw.constraint-ref`, `nw.observation-ref`, `nw.capability-ref`;
- `nw.resource-quantity`.

A symbol binds a stable `symbolId` to a source model node and a semantic kind. Symbols are declarations, not runtime values. Operation ports reference symbols with explicit `typeId` and access mode (`read`, `write`, `consume`, `produce`). A verifier checks that the port type is compatible with the referenced symbol kind and opcode contract.

Decimal values use a canonical base-10 string representation. A resource quantity always carries a dimension and unit; values with different units or dimensions cannot be combined. Floating-point conversion is a backend decision and must not change the canonical IR value.

## 5. Operation model

Every operation has:

- stable `operationId`, deterministic `sequence` and a supported `opcode`;
- typed `inputs` and `outputs`;
- `executionDependencies` for scheduling order;
- `causalInputs` and `causalOutputs` for semantic justification and declared state changes;
- explicit per-relation `guards`, `effects` and `temporalPolicies` bindings;
- required capabilities and resource annotations;
- evidence obligations, source references and explicit observability event mappings.

Initial opcodes:

- `state.read`;
- `relation.evaluate` — one explicit operation for each canonical relation;
- `transition.request`;
- `transition.evaluate`;
- `transition.activate`;
- `state.activate`;
- `constraint.check`;
- `capability.require`;
- `resource.charge`;
- `assert.evaluate`;
- `observation.record`;
- `diagnostic.emit`;
- `effect.propose`.

An opcode is a semantic contract, not an instruction to execute arbitrary code. Each opcode defines legal input/output ports, effects, causal roles, required capabilities and observability events. Backends may implement only a declared subset.

### 5.1 Per-relation guards and effects are tri-state

Each relation guard/effect is represented independently; a transition with multiple incoming/outgoing relations must not collapse their semantics into one field. A guard/effect is never silently treated as true or as a no-op when its semantics are unknown.

- `absent` — the source relation declares no guard/effect;
- `resolved` — represented by a typed declarative expression/effect supported by the IR contract;
- `unresolved` — retains source relation ID, source digest and a diagnostic reason code, but has no executable body;
- `absent` — the source relation declares no guard/effect.

Each binding includes the exact source `relationId`. An unresolved guard or effect marks the module `analysis-only`. It may be carried for analysis and explanation, but a backend cannot execute an operation that requires its resolution. A `candidate` module still requires IR verification and a compatible backend manifest before execution. No JavaScript, Python, shell, SQL or other arbitrary source text is executable IR 0.1.

## 6. Four independent rails

### Rail A — dataflow

Typed operation ports describe the values an operation reads and produces. A value dependency is not automatically a causal claim.

### Rail B — execution order

`executionDependencies` lists operation IDs that must complete first. The operation dependency graph must be acyclic in IR 0.1. Same-tick ordering is deterministic and follows the stable source sequence after dependency resolution. Cycles without a supported, explicit bounded-loop contract are rejected rather than flattened into an arbitrary order.

### Rail C — causal justification

`causalInputs` identify the source symbols and canonical relation IDs that justify the operation. `causalOutputs` identify the declared state/symbol changes and their source relations. A backend must preserve these bindings through scheduling, optimization and trace generation.

The causal rail is not inferred from dataflow. Two operations may exchange the same value while having different causal justification and therefore different admissibility.

### Rail D — evidence and provenance

Each operation carries source references and zero or more evidence obligations. A source reference identifies a model node, model relation, scenario, scenario step or assertion by stable ID. Evidence obligations identify the observation/assertion/trace event required to evaluate a claim.

Source references are not comments. They are required for diagnostics, impact analysis, Intent Drift Radar, trace generation and safe reverse navigation to the canonical model.

## 7. Effects, capabilities and resource bounds

Effects are explicit declarations: `pure`, `state-write`, `resource-accounting`, `observation`, `diagnostic` or `external-request`.

- `external-request` always requires one or more declared capabilities.
- A Capability symbol is not an authorization grant. Authorization is checked by the runtime Capability Broker at invocation time.
- Missing grants produce a blocked/indeterminate result; they never become implicit permission.
- Resource annotations include dimension, unit, charge basis, amount interval and provenance.
- Unknown resource demand/capacity remains unknown or unproven; it is not converted to zero.
- Retry/compensation behavior is legal only when idempotency or a compensation contract is explicit.

IR is declarative. It does not itself open files, make network calls, mutate databases or invoke external services.

## 8. Temporal and deterministic semantics

- Time is represented as integer logical ticks in IR 0.1.
- Wall-clock timestamps are observations, not scheduler ordering primitives.
- Same-tick order is stable and explicit.
- An operation with unsupported temporal policy is unresolved and cannot be executed by a backend that does not declare support.
- `executionPolicy` declares deterministic scheduling, maximum operation count and the logical clock contract.
- A deterministic backend must produce the same normalized result/trace for the same IR digest, input values, capability grants, resource profile and backend semantics version.

A backend must publish its own semantics version. The IR digest alone does not guarantee identical results across different backend implementations.

## 9. Lowering rules

The future model-to-IR lowering pass must:

1. validate the complete canonical model before emitting a module;
2. create stable symbols for all supported model nodes;
3. lower each supported transition/constraint/capability/evidence requirement into typed operations;
4. preserve relation IDs on causal rails and source maps;
5. preserve unsupported guards/effects as unresolved records with diagnostics, never invent semantics;
6. reject dangling references, unsupported required operations and unsafe cycles;
7. produce deterministic operation IDs, ordering and digest for identical source inputs;
8. bind scenario and trace references only when their exact source revisions validate.

A structurally invalid model/scenario or an exceeded operation bound returns diagnostics with original model node/relation IDs and emits no IR module. A valid source with unresolved relation semantics may emit an `analysis-only` module; it must never be treated as executable.

## 10. Backend contract

A backend declares a capability manifest containing:

- supported IR schema versions and opcodes;
- supported types and effect kinds;
- supported temporal policies;
- supported resource dimensions/units;
- capability broker integration;
- deterministic/replay guarantees;
- maximum operation/resource limits.

Compilation to a backend is allowed only if every required operation/effect/policy is supported. Unsupported semantics are compile errors, not warnings that can be ignored.

The first reference backend should be intentionally small: deterministic in-memory execution of a documented subset, with no external side effects. It is not a general-purpose application runtime.

## 11. Verification invariants

An IR verifier must reject:

- duplicate IDs or malformed module identity/digest;
- unknown types, opcodes, ports, effects or policy variants;
- input/output port type mismatches;
- missing operation/symbol/source references;
- dependency cycles in the 0.1 execution graph;
- causal inputs/outputs without valid source relation bindings;
- external effects without declared capabilities;
- resource quantities without units/provenance or with invalid intervals;
- executable operations containing unresolved required guards/effects;
- operations that exceed the declared execution bounds;
- source-map entries that do not resolve to the exact source model/scenario revision.

Verifier diagnostics must include the IR element ID and the originating model/scenario IDs wherever available.

## 12. Relationship to existing NeuroWeave modules

- Canonical model and validator provide the source contract.
- Scenario and simulation provide deterministic requests and declared execution outcomes.
- Trace provides immutable event IDs and causal witness certificates.
- Evidence Map binds Intent criteria to scenario assertions and trace events.
- Resource Shadow provides bounded resource demand/capacity annotations.
- Counterfactual Branch Lattice provides explicit alternative scenario inputs.
- Uncertainty Surface prevents unresolved semantics and stale evidence from becoming successful results.
- Intent Drift Radar checks whether the lowered/current model still preserves the declared Intent.

IR must preserve these links; it does not replace these analysis modules.

## 13. Research position and open questions

The Four-Rail IR is a design hypothesis, not a proven new compiler paradigm. Typed SSA/dataflow IRs, graph IRs, effect systems, provenance systems and proof-carrying execution already exist. NeuroWeave's proposed contribution is to keep execution order, causal justification, effect/capability boundaries and evidence obligations independently addressable in one canonical lowering contract.

Experiments must compare:
- whether causal rails prevent semantic loss during optimization;
- whether source/evidence rails reduce time to diagnose backend divergence;
- whether explicit unresolved semantics reduce unsafe execution compared with permissive lowering;
- the overhead of preserving four rails versus a conventional dataflow IR;
- deterministic replay across at least two independently implemented backends.

No novelty, correctness or performance superiority claim is made before those comparisons.

## 14. Version 0.1 exclusions

- no general-purpose source-code generation;
- no arbitrary executable guard/effect expressions;
- no implicit authorization or secret handling;
- no distributed scheduling or concurrency semantics;
- no unbounded cycle execution;
- no probabilistic execution or confidence score;
- no claim of formal proof merely because an IR verifies structurally;
- no automatic baseline approval or model mutation.


## 15. Deterministic replay boundary

Completed reference-backend results can be sealed into `neuro-weave/replay@0.1` records. A replay binds the exact IR content digest, backend identity, selected entrypoints, explicit capability grants, operation bound, ordered operation results, logical event sequence and source provenance. The replay verifier recomputes the current side-effect-free reference profile and compares the complete canonical result. This proves deterministic equivalence for this backend/version; it does not imply safe replay of future external effects. See [REPLAY.md](./REPLAY.md).
