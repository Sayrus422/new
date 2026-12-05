# Deterministic Scenario Simulation

`simulateScenario(model, scenario)` is a pure in-memory simulation over the typed model/scenario contracts.

## Execution rules

1. Validate the canonical model and scenario cross-references.
2. Initialize the active-state set from `given.initialStateIds`; these states have logical activation tick 0.
3. Process `when` requests in array order. Logical ticks must be non-decreasing; requests at the same tick execute sequentially in array order.
4. For each requested transition, collect incoming/outgoing `causes` relations between state and transition nodes.
5. Apply `activation: "any"` as OR and `activation: "all"` as AND over incoming state nodes.
6. If inputs are ready, record activation and add output states to the active-state set. States are monotonic in simulation 0.1; this version has no deactivation operation.
7. If inputs are missing or not active, record a warning diagnostic and do not activate the transition.
8. Evaluate `then` assertions against logical activation ticks and emitted diagnostic codes.

## Determinism and bounds

- No wall-clock reads, random values, network calls, filesystem access, arbitrary scripts, or external side effects.
- `maxLogicalTicks` and `maxTransitionRequests` are validated before execution.
- Repeated requests are distinct activation attempts and are recorded separately.
- Same-tick steps are sequential, not concurrent.
- The engine does not evaluate relation guards/effects in 0.1.

## Output

The result contains status (`passed`, `failed`, or `invalid`), ordered step results, final active states, activation tick maps, Then assertion results, diagnostics, and request/activation counts.

This is a deterministic transition-topology simulation, not yet a full general-purpose runtime. Detailed evidence traces and timelines are the next task.
