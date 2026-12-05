# Dependency Impact Analysis

`analyzeImpact(model, { nodeId })` and `analyzeImpact(model, { relationId })` estimate the structural scope affected by a model change.

## Traversal rules

- Exactly one changed node or relation must be supplied.
- A changed node is the single seed.
- A changed relation seeds both endpoints and includes the changed relation in the result.
- Downstream traversal defaults to directed `causes`, `depends-on`, `requires`, and `transforms` relations.
- `permits` and `blocks` are inspected as constraint links, not used as generic propagation edges.
- `observes` relations attach observations to impacted targets; observation nodes are reported separately and do not propagate further.
- Constraint nodes are reported when their explicit endpoint/capability references or permits/blocks links touch the affected set.

## Output

The result separates:
- `directlyAffectedNodeIds` — change target or relation endpoints;
- `downstreamNodeIds` — nodes reached through selected dependency relations;
- `affectedConstraints` — constraints referencing the impact set;
- `affectedObservations` — observation nodes attached to impacted elements;
- `affectedRelationIds` — traversed, changed, and relevant observation/constraint links;
- `explanations` — per-element category, predecessor, relation IDs, depth, and reason.

## Interpretation boundary

This is structural impact analysis, not a proof that every listed element will change at runtime. It does not execute guards/effects or infer business semantics from labels. Callers may narrow the dependency relation set explicitly.
