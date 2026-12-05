# Deterministic Scenario Simulation

`simulateScenario(model, scenario)` is a pure in-memory simulation over the typed model/scenario contracts.

## Execution rules

1. Validate the canonical model and scenario cross-references.
2. Initialize the active-state set from `given.initialStateIds`; these states have logical activation tick 0.
3. Process `when` requests in array order. Logical ticks must be non-decreasing; requests at the same tick execute sequentially in array order.
4. For each requested transition, collect incoming/outgoing `causes` relations between state and transition nodes.
5. Apply `activation: "any"` as OR and `activation: "all"` as AND over incoming state nodes.
6. If inputs are ready, record activation and add output states to the active-state set. States are monotonic in simulation 0.1; this version has no deactivation operation.
7. If inputs are missing or not active, record a warning diagnostic and do not activate the transition.
8. Evaluate `then` assertions against logical activation ticks and emitted diagnostic codes.

## Determinism and bounds

- No wall-clock reads, random values, network calls, filesystem access, arbitrary scripts, or external side effects.
- `maxLogicalTicks` and `maxTransitionRequests` are validated before execution.
- Repeated requests are distinct activation attempts and are recorded separately.
- Same-tick steps are sequential, not concurrent.
- The engine does not evaluate relation guards/effects in 0.1; affected steps and assertions are marked indeterminate rather than failed or passed.
- Unconditional constraint-to-transition blocks are enforced. Guarded blocks remain indeterminate.
- Required capabilities without an explicit grant contract remain indeterminate; model presence is not authorization.
- Causal relation temporal policies other than `once` are not interpreted.
- Each successful activation includes a minimal causal witness certificate: the transition, logical tick, witness input states/relations, and output states/relations.
- For `any`, the witness is the lexicographically smallest active input state; for `all`, every input is included.

## Output

The result contains status (`passed`, `failed`, `indeterminate`, or `invalid`), ordered step results, final active states, activation tick maps, Then assertion results, structured diagnostics with node/relation traces, and request/activation counts.

## Causal witness certificates

An activated step includes `causalWitness`, a compact proof object that records the exact input-state witnesses and relation IDs that satisfied the transition's declared `any` or `all` rule. This is stronger than a visual arrow or a generic execution log: a consumer can inspect which model facts justified the activation. It is not a formal proof of real-world causality; it is a reproducible certificate of the simulator's declared semantics.

This is a deterministic transition-topology simulation, not yet a full general-purpose runtime. Every successful simulation result now includes an immutable execution trace and logical timeline; see [TRACE.md](./TRACE.md).
