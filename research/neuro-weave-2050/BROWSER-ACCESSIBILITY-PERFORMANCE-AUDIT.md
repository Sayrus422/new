# NeuroWeave Browser, Accessibility and Performance Audit

Date: 2026-12-05
Branch: `feat/neuro-weave-2050-foundation`
Scope: CI-hosted Chromium smoke/E2E run; this is not a full WCAG conformance audit.

## Environment

- GitHub Actions runner: Ubuntu 26.04
- Node.js: 22.23.5
- Chromium: 161.0.8204.0 (headless)
- GPU acceleration disabled by the smoke runner; results are not a GPU rendering benchmark.
- Latest workflow: [47549528419](https://github.com/Sayrus422/new/actions/runs/47549528419); prior successful runs: [47549327692](https://github.com/Sayrus422/new/actions/runs/47549327692), [47548872312](https://github.com/Sayrus422/new/actions/runs/47548872312), [47548776795](https://github.com/Sayrus422/new/actions/runs/47548776795)

## Verified browser behavior

- Create, edit and delete canonical nodes and relations through the workspace UI.
- Invalid node JSON is rejected without advancing the model version.
- Undo and redo append compensating history events and restore the expected model state.
- Lens Relay preserves the selected canonical ID across lens changes.
- Local save and startup restore work.
- JSON export/import round-trip succeeds; a tampered project is rejected without replacing the active model.
- Chromium native Tab navigation reaches the tested top-level controls: Export, Import, Add Node, Add Relation, Reset View, search, zoom controls and semantic field.
- Native keyboard-only editor flow opens Add Node with Enter, moves through form fields with Tab, enters the label, submits with Enter, and restores focus to the invoking Add Node control.
- Undo and Redo are activated with Enter; when Redo becomes disabled after replay, focus moves to the still-available Undo control.
- A native keyboard `3` key event switches to the Causality lens.
- Browser console/runtime errors: 0; failed network requests: 0.

## Measurements

| Measurement | Result | Scope |
|---|---:|---|
| Graph import + list readiness | 211.3 ms (latest); 177.0 ms prior | 1,000 nodes, 0 relations, World lens; two CI runs, not a stable benchmark |
| Relation-bearing graph readiness | 329.6 ms | 250 nodes, 500 relations, 750 listed elements; one CI run |
| Dense relation-bearing graph readiness | 543.4 ms | 1,000 nodes, 2,000 relations, 3,000 listed elements; one CI run |
| Mobile page horizontal overflow | none | 390 × 844 CSS-pixel viewport |
| Tested footer text contrast | 4.84:1 | Footer foreground against body background only |
| Browser runtime/console errors | 0 | Covered smoke path |
| Failed network requests | 0 | Covered smoke path |

These values are end-to-end file import/readiness measurements, not isolated canvas frame-times or sustained interaction benchmarks. Each relation-bearing case has only one measurement so far; the zero-relation 1,000-node case varied from 177.0 to 211.3 ms across two runs. Treat all figures as smoke measurements, not stable performance claims. Do not extrapolate them to larger graphs, different edge distributions, different hardware, or production builds.

## Accessibility findings and remaining work

Verified in this smoke path:

- Import file input remains in the keyboard focus order; it is visually clipped rather than removed with `display:none`.
- Tested top-level controls are reachable through native Tab navigation.
- The node editor can be completed using native Tab/Enter input; focus moves into the editor and returns to the invoking control after save. Undo/Redo are keyboard-operable, with focus moved to an enabled history action when the active action becomes disabled.
- The canvas exposes a text alternative and keyboard hint; a separate canonical element list is available.
- The edit status uses `role=status` and `aria-live=polite`.
- Visible focus styling is defined in CSS.
- All buttons in the tested DOM expose text or an `aria-label`.

Not yet verified; do not claim WCAG 2.2 AA conformance:

- Keyboard-only completion of the import file chooser and the entire project workflow without DOM scripting.
- Screen-reader behavior with NVDA, JAWS, VoiceOver or equivalent assistive technology.
- Contrast of every text, icon, disabled, hover, selected and focus state; the 4.84:1 result covers only the footer sample.
- Full semantic audit of dynamically generated labels, error association, focus restoration and announcement quality.
- Responsive layouts beyond the single 390 × 844 viewport.
- Repeated performance samples, denser edge distributions, and sustained pan/zoom/render frame-time under load.

## Decision

NW-05-07 remains `in_progress`. The Chromium E2E foundation and initial measurement are now CI-verified, but real assistive-technology checks, comprehensive contrast coverage, keyboard-only file import, and repeatable stress/per-frame graph-performance checks are still required before closure.