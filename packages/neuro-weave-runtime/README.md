# NeuroWeave Runtime Scheduler 0.1

The runtime package provides a bounded dependency-DAG scheduler. It is intentionally separate from the canonical model and IR.

## API

`validateSchedulePlan(plan, limits)` checks:
- unique operation IDs and sequences;
- complete acyclic dependency graph;
- per-operation timeout and retry bounds;
- idempotency declaration and idempotency key for retries;
- logical memory/CPU reservation within execution limits;
- explicit capability request for every non-`none` effect class.

`executeSchedule(plan, { execute, authorizeCapability, signal, limits, clock })`:
- selects ready operations in deterministic sequence/ID order;
- enforces max concurrency and logical resource reservations;
- propagates cancellation through AbortSignal;
- applies per-operation and global execution deadlines;
- retries only when an executor reports a retryable failure with `effectStatus: "not-applied"`, the task is idempotent, an idempotency key exists and retry budgets remain;
- requires a broker `allow` decision and exact short-lived lease binding before invoking an executor for an external effect;
- records structured operation and execution outcomes.

## Safety boundary

- No broker or invalid/mismatched/expired lease means external work is blocked before the executor is called.
- The scheduler is not a Capability Broker, authentication system, plugin sandbox or OS process supervisor.
- Cancellation is cooperative. Executors must honor AbortSignal; a callback that ignores it cannot be forcibly terminated by this in-process scheduler. P7-04 defines process isolation and hard termination.
- Resource reservations are logical admission control, not OS-level memory/CPU measurement or enforcement.
- The current IR reference backend remains side-effect-free. No production external effects are enabled by this package alone.

Run `npm test` and `npm run check` from this package.
