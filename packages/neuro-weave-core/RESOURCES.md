# Resource Shadow — interval resource analysis

Resource Shadow is a versioned overlay profile, not a mutation of the canonical model 0.1. It binds a resource budget to an exact model and scenario version.

## Resource dimensions

Initial dimensions: CPU, memory, network, time, cost, energy, storage and custom. Every value carries an explicit unit; values with different units are never added.

Each resource declares:
- `capacity`: a non-negative interval `{ lower, upper }`, or `null` when unknown;
- `capacityProvenance`: measured, estimated, assumed or unknown;
- `chargeOn`: count demand on transition requests or successful activations;
- `coveredTransitionIds`: transitions whose resource usage is explicitly modeled;
- `demands`: one interval or unknown demand per transition with non-zero/unknown usage. A covered transition with no demand entry is an explicit zero-demand declaration; a transition outside coverage is unproven.

A demand can be measured, estimated, assumed or unknown. Unknown values must be `null`; guessed numbers are rejected. Repeated transition events multiply the declared per-event demand.

## Interval classification

For total demand interval `[Dmin, Dmax]` and capacity interval `[Cmin, Cmax]`:
- **within** only if `Dmax <= Cmin`;
- **exceeded** only if `Dmin > Cmax`;
- **indeterminate** if intervals overlap or any relevant value is unknown;
- **unproven** if executed transitions are outside the profile's declared coverage;
- **not-applicable** if no relevant transition event occurred.

This is conservative interval arithmetic, not probability estimation. The analyzer never substitutes a point estimate for a missing range and never treats unmodeled transitions as zero cost.

## API

- `createResourceProfile(input)`
- `validateResourceProfile(profile, model?, scenario?)`
- `analyzeResourceBudget(model, scenario, simulation, profile)`

The profile schema is `schema/neuro-weave-resource-profile.schema.json` (Draft 2020-12). The analyzer uses immutable trace events as evidence for which transitions were requested or activated.

## Provenance

`measured`, `estimated`, `assumed` and `unknown` remain distinct in the result. Resource analysis reports interval bounds and provenance rather than a single deceptively precise score. A future backend may replace estimates with measured runtime telemetry without changing the model/scenario contracts.
