# Uncertainty Surface 0.1

The Uncertainty Surface is an epistemic overlay on the canonical model. It consolidates uncertainty already present in simulation, Intent evidence, resource analysis and constraint analysis. It does not modify the model and does not invent a probability or confidence score.

## Five non-interchangeable epistemic states

- `unknown`: a value or input is explicitly unknown, such as a resource capacity or demand.
- `indeterminate`: the available semantics or intervals cannot decide an outcome, such as an unresolved guard or overlapping resource bounds.
- `unproven`: a required claim has no sufficient evidence, such as an Intent criterion without a linked assertion and trace.
- `conflicting`: declared requirements contradict explicit model constraints, such as every required path being blocked.
- `stale`: a source artifact belongs to an older model, scenario or trace revision and must not be used as current evidence.

A known failure is not uncertainty. A measured resource overrun is not silently relabelled as unknown. Invalid input is rejected rather than disguised as an epistemic state.

## API

`buildUncertaintySurface(model, { scenarios, simulations, evidenceMaps, resourceAnalyses, maxPropagationNodes })`

All source collections are optional arrays. Scenarios are validated against the current model. Simulation traces must match the exact model and scenario revisions. Stale source artifacts are recorded and excluded from propagation.

The output includes:
- an assertion truth layer with distinct `true`, `false` and `unknown` values; every `unknown` assertion carries one or more source uncertainty IDs;
- deterministic uncertainty IDs derived from canonical content;
- domain, origin code, subject, source reference and explanation;
- resolution action and typed required inputs;
- directly affected model nodes, relations, Intent criteria, assertions and resources;
- dependency propagation paths;
- decision blockers for required Intent criteria and resource budgets;
- counts by epistemic state and domain.

## Propagation semantics

The graph overlay uses explicit directional rules:
- `causes`, `permits`, `blocks`, `transforms`: source → target;
- `requires`, `depends-on`: target → source, because uncertainty in a required dependency affects the dependent node;
- `observes` and `compensates`: excluded from causal propagation in 0.1 because their uncertainty direction is not yet specified.

Breadth-first traversal produces one deterministic shortest propagation path per reached node and uncertainty source. Relation IDs remain attached to every path. Cycles are bounded by a visited set. `maxPropagationNodes` limits expanded nodes per uncertainty source; `summary.propagationTruncated` explicitly signals when the limit prevented complete traversal.

Stale items do not propagate: their source evidence is not current.

## Decision frontier

Required Intent criteria with `unproven` or `indeterminate` evidence and resource budgets with unresolved classification are surfaced as explicit decision blockers. The surface does not calculate a weighted score: a missing capability grant, an unknown cost and a missing acceptance test are different problems and require different actions.

## Safety and limits

- Read-only aggregation; no model, scenario or profile mutation.
- No arbitrary code execution and no external side effects.
- No Bayesian inference, confidence score or probability forecast.
- Constraint conflicts are only those recognized by the current constraint analyzer.
- Propagation is a declared structural impact estimate, not proof that every downstream effect will occur.
- Model-level uncertainty from external systems and real-world observations is not yet ingested.
- Version 0.1 does not infer that missing evidence means failure; it remains `unproven`.

Schema: `schema/neuro-weave-uncertainty-surface.schema.json` (JSON Schema Draft 2020-12).

