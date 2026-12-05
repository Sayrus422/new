# Constraint Conflict Analysis

`analyzeConstraintConflicts(model)` checks the currently supported constraint vocabulary without evaluating arbitrary expressions.

## Supported rules

- `requires-causal-path`: the model validator first confirms that a directed path exists using `causes`, `requires`, or `depends-on`. The conflict analyzer then checks whether explicit `blocks` relations invalidate every available path.
- `requires-capability`: a referenced capability node must exist. The model validator enforces this reference.
- `max-retries`: the value must be a non-negative integer. The analyzer records it as structurally valid; it does not infer a conflict from multiple values because no scope/precedence semantics are defined yet.

## Block semantics

A `blocks` relation from a constraint node to a transition is treated as:
- unconditional when `guard` is null;
- conditional/unresolved when `guard` is non-null.

The analyzer does not interpret guard expressions. If every structural path crosses an unconditional blocked transition, the requirement is classified as a conflict. If only guarded blocks remain, the result is conditional/incomplete. If an alternate path avoids all declared blocks, the requirement is satisfied.

## Result statuses

- `complete`: supported constraints were evaluated without unresolved guard conditions or hard conflicts.
- `incomplete`: at least one required path depends on a guarded block whose condition is not evaluated.
- `conflict`: at least one required path is blocked on every structural route by unconditional blocks.
- `invalid`: the model fails canonical model validation.

## Safety boundary

No `eval`, dynamic code execution, or interpretation of unknown constraint kinds is used. Unknown kinds are rejected by model validation. Conflict findings are structural and do not claim runtime behavior beyond the declared topology and null-guard convention.
