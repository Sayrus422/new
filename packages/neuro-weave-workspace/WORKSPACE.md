# Interactive Semantic Workspace 0.1

## Scope

This package is the first executable visual workspace slice for NeuroWeave. It is a browser-based, zero-runtime-dependency prototype over a canonical `neuro-weave/model@0.1` fixture. It is not yet a full semantic editor or persistence client.

## Package layout

- `src/workspace.js`: framework-independent workspace session, validation, five lens projections, Lens Relay, canonical selection, keyboard-order navigation and camera state operations.
- `src/commands.js`: version-checked semantic node/relation commands, full-model validation and append-only history event creation.
- `test/commands.test.js`: positive and adversarial semantic command contract tests.
- `app.js`, `index.html`, `styles.css`: browser workspace and canvas renderer.
- `sample-model.js`: explicit demonstration model.
- `server.js`: loopback-only static server.
- `test/workspace.test.js`: Node built-in contract tests.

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

The `neuro-weave/workspace@0.1` session stores project model identity/version, active lens, canonical selection, per-lens camera/filter state and presentation layout. It is a separate object from the model. Pan, zoom, layout and selection do not mutate the canonical model and are not passed into lowering or IR fingerprinting.

Each lens view enforces zoom in the range 0.2–4 and finite pan coordinates. Session validation rejects unknown fields, stale model references and stale selected IDs.

## Interaction

- Drag the field to pan.
- Scroll or use +/- controls to zoom.
- Click a node or relation to select its canonical ID.
- Arrow keys move through stable sorted element IDs.
- Keys 1–5 switch lenses without clearing selection.
- 0 resets the active lens camera.
- The accessible canonical element list offers a non-canvas selection path.

The canvas uses a uniform-grid spatial index to query visible nodes and their incident projected relations before drawing. A 10,000-position viewport-query test protects this path. The accessible list remains complete for the active projection. This is not yet a browser-frame-rate benchmark; NW-05-07 owns formal performance and accessibility verification.

## Run and verify

```bash
npm --prefix packages/neuro-weave-workspace start
npm --prefix packages/neuro-weave-workspace run check
npm --prefix packages/neuro-weave-workspace test
```

Open `http://127.0.0.1:4173`. The server binds to loopback only.

## Semantic command contract

`applySemanticCommand(model, history, command)` accepts `kind` (`node` or `relation`) and `operation` (`create`, `update`, `delete`). The command pins `expectedVersion`, supplies a stable command ID, complete typed value for create/update, actor, provenance and canonical UTC timestamp. A stale base version, invalid history, unknown field, missing target, duplicate ID or invalid resulting model is rejected before returning any new state. Deleting a node with incident relations is blocked; callers must remove the relations explicitly first. Successful commands increment model version and append an immutable `neuro-weave/history@0.1` event. Inputs are never mutated. AI-generated changes remain proposals until explicitly accepted by the caller.

The browser inspector remains read-only; wiring the command API into interactive edit forms is a subsequent UI integration step.

## Explicit limitations

- The demo model is not yet persisted.
- No history/undo UI, import/export or persistent project storage are implemented in this slice.
- The layout is deterministic grid placement, not force-directed layout.
- Canvas rendering is a prototype; very large graph benchmarks, relation bundling and accessibility audit remain outstanding.
