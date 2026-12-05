# Immutable Execution Trace and Logical Timeline

Simulation output includes a `neuro-weave/trace@0.1` artifact. The trace is deterministic for the same model, scenario, and simulation version; it contains no wall-clock timestamp.

## Event model

Events are assigned contiguous sequence numbers and stable IDs (`evt-000001`, ...). Each event records:
- logical `tick`;
- event kind;
- optional scenario step/assertion reference;
- source model node IDs and relation IDs;
- structured details, including causal witness or diagnostic context.

Event kinds include scenario start, initial state activation, transition request/activation/block/indeterminate, state activation, diagnostic emission, assertion evaluation, and scenario completion.

## Causal provenance

For a successful transition, the trace preserves the simulator's `causalWitness`: activation rule, logical tick, witness input states, input relation IDs, output states, and output relation IDs. This records exactly which model relations justified the simulated activation.

Blocked and indeterminate requests remain distinct:
- `transition-blocked` means the declared rule was evaluated and not satisfied, or an unconditional block applied;
- `transition-indeterminate` means required semantics or authorization could not be evaluated safely.

Diagnostics retain their own affected IDs and relation trace references.

## Timeline

The timeline groups event IDs by logical tick in ascending order. Flattening the timeline's event IDs reproduces the event sequence exactly. Same-tick events preserve execution order.

## Immutability and validation

- `createExecutionTrace(model, scenario, simulation)` builds and deep-freezes the artifact.
- `validateExecutionTrace(trace, model?, scenario?)` checks event sequencing, tick ordering, timeline coverage, and optional source references.
- The JSON Schema is `schema/neuro-weave-trace.schema.json`.

A trace is evidence of what the deterministic simulator evaluated under the declared 0.1 semantics. It is not proof of real-world causality or of guard/effect semantics that the simulator marks unresolved.

## Security and integrity limitation

Trace 0.1 is immutable in memory and structurally validated, but it is not cryptographically tamper-evident. Its model/scenario references identify IDs and versions; they do not prove that stored source content was not replaced. A future signed persistence layer must add canonical content digests, signatures, key rotation and verification policy. Do not describe a 0.1 trace as a signed audit log.

## Content identity

Trace references now include canonical SHA-256 digests of the full model and scenario JSON documents. Validation checks these digests when the source objects are supplied. This prevents a same-ID/same-version content change from reusing a stale trace or counterfactual checkpoint.

These are unkeyed hashes, not digital signatures. They detect content drift but do not protect against an attacker who can replace both content and digest. A signed persistence/audit layer remains future work.
