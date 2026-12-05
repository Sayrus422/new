# Counterfactual Branch Lattice 0.1

The branch lattice explores explicit alternative scenario assumptions without mutating the canonical model or base scenario. It does not claim that a counterfactual is a probability forecast.

## Typed interventions

`createCounterfactualBranch(model, baseScenario, baseSimulation, { branchId, interventions })` supports:
- `replace-initial-states`;
- `insert-transition-request`;
- `remove-transition-request`;
- `replace-transition-request` (the stable step ID must remain unchanged).

Arbitrary code, model mutation and implicit assumptions are not accepted as interventions.

## Shared-prefix checkpoint

The branch builder finds the longest exact common prefix of the ordered When steps, provided the initial-state set is unchanged. It creates a checkpoint containing:
- canonical model digest and base-scenario digest;
- scenario execution limits and exact scenario/intervention content digests;
- simulation semantics version;
- exact prefix steps and their fingerprint;
- active state set and activation ticks at the fork;
- transition activation ticks, diagnostics and uncertainty state;
- trace event IDs and checkpoint digest.

`simulateCounterfactualBranch` reuses this prefix only if model content, runtime version, initial states, prefix steps and checkpoint digest all match. Any mismatch invalidates reuse and forces a full simulation. Same ID/version is not enough: content fingerprints are checked.

## Comparison

`compareCounterfactualBranches` reports:
- first divergent step;
- final state additions/removals;
- activated-transition additions/removals;
- changed Then assertions;
- changed causal witness certificates;
- number of prefix steps reused.

No probability or likelihood is produced. Branches are deterministic experiments under declared interventions.

## API

- `createCounterfactualBranch`
- `validateCounterfactualCheckpoint`
- `simulateCounterfactualBranch`
- `compareCounterfactualBranches`

Schema: `schema/neuro-weave-counterfactual-branch.schema.json` (Draft 2020-12).

## Limits

Version 0.1 only changes scenario-level initial states and transition request sequences. It does not intervene on arbitrary model properties, guards, external capabilities, resource telemetry or real-world causal parameters. A shared-prefix checkpoint is a local deterministic execution cache, not a cryptographic proof or signed audit artifact.
