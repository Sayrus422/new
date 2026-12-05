# Patch Proposals 0.1

A Patch Proposal is an attributed, version-pinned description of a possible semantic change. It is data, not an executable script and not an authorization grant.

## Contract

The normative structure is `schema/neuro-weave-patch-proposal.schema.json` (`neuro-weave/patch-proposal@0.1`). The runtime validator is `src/patch-proposals.js`.

Required fields:
- `modelId` and `baseModelVersion`: exact target model and optimistic-concurrency boundary.
- `author` and `generation`: actor identity plus provider/model/request attribution.
- `rationale` and `assumptions`: why the proposal exists and what it relies on.
- `operations`: typed node/relation create, update or delete descriptions. Updates cannot change canonical IDs.
- `affectedElementIds` and `affectedConstraintIds`: explicit review scope.
- `validationPlan`: checks expected before acceptance/application.
- `status`: draft, accepted, rejected or applied.

Unknown fields, missing attribution, duplicate affected IDs, invalid operation shapes and missing validation plans are rejected. The schema validator does not claim that operations are semantically valid against a particular model; that is the responsibility of preview.

## Safety boundary

1. AI output is stored as a draft proposal.
2. Proposal structure is validated before preview.
3. Preview pins the exact model ID/version and replays each operation through `applySemanticCommand` against isolated copies.
4. Any stale base, invalid command or canonical validation failure aborts the preview; no partial candidate is returned.
5. Preview reports a diff, structural impact and constraint analysis. It performs no external effects and does not modify the active workspace.
6. Acceptance and application are separate operations and require explicit human review in the next implementation tasks.

Provider/model attribution is descriptive provenance, not proof of model identity. A proposal is not trusted merely because it claims an AI origin.
