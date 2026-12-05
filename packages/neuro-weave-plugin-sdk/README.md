# NeuroWeave Plugin SDK Contract 0.1

This package validates plugin manifests and performs fail-closed admission checks. It does not load or execute plugin code.

## Trust model

- A manifest declares operations and capability requirements. Declarations are requests, never grants.
- Unknown fields, wildcard actions/resources, unbounded budgets, unsupported API versions and unsafe entrypoints are rejected.
- Admission requires injected publisher trust resolution, Ed25519 signature verification and revocation lookup.
- An admitted plugin receives `authority: "none"`. Each effect still requires a host-mediated Capability Broker decision and exact lease.
- `in-process-test-only` is never admitted. Node.js in-process modules are not a security sandbox.

## Runtime profiles

- `wasm32-wasi`: intended for a WASI runtime with explicit import allowlist and fuel/memory limits.
- `isolated-process`: intended for a separately supervised process with OS-enforced filesystem/network/user/resource restrictions.
- `in-process-test-only`: tests only; denied for production admission.

This repository currently implements manifest validation and admission policy contracts only. It does not yet provide a WASI engine, process supervisor, signature trust store, revocation service or production sandbox. Those must be separate host services; missing services fail closed.
