# Structural Reachability Analysis

## Purpose and boundary

`analyzeReachability(model, { initialStateIds })` computes structural reachability over the model's state/transition topology. It is not a runtime simulator and does not evaluate relation guards, effects, time, external capabilities, or probabilistic conditions.

## Graph contract

- Only `causes` relations participate.
- A source state connects to a transition; the transition connects to one or more output states.
- Every transition that produces states must declare `properties.activation`.
- `activation: "any"` means OR: one reachable input state is sufficient.
- `activation: "all"` means AND: every declared input state must be reachable.
- Transition and state IDs are read from the canonical model; the analyzer does not infer a start state.

## Result statuses

- `indeterminate`: no non-empty explicit initial state set was supplied. No state is reported as unreachable.
- `invalid`: the model or initial-state set is invalid.
- `incomplete`: at least one state-producing transition has undefined input topology or activation semantics. Remaining states are unresolved, not unreachable.
- `complete`: all relevant transition semantics are explicit; states outside the computed closure are structurally unreachable from the supplied starts.

Every result includes `analysisKind: "structural"`, sorted state/transition IDs, blocked-transition explanations, local state traces, and structured diagnostics with remediation guidance.

## Determinism

IDs are sorted before analysis and output. The algorithm iterates to a fixed point over a finite set of state nodes. The same canonical model and initial state set therefore produce the same result. Sequence of relation declarations does not decide the classification.

## Known limitations

- Transition guards and effects are not interpreted.
- This is a conservative structural analysis only; it must not be presented as proof of runtime execution or safety.
- Full causal path explanations and impact analysis are subsequent tasks in the Causal Intelligence Engine.
