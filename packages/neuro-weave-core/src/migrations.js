import { NeuroWeaveError } from "./errors.js";
import { normalizeDiagnostic } from "./diagnostics.js";

export class MigrationError extends NeuroWeaveError {
  constructor(code, message, details = {}) {
    super(code, message, details);
    this.name = "MigrationError";
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneJson(value) {
  return structuredClone(value);
}

function equalJson(left, right) {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) &&
      left.length === right.length && left.every((item, index) => equalJson(item, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index] && equalJson(left[key], right[key]));
}

function collectRemovedPaths(before, after, path = "") {
  const removed = [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const matchedAfter = new Set();
    for (let index = 0; index < before.length; index += 1) {
      const match = after.findIndex((candidate, candidateIndex) =>
        !matchedAfter.has(candidateIndex) && equalJson(before[index], candidate)
      );
      if (match === -1) removed.push(`${path}/${index}`);
      else matchedAfter.add(match);
    }
    return removed;
  }
  if (!isRecord(before) || !isRecord(after)) return removed;
  for (const key of Object.keys(before)) {
    const nextPath = `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
    if (!Object.hasOwn(after, key)) removed.push(nextPath);
    else removed.push(...collectRemovedPaths(before[key], after[key], nextPath));
  }
  return removed;
}

function validateMigrationResult(result, expectedSchema, migration) {
  if (!isRecord(result) || !isRecord(result.model) || !Array.isArray(result.diagnostics)) {
    throw new MigrationError(
      "MIGRATION_RESULT_INVALID",
      `Migration ${migration.from} -> ${migration.to} must return { model, diagnostics }.`
    );
  }
  if (result.model.schema !== expectedSchema) {
    throw new MigrationError(
      "MIGRATION_TARGET_MISMATCH",
      `Migration declared target ${expectedSchema} but returned ${String(result.model.schema)}.`
    );
  }
  for (const diagnostic of result.diagnostics) {
    if (!isRecord(diagnostic) ||
        typeof diagnostic.code !== "string" ||
        typeof diagnostic.severity !== "string" ||
        typeof diagnostic.message !== "string" ||
        typeof diagnostic.path !== "string") {
      throw new MigrationError(
        "MIGRATION_DIAGNOSTIC_INVALID",
        "Each migration diagnostic must include code, severity, message, and JSON Pointer path."
      );
    }
  }
}

function assertRemovedDataAcknowledged(before, after, diagnostics, migration) {
  const removedPaths = collectRemovedPaths(before, after);
  const acknowledged = new Set(
    diagnostics
      .filter(item => item.code === "DATA_REMOVED" && ["warning", "error"].includes(item.severity))
      .map(item => item.path)
  );
  const unacknowledged = removedPaths.filter(path => !acknowledged.has(path));
  if (unacknowledged.length > 0) {
    throw new MigrationError(
      "MIGRATION_DATA_LOSS_UNACKNOWLEDGED",
      `Migration ${migration.from} -> ${migration.to} removed data without explicit diagnostics.`,
      { paths: unacknowledged }
    );
  }
}

export function createMigrationRegistry({ migrations = [] } = {}) {
  const registry = new Map();

  function register(migration) {
    if (!isRecord(migration) ||
        typeof migration.from !== "string" || migration.from.trim() === "" ||
        typeof migration.to !== "string" || migration.to.trim() === "" ||
        migration.from === migration.to ||
        typeof migration.migrate !== "function") {
      throw new MigrationError(
        "MIGRATION_DEFINITION_INVALID",
        "A migration requires distinct non-empty from/to schema identifiers and a migrate function."
      );
    }
    const key = `${migration.from}\u0000${migration.to}`;
    if (registry.has(key)) {
      throw new MigrationError(
        "MIGRATION_DUPLICATE",
        `Migration ${migration.from} -> ${migration.to} is already registered.`
      );
    }
    const frozen = Object.freeze({
      from: migration.from,
      to: migration.to,
      migrate: migration.migrate
    });
    registry.set(key, frozen);
    return () => registry.delete(key);
  }

  function findPaths(from, to) {
    const paths = [];
    function visit(current, path, visited) {
      if (current === to) {
        paths.push(path);
        return;
      }
      for (const migration of registry.values()) {
        if (migration.from !== current || visited.has(migration.to)) continue;
        visit(migration.to, [...path, migration], new Set([...visited, migration.to]));
      }
    }
    visit(from, [], new Set([from]));
    return paths;
  }

  async function migrate(model, targetSchema, { validate } = {}) {
    if (!isRecord(model) || typeof model.schema !== "string" || model.schema.trim() === "") {
      throw new MigrationError("MIGRATION_SOURCE_INVALID", "Source model must have a schema identifier.");
    }
    if (typeof targetSchema !== "string" || targetSchema.trim() === "") {
      throw new MigrationError("MIGRATION_TARGET_INVALID", "Target schema identifier must be a non-empty string.");
    }
    if (model.schema === targetSchema) {
      const unchanged = cloneJson(model);
      if (validate) {
        const validationResult = await validate(cloneJson(unchanged), targetSchema);
        if (validationResult === false || validationResult?.valid === false) {
          throw new MigrationError(
            "MIGRATION_OUTPUT_INVALID",
            `Model failed validation for ${targetSchema}.`,
            { validation: validationResult }
          );
        }
      }
      return { model: unchanged, diagnostics: [], migrations: [] };
    }

    const paths = findPaths(model.schema, targetSchema);
    if (paths.length === 0) {
      throw new MigrationError(
        "MIGRATION_PATH_NOT_FOUND",
        `No registered migration path from ${model.schema} to ${targetSchema}.`,
        { from: model.schema, to: targetSchema }
      );
    }
    if (paths.length > 1) {
      throw new MigrationError(
        "MIGRATION_PATH_AMBIGUOUS",
        `More than one migration path exists from ${model.schema} to ${targetSchema}.`,
        { from: model.schema, to: targetSchema, paths: paths.map(path => path.map(item => item.to)) }
      );
    }

    let current = cloneJson(model);
    const allDiagnostics = [];
    const applied = [];
    for (const migration of paths[0]) {
      const input = cloneJson(current);
      const first = await migration.migrate(cloneJson(input));
      validateMigrationResult(first, migration.to, migration);
      assertRemovedDataAcknowledged(input, first.model, first.diagnostics, migration);

      const second = await migration.migrate(cloneJson(input));
      validateMigrationResult(second, migration.to, migration);
      if (!equalJson(first, second)) {
        throw new MigrationError(
          "MIGRATION_NOT_DETERMINISTIC",
          `Migration ${migration.from} -> ${migration.to} produced different results for identical input.`
        );
      }
      if (validate) {
        const validationResult = await validate(cloneJson(first.model), migration.to);
        if (validationResult === false || validationResult?.valid === false) {
          throw new MigrationError(
            "MIGRATION_OUTPUT_INVALID",
            `Migrated model failed target schema validation for ${migration.to}.`,
            { validation: validationResult }
          );
        }
      }
      current = cloneJson(first.model);
      allDiagnostics.push(...first.diagnostics.map(diagnostic => ({
        ...normalizeDiagnostic({
          code: diagnostic.code,
          severity: diagnostic.severity,
          message: diagnostic.message,
          affectedIds: [],
          trace: [],
          remediation: diagnostic.remediation ?? "Review the migration's reported data transformation."
        }),
        message: diagnostic.message,
        path: diagnostic.path,
        migration: { from: migration.from, to: migration.to }
      })));
      applied.push({ from: migration.from, to: migration.to });
    }

    return { model: current, diagnostics: allDiagnostics, migrations: applied };
  }

  for (const migration of migrations) register(migration);

  return Object.freeze({ register, migrate, get size() { return registry.size; } });
}
