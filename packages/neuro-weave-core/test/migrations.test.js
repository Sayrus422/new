import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMigrationRegistry, MigrationError } from "../src/migrations.js";

const fixture = JSON.parse(await readFile(new URL("./fixtures/model-legacy.json", import.meta.url), "utf8"));
const sourceSchema = "neuro-weave/model@0.0-test-fixture";
const targetSchema = "neuro-weave/model@0.1-test-fixture";

function preserveExtensionMigration(model) {
  return {
    model: { ...model, schema: targetSchema },
    diagnostics: []
  };
}

test("migrates through an explicit registered path without mutating source", async () => {
  const registry = createMigrationRegistry();
  registry.register({ from: sourceSchema, to: targetSchema, migrate: preserveExtensionMigration });
  const original = structuredClone(fixture);
  const result = await registry.migrate(fixture, targetSchema);
  assert.equal(result.model.schema, targetSchema);
  assert.deepEqual(result.model.metadata, fixture.metadata);
  assert.deepEqual(result.model.legacyExtension, fixture.legacyExtension);
  assert.deepEqual(fixture, original);
  assert.deepEqual(result.migrations, [{ from: sourceSchema, to: targetSchema }]);
});

test("does not silently discard unknown nested data", async () => {
  const registry = createMigrationRegistry();
  registry.register({
    from: sourceSchema,
    to: targetSchema,
    migrate: model => {
      const { legacyExtension, ...rest } = model;
      return {
        model: { ...rest, schema: targetSchema },
        diagnostics: []
      };
    }
  });
  await assert.rejects(
    registry.migrate(fixture, targetSchema),
    error => error instanceof MigrationError &&
      error.code === "MIGRATION_DATA_LOSS_UNACKNOWLEDGED" &&
      error.details.paths.includes("/legacyExtension")
  );
});

test("detects removed array entries as potentially lossy data", async () => {
  const registry = createMigrationRegistry();
  registry.register({
    from: sourceSchema,
    to: targetSchema,
    migrate: model => ({
      model: { ...model, schema: targetSchema, metadata: { ...model.metadata, vendorExtension: { ...model.metadata.vendorExtension, payload: [17] } } },
      diagnostics: []
    })
  });
  await assert.rejects(
    registry.migrate(fixture, targetSchema),
    error => error.code === "MIGRATION_DATA_LOSS_UNACKNOWLEDGED" &&
      error.details.paths.includes("/metadata/vendorExtension/payload/0")
  );
});

test("allows array reordering without reporting data loss", async () => {
  const registry = createMigrationRegistry();
  registry.register({
    from: sourceSchema,
    to: targetSchema,
    migrate: model => ({
      model: { ...model, schema: targetSchema, metadata: { ...model.metadata, vendorExtension: { ...model.metadata.vendorExtension, payload: [...model.metadata.vendorExtension.payload].reverse() } } },
      diagnostics: []
    })
  });
  const result = await registry.migrate(fixture, targetSchema);
  assert.deepEqual(result.model.metadata.vendorExtension.payload, [17, "preserve"]);
});

test("allows data removal only with an explicit JSON Pointer diagnostic", async () => {
  const registry = createMigrationRegistry();
  registry.register({
    from: sourceSchema,
    to: targetSchema,
    migrate: model => {
      const { legacyExtension, ...rest } = model;
      return {
        model: { ...rest, schema: targetSchema },
        diagnostics: [{
          code: "DATA_REMOVED",
          severity: "warning",
          path: "/legacyExtension",
          message: "Legacy extension is intentionally dropped by this fixture migration."
        }]
      };
    }
  });
  const result = await registry.migrate(fixture, targetSchema);
  const removal = result.diagnostics.find(item => item.code === "DATA_REMOVED");
  assert.ok(removal);
  assert.deepEqual(removal.migration, { from: sourceSchema, to: targetSchema });
  assert.equal("legacyExtension" in result.model, false);
});

test("rejects a migration whose output does not match its declared target", async () => {
  const registry = createMigrationRegistry();
  registry.register({ from: sourceSchema, to: targetSchema, migrate: model => ({ model, diagnostics: [] }) });
  await assert.rejects(registry.migrate(fixture, targetSchema), error => error.code === "MIGRATION_TARGET_MISMATCH");
});

test("detects nondeterministic migration results", async () => {
  const registry = createMigrationRegistry();
  let calls = 0;
  registry.register({
    from: sourceSchema,
    to: targetSchema,
    migrate: model => ({ model: { ...model, schema: targetSchema, run: ++calls }, diagnostics: [] })
  });
  await assert.rejects(registry.migrate(fixture, targetSchema), error => error.code === "MIGRATION_NOT_DETERMINISTIC");
});

test("rejects missing and ambiguous migration paths", async () => {
  const missing = createMigrationRegistry();
  await assert.rejects(missing.migrate(fixture, targetSchema), error => error.code === "MIGRATION_PATH_NOT_FOUND");

  const ambiguous = createMigrationRegistry();
  const middleA = "neuro-weave/model@0.0-a";
  const middleB = "neuro-weave/model@0.0-b";
  ambiguous.register({ from: sourceSchema, to: middleA, migrate: model => ({ model: { ...model, schema: middleA }, diagnostics: [] }) });
  ambiguous.register({ from: middleA, to: targetSchema, migrate: model => ({ model: { ...model, schema: targetSchema }, diagnostics: [] }) });
  ambiguous.register({ from: sourceSchema, to: middleB, migrate: model => ({ model: { ...model, schema: middleB }, diagnostics: [] }) });
  ambiguous.register({ from: middleB, to: targetSchema, migrate: model => ({ model: { ...model, schema: targetSchema }, diagnostics: [] }) });
  await assert.rejects(ambiguous.migrate(fixture, targetSchema), error => error.code === "MIGRATION_PATH_AMBIGUOUS");
});

test("supports ordered multi-step migration chains", async () => {
  const registry = createMigrationRegistry();
  const middle = "neuro-weave/model@0.0-intermediate-fixture";
  registry.register({ from: sourceSchema, to: middle, migrate: model => ({ model: { ...model, schema: middle }, diagnostics: [] }) });
  registry.register({ from: middle, to: targetSchema, migrate: model => ({ model: { ...model, schema: targetSchema }, diagnostics: [] }) });
  const result = await registry.migrate(fixture, targetSchema);
  assert.deepEqual(result.migrations, [{ from: sourceSchema, to: middle }, { from: middle, to: targetSchema }]);
  assert.equal(result.model.schema, targetSchema);
});

test("loads migrations supplied when creating a registry", async () => {
  const registry = createMigrationRegistry({ migrations: [{ from: sourceSchema, to: targetSchema, migrate: preserveExtensionMigration }] });
  assert.equal(registry.size, 1);
  assert.equal((await registry.migrate(fixture, targetSchema)).model.schema, targetSchema);
});

test("rejects a failed validator even when no migration is required", async () => {
  const registry = createMigrationRegistry();
  await assert.rejects(
    registry.migrate(fixture, sourceSchema, { validate: () => ({ valid: false }) }),
    error => error.code === "MIGRATION_OUTPUT_INVALID"
  );
});

test("supports a no-op migration to the model's current schema", async () => {
  const registry = createMigrationRegistry();
  const result = await registry.migrate(fixture, sourceSchema);
  assert.deepEqual(result.model, fixture);
  assert.deepEqual(result.migrations, []);
});

test("MigrationError extends the shared public error contract", async () => {
  const registry = createMigrationRegistry();
  await assert.rejects(registry.migrate(fixture, targetSchema), error => error instanceof MigrationError && error.name === "MigrationError" && typeof error.code === "string");
});

test("validates migration definitions and duplicate edges", () => {
  const registry = createMigrationRegistry();
  assert.throws(() => registry.register({ from: sourceSchema, to: sourceSchema, migrate() {} }), error => error.code === "MIGRATION_DEFINITION_INVALID");
  registry.register({ from: sourceSchema, to: targetSchema, migrate: preserveExtensionMigration });
  assert.throws(() => registry.register({ from: sourceSchema, to: targetSchema, migrate: preserveExtensionMigration }), error => error.code === "MIGRATION_DUPLICATE");
});
