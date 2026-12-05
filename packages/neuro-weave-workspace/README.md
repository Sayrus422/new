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
- Accessible canonical element list and read-only inspector.
- Session, camera and layout data are separate from the model. This prototype does not mutate or save the canonical model.

The demo data is a small illustrative model. The projection/session API is separately tested with Node's built-in test runner. This is a working visual prototype, not yet a full editor: semantic editing, persistence, history UI, import/export and large-graph benchmark work remain later roadmap tasks.

## Contracts

See `src/workspace.js` for the workspace session contract and lens projection adapters. The canonical model is not decorated with positions, camera state or selection metadata.
