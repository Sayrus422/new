# NeuroWeave Interactive Workspace 0.1

A zero-dependency browser prototype for the five synchronized semantic lenses.

## Run

Requires Node.js 20+.

```bash
npm start
```

Open http://127.0.0.1:4173. The server binds to loopback only and serves the workspace plus an explicit allowlist of NeuroWeave Core modules required by the browser app.

## Current slice

- Five semantic lens projections over one canonical model fixture.
- Lens Relay preserves canonical IDs across lenses and reports out-of-scope selections.
- Deterministic canvas layout, pointer pan, wheel/toolbar zoom, viewport culling and accessible element navigation.
- Inspector explanations for declared meaning, structural impact, linked constraints/capabilities and interpretation limits.
- Browser-based node/relation create, edit and delete controls backed by full canonical-model validation.
- Optimistic version checks; invalid edits are rejected without committing partial state.
- Append-only in-memory history with compensating Undo/Redo commands and a recent-event journal.
- Versioned `neuro-weave/project@0.1` envelopes with SHA-256 integrity for model/history and a separate integrity domain for workspace presentation state.
- JSON import/export and browser-local save/restore, keyed by model ID.

## Editing and history

Create or select a canonical node/relation, then use the inspector controls to edit or delete it. Relation endpoints must reference existing nodes. Node deletion is rejected while incident relations remain; remove those relations explicitly first.

Undo and Redo never remove or rewrite past events. They append new validated commands with their own actor, provenance and timestamp. A new accepted edit clears the redo branch without deleting earlier events. Multi-step undo/redo uses the exact inverse payload captured for each command.

## Project storage

- **Save** stores a verified project envelope in localStorage and remembers the last active model.
- **Export** downloads a JSON project file.
- **Import** verifies the envelope before replacing the active workspace.
- **Restore** loads the last saved project when the workspace starts.

LocalStorage is browser/device scoped; JSON export is the portable backup. Cloud sync and cross-device collaboration are not implemented.

The strict JSON Schema is `schema/neuro-weave-project.schema.json`. Envelope semantics, integrity domains and verification order are specified in `PROJECT-FORMAT.md`.

## Verify

```bash
npm --prefix packages/neuro-weave-workspace run check
npm --prefix packages/neuro-weave-workspace test
```

Tests cover semantic commands, explanations, append-only undo/redo, history reconstruction, project round-trip/tamper detection, and static DOM wiring. They do not replace a full browser automation, performance or accessibility audit.
