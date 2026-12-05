# NeuroWeave Interactive Workspace 0.1

A zero-dependency browser prototype for the five synchronized semantic lenses.

## Run

Requires Node.js 20+.

```bash
npm start
```

Open http://127.0.0.1:4173. The server binds to loopback only and serves this package's static files.

## Current slice

- Five semantic lens projections over one canonical model fixture.
- Lens Relay preserves canonical selection IDs between lenses and reports out-of-scope selections.
- Deterministic canvas layout, pointer pan, wheel/toolbar zoom and viewport culling.
- Keyboard navigation and an accessible canonical element list.
- Inspector explanations for declared meaning, structural impact, linked constraints/capabilities and interpretation limits.
- Browser-based node/relation create, edit and delete controls backed by full canonical-model validation.
- Optimistic version checks; invalid edits are rejected without committing partial state.
- Append-only in-memory session history with compensating Undo/Redo commands and a recent-event journal.
- Model history is kept separate from lens selection, camera and layout state.

## Editing and history

Create or select a canonical node/relation, then use the inspector controls to edit or delete it. Relation endpoints must reference existing nodes. Node deletion is rejected while incident relations remain; remove those relations explicitly first.

Undo and Redo never remove or rewrite past events. They append new validated commands with their own actor, provenance and timestamp. A new accepted edit clears the redo branch without deleting its earlier events. Multi-step undo/redo uses the exact inverse payload captured for each command.

The history controller and journal currently live in memory for the browser session. Durable project/history persistence, import/export and cross-session recovery are not implemented yet.

## Verify

```bash
npm --prefix packages/neuro-weave-workspace run check
npm --prefix packages/neuro-weave-workspace test
```

The tests cover semantic command contracts, explanations, append-only undo/redo behavior, branch reconstruction and static DOM wiring. They are not a substitute for a full browser automation and performance audit.
