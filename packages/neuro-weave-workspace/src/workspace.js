const LENSES = Object.freeze(["intent", "world", "causality", "constraints", "evidence"]);
const LENS_FOCUS_TYPES = Object.freeze({
  intent: new Set(["intent"]),
  world: new Set(["entity", "state"]),
  causality: new Set(["transition", "state"]),
  constraints: new Set(["constraint", "capability"]),
  evidence: new Set(["observation"])
});
const CAUSAL_RELATIONS = new Set(["causes", "permits", "transforms", "compensates"]);
const PRESENTATION_FIELDS = new Set(["zoom", "panX", "panY", "filters"]);
const WORKSPACE_FIELDS = new Set(["workspaceSchema", "projectRef", "activeLens", "selection", "lensViews", "layout"]);
const NODE_KINDS = new Set(["model-node", "model-relation"]);

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function sorted(values) { return [...values].sort((a, b) => a.localeCompare(b)); }
function unique(values) { return [...new Set(values)]; }
function assertModel(model) {
  if (!record(model) || model.schema !== "neuro-weave/model@0.1" ||
      typeof model.id !== "string" || !Number.isInteger(model.version) ||
      !Array.isArray(model.nodes) || !Array.isArray(model.relations)) {
    throw new TypeError("WORKSPACE_MODEL_INVALID: expected a canonical neuro-weave/model@0.1 model.");
  }
  const ids = new Set();
  for (const node of model.nodes) {
    if (!record(node) || typeof node.id !== "string" || !node.id || ids.has(node.id)) {
      throw new TypeError("WORKSPACE_MODEL_INVALID: node IDs must be unique non-empty strings.");
    }
    ids.add(node.id);
  }
  for (const relation of model.relations) {
    if (!record(relation) || typeof relation.id !== "string" || !relation.id || ids.has(relation.id) ||
        !ids.has(relation.source) || !ids.has(relation.target)) {
      throw new TypeError("WORKSPACE_MODEL_INVALID: relation IDs must be unique and endpoints must exist.");
    }
    ids.add(relation.id);
  }
}
function emptyLensViews() {
  return Object.fromEntries(LENSES.map(lens => [lens, { zoom: 1, panX: 0, panY: 0, filters: [] }]));
}
function selectionRefs(selection) {
  return selection.map(id => ({ kind: "model-node", id }));
}

/** Workspace state is presentation/session data. It is never attached to or hashed with the semantic model. */
export function createWorkspaceSession(model, options = {}) {
  assertModel(model);
  const activeLens = options.activeLens ?? "intent";
  if (!LENSES.includes(activeLens)) throw new TypeError("WORKSPACE_LENS_INVALID: unsupported lens.");
  const selection = options.selection ?? [];
  if (!Array.isArray(selection) || selection.some(id => typeof id !== "string")) {
    throw new TypeError("WORKSPACE_SELECTION_INVALID: selection must be an array of canonical IDs.");
  }
  const nodeIds = new Set(model.nodes.map(node => node.id));
  const relationIds = new Set(model.relations.map(relation => relation.id));
  if (selection.some(id => !nodeIds.has(id) && !relationIds.has(id))) {
    throw new TypeError("WORKSPACE_SELECTION_STALE: selection contains an ID absent from this model version.");
  }
  const views = emptyLensViews();
  if (options.lensViews !== undefined) {
    if (!record(options.lensViews)) throw new TypeError("WORKSPACE_VIEWS_INVALID: lensViews must be an object.");
    for (const lens of LENSES) {
      if (options.lensViews[lens] !== undefined) {
        views[lens] = normalizeLensView(options.lensViews[lens]);
      }
    }
  }
  return structuredClone({
    workspaceSchema: "neuro-weave/workspace@0.1",
    projectRef: { modelId: model.id, modelVersion: model.version },
    activeLens,
    selection: unique(selection),
    lensViews: views,
    layout: record(options.layout) ? options.layout : {}
  });
}

export function normalizeLensView(view) {
  if (!record(view) || Object.keys(view).some(key => !PRESENTATION_FIELDS.has(key))) {
    throw new TypeError("WORKSPACE_VIEW_INVALID: unsupported lens view fields.");
  }
  const zoom = view.zoom ?? 1, panX = view.panX ?? 0, panY = view.panY ?? 0, filters = view.filters ?? [];
  if (!Number.isFinite(zoom) || zoom < 0.2 || zoom > 4 ||
      !Number.isFinite(panX) || !Number.isFinite(panY) ||
      !Array.isArray(filters) || filters.some(item => typeof item !== "string")) {
    throw new TypeError("WORKSPACE_VIEW_INVALID: zoom, pan or filters are outside the workspace contract.");
  }
  return { zoom, panX, panY, filters: unique(filters) };
}

export function validateWorkspaceSession(model, session) {
  const issues = [];
  try {
    assertModel(model);
    if (!record(session)) throw new TypeError("Workspace session must be a plain object.");
    for (const key of Object.keys(session)) if (!WORKSPACE_FIELDS.has(key)) issues.push({ code: "WORKSPACE_FIELD_UNKNOWN", field: key });
    for (const key of WORKSPACE_FIELDS) if (!Object.hasOwn(session, key)) issues.push({ code: "WORKSPACE_FIELD_MISSING", field: key });
    if (session.workspaceSchema !== "neuro-weave/workspace@0.1") issues.push({ code: "WORKSPACE_SCHEMA_UNSUPPORTED" });
    if (!record(session.projectRef) || session.projectRef.modelId !== model.id ||
        session.projectRef.modelVersion !== model.version) issues.push({ code: "WORKSPACE_MODEL_VERSION_MISMATCH" });
    if (!LENSES.includes(session.activeLens)) issues.push({ code: "WORKSPACE_LENS_INVALID" });
    const ids = new Set([...model.nodes.map(x => x.id), ...model.relations.map(x => x.id)]);
    if (!Array.isArray(session.selection) || session.selection.some(id => !ids.has(id))) {
      issues.push({ code: "WORKSPACE_SELECTION_STALE" });
    }
    if (!record(session.lensViews)) issues.push({ code: "WORKSPACE_VIEWS_INVALID" });
    else for (const lens of LENSES) {
      try { normalizeLensView(session.lensViews[lens]); }
      catch { issues.push({ code: "WORKSPACE_VIEW_INVALID", lens }); }
    }
    if (!record(session.layout)) issues.push({ code: "WORKSPACE_LAYOUT_INVALID" });
  } catch (error) {
    issues.push({ code: "WORKSPACE_MODEL_INVALID", message: error.message });
  }
  return { valid: issues.length === 0, issues };
}

/** A lens is a projection over canonical IDs. Context elements are existing one-hop neighbors, never synthetic nodes. */
export function projectLens(model, lens) {
  assertModel(model);
  if (!LENSES.includes(lens)) throw new TypeError("WORKSPACE_LENS_INVALID: unsupported lens.");
  const focusTypes = LENS_FOCUS_TYPES[lens];
  const focusNodes = model.nodes.filter(node => focusTypes.has(node.type));
  const focusIds = new Set(focusNodes.map(node => node.id));
  const contextIds = new Set();
  const relations = [];
  for (const relation of model.relations) {
    const sourceFocused = focusIds.has(relation.source);
    const targetFocused = focusIds.has(relation.target);
    const lensRelation = lens === "causality"
      ? CAUSAL_RELATIONS.has(relation.type) || relation.type === "requires" || relation.type === "blocks"
      : lens === "evidence" ? relation.type === "observes"
      : true;
    if (lensRelation && (sourceFocused || targetFocused)) {
      relations.push(relation);
      if (!sourceFocused) contextIds.add(relation.source);
      if (!targetFocused) contextIds.add(relation.target);
    }
  }
  const nodeById = new Map(model.nodes.map(node => [node.id, node]));
  const includedIds = new Set([...focusIds, ...contextIds]);
  const nodes = model.nodes.filter(node => includedIds.has(node.id));
  const selectedRelations = relations.filter(relation => includedIds.has(relation.source) && includedIds.has(relation.target));
  return {
    lens,
    modelRef: { modelId: model.id, modelVersion: model.version },
    nodes,
    relations: selectedRelations,
    focusIds: sorted(focusIds),
    contextIds: sorted(contextIds),
    elementIds: sorted([...includedIds, ...selectedRelations.map(relation => relation.id)]),
    emptyReason: focusNodes.length === 0 ? `No canonical elements of the primary type for the ${lens} lens exist in this model.` : null
  };
}

export function resolveLensRelay(model, session, targetLens = session?.activeLens) {
  assertModel(model);
  const projection = projectLens(model, targetLens);
  const selected = Array.isArray(session?.selection) ? session.selection : [];
  const visible = new Set(projection.elementIds);
  const primary = selected.filter(id => visible.has(id));
  const contextual = primary.filter(id => projection.contextIds.includes(id));
  const focused = primary.filter(id => projection.focusIds.includes(id));
  const outsideScope = selected.filter(id => !visible.has(id));
  return {
    lens: targetLens,
    preservedSelection: [...selected],
    focused,
    contextual,
    outsideScope,
    message: outsideScope.length
      ? `${outsideScope.length} selected element(s) are outside this lens projection; selection remains available in the inspector.`
      : selected.length ? `Selection preserved: ${focused.length} focus, ${contextual.length} contextual element(s).`
      : "No selection. Choose an element in the semantic field or accessible element list."
  };
}

export function switchWorkspaceLens(model, session, lens) {
  const checked = validateWorkspaceSession(model, session);
  if (!checked.valid) throw new TypeError("WORKSPACE_SESSION_INVALID: cannot switch lens on an invalid session.");
  if (!LENSES.includes(lens)) throw new TypeError("WORKSPACE_LENS_INVALID: unsupported lens.");
  return structuredClone({ ...session, activeLens: lens });
}

export function selectWorkspaceElements(model, session, ids, { additive = false } = {}) {
  const checked = validateWorkspaceSession(model, session);
  if (!checked.valid) throw new TypeError("WORKSPACE_SESSION_INVALID: cannot select on an invalid session.");
  if (!Array.isArray(ids) || ids.some(id => typeof id !== "string")) throw new TypeError("WORKSPACE_SELECTION_INVALID: IDs must be strings.");
  const validIds = new Set([...model.nodes.map(node => node.id), ...model.relations.map(relation => relation.id)]);
  if (ids.some(id => !validIds.has(id))) throw new TypeError("WORKSPACE_SELECTION_STALE: selection references unknown canonical IDs.");
  return structuredClone({ ...session, selection: unique(additive ? [...session.selection, ...ids] : ids) });
}

export function updateWorkspaceLensView(session, lens, patch) {
  if (!record(session) || !LENSES.includes(lens) || !record(patch) ||
      Object.keys(patch).some(key => !PRESENTATION_FIELDS.has(key))) {
    throw new TypeError("WORKSPACE_VIEW_INVALID: invalid view update.");
  }
  const nextView = normalizeLensView({ ...session.lensViews[lens], ...patch });
  return structuredClone({ ...session, lensViews: { ...session.lensViews, [lens]: nextView } });
}

export function navigateWorkspaceSelection(model, session, direction) {
  const projection = projectLens(model, session.activeLens);
  const ids = projection.elementIds;
  if (!ids.length) return structuredClone({ ...session, selection: [] });
  const current = session.selection[0];
  const index = ids.indexOf(current);
  const delta = direction === "previous" || direction === "left" || direction === "up" ? -1
    : direction === "next" || direction === "right" || direction === "down" ? 1 : 0;
  if (!delta) throw new TypeError("WORKSPACE_NAVIGATION_INVALID: expected a cardinal direction.");
  const nextIndex = index < 0 ? (delta > 0 ? 0 : ids.length - 1) : (index + delta + ids.length) % ids.length;
  return structuredClone({ ...session, selection: [ids[nextIndex]] });
}

export function zoomWorkspaceView(session, lens, factor) {
  if (!Number.isFinite(factor) || factor <= 0) throw new TypeError("WORKSPACE_ZOOM_INVALID: factor must be positive.");
  const current = session.lensViews[lens];
  return updateWorkspaceLensView(session, lens, { zoom: Math.min(4, Math.max(0.2, current.zoom * factor)) });
}

export function panWorkspaceView(session, lens, deltaX, deltaY) {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) throw new TypeError("WORKSPACE_PAN_INVALID: deltas must be finite.");
  const current = session.lensViews[lens];
  return updateWorkspaceLensView(session, lens, { panX: current.panX + deltaX, panY: current.panY + deltaY });
}

export const workspaceLenses = Object.freeze([...LENSES]);


/** Build a uniform-grid spatial index for viewport queries without changing semantic model data. */
export function buildWorkspaceSpatialIndex(positions, cellSize = 256) {
  if (!(positions instanceof Map) || !Number.isFinite(cellSize) || cellSize <= 0) {
    throw new TypeError("WORKSPACE_SPATIAL_INDEX_INVALID: positions must be a Map and cellSize must be positive.");
  }
  const buckets = new Map();
  const stablePositions = new Map();
  for (const [id, point] of positions) {
    if (typeof id !== "string" || !id || !record(point) ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new TypeError("WORKSPACE_SPATIAL_INDEX_INVALID: every position needs a canonical ID and finite x/y coordinates.");
    }
    const x = Math.floor(point.x / cellSize), y = Math.floor(point.y / cellSize);
    const key = `${x}:${y}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(id);
    stablePositions.set(id, { x: point.x, y: point.y });
  }
  for (const ids of buckets.values()) ids.sort((a, b) => a.localeCompare(b));
  return { cellSize, buckets, positions: stablePositions };
}

/** Return only IDs inside the world-space viewport bounds, ordered by canonical ID. */
export function queryWorkspaceSpatialIndex(index, bounds) {
  if (!record(index) || !(index.buckets instanceof Map) || !(index.positions instanceof Map) ||
      !Number.isFinite(index.cellSize) || index.cellSize <= 0 || !record(bounds) ||
      !["minX", "minY", "maxX", "maxY"].every(key => Number.isFinite(bounds[key])) ||
      bounds.minX > bounds.maxX || bounds.minY > bounds.maxY) {
    throw new TypeError("WORKSPACE_SPATIAL_QUERY_INVALID: index or bounds are invalid.");
  }
  const minCellX = Math.floor(bounds.minX / index.cellSize);
  const maxCellX = Math.floor(bounds.maxX / index.cellSize);
  const minCellY = Math.floor(bounds.minY / index.cellSize);
  const maxCellY = Math.floor(bounds.maxY / index.cellSize);
  const matches = [];
  for (let x = minCellX; x <= maxCellX; x += 1) {
    for (let y = minCellY; y <= maxCellY; y += 1) {
      for (const id of index.buckets.get(`${x}:${y}`) ?? []) {
        const point = index.positions.get(id);
        if (point.x >= bounds.minX && point.x <= bounds.maxX &&
            point.y >= bounds.minY && point.y <= bounds.maxY) matches.push(id);
      }
    }
  }
  return sorted(matches);
}
