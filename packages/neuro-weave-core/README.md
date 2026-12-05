# NeuroWeave Semantic Core

Zero-dependency JavaScript reference implementation of the initial NeuroWeave semantic model.

## Requirements

- Node.js 20+

## Run checks

```bash
npm test
npm run check
```

## API

```js
import {
  createModel,
  createNode,
  createRelation,
  validateModel
} from "./src/index.js";

const model = createModel({
  id: "example",
  name: "Example Intent Field",
  nodes: [
    createNode({ id: "goal", type: "intent", label: "Deliver a safe result" }),
    createNode({ id: "resource", type: "entity", label: "Resource" })
  ],
  relations: [
    createRelation({
      id: "goal-resource",
      source: "goal",
      target: "resource",
      type: "requires"
    })
  ]
});

const report = validateModel(model);
console.log(report);
```

## Initial constraint kinds

- `requires-causal-path`: requires a path using causes, requires, or depends-on relations.
- `requires-capability`: requires a referenced capability node.
- `max-retries`: requires a non-negative integer retry limit.

The validator is deliberately conservative. It reports unsupported constraint kinds as errors rather than pretending to understand them.
