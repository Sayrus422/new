# Vornexis NeuroWeave 2050

Research and implementation of a new visual programming paradigm based on intent modeling, semantic entities, causal relationships, explicit constraints, and execution evidence.

## Current implementation

The first reference package is available at [packages/neuro-weave-core](packages/neuro-weave-core):

- Canonical, versioned Intent Field model.
- Typed semantic nodes and causal relations.
- Causal graph traversal and cycle detection.
- Semantic and constraint validation.
- Zero runtime dependencies.
- Node.js built-in test suite.

## Research

See [the NeuroWeave research overview](research/neuro-weave-2050/README.md) for the manifesto, architecture, prototype specification, and roadmap.

## Status

Early research prototype. The semantic core is under active development. No production compiler, general-purpose runtime, or complete visual editor is claimed yet.

## Development

Requires Node.js 20 or newer.

```bash
cd packages/neuro-weave-core
npm test
npm run check
```
