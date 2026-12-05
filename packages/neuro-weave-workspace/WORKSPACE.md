# Interactive Semantic Workspace 0.1

## Scope

This package is the first executable visual workspace slice for NeuroWeave. It is a browser-based, zero-runtime-dependency prototype over a canonical `neuro-weave/model@0.1` model. It includes validated in-session semantic editing, structural explanations, append-only undo/redo and versioned project save/import/export. Cloud sync and cross-device collaboration remain future work.

## Package layout

- `src/workspace.js`: framework-independent workspace session, validation, five lens projections, Lens Relay, canonical selection, keyboard-order navigation and camera state operations.
- `src/commands.js`: version-checked semantic node/relation commands, full-model validation and append-only history event creation.
- `src/explanation.js`: structural inspector explanation with canonical source IDs, directed relation context, impact analysis and explicit interpretation limits.
- `src/command-history.js`: in-memory command stacks; undo/redo apply captured inverse/forward payloads as new validated events and reconstruct branch state from tagged history events.
- `src/project-store.js`: strict versioned project envelope, separate SHA-256 integrity domains, model/history chain reconstruction, JSON import/export and local storage adapters.
- `schema/neuro-weave-project.schema.json`: strict JSON Schema referencing the canonical core model/history schemas.
- `PROJECT-FORMAT.md`: envelope schema, import verification, storage behavior and integrity limitations.
- `test/commands.test.js`, `test/explanation.test.js`, `test/command-history.test.js`, `test/project-store.test.js`: command, explanation, undo/redo, persistence, round-trip and tamper contracts.
- `test/workspace-ui.test.js`: static check that every fixed app DOM selector resolves and required editor/history/project controls are wired.
- `app.js`, `index.html`, `styles.css`: browser workspace, editor controls, inspector, history journal and project actions.
- `sample-model.js`: explicit demonstration model.
- `server.js`: loopback-only static server.

## Canonical identity and projection

Nodes and relations retain their original model IDs. The five projections select primary node types:

| Lens | Primary node types | Relation focus |
|---|---|---|
| Intent | intent | Declared links incident to intent nodes |
| World | entity, state | Declared links incident to world nodes |
| Causality | transition, state | causes, permits, requires, blocks, transforms, compensates |
| Constraints | constraint, capability | Declared links incident to constraints/capabilities |
| Evidence | observation | observes |

A projection may include a one-hop context node only when an actual canonical relation connects it to a focus node. It never creates semantic nodes or relations. This is a deliberately bounded first projection rule; richer relation semantics and scoped aggregation require subsequent tasks.

Lens Relay retains the shared canonical selection even when an element is outside the active lens. The inspector reports visibility in each lens rather than silently clearing or remapping the selected ID.

## Workspace state isolation

The `neuro-weave/workspace@0.1` session stores project model identity/version, active lens, canonical selection, per-lens camera/filter state and presentation layout. It is separate from the canonical model. Pan, zoom, layout and selection do not mutate the model or enter the model/history integrity digest.

Each lens view enforces zoom in the range 0.2–4 and finite pan coordinates. Session validation rejects unknown fields, stale model references and stale selected IDs.

## Interaction

- Drag the field to pan; scroll or use +/- controls to zoom.
- Click a node or relation to select its canonical ID.
- Arrow keys move through stable sorted element IDs; keys 1–5 switch lenses; 0 resets the active lens camera.
- Use the accessible canonical element list as a non-canvas selection path.
- Use + Node / + Relation to create elements; select an element to edit or delete it in the inspector.
- Use Undo / Redo to append compensating commands; inspect recent events in Session History.
- Save writes a verified project to browser-local storage; Export downloads JSON; Import verifies a JSON envelope before replacing the active workspace.

The canvas uses a uniform-grid spatial index to query visible nodes and their incident projected relations before drawing. A 10,000-position viewport-query test protects this path. This is not yet a browser-frame-rate benchmark; NW-05-07 owns formal performance and accessibility verification.

## Semantic command contract

`applySemanticCommand(model, history, command)` accepts `kind` (`node` or `relation`) and `operation` (`create`, `update`, `delete`). The command pins `expectedVersion`, supplies a stable command ID, complete typed value for create/update, actor, provenance and timestamp. A stale base version, invalid history, unknown field, missing target, duplicate ID or invalid resulting model is rejected before returning any new state. Deleting a node with incident relations is blocked; callers must remove the relations explicitly first. Successful commands increment model version and append an immutable `neuro-weave/history@0.1` event. Inputs are never mutated. AI-generated changes remain proposals until explicitly accepted by the caller.

## Undo/redo contract

`createCommandHistoryController(model, history)` exposes `execute`, `undo`, `redo`, `snapshot` and read-only state getters. Every undo/redo is a new validated semantic command with distinct command ID, actor/provenance metadata and timestamp. Earlier history entries remain unchanged. Exact inverse/forward payloads are captured from each resulting event, avoiding reliance on whichever event happens to be at the journal tail during a later undo. Undo/redo events are tagged in provenance so the controller can rebuild its logical branches from an existing append-only history sequence.

## Project envelope and persistence

The project envelope is `neuro-weave/project@0.1`, format version 1. Its model/history SHA-256 digest covers schema, format version, export timestamp, canonical model and history. Workspace presentation state has a separate SHA-256 digest and is validated against the imported model. Import verifies the history sequence by reversing it to a valid initial model and replaying it to the supplied final model before the workspace can be replaced.

The browser stores projects in localStorage under a key derived from model ID and remembers the last active project. Export/import uses JSON files for portable backup. SHA-256 detects changes when the digest is not recomputed; it is not a digital signature or proof of author identity. Multi-change history events fail closed in format 0.1.

See `PROJECT-FORMAT.md` and `schema/neuro-weave-project.schema.json` for the normative envelope details.

## Run and verify

```bash
npm --prefix packages/neuro-weave-workspace start
npm --prefix packages/neuro-weave-workspace run check
npm --prefix packages/neuro-weave-workspace test
```

Open `http://127.0.0.1:4173`. The server binds to loopback only.

## Explicit limitations

- Saved projects are browser-local; cloud sync and cross-device recovery are not implemented.
- The active history controller is in-memory, although the full append-only history is persisted inside the project envelope.
- The layout is deterministic grid placement, not force-directed layout.
- Canvas rendering is a prototype; very large graph benchmarks, relation bundling, end-to-end browser automation and full accessibility audit remain outstanding.
