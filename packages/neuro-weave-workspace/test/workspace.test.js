import test from "node:test";
import assert from "node:assert/strict";
import {
  createWorkspaceSession, validateWorkspaceSession, projectLens, resolveLensRelay,
  switchWorkspaceLens, selectWorkspaceElements, updateWorkspaceLensView,
  navigateWorkspaceSelection, zoomWorkspaceView, panWorkspaceView, workspaceLenses,
  buildWorkspaceSpatialIndex, queryWorkspaceSpatialIndex
} from "../src/workspace.js";

function fixture() {
  return {
    schema: "neuro-weave/model@0.1", id: "orders", name: "Orders", version: 3, metadata: {},
    nodes: [
      { id: "goal", type: "intent", label: "Fulfil paid orders", properties: {}, provenance: "user" },
      { id: "order", type: "entity", label: "Order", properties: {}, provenance: "user" },
      { id: "pending", type: "state", label: "Pending", properties: {}, provenance: "user" },
      { id: "paid", type: "state", label: "Paid", properties: {}, provenance: "user" },
      { id: "charge", type: "transition", label: "Charge payment", properties: {}, provenance: "user" },
      { id: "policy", type: "constraint", label: "Payment before fulfilment", properties: {}, provenance: "user" },
      { id: "payments", type: "capability", label: "Payment permission", properties: {}, provenance: "user" },
      { id: "trace", type: "observation", label: "Payment confirmed event", properties: {}, provenance: "trace" }
    ],
    relations: [
      { id: "goal-order", source: "goal", target: "order", type: "requires" },
      { id: "pending-charge", source: "pending", target: "charge", type: "causes" },
      { id: "charge-paid", source: "charge", target: "paid", type: "causes" },
      { id: "policy-charge", source: "policy", target: "charge", type: "blocks" },
      { id: "trace-paid", source: "trace", target: "paid", type: "observes" }
    ]
  };
}

test("workspace session keeps presentation state outside canonical model", () => {
  const model = fixture(), before = structuredClone(model);
  const session = createWorkspaceSession(model);
  assert.equal(validateWorkspaceSession(model, session).valid, true);
  assert.deepEqual(model, before);
  assert.equal(session.workspaceSchema, "neuro-weave/workspace@0.1");
  assert.deepEqual(workspaceLenses, ["intent", "world", "causality", "constraints", "evidence"]);
});

test("five lens projections contain only canonical nodes and declared relations", () => {
  const model = fixture();
  const expectedFocus = {
    intent: ["goal"], world: ["order", "paid", "pending"], causality: ["charge", "paid", "pending"],
    constraints: ["payments", "policy"], evidence: ["trace"]
  };
  for (const lens of workspaceLenses) {
    const projection = projectLens(model, lens);
    assert.deepEqual(projection.focusIds, expectedFocus[lens]);
    const nodeIds = new Set(projection.nodes.map(node => node.id));
    assert.ok(projection.relations.every(relation => nodeIds.has(relation.source) && nodeIds.has(relation.target)));
    assert.ok(projection.focusIds.every(id => projection.elementIds.includes(id)));
  }
  assert.deepEqual(projectLens(model, "intent").contextIds, ["order"]);
  assert.deepEqual(projectLens(model, "evidence").contextIds, ["paid"]);
});

test("Lens Relay preserves canonical selection across lens changes and explains scope", () => {
  const model = fixture();
  const selected = selectWorkspaceElements(model, createWorkspaceSession(model), ["charge"]);
  const constraints = switchWorkspaceLens(model, selected, "constraints");
  const relay = resolveLensRelay(model, constraints);
  assert.deepEqual(constraints.selection, ["charge"]);
  assert.deepEqual(relay.contextual, ["charge"]);
  assert.deepEqual(relay.outsideScope, []);
  assert.match(relay.message, /contextual element/);
  const causality = switchWorkspaceLens(model, constraints, "causality");
  assert.deepEqual(resolveLensRelay(model, causality).focused, ["charge"]);
});

test("keyboard navigation traverses stable canonical IDs in deterministic order", () => {
  const model = fixture();
  let session = createWorkspaceSession(model, { activeLens: "causality" });
  session = navigateWorkspaceSelection(model, session, "next");
  assert.deepEqual(session.selection, ["charge"]);
  session = navigateWorkspaceSelection(model, session, "previous");
  assert.deepEqual(session.selection, ["policy-charge"]);
  session = navigateWorkspaceSelection(model, session, "next");
  assert.deepEqual(session.selection, ["charge"]);
});

test("lens camera, pan and zoom are bounded presentation-only state", () => {
  const model = fixture(), session = createWorkspaceSession(model);
  const zoomed = zoomWorkspaceView(session, "intent", 2);
  const panned = panWorkspaceView(zoomed, "intent", 32, -18);
  assert.deepEqual(panned.lensViews.intent, { zoom: 2, panX: 32, panY: -18, filters: [] });
  assert.equal(session.lensViews.intent.zoom, 1);
  assert.equal(zoomWorkspaceView(panned, "intent", 100).lensViews.intent.zoom, 4);
  assert.throws(() => updateWorkspaceLensView(session, "intent", { zoom: 99 }), /WORKSPACE_VIEW_INVALID/);
});

test("workspace validation rejects stale model versions, IDs and unknown fields", () => {
  const model = fixture(), session = createWorkspaceSession(model);
  const stale = { ...session, projectRef: { modelId: model.id, modelVersion: model.version - 1 } };
  assert.ok(validateWorkspaceSession(model, stale).issues.some(issue => issue.code === "WORKSPACE_MODEL_VERSION_MISMATCH"));
  const unknown = { ...session, surprise: true };
  assert.ok(validateWorkspaceSession(model, unknown).issues.some(issue => issue.code === "WORKSPACE_FIELD_UNKNOWN"));
  assert.throws(() => selectWorkspaceElements(model, session, ["missing"]), /WORKSPACE_SELECTION_STALE/);
});


test("spatial index queries a 10,000-element field by viewport without scanning the full result set", () => {
  const positions = new Map();
  for (let index = 0; index < 10000; index += 1) {
    positions.set(`node-${String(index).padStart(5, "0")}`, { x: (index % 100) * 100, y: Math.floor(index / 100) * 100 });
  }
  const spatial = buildWorkspaceSpatialIndex(positions, 200);
  assert.deepEqual(queryWorkspaceSpatialIndex(spatial, { minX: 0, minY: 0, maxX: 150, maxY: 150 }), [
    "node-00000", "node-00001", "node-00100", "node-00101"
  ]);
  assert.throws(() => queryWorkspaceSpatialIndex(spatial, { minX: 2, minY: 2, maxX: 1, maxY: 1 }), /WORKSPACE_SPATIAL_QUERY_INVALID/);
});
