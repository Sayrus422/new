# Intent-to-Evidence Mapping

The evidence map connects declared Intent acceptance criteria to actual scenario assertions and the immutable execution trace events that recorded those assertions.

## Intent contract

An Intent node declares `properties.acceptanceCriteria`:

```json
[
  { "id": "order-is-paid", "description": "Order reaches Paid." },
  { "id": "receipt-is-issued", "description": "Receipt is issued.", "required": false }
]
```

Criterion IDs are stable within the Intent. `required` defaults to true.

## Explicit evidence links

`buildEvidenceMap(model, { scenarios, simulations, links })` accepts links of the form:

```json
{
  "linkId": "link-order-paid",
  "intentId": "order-lifecycle",
  "criterionId": "order-is-paid",
  "scenarioId": "happy-path",
  "assertionIds": ["assert-paid"]
}
```

Each link must point to a supplied, valid scenario; a simulation from the exact model ID/version; a valid immutable trace; and actual Then assertion results with matching assertion-evaluated trace events.

## Status semantics

- `covered`: all required linked assertions passed and have trace evidence.
- `failed`: at least one linked assertion failed.
- `indeterminate`: no assertion failed, but at least one is indeterminate.
- `unproven`: no sufficient evidence exists, a link/source/assertion is missing, or no required criteria were declared.
- `invalid`: the canonical model is invalid.

Missing evidence never counts as success. Optional criteria are reported but do not enter the required-coverage denominator.

## Limits

The evidence map reports coverage against explicitly declared criteria and links. It does not infer that a scenario proves every aspect of an Intent, and it does not convert structural reachability into real-world proof. The user/model author remains responsible for defining meaningful acceptance criteria.
