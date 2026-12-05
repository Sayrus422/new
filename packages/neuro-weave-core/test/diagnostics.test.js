import test from "node:test";
import assert from "node:assert/strict";
import { createDiagnostic, normalizeDiagnostic, validateDiagnostic, NeuroWeaveError } from "../src/index.js";

test("creates the canonical diagnostic shape", () => {
  const item = createDiagnostic({
    code: "PATH_NOT_FOUND",
    severity: "warning",
    explanation: "No path exists.",
    affectedIds: ["a", "b", "a"],
    trace: { nodeIds: ["a", "b"], relationIds: ["r1"] },
    remediation: "Add a directed relation."
  });
  assert.deepEqual(Object.keys(item), ["code","severity","explanation","affectedIds","trace","remediation"]);
  assert.deepEqual(item.affectedIds, ["a", "b"]);
  assert.deepEqual(item.trace, { nodeIds: ["a", "b"], relationIds: ["r1"] });
  assert.equal(validateDiagnostic(item).valid, true);
});
test("normalizes legacy validator diagnostic aliases", () => {
  const item = normalizeDiagnostic({ code: "LEGACY", severity: "error", message: "Invalid input.", elementIds: ["node-1"], trace: ["node-1"] });
  assert.equal(item.explanation, "Invalid input.");
  assert.deepEqual(item.affectedIds, ["node-1"]);
  assert.deepEqual(item.trace, { nodeIds: ["node-1"], relationIds: [] });
});
test("rejects malformed diagnostics with a stable core error", () => {
  assert.throws(() => createDiagnostic({ code: "", severity: "fatal", explanation: "" }), error => error instanceof NeuroWeaveError && error.code === "DIAGNOSTIC_INVALID");
  assert.equal(validateDiagnostic({ code: "x", severity: "fatal", explanation: "x" }).valid, false);
});
