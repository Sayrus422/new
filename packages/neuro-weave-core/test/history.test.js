import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { appendModelEvent, createModelEvent, createModelHistory, HistoryError, validateModelHistory } from "../src/history.js";

const schema = JSON.parse(await readFile(new URL("../schema/neuro-weave-history.schema.json", import.meta.url), "utf8"));
const history = () => createModelHistory({ modelId: "orders", initialVersion: 4 });
const event = (overrides = {}) => createModelEvent({
  eventId: "evt-001", sequence: 1, modelId: "orders", baseVersion: 4, modelVersion: 5,
  occurredAt: "2026-12-05T10:00:00.000Z",
  actor: { id: "agent-7", type: "agent" },
  provenance: { source: "ai-proposal", reference: "proposal-42" },
  action: "Add payment requirement",
  changes: [{ targetId: "payment", path: "/properties/required", operation: "add", after: true }],
  previousEventId: null,
  ...overrides
});

test("declares the independent model-history JSON Schema 0.1", () => {
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schema.const, "neuro-weave/history@0.1");
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ["schema", "modelId", "initialVersion", "currentVersion", "events"]);
});
test("creates a history envelope without mutating the canonical model schema", () => {
  const value = history();
  assert.equal(value.schema, "neuro-weave/history@0.1");
  assert.equal(value.currentVersion, 4);
  assert.deepEqual(value.events, []);
});
test("returns immutable history and event snapshots", () => {
  const start = history();
  const entry = event();
  assert.equal(Object.isFrozen(start), true);
  assert.equal(Object.isFrozen(entry), true);
  assert.equal(Object.isFrozen(entry.changes[0]), true);
});
test("creates and appends an attributable versioned event", () => {
  const start = history();
  const next = appendModelEvent(start, event());
  assert.equal(next.currentVersion, 5);
  assert.equal(next.events[0].actor.id, "agent-7");
  assert.equal(next.events[0].provenance.reference, "proposal-42");
  assert.deepEqual(start.events, []);
  assert.equal(validateModelHistory(next).valid, true);
});
test("enforces contiguous sequence, version continuity, and event linkage", () => {
  const first = appendModelEvent(history(), event());
  const second = event({
    eventId: "evt-002", sequence: 2, baseVersion: 5, modelVersion: 6,
    occurredAt: "2026-12-05T10:00:01.000Z",
    previousEventId: "evt-001",
    changes: [{ targetId: "payment", path: "/label", operation: "replace", before: "Payment", after: "Confirmed payment" }]
  });
  const result = appendModelEvent(first, second);
  assert.equal(result.currentVersion, 6);
  assert.deepEqual(result.events.map(item => item.sequence), [1, 2]);
  assert.equal(result.events[1].previousEventId, "evt-001");
});
test("rejects stale base versions instead of overwriting concurrent changes", () => {
  assert.throws(() => appendModelEvent(history(), event({ baseVersion: 3, modelVersion: 4 })), error => error.code === "HISTORY_VERSION_CONFLICT");
});
test("rejects invalid timestamps and actor/provenance identities", () => {
  assert.throws(() => event({ occurredAt: "yesterday" }), error => error.code === "HISTORY_TIMESTAMP_INVALID");
  assert.throws(() => event({ actor: { id: "agent-7", type: "unknown" } }), error => error.code === "HISTORY_ACTOR_INVALID");
  assert.throws(() => event({ provenance: { source: "unknown", reference: "x" } }), error => error.code === "HISTORY_PROVENANCE_INVALID");
});
test("requires before/after payloads appropriate to each change operation", () => {
  assert.throws(() => event({ changes: [{ targetId: "x", path: "/name", operation: "remove" }] }), error => error.code === "HISTORY_CHANGE_INVALID");
  assert.throws(() => event({ changes: [{ targetId: "x", path: "/name", operation: "add", before: "old", after: "new" }] }), error => error.code === "HISTORY_CHANGE_INVALID");
});
test("detects tampered sequence, version, and previous-event chain", () => {
  const first = appendModelEvent(history(), event());
  const tampered = structuredClone(first);
  tampered.events[0].sequence = 9;
  assert.equal(validateModelHistory(tampered).issues[0].code, "HISTORY_SEQUENCE_INVALID");
  const broken = structuredClone(first);
  broken.events[0].previousEventId = "unknown";
  assert.equal(validateModelHistory(broken).issues[0].code, "HISTORY_CHAIN_BROKEN");
});
test("rejects duplicate event IDs", () => {
  const first = appendModelEvent(history(), event());
  const second = event({ eventId: "evt-001", sequence: 2, baseVersion: 5, modelVersion: 6, occurredAt: "2026-12-05T10:00:01.000Z", previousEventId: "evt-001" });
  assert.throws(() => appendModelEvent(first, second), error => error.code === "HISTORY_EVENT_DUPLICATE");
});
test("rejects missing required event fields and unknown event properties", () => {
  const value = structuredClone(event());
  delete value.previousEventId;
  assert.throws(() => createModelEvent(value), error => error.code === "HISTORY_EVENT_SHAPE_INVALID");
  assert.throws(() => event({ unexpected: true }), error => error.code === "HISTORY_EVENT_SHAPE_INVALID");
});
test("requires change paths to be JSON Pointers", () => {
  assert.throws(() => event({ changes: [{ targetId: "x", path: "label", operation: "add", after: "New" }] }), error => error.code === "HISTORY_CHANGE_INVALID");
});
test("rejects non-JSON values and invalid JSON Pointer escapes", () => {
  assert.throws(() => event({ changes: [{ targetId: "x", path: "/label", operation: "add", after: new Date() }] }), error => error.code === "HISTORY_CHANGE_INVALID");
  const cyclic = {}; cyclic.self = cyclic;
  assert.throws(() => event({ changes: [{ targetId: "x", path: "/value", operation: "add", after: cyclic }] }), error => error.code === "HISTORY_CHANGE_INVALID");
  const sparse = []; sparse.length = 1;
  assert.throws(() => event({ changes: [{ targetId: "x", path: "/value", operation: "add", after: sparse }] }), error => error.code === "HISTORY_CHANGE_INVALID");
  assert.throws(() => event({ changes: [{ targetId: "x", path: "/bad~2path", operation: "add", after: "value" }] }), error => error.code === "HISTORY_CHANGE_INVALID");
});
test("HistoryError uses the shared error contract", () => {
  assert.throws(() => createModelHistory({ modelId: "" }), error => error instanceof HistoryError && typeof error.code === "string");
});
test("rejects unknown history envelope fields", () => {
  const tampered = { ...history(), unexpected: true };
  assert.equal(validateModelHistory(tampered).issues[0].code, "HISTORY_FIELD_UNKNOWN");
});
