# Explainable Causal Path Search

`explainCausalPath(model, { from, to, relationTypes, maxAlternatives })` searches a validated directed model graph.

## Defaults

- `relationTypes`: `["causes"]`; dependency relations are not silently treated as causal relations.
- `maxAlternatives`: 5, bounded to 0–50.

## Selection

1. Breadth-first search finds the minimum number of relations from source to target.
2. All shortest alternatives are collected up to the configured cap.
3. The primary route is selected by lexicographic relation-ID sequence when several shortest paths exist.
4. Longer routes are not returned as shortest-path alternatives.

Each path includes ordered node IDs, relation IDs, node records, relation records, and per-step explanation. The search summary reports visited nodes, eligible relations, shortest distance, returned alternatives, and whether the alternative list was truncated.

## Semantics

Only the selected relation types participate. The default is `causes`. Callers may explicitly include other supported relation types such as `depends-on`, but this changes the query from causal-only to a mixed relation query.

A path is a structural route through declared relations. It is not proof that guards pass, effects execute, or a runtime action will succeed.
