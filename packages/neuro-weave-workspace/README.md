# NeuroWeave Interactive Workspace 0.1

A zero-dependency browser prototype for the five synchronized semantic lenses.

## Run

Requires Node.js 20+.

```bash
npm start
``

Open http://127.0.0.1:4173. The server binds to loopback only and serves this package's static files.

## Current slice

- Five lens projections over one canonical model fixture.
- Lens Relay preserves canonical selection IDs between lenses and reports out-of-scope selections.
- Canvas field with deterministic layout, pointer pan, wheel/toolbar zoom and viewport culling.
- Keyboard navigation with arrow keys, 1–5 lens switching, +/- zoom and 0 reset.
- Accessible canonical element list and inspector.
- Validated semantic command API for node/relation create, update and delete operations.
- Optimistic model-version checks and append-only immutable history events; invalid edits are rejected atomically.
- Session, camera and layout data remain separate from the canonical model.

The demo data is still a small illustrative model. Semantic editing is currently exposed through the framework-independent command API and covered by contract tests; the browser inspector remains read-only in this slice. Durable persistence, history/undo UI, import/export and large-graph benchmark work remain later roadmap tasks.

## Contracts

See `src/workspace.js` for session/projection contracts and `src/commands.js` for `applySemanticCommand(model, history, command)`. Commands require an exact `expectedVersion`, a typed element payload, actor/provenance metadata and a canonical timestamp. Every accepted command validates the complete next model before committing a versioned history event. AI proposals must be explicitly accepted by the caller before being passed as commands. The canonical model is not decorated with positions, camera state or selection metadata.
