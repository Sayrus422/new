# NeuroWeave Visual Environment — UX Architecture 0.1

**Task:** NW-05-01  
**Status:** Architecture specification  
**Scope:** Five synchronized lenses over one canonical semantic model. This document defines the first desktop workspace slice; it does not claim that a visual frontend has been implemented.

## 1. Design thesis

NeuroWeave is not a block editor and not five separate diagram editors. It is one semantic workspace with five coordinated projections of the same versioned model:

1. **Intent** — desired outcomes, priorities and acceptance criteria.
2. **World** — entities, data-bearing objects and states.
3. **Causality** — transitions, typed relations, guards, effects and temporal dependencies.
4. **Constraints** — invariants, policies, resource bounds and capability boundaries.
5. **Evidence** — assertions, traces, causal witnesses and unresolved proof obligations.

Switching a lens changes the question asked of the model, not the model itself. No lens owns a private copy of nodes, relations or semantic properties.

The key interaction mechanism is **Lens Relay**: selection is anchored to canonical element IDs and travels across lenses. The next lens reveals the selected element in its own semantic context, along with related elements and the reason for each relationship. If an element has no direct visual representation in a lens, the UI says so and offers adjacent references; it must not invent a proxy node.

## 2. Workspace shell

The first target is a desktop-first, keyboard-complete workspace. The initial reference viewport is 1440 × 900; smaller widths collapse panels without changing semantic behavior.

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Project / Version   Validation   Simulation   Replay   Save   Share          │
├──────┬───────────────────────────────────────────────────────┬───────────────┤
│      │ Lens title / scope / filters / search                 │               │
│      ├───────────────────────────────────────────────────────┤  Inspector    │
│ LENS │                                                       │               │
│ RAIL │                 SEMANTIC FIELD                         │  Selected     │
│      │                                                       │  element      │
│ Intent│       nodes / causal paths / evidence markers         │               │
│ World│                                                       │  Meaning      │
│ Cause│                                                       │  Properties   │
│ Const│                                                       │  Relations    │
│ Evid.│                                                       │  Constraints  │
│      │                                                       │  Provenance   │
├──────┴───────────────────────────────────────────────────────┴───────────────┤
│ Execution / evidence timeline · diagnostics · unresolved obligations        │
├──────────────────────────────────────────────────────────────────────────────┤
│ Command field: describe a change, search, or ask NeuroWeave to propose edits  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Persistent regions

- **Project bar:** project identity, current model version, dirty/saved state, validation state, simulation and replay actions.
- **Lens rail:** five named lenses with text labels and accessible state indicators; never icon-only.
- **Semantic field:** the active projection. Pan/zoom is presentation state, not semantic data.
- **Inspector:** details for the shared selection; tabs show meaning, properties, relations, constraints and provenance as applicable.
- **Evidence/timeline dock:** diagnostics, simulation timeline and evidence obligations. It can collapse but critical errors remain discoverable.
- **Command field:** search and natural-language change proposals. AI suggestions are previews until accepted as validated commands.

## 3. Lens contracts

| Lens | Primary visual grammar | Main question | Allowed editing focus |
|---|---|---|---|
| Intent | Goal clusters, criterion cards, coverage links | What must become true? | Intent text, priority, acceptance criteria |
| World | Entity/state map, typed property cards | What exists and what can be true? | Entities, states, typed properties |
| Causality | Directed causal weave, transition lanes, guard/effect markers | Why can this change happen? | Relations, transition contracts, temporal rules |
| Constraints | Scoped boundary regions, rule cards, conflict overlays | What must never be violated? | Constraints, capability requirements, resource bounds |
| Evidence | Assertion matrix, event timeline, causal witness chain | What supports this conclusion? | Evidence references, assertion definitions; trace events remain immutable |

Every lens must expose the same canonical IDs in its selection and inspector metadata. Lens-specific visual constructs are projections, not new semantic objects. Layout coordinates, collapsed groups, filters and camera position live in workspace presentation state, not in the model's semantic payload.

### Lens-specific behavior

**Intent**
- Organize goals by parent/child or declared dependency, not by arbitrary proximity alone.
- Show each acceptance criterion with its evidence status: confirmed, violated, unproven, stale or out-of-scope.
- Selecting a criterion relays to related entities, constraints and evidence.

**World**
- Show entities and their declared states; state membership and ownership must be explicit.
- Distinguish data/property edges from causal relations.
- Avoid implying that spatial proximity means a relationship.

**Causality**
- Show direction, relation type and transition identity.
- Guards, effects and temporal policies appear as explicit contract chips with resolved/unresolved status.
- Causal links and execution dependencies use different visual grammars; they must never be conflated.

**Constraints**
- Present constraints as scoped boundaries around the elements they govern.
- Show conflict, missing capability, unknown resource bound and stale scope as distinct states.
- A boundary is a view of constraint references; it does not duplicate or own the governed elements.

**Evidence**
- Show assertions and evidence obligations beside the event timeline.
- Selecting an event relays to its operation, causal witness, source model elements and originating intent.
- Missing evidence is visible as a gap, never replaced with a generated success marker.

## 4. Lens Relay and shared selection

Selection is represented by canonical references, not renderer object handles:

```json
{
  "primary": { "kind": "model-node", "id": "order-paid" },
  "related": [{ "kind": "model-relation", "id": "payment-permits-fulfillment" }],
  "originLens": "causality",
  "modelVersion": 12
}
```

This is an interaction-contract example, not a new model schema.

Rules:

1. A selected node/relation retains its identity when switching lenses.
2. The destination lens computes a projection from the current canonical model and selected IDs.
3. Related elements are shown with an explicit relation label (causes, requires, observes, supports, constrains, etc.).
4. If the element is outside the active lens scope, preserve it in the inspector and show the nearest relevant context rather than silently clearing selection.
5. Multi-selection is an ordered set of canonical IDs; range/group selection never changes model structure.
6. If the underlying model version changes and an ID disappears, selection becomes a stale reference with a recovery explanation; it must not bind to a different element by visual position.

Each lens may retain its own camera and filter state. Shared selection, model version and command state remain global to the workspace session.

## 5. Command and edit contract

All semantic changes pass through the application command layer:

```text
User gesture / command text
        ↓
Intent-to-command proposal (optional AI)
        ↓
Preview: exact before/after diff + affected IDs + assumptions
        ↓
Command validation against current model version
        ↓
Commit to canonical model + append history event
        ↓
Recompute validation / affected projections
        ↓
All five lenses update from the same committed model
```

A command carries a unique command ID, actor, base model version, target IDs and typed payload. A stale base version is rejected with a conflict; the UI must refresh and ask for review rather than silently rebasing semantic edits.

Minimum command families for the first editor slice:

- `CreateNode`, `UpdateNode`, `DeleteNode` (delete only when contract permits; otherwise use explicit deprecation/compensation policy).
- `CreateRelation`, `UpdateRelation`, `DeleteRelation`.
- `SetIntentCriterion`, `SetConstraint`, `SetTransitionContract`.
- `AttachEvidenceReference` (does not forge or modify immutable trace events).
- `AcceptProposal` / `RejectProposal` for AI-suggested changes.

Drag behavior is deliberately unambiguous:
- Dragging an element body moves only its presentation position.
- Dragging from a typed relation handle opens a relation-creation flow and requires relation type and endpoint confirmation.
- No line, proximity or animation silently creates causal semantics.
- Deletion, permission changes and high-impact edits require a preview of affected elements and validation consequences.

Undo/redo is command-history based. It creates auditable inverse/compensating commands; it does not rewrite or erase committed history.

## 6. Inspector and explanation model

The inspector uses a stable order:

1. **Meaning:** human-readable role and semantic type.
2. **Properties:** editable typed values.
3. **Relations:** incoming/outgoing references, grouped by relation type.
4. **Conditions:** guards, effects, temporal policy and unresolved bindings.
5. **Constraints:** governing rules and capability/resource requirements.
6. **Evidence:** source references, trace/event links, assertions and freshness.
7. **Impact:** affected intents, transitions, scenarios and downstream operations.

Every explanation distinguishes fact, model declaration, AI hypothesis and unknown. AI-authored text is labelled as a proposal and never presented as verified evidence.

## 7. Wireframe: lens-specific semantic field

```text
INTENT LENS                         WORLD LENS
┌──────────────────────────┐       ┌──────────────────────────┐
│ Goal: Fulfil valid order │       │ Customer     Order       │
│  ├─ Paid                 │       │    ○──────────□          │
│  ├─ Stock available      │       │              │           │
│  └─ Idempotent           │       │          Payment         │
│                          │       │              │           │
│ Criterion coverage       │       │          Fulfilment      │
│ Paid       ✓ evidenced   │       │                          │
│ Stock      ? unproven    │       │ State: pending / paid    │
└──────────────────────────┘       └──────────────────────────┘

CAUSALITY LENS                      CONSTRAINT LENS
┌──────────────────────────┐       ┌──────────────────────────┐
│ Payment confirmed        │       │ ORDER INTEGRITY BOUNDARY │
│       ──permits──▶       │       │  • paid before fulfilment│
│ Fulfilment transition   │       │  • stock must be reserved│
│       ▲                  │       │  • payment capability    │
│ guard: stock reserved   │       │                          │
│ effect: status=ready    │       │  conflict / unknown      │
└──────────────────────────┘       └──────────────────────────┘

EVIDENCE LENS
┌─────────────────────────────────────────────────────────────┐
│ Scenario: order happy path                                  │
│ t0 created ── t1 stock checked ── t2 payment confirmed       │
│                                      └─ witness → fulfilment │
│ Assertions: paid ✓   stock ?   duplicate payment ✓          │
└─────────────────────────────────────────────────────────────┘
```

The diagrams above are schematic only. A relation arrow is drawn only when the canonical model contains that relation. The constraint boundary lists actual scoped constraints. Evidence ticks are backed by trace/assertion references.

## 8. Keyboard and accessibility contract

Minimum shortcuts (customizable, discoverable in a shortcut sheet):

- `1…5`: switch lens; do not clear selection.
- `Tab` / `Shift+Tab`: move through semantic controls and field items.
- `Enter`: open or confirm the focused semantic item.
- `Space`: toggle selection where appropriate.
- `Ctrl/Cmd+K`: command/search palette.
- `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`: undo/redo command history.
- `Escape`: cancel current interaction or close the topmost transient panel.
- Arrow keys: navigate graph/list focus according to the active lens's documented spatial order.

Requirements:
- No state is communicated by color alone; combine label, icon/shape and text.
- Every canvas/field item has an accessible name, type, relationship summary and keyboard focus target.
- Provide list/table alternatives for graph, timeline and spatial boundary views.
- Respect reduced-motion preference; animation never carries unique semantic information.
- Maintain visible focus, logical reading order and adequate contrast.
- Screen-reader announcements describe committed semantic changes and validation outcomes, not every pointer movement.

## 9. Workspace state versus semantic state

Persist semantic state only in the canonical model/history. Persist presentation state separately:

```json
{
  "workspaceSchema": "neuro-weave/workspace@0.1",
  "projectRef": { "modelId": "orders", "modelVersion": 12 },
  "activeLens": "causality",
  "selection": ["payment-permits-fulfillment"],
  "lensViews": {
    "intent": { "zoom": 1, "pan": [0, 0], "filters": [] },
    "world": { "zoom": 1, "pan": [0, 0], "filters": [] },
    "causality": { "zoom": 1, "pan": [0, 0], "filters": [] },
    "constraints": { "zoom": 1, "pan": [0, 0], "filters": [] },
    "evidence": { "zoom": 1, "pan": [0, 0], "filters": [] }
  },
  "layoutRefs": {}
}
```

This is a workspace-session sketch, not a normative JSON schema. The model version is pinned so stale layout/selection references can be diagnosed. Layout metadata must never change compiler output, IR digest, validation semantics or replay identity.

## 10. First usable visual slice

The first implementation slice should prove semantic continuity, not attempt a complete IDE:

1. Load and display one canonical model in Intent, World and Causality lenses; Constraints and Evidence may initially be read-only projections.
2. Create and edit an Intent, Entity and typed relation through validated commands.
3. Keep canonical selection when switching lenses and show cross-lens related context.
4. Show the selected element's properties, source identity and validation diagnostics in the inspector.
5. Persist model/history separately from lens layout and camera state.
6. Lower the same saved canonical model to IR and show its IR identity/digest; layout changes must not change the digest.
7. Include an accessible list alternative for the semantic field.

No independent lens model, hidden auto-relations, silent AI commits or visual-only program semantics are acceptable.

## 11. Acceptance checks for NW-05-01

- The five lenses are documented as projections of one canonical model, with no independent semantic stores.
- Lens Relay preserves stable element IDs and explains missing/out-of-scope projections.
- Selection, model version and command state are shared; camera/filter/layout state is lens-local.
- Editing is command-based, version-checked, validated and history-backed.
- Each lens has an explicit visual grammar and semantic question.
- Wireframes cover the workspace shell and five lens projections.
- Accessibility and keyboard contracts include non-graph alternatives.
- Layout/presentation metadata is isolated from model digest and compiler semantics.

## 12. Open design questions for later implementation

- How should a relation with more than two semantic endpoints be rendered without implying pairwise causality?
- What is the correct aggregation threshold for very large causal regions while preserving critical-path visibility?
- Should 3D/spatial navigation be an optional projection after the 2D semantic field is proven usable?
- Which workspace presentation fields should be portable with the project versus user-local?
- What user study measures whether Lens Relay improves understanding over five conventional synchronized diagrams?
