# Unified Diagnostic Contract

Every diagnostic emitted by model validation, causal analysis, impact analysis, constraint analysis, migration, and history validation uses the same required fields:

| Field | Meaning |
|---|---|
| `code` | Stable machine-readable identifier. |
| `severity` | `error`, `warning`, or `info`. |
| `explanation` | Human-readable reason; consumers must not branch on this text. |
| `affectedIds` | Stable IDs of affected model elements. |
| `trace` | `{ nodeIds, relationIds }` showing the evidence path. |
| `remediation` | Actionable next step or explicit statement of what evidence is missing. |

## API

- `createDiagnostic(input)` validates and creates a canonical object.
- `normalizeDiagnostic(input)` adapts legacy `message`/`elementIds` inputs.
- `validateDiagnostic(input)` returns `{ valid, diagnostic, issues }`.

Thrown contract errors use `NeuroWeaveError` code `DIAGNOSTIC_INVALID`.

## Compatibility

Model validation retains `message` and `elementIds` aliases for existing consumers while also emitting canonical fields. New consumers should use `explanation` and `affectedIds`. Migration diagnostics additionally retain `path` and `migration` context. History validation issues retain `details`.

The trace shape is always an object with arrays. It never varies between an array, a node list, and an arbitrary object.
