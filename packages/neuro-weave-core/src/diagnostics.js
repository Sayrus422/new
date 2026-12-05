import { NeuroWeaveError } from "./errors.js";

const SEVERITIES = new Set(["error", "warning", "info"]);
function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function stringList(value, field) {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || item.trim() === "")) {
    throw new NeuroWeaveError("DIAGNOSTIC_INVALID", `${field} must be an array of non-empty strings.`);
  }
  return [...new Set(value)];
}
function normalizeTrace(trace) {
  if (trace === undefined || trace === null) return { nodeIds: [], relationIds: [] };
  if (Array.isArray(trace)) return { nodeIds: stringList(trace, "trace"), relationIds: [] };
  if (!isRecord(trace)) throw new NeuroWeaveError("DIAGNOSTIC_INVALID", "trace must be an object or a node ID array.");
  return {
    nodeIds: stringList(trace.nodeIds ?? [], "trace.nodeIds"),
    relationIds: stringList(trace.relationIds ?? [], "trace.relationIds")
  };
}

export function createDiagnostic({
  code,
  severity,
  explanation,
  affectedIds = [],
  trace,
  remediation = "Review the affected model elements and resolve the reported condition."
}) {
  if (typeof code !== "string" || code.trim() === "") throw new NeuroWeaveError("DIAGNOSTIC_INVALID", "Diagnostic code must be a non-empty string.");
  if (!SEVERITIES.has(severity)) throw new NeuroWeaveError("DIAGNOSTIC_INVALID", "Diagnostic severity must be error, warning, or info.");
  if (typeof explanation !== "string" || explanation.trim() === "") throw new NeuroWeaveError("DIAGNOSTIC_INVALID", "Diagnostic explanation must be a non-empty string.");
  if (typeof remediation !== "string" || remediation.trim() === "") throw new NeuroWeaveError("DIAGNOSTIC_INVALID", "Diagnostic remediation must be a non-empty string.");
  return {
    code,
    severity,
    explanation,
    affectedIds: stringList(affectedIds, "affectedIds"),
    trace: normalizeTrace(trace),
    remediation
  };
}

export function normalizeDiagnostic(input) {
  if (!isRecord(input)) throw new NeuroWeaveError("DIAGNOSTIC_INVALID", "Diagnostic input must be an object.");
  return createDiagnostic({
    code: input.code,
    severity: input.severity,
    explanation: input.explanation ?? input.message,
    affectedIds: input.affectedIds ?? input.elementIds ?? [],
    trace: input.trace,
    remediation: input.remediation
  });
}

export function validateDiagnostic(input) {
  try {
    const diagnostic = normalizeDiagnostic(input);
    return { valid: true, diagnostic, issues: [] };
  } catch (error) {
    return {
      valid: false,
      diagnostic: null,
      issues: [{
        code: error.code ?? "DIAGNOSTIC_INVALID",
        message: error.message
      }]
    };
  }
}
