# NeuroWeave Plugin Runner 0.1 (experimental)

This crate is the first embedded Wasmtime execution slice for NW-07-04.

## Current contract

- Pins Wasmtime exactly to 51.0.1.
- Does not link WASI. Unknown imports are rejected before instantiation.
- Allows only two bounded host imports in the `neuro_weave` namespace:
  - `emit_diagnostic(ptr, len)`
  - `report_progress(fraction, ptr, len)`
- Requires an exported `memory` for host strings and an exported `run: () -> i32`.
- Enforces a 16 MiB linear-memory limit, one memory, bounded tables/instances, a 512 KiB Wasm stack, and a finite fuel budget.
- Bounds diagnostic/progress message sizes and event counts.
- Uses no WASI filesystem, network, process, environment, clock, random or broker imports.

## Run

```bash
cargo test --manifest-path packages/neuro-weave-plugin-runner/Cargo.toml
cargo check --manifest-path packages/neuro-weave-plugin-runner/Cargo.toml --locked
```

## Security boundary and limitations

**This is not yet a production sandbox.** It is an in-process Wasmtime host and must only be exercised with trusted test fixtures until the separate OS-restricted supervisor is implemented and verified. Fuel does not bound host callback time. There is no wall-clock kill, OS identity restriction, filesystem/network policy, signature verification, publisher trust store, revocation service, framed RPC protocol, or broker bridge.

The runtime resolver must continue to fail closed. Do not set `isolationEnforced: true` based on this crate alone.
