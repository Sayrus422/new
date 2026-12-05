# NeuroWeave Reference Backend 0.1

## Scope

The reference backend is the first executable consumer of Four-Rail IR 0.1. It is intentionally a small, deterministic, side-effect-free execution profile. It demonstrates verification-before-execution, capability gating, dependency scheduling and provenance retention without pretending that unsupported semantics are implemented.

## Supported opcodes

| Opcode | Reference behavior | Boundary |
|---|---|---|
| `state.read` | Produces a typed symbolic state reference from the declared output symbol. | Does not read external or mutable application state. |
| `capability.require` | Checks every declared capability node ID against the explicit grant set. | Presence in the model is not authorization. Missing grants stop execution. |
| `relation.evaluate` | Emits a typed relation fact with source symbol IDs and causal relation IDs. | Does not infer truth, execute guards/effects, or prove real-world causality. |
| `observation.record` | Emits an observation record referencing input symbols and dependency operations. | Does not collect telemetry or access external systems. |

The supported set is closed. If any operation in the IR uses an unsupported opcode, the backend rejects the module before executing any operation. This conservative rule prevents an unselected operation from hiding unsupported semantics in a module that might later be selected.

## Execution contract

1. Run `verifyIR`; invalid or non-executable IR is rejected.
2. Validate options and resolve the selected entrypoints.
3. Build the transitive dependency closure of selected entrypoints.
4. Schedule that closure with a stable Kahn topological sort, breaking ties by IR `sequence` and then operation ID.
5. Enforce both the IR operation bound and the caller's stricter optional bound.
6. Execute only the four supported handlers. No handler performs external I/O or mutates the input IR.
7. Emit deterministic event IDs, logical ticks, operation results and source-map references.

The backend accepts only these options:

- `entrypointIds`: non-empty unique entrypoint IDs; defaults to all declared entrypoints.
- `grantedCapabilities`: unique capability source-node IDs; defaults to an empty grant set.
- `maxOperationCount`: positive integer no greater than the IR-declared limit.

## Results and failure behavior

`executeIR` returns one of:

- `completed`: all selected operations completed; includes content-derived execution ID, ordered operations, values, events and provenance.
- `blocked`: execution stopped at a capability check; no later operation runs.
- `rejected`: verification, options, entrypoints, opcode support or operation bounds prevented execution before any operation began.

A blocked run may contain earlier completed pure operations. Since this backend is side-effect-free, this is an inspectable partial result rather than a partially committed external transaction.

## Explicit non-goals

This version does not implement `transition.request`, `transition.evaluate`, `transition.activate`, `state.activate`, `constraint.check`, `resource.charge`, `assert.evaluate`, `diagnostic.emit` or `effect.propose`. It does not evaluate guards, effects, temporal policies, resource accounting, assertions, probabilistic behavior or external actions. Unsupported opcodes are not silently skipped or treated as no-ops.

The existing canonical model simulator remains the source of transition and assertion semantics until those contracts are independently specified and implemented in a later backend stage.


## Deterministic replay records

The public replay API is implemented in `src/replay.js`:

- `createExecutionReplay(ir, executionResult)` creates a versioned `neuro-weave/replay@0.1` envelope. It is content-addressed and intentionally excludes wall-clock timestamps.
- `verifyExecutionReplay(ir, replay)` validates the envelope digest, replay identity, exact IR schema/ID/digest binding, backend identity and deterministic execution equivalence.
- `replayExecution(ir, replay)` returns the reconstructed execution result only when the replay is valid.

The recorded result binds the exact execution configuration: selected entrypoints, explicitly granted capabilities and operation limit. Its execution digest covers the backend identity, IR identity, configuration, ordered operations, values, events, logical ticks, summary and source provenance.

Replay checks event ordering and provenance by recomputing the current reference profile and comparing the canonical full result. This is safe because this profile declares and enforces `externalSideEffects: false`; replay does not perform external I/O or repeat external actions. It is not a general replay mechanism for future side-effecting backends. Those will require separately specified effect journals, idempotency keys and compensation semantics.

Only completed reference executions can be recorded. Blocked, rejected, invalid or analysis-only executions cannot be promoted into completed replay records.
