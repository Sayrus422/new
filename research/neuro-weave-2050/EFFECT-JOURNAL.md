# Effect Journal — contract 0.1

## Purpose

The Effect Journal is the runtime's operation ledger. It prevents a retry from silently creating a second logical operation, preserves the first committed result for duplicate requests, and makes uncertain or partial outcomes explicit.

The journal is separate from the canonical NeuroWeave model and its semantic history. It records execution effects, not graph edits.

## Idempotency identity

Each operation has:
- an execution-scoped `idempotencyKey`;
- stable `operationId`;
- SHA-256 canonical operation fingerprint over `operationId`, `effectClass`, `operationPayload`, `dependencies`, and the compensation descriptor;
- an immutable event history.

Reusing a key with a different fingerprint is rejected. Repeating the same request returns the current/original record; a committed duplicate returns its original result instead of invoking an executor again.

## State machine

```text
planned -> reserved -> started -> committed
                         |       |
                         |       +-> compensation-required -> compensating -> compensated
                         |                                      |-> compensation-failed -> compensating
                         +-> failed (only when effectOutcome=not-applied)
                         +-> unknown
unknown -> committed / failed / compensation-required
          only after human reconciliation with evidence
```

- `failed` means the executor has evidence that the effect was not applied. Retry requires an explicit retryable marker, idempotency key and increasing attempt number.
- `unknown` means the runtime cannot establish whether the effect occurred. It is never automatically replayed or compensated.
- Partial/uncertain outcomes are not mislabeled as `failed`; they move to `compensation-required` or `unknown`.
- Compensation is an explicit typed descriptor, not an automatic inverse guessed from the original operation.
- Compensation candidates are ordered in reverse dependency order. A committed side effect without a compensation descriptor blocks a full compensation plan.
- Compensation itself has a distinct idempotency key and its own lifecycle.

## Delivery guarantees and limits

This contract does **not** claim distributed exactly-once execution. A process can crash after a remote system applies an effect but before the runtime records `committed`. Without a shared transactional protocol or a provider-enforced idempotency key, the outcome is unknowable and must be reconciled.

The safe default is:
- at-most-once automatic replay for ambiguous outcomes (do not retry);
- retry only after confirmed `not-applied`;
- provider-level idempotency keys should be forwarded by backend adapters when supported;
- human reconciliation with evidence is required to resolve `unknown`.

## Integrity and persistence boundary

The current reference implementation is an immutable in-memory event value with a sequence and previous-event link. Validation detects structural tampering and broken links, but this is not a cryptographic signature, durable database, tamper-proof external audit store, or crash-recovery implementation. Durable storage, atomic compare-and-append, signed event envelopes, retention and recovery are follow-up work under NW-07-05.

## API

Implemented in `packages/neuro-weave-runtime/src/effect-journal.js`:
- `createEffectJournal`
- `planEffect`
- `transitionEffect`
- `lookupIdempotency`
- `buildCompensationPlan`
- `summarizeEffectJournal`
- `validateEffectJournal`

All transitions append a new event; existing journal values and events are frozen. Unknown outcomes are never auto-compensated.
