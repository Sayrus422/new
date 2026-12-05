export const sampleModel = Object.freeze({
  schema: "neuro-weave/model@0.1",
  id: "neuro-weave-demo",
  name: "Order intelligence",
  version: 1,
  metadata: {},
  nodes: [
    { id: "goal-safe-order", type: "intent", label: "Fulfil every valid order safely", properties: { priority: "critical" }, provenance: "user" },
    { id: "goal-no-duplicate", type: "intent", label: "Never charge twice", properties: { priority: "high" }, provenance: "user" },
    { id: "order", type: "entity", label: "Order", properties: { key: "orderId" }, provenance: "user" },
    { id: "inventory", type: "entity", label: "Inventory", properties: {}, provenance: "user" },
    { id: "pending", type: "state", label: "Pending", properties: {}, provenance: "user" },
    { id: "reserved", type: "state", label: "Reserved", properties: {}, provenance: "user" },
    { id: "paid", type: "state", label: "Paid", properties: {}, provenance: "user" },
    { id: "reserve-stock", type: "transition", label: "Reserve stock", properties: {}, provenance: "user" },
    { id: "charge-payment", type: "transition", label: "Charge payment", properties: {}, provenance: "user" },
    { id: "payment-policy", type: "constraint", label: "Payment must be idempotent", properties: { kind: "max-retries", maxRetries: 1 }, provenance: "user" },
    { id: "payment-capability", type: "capability", label: "Payment authorization", properties: {}, provenance: "user" },
    { id: "payment-event", type: "observation", label: "Payment confirmation observed", properties: {}, provenance: "trace" }
  ],
  relations: [
    { id: "goal-order", source: "goal-safe-order", target: "order", type: "requires", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "goal-idempotency", source: "goal-no-duplicate", target: "payment-policy", type: "requires", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "pending-reserve", source: "pending", target: "reserve-stock", type: "causes", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "reserve-stock-state", source: "reserve-stock", target: "reserved", type: "causes", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "reserved-charge", source: "reserved", target: "charge-payment", type: "causes", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "charge-paid", source: "charge-payment", target: "paid", type: "causes", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "policy-charge", source: "payment-policy", target: "charge-payment", type: "blocks", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "capability-charge", source: "payment-capability", target: "charge-payment", type: "permits", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "user" },
    { id: "event-paid", source: "payment-event", target: "paid", type: "observes", guard: null, effect: null, scope: "model", temporalPolicy: "once", provenance: "trace" }
  ]
});
