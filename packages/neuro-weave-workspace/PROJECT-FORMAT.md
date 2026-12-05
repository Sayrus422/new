# NeuroWeave Project Format 0.1

## Envelope

The workspace import/export format is `neuro-weave/project@0.1`, format version `1`.

A project envelope contains:

- `schema`: exact project schema identifier.
- `formatVersion`: supported integer format version.
- `exportedAt`: canonical UTC timestamp.
- `model`: canonical `neuro-weave/model@0.1` document.
- `history`: matching `neuro-weave/history@0.1` append-only event chain.
- `workspace`: optional presentation state, or null.
- `integrity`: SHA-256 digest for schema, format version, export timestamp, canonical model and history.
- `presentationIntegrity`: separate SHA-256 digest for schema, format version and workspace presentation state.

Unknown envelope fields and unsupported versions are rejected. The model/history digest deliberately excludes workspace camera, lens, selection and layout state. Presentation state has its own integrity digest and is validated against the imported model identity/version.

## Import verification

Import is atomic: the active workspace is not replaced until every check succeeds.

1. Validate exact envelope fields, schema, version, timestamp and digest shapes.
2. Validate the canonical model with the core model validator.
3. Validate the history schema, event sequence, version chain, model identity and previous-event links.
4. Require the history current version to match the supplied model version.
5. Reverse the event sequence from the supplied model to reconstruct an initial model, then validate the initial model.
6. Replay every event forward and verify that the final canonical node/relation set and model metadata match the supplied model.
7. Verify the model/history SHA-256 digest.
8. Verify the separate workspace presentation digest and validate the workspace session against the model.

Format 0.1 accepts one canonical node or relation change per history event. Multi-change events and unsupported paths fail closed. Model arrays are compared by canonical element ID during event-chain reconstruction because history 0.1 identifies collection elements by ID rather than recording array positions; the exported model's original array order is preserved.

## Storage

The browser workspace supports:

- **Save** — write a verified project envelope to local browser storage, keyed by model ID, and remember the last active project.
- **Export** — download the verified envelope as JSON.
- **Import** — parse and verify a JSON project before replacing the active workspace.
- **Restore** — attempt to load the last saved project when the workspace starts.

Local browser storage is device/browser scoped and subject to browser quota and privacy settings. JSON export is the portable backup path. This prototype does not sync projects across devices or provide cloud storage.

## Integrity limits

SHA-256 detects accidental or unauthorized changes when the digest is not also recomputed. It is not a digital signature and does not establish who authored a project. A party able to edit both content and digest can produce a self-consistent envelope. Future signed provenance, encryption and trusted collaboration are separate security work.
