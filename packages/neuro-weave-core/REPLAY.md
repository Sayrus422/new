# Deterministic Execution Replay 0.1

## Purpose

Replay makes a completed reference execution independently inspectable and reproducible. It binds the execution to the exact IR content, backend profile, entrypoint selection, explicit capability grants, operation bound, ordered results, logical events and source provenance.

## Public API

- `createExecutionReplay(ir, executionResult)`
- `verifyExecutionReplay(ir, replay)`
- `replayExecution(ir, replay)`

The record schema identifier is `neuro-weave/replay@0.1`. Its replay digest is SHA-256 over canonical JSON excluding only the derived replay ID and replay digest. The replay ID is derived from the first 20 hexadecimal characters of that digest. No timestamp or random identifier is included.

## Replay envelope

The envelope contains:

- schema identifier and content-addressed replay identity;
- exact backend identifier;
- IR schema, IR ID and IR digest;
- execution digest;
- complete completed execution result, including execution configuration, operation results, values, events, logical ticks, summary and source-map references.

The execution digest covers the entire result except its own digest field. The replay digest then covers the complete envelope payload. This creates two separately checkable integrity boundaries.

## Validation and replay

Validation checks the strict envelope field set, schema, backend identity, exact IR identity, both content digests and the executable status of the supplied IR. It then invokes the declared reference backend with the recorded execution configuration and compares the complete canonical result. A mismatch in operation ordering, event sequence, logical ticks, values, or provenance rejects the replay.

`replayExecution` returns the reconstructed result only if all checks pass. It never trusts a stored event list as proof by itself.

## Side-effect boundary

The current reference backend explicitly declares `externalSideEffects: false`. Its supported operations are pure symbolic/reference operations. Recomputing this profile therefore performs no external I/O and repeats no external action.

This guarantee is specific to `neuro-weave/reference-backend@0.1`. It must not be generalized to future backends. Any future side-effecting backend needs a separately versioned effect journal, idempotency contract, authorization snapshot, and compensation/recovery semantics before replay is permitted.

## Rejected records

- invalid or analysis-only IR;
- blocked or rejected executions;
- another IR digest or backend identity;
- malformed, unknown or missing envelope fields;
- modified events, values, operation results or source provenance;
- invalid execution configuration or deterministic divergence.

Replay creation is not a signature or identity attestation. SHA-256 content addressing detects accidental or adversarial mutation only when the trusted expected digest is retained independently; it does not authenticate who created a record.
