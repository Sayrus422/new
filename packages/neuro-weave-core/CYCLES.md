# Causal Cycle and SCC Analysis

## Algorithm

`analyzeCausalCycles(model)` validates the canonical model, then runs Tarjan's strongly connected components algorithm over directed `causes` relations. Only components with more than one node or a self-loop are returned. This groups mutually reachable nodes; it does not enumerate every simple cycle.

## Explicit cycle policies

Each transition in a cyclic component should declare `properties.cyclePolicy`:

```json
{ "kind": "bounded-repeat", "maxIterations": 4 }
```

or:

```json
{ "kind": "termination-declared", "reference": "termination-analysis-123" }
```

- `bounded-repeat` requires a positive integer `maxIterations`. A component is classified `bounded` only if every transition in it declares a valid bounded-repeat policy.
- `termination-declared` records a reference to external termination evidence. The analyzer classifies it as `termination-declared-unverified`; it does not prove termination.
- Missing policies produce `unclassified`.
- Different or partial policy declarations produce `mixed`.
- Malformed policy objects produce `invalid-policy`.
- A cycle without transition nodes is also `unclassified`.

## Important distinction

A cycle in a graph is not proof of infinite execution. A bounded cycle may be intentionally finite. A termination declaration is only a traceable claim until a separate formal verifier checks the referenced evidence. This analyzer never reports a cycle as "infinite" or "proven terminating".

## Output

Each component includes sorted `nodeIds`, `transitionIds`, `classification`, per-transition policy declarations, and an optional diagnostic code. Diagnostics include affected IDs and remediation guidance.

## Limits

The analyzer inspects topology and declared policy metadata only. It does not interpret transition guards/effects, execute the model, or prove that a termination reference is sound.
