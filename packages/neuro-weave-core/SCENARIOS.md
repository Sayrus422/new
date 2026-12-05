# Given/When/Then Scenario Contract

Scenario format 0.1 is a declarative test specification bound to one canonical model version.

## Given

- `initialStateIds` is an explicit, non-empty, unique list of state node IDs.
- `context` is a JSON object reserved for typed inputs in later simulation work. Version 0.1 does not evaluate arbitrary expressions from context.

## When

Each step is a `request-transition` with a stable `stepId`, target `transitionId`, and non-negative integer `atTick`. Steps are processed in array order; logical ticks must be non-decreasing. Equal ticks are allowed and array order breaks ties deterministically.

The target transition must exist and declare `properties.activation` as `any` or `all`. A request is not a guarantee that the transition activates; the future simulator determines that from the model state.

## Then

Assertions are typed:
- `state-active` / `state-inactive`;
- `transition-activated` / `transition-not-activated`;
- `diagnostic-present` / `diagnostic-absent`.

Optional `withinTicks` uses logical simulation ticks, never wall-clock time.

## Limits and determinism

`maxLogicalTicks` and `maxTransitionRequests` are positive integer bounds. No random seed, arbitrary script, eval expression, wall-clock timer, or external side effect is part of the 0.1 contract. Scenario validation checks structure and cross-references; it does not execute the scenario.

## APIs

- `createScenario(input)` creates a normalized scenario envelope.
- `validateScenario(scenario, model?)` validates the scenario and optionally cross-checks model IDs/types.
- JSON Schema: `schema/neuro-weave-scenario.schema.json`.
