# NeuroWeave Browser, Accessibility and Performance Audit

Date: 2026-12-05
Branch: `feat/neuro-weave-2050-foundation`
Scope: CI-hosted Chromium smoke/E2E run; this is not a full WCAG conformance audit.

## Environment

- GitHub Actions runner: Ubuntu 26.04
- Node.js: 22.23.5
- Chromium: 161.0.8204.0 (headless)
- GPU acceleration disabled by the smoke runner; results are not a GPU rendering benchmark.
- Latest workflow: [47548872312](https://github.com/Sayrus422/new/actions/runs/47548872312); prior successful runs: [47548776795](https://github.com/Sayrus422/new/actions/runs/47548776795), [47548624469](https://github.com/Sayrus422/new/actions/runs/47548624469)

## Verified browser behavior

- Create, edit and delete canonical nodes and relations through the workspace UI.
- Invalid node JSON is rejected without advancing the model version.
- Undo and redo append compensating history events and restore the expected model state.
- Lens Relay preserves the selected canonical ID across lens changes.
- Local save and startup restore work.
- JSON export/import round-trip succeeds; a tampered project is rejected without replacing the active model.
- Chromium native Tab navigation reaches the tested top-level controls: Export, Import, Add Node, Add Relation, Reset View, search, zoom controls and semantic field.
- A native keyboard `3` key event switches to the Causality lens.
- Browser console/runtime errors: 0; failed network requests: 0.

## Measurements

| Measurement | Result | Scope |
|---|---:|---|
| Graph import + first 1,000-item list readiness | 187.3 ms (latest); 175.6 ms; 246.2 ms | 1,000 nodes, 0 relations, World lens; three CI runs, not a stable benchmark |
| Mobile page horizontal overflow | none | 390 × 844 CSS-pixel viewport |
| Tested footer text contrast | 4.84:1 | Footer foreground against body background only |
| Browser runtime/console errors | 0 | Covered smoke path |
| Failed network requests | 0 | Covered smoke path |

These values are end-to-end file import/readiness measurements, not isolated canvas frame-times or sustained interaction benchmarks. The variation across three CI runs (175.6–246.2 ms) shows that this is only an initial smoke measurement. Do not extrapolate it to dense graphs, large relation sets, different hardware, or production builds.

## Accessibility findings and remaining work

Verified in this smoke path:

- Import file input remains in the keyboard focus order; it is visually clipped rather than removed with `display:none`.
- Tested top-level controls are reachable through native Tab navigation.
- The canvas exposes a text alternative and keyboard hint; a separate canonical element list is available.
- The edit status uses `role=status` and `aria-live=polite`.
- Visible focus styling is defined in CSS.
- All buttons in the tested DOM expose text or an `aria-label`.

Not yet verified; do not claim WCAG 2.2 AA conformance:

- Keyboard-only completion of editor forms, import dialog, Undo/Redo and the full end-to-end task without DOM scripting.
- Screen-reader behavior with NVDA, JAWS, VoiceOver or equivalent assistive technology.
- Contrast of every text, icon, disabled, hover, selected and focus state; the 4.84:1 result covers only the footer sample.
- Full semantic audit of dynamically generated labels, error association, focus restoration and announcement quality.
- Responsive layouts beyond the single 390 × 844 viewport.

## Decision

NW-05-07 remains `in_progress`. The Chromium E2E foundation and initial measurement are now CI-verified, but the outstanding keyboard workflow, assistive-technology, comprehensive contrast and broader graph-performance checks are still required before closure.