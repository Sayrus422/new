# Model migration registry

The core exports `createMigrationRegistry` and `MigrationError` from `src/index.js`.

```js
import { createMigrationRegistry } from "./src/index.js";

const registry = createMigrationRegistry();
registry.register({
  from: "neuro-weave/model@0.1",
  to: "neuro-weave/model@0.2",
  migrate(model) {
    return {
      model: { ...model, schema: "neuro-weave/model@0.2" },
      diagnostics: []
    };
  }
});

const result = await registry.migrate(model, "neuro-weave/model@0.2", {
  validate: (candidate, schemaId) => validateAgainstSchema(candidate, schemaId)
});
```

## Guarantees and limits

- Migrations are explicit directed edges. The registry finds a unique path; missing or ambiguous paths fail with stable error codes.
- The source model is cloned. Migration callbacks receive a fresh clone and must be pure: the registry executes each callback twice with identical input and rejects differing output.
- Every output must declare the edge's exact target schema identifier.
- Removed object properties and array entries are detected recursively. Each removal must have a `DATA_REMOVED` diagnostic with severity `warning` or `error` and its exact JSON Pointer path. Unacknowledged loss aborts the migration.
- Optional target validation runs after every edge. A false result or `{ valid: false }` aborts the chain.
- Results include the migrated model, ordered diagnostics, and applied edges. Errors expose stable `code` and structured `details`.

The repository does not yet publish an earlier production schema than `neuro-weave/model@0.1`, so no production migration edge is registered by default. The migration test fixture uses explicitly test-only schema identifiers; it is not a claim that `model@0.0` was a released format.
