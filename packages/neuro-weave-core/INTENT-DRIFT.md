# Intent Drift Radar — design 0.1

**Status:** API 0.1 prototype implemented and verified by GitHub Actions run 47536462540 (223/223 tests passed). Controlled research experiments and external JSON Schema validator integration have not been completed.

## Purpose

The radar detects whether model evolution preserves the original user intent. It must detect semantic drift even when a graph remains connected and every node still has a path.

A connected path is not sufficient evidence that the same outcome is still being produced. A guard may change, a causal witness may be replaced, a constraint may weaken, or an acceptance criterion may be rewritten while all structural links remain present.

## Core design: three independent fingerprints

An Intent baseline is immutable and content-addressed. It records three separately comparable layers:

1. **Contract fingerprint** — stable Intent ID, acceptance-criterion IDs, descriptions, required/optional flags, declared scope and explicit non-goals.
2. **Semantic implementation fingerprint** — relevant nodes and relations, transition activation rules, guards, effects, temporal policies, constraint payloads and the causal paths/witnesses used by baseline scenarios.
3. **Evidence fingerprint** — scenario revisions, assertion outcomes, trace IDs, causal witness certificates and resource classifications.

Presentation-only fields such as labels and visual positions are recorded separately and do not automatically count as semantic drift.

A baseline never advances itself. Updating the baseline requires an explicit user-approved operation, preserving the previous baseline in history.

## Comparison pipeline

1. Validate baseline/current model lineage and content digests.
2. Match Intents and criteria by stable IDs; do not infer identity from labels.
3. Diff the Intent contract. Detect added/removed criteria, changed descriptions, requiredness changes, scope changes and deleted Intents.
4. Compute the semantic dependency region using the existing impact/path analyzers.
5. Compare relation semantics and node properties inside that region, not only graph connectivity.
6. Compare baseline/current scenario assertions and immutable trace events.
7. Compare causal witness certificates. A changed witness is reported even when the assertion still passes.
8. Compare Resource Shadow and constraint analysis where supplied.
9. Produce per-Intent and per-criterion status with explicit drift events and source paths.

## Status model

- `preserved` — every required criterion remains supported by current evidence and no contract-breaking regression is present.
- `violated` — a required criterion fails, an Intent is removed, or an explicit constraint contradicts the required outcome.
- `unproven` — current evidence is missing, stale or indeterminate; unsupported semantics cannot be treated as preserved.
- `out-of-scope` — the model changed, but the changed semantic region does not intersect this Intent's declared dependency/evidence region.

A preserved Intent may still contain reviewable drift events, for example a changed causal witness with a passing assertion. The status is not a weighted score and must not hide these events.

## Drift event vocabulary

- `criterion-added`, `criterion-removed`, `criterion-description-changed`, `criterion-requiredness-changed`;
- `intent-removed`, `intent-scope-changed`;
- `dependency-added`, `dependency-removed`, `relation-semantics-changed`;
- `causal-witness-changed`, `assertion-regressed`, `evidence-became-stale`;
- `constraint-regression`, `resource-classification-regressed`;
- `presentation-only-change`.

Every event should include baseline/current fingerprints, stable element IDs, affected criterion IDs, and a path to the changed semantic elements. No opaque AI-generated explanation is accepted as the sole evidence.

## Implemented API 0.1

- `createIntentBaseline(model, { scenarios = [], simulations = [], evidenceMaps = [], resourceAnalyses = [] })`
- `validateIntentBaseline(baseline, model?)`
- `analyzeIntentDrift(baseline, currentModel, { scenarios = [], simulations = [], evidenceMaps = [], resourceAnalyses = [] })`

The baseline is immutable and SHA-256 content-addressed. Its integrity digest excludes the derived baseline ID and digest fields themselves, and its component fingerprints are independently recomputed during validation. A baseline can only be created when every Intent has at least one valid acceptance criterion. Current-model analysis permits removed/empty criteria so that removals become explicit drift events.

The semantic region follows directed outgoing relations from each Intent, excluding `observes` and `compensates` because those directions are not treated as implementation dependencies in 0.1. Semantic fingerprints include node type/properties and relation endpoints/type/guard/effect/scope/temporal policy. Known presentation keys and node labels are excluded from semantic fingerprints and reported separately as presentation-only changes.

Scenarios, simulations, evidence maps and resource analyses must reference the exact current model ID, schema and revision. Simulation traces are validated and linked to the exact scenario revision. For every criterion-linked trace, the baseline captures activated-transition causal witnesses (input/output state and relation certificates); current witnesses are compared by stable scenario-step identity. Required criteria are preserved only when current evidence status is `covered`; `failed` becomes `violated`, while missing, stale, indeterminate or unproven evidence remains `unproven`. Unrelated model edits are `out-of-scope` only when the Intent's semantic and presentation regions are unchanged and required evidence was complete both before and after the edit.

The baseline is read-only. Drift analysis does not rewrite criteria, alter models, or auto-approve changes. A changed semantic dependency or causal witness is a review event, not an automatic failure. Version 0.1 does not perform natural-language equivalence, infer hidden dependencies, or prove real-world behavior.

## Key research hypothesis

**Semantic continuity hypothesis:** a baseline that combines Intent contract, implementation semantics and trace-backed evidence detects meaningful regressions that a structural dependency graph misses.

Test cases must include:
- a path remains connected but its guard changes;
- a path remains connected but the causal witness changes;
- an acceptance criterion description changes while its stable ID remains;
- a required criterion becomes optional;
- a criterion remains covered but a different implementation route is used;
- a label changes without any semantic change;
- evidence becomes stale after a model revision;
- unrelated model regions change and the Intent is classified out-of-scope.

Metrics: false-preservation rate, false-drift rate, missed semantic regressions, stale-evidence detection, and reviewer agreement. No novelty or superiority claim is made before benchmark comparison.

## Boundaries

- This is not a natural-language similarity score.
- Labels and descriptions alone cannot establish semantic equivalence.
- A passing simulation proves conformance only to the declared model semantics.
- A changed causal witness is a review signal, not automatically a violation.
- A current evidence map cannot retroactively validate an older baseline.
- Baseline updates must be explicit, versioned and auditable.

## Relationship to existing modules

- `analyzeImpact` identifies structural impact candidates.
- `explainCausalPath` provides path context.
- `buildEvidenceMap` links Intent criteria to current assertions and trace events.
- `buildUncertaintySurface` prevents stale, missing and indeterminate evidence from being mistaken for preservation.
- `compareCounterfactualBranches` supplies scenario-level first divergence and causal witness deltas.

Intent Drift Radar combines these outputs around a stable, immutable Intent baseline; it does not replace them.
