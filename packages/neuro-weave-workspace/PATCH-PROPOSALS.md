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
6. A draft can be accepted or rejected only through the explicit workspace review action. The review record names a human reviewer and timestamp.
7. Application requires the in-session approval object produced by that review action; an imported JSON object claiming `status: accepted` is not sufficient. Imported accepted proposals are returned to draft for a fresh local review.
8. Application reruns preview against the exact current model/history, checks the base version, validates every semantic command, verifies that all structurally affected constraints are declared, and blocks affected constraint conflicts. Successful application returns a new model/history snapshot; the workspace replaces its active snapshot only after the explicit Apply action.
9. The accepted operations are appended to model history with `ai-proposal` provenance. Existing history is not rewritten.

## Evaluation benchmark

`src/patch-evaluation.js` and `benchmark/patch-proposal-cases.js` provide a deterministic contract benchmark. Run it from the workspace package with `npm run benchmark:proposals`.

The labelled corpus currently covers a useful node proposal, invalid relation semantics, an unknown update target, malformed proposal structure and a stale overlapping edit. Reported metrics include schema-valid share, useful proposal pass rate, invalid/ambiguous abstention, stale conflict detection, affected-constraint preservation and false-proposal rate.

**Important limitation:** these are deterministic fixture/workflow metrics, not measurements of any language model's real-world quality. No model is connected to this benchmark yet. A model evaluation must feed actual model outputs into the same labelled cases and preserve provider/model/version metadata before making quality claims.

## Version conflicts and rebase

`src/patch-conflicts.js` compares the proposal base version with the current model and validates the intervening append-only history suffix. It reports changed canonical IDs, proposal references, overlapping IDs, create-ID collisions and missing targets.

- A proposal at the current version is current.
- A complete history suffix with no overlap/collision is classified as rebase-safe.
- A safe rebase creates a new draft with a new proposal ID and explicit `supersedesProposalId` / `rebase` lineage metadata. The original proposal is preserved and the new draft must pass human review again.
- Overlapping IDs, ID collisions, missing targets, future base versions or incomplete history are conflicts. The service never guesses a merge or silently overwrites newer work.
- The workspace offers a rebase action only when the analysis proves a non-overlapping change set.

Provider/model attribution is descriptive provenance, not proof of model identity. The current reviewer marker (`local-workspace-user`) is a local prototype identity, not authenticated account identity or an RBAC system. Multi-user authentication and role-based permissions remain future collaboration work.
