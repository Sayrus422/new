import { canonicalStringify, contentDigest } from "./fingerprint.js";
import { computeExecutionDigest, executeIR, getReferenceBackendCapabilities } from "./reference-backend.js";
import { verifyIR } from "./ir-verifier.js";

const REPLAY_SCHEMA = "neuro-weave/replay@0.1";
const REPLAY_FIELDS = new Set([
  "schema", "replayId", "replayDigest", "backendId", "ir", "executionDigest", "executionResult"
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function issue(code, message) {
  return { code, severity: "error", message };
}
function report(issues, replay = null) {
  return {
    valid: issues.length === 0,
    status: issues.length === 0 ? "valid" : "invalid",
    replayId: replay?.replayId ?? null,
    executionDigest: replay?.executionDigest ?? null,
    issues
  };
}
function replayPayload(record) {
  const { replayId, replayDigest, ...payload } = record;
  return payload;
}
function compareReplay(ir, record) {
  const issues = [];
  if (!isRecord(record)) {
    return { issues: [issue("REPLAY_SHAPE_INVALID", "Replay record must be a plain JSON object." )] };
  }
  for (const key of Object.keys(record)) {
    if (!REPLAY_FIELDS.has(key)) issues.push(issue("REPLAY_FIELD_UNKNOWN", `Unknown replay field: ${key}.`));
  }
  for (const key of REPLAY_FIELDS) {
    if (!Object.hasOwn(record, key)) issues.push(issue("REPLAY_FIELD_MISSING", `Replay record is missing '${key}'.`));
  }
  if (record.schema !== REPLAY_SCHEMA) issues.push(issue("REPLAY_SCHEMA_UNSUPPORTED", "Unsupported replay schema identifier."));
  if (record.backendId !== getReferenceBackendCapabilities().backendId) {
    issues.push(issue("REPLAY_BACKEND_UNSUPPORTED", "Replay backend identity does not match this reference backend."));
  }
  if (!isRecord(record.ir) || record.ir.schema !== ir?.schema ||
      record.ir.irId !== ir?.irId || record.ir.irDigest !== ir?.irDigest) {
    issues.push(issue("REPLAY_IR_MISMATCH", "Replay record is bound to a different IR identity or digest."));
  }
  if (!/^replay-[a-f0-9]{20}$/.test(record.replayId ?? "") ||
      !/^[a-f0-9]{64}$/.test(record.replayDigest ?? "")) {
    issues.push(issue("REPLAY_IDENTITY_INVALID", "Replay ID or digest has an invalid format."));
  } else {
    try {
      const digest = contentDigest(replayPayload(record));
      if (digest !== record.replayDigest || record.replayId !== `replay-${digest.slice(0, 20)}`) {
        issues.push(issue("REPLAY_DIGEST_MISMATCH", "Replay record digest or content-addressed ID does not match its payload."));
      }
    } catch {
      issues.push(issue("REPLAY_PAYLOAD_INVALID", "Replay record must contain acyclic JSON-compatible data."));
    }
  }

  const verification = verifyIR(ir);
  if (!verification.valid || !verification.executable) {
    issues.push(issue("REPLAY_IR_NOT_EXECUTABLE", "Replay requires a valid executable IR."));
    return { issues };
  }
  if (!isRecord(record.executionResult) || record.executionResult.status !== "completed" ||
      typeof record.executionDigest !== "string" ||
      record.executionResult.executionDigest !== record.executionDigest) {
    issues.push(issue("REPLAY_EXECUTION_INVALID", "Replay requires a completed execution result with a matching execution digest."));
    return { issues };
  }
  try {
    if (computeExecutionDigest(record.executionResult) !== record.executionDigest) {
      issues.push(issue("REPLAY_EXECUTION_DIGEST_MISMATCH", "Recorded execution result does not match its execution digest."));
      return { issues };
    }
    const config = record.executionResult.executionConfig;
    if (!isRecord(config)) {
      issues.push(issue("REPLAY_CONFIG_MISSING", "Recorded execution configuration is missing."));
      return { issues };
    }
    const expected = executeIR(ir, config);
    if (expected.status !== "completed") {
      issues.push(issue("REPLAY_EXECUTION_REJECTED", "The recorded execution configuration is no longer executable by this backend."));
      return { issues };
    }
    if (expected.executionDigest !== record.executionDigest ||
        canonicalStringify(expected) !== canonicalStringify(record.executionResult)) {
      issues.push(issue("REPLAY_DIVERGENCE", "Deterministic replay differs from the recorded execution result, event order, or provenance."));
      return { issues, expected };
    }
    return { issues, expected };
  } catch {
    issues.push(issue("REPLAY_VALIDATION_FAILED", "Replay validation failed because the record contains invalid or unsupported data."));
    return { issues };
  }
}

/**
 * Create a content-addressed replay envelope from a completed reference execution.
 * No wall-clock timestamp is included, so identical executions produce identical records.
 */
export function createExecutionReplay(ir, executionResult) {
  const verification = verifyIR(ir);
  if (!verification.valid || !verification.executable) {
    return report([issue("REPLAY_IR_NOT_EXECUTABLE", "A replay record can only be created for valid executable IR.")]);
  }
  if (!isRecord(executionResult) || executionResult.status !== "completed" ||
      executionResult.backendId !== getReferenceBackendCapabilities().backendId ||
      executionResult.irId !== ir.irId || executionResult.irDigest !== ir.irDigest ||
      typeof executionResult.executionDigest !== "string") {
    return report([issue("REPLAY_EXECUTION_INVALID", "Only a completed execution result from this backend and exact IR can be recorded.")]);
  }
  try {
    if (computeExecutionDigest(executionResult) !== executionResult.executionDigest) {
      return report([issue("REPLAY_EXECUTION_DIGEST_MISMATCH", "Execution result digest does not match its contents.")]);
    }
    const payload = {
      schema: REPLAY_SCHEMA,
      backendId: executionResult.backendId,
      ir: { schema: ir.schema, irId: ir.irId, irDigest: ir.irDigest },
      executionDigest: executionResult.executionDigest,
      executionResult: structuredClone(executionResult)
    };
    const replayDigest = contentDigest(payload);
    const record = {
      ...payload,
      replayId: `replay-${replayDigest.slice(0, 20)}`,
      replayDigest
    };
    return { ...report([], record), record };
  } catch {
    return report([issue("REPLAY_CREATION_FAILED", "Execution result cannot be represented as a canonical replay record.")]);
  }
}

/**
 * Re-evaluate only the current pure reference profile and compare every result,
 * event, logical tick and provenance reference. This function performs no external I/O.
 */
export function verifyExecutionReplay(ir, replay) {
  return report(compareReplay(ir, replay).issues, replay);
}

/**
 * Return the deterministic result reconstructed from a valid replay record.
 * The current reference profile is side-effect-free, so replay invokes no external effects.
 */
export function replayExecution(ir, replay) {
  const checked = compareReplay(ir, replay);
  if (checked.issues.length > 0) {
    return { status: "rejected", replayId: replay?.replayId ?? null, diagnostics: checked.issues, result: null };
  }
  return {
    status: "replayed",
    replayId: replay.replayId,
    executionDigest: replay.executionDigest,
    result: checked.expected
  };
}
