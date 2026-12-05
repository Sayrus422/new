# NeuroWeave Plugin SDK Contract 0.1

This package validates plugin manifests and performs fail-closed admission checks. It does not load or execute plugin code.

## Trust model

- A manifest declares operations and capability requirements. Declarations are requests, never grants.
- Unknown fields, wildcard actions/resources, unbounded budgets, unsupported API versions and unsafe entrypoints are rejected.
- Admission requires injected publisher trust resolution, Ed25519 signature verification, revocation lookup and an independently enforced runtime resolver.
- WASI admission requires bounded fuel/memory and a strict NeuroWeave host-import allowlist; process admission requires OS-enforced identity, filesystem/network deny-by-default, resource limits and hard termination.
- If no real isolation runtime is available, admission fails closed.
- An admitted plugin receives `authority: "none"`. Each effect still requires a host-mediated Capability Broker decision and exact lease.
- `in-process-test-only` is never admitted. Node.js in-process modules are not a security sandbox.

## Runtime profiles

- `wasm32-wasi`: intended for a WASI runtime with explicit import allowlist and fuel/memory limits.
- `isolated-process`: intended for a separately supervised process with OS-enforced filesystem/network/user/resource restrictions.
- `in-process-test-only`: tests only; denied for production admission.

This repository currently implements manifest validation and admission policy contracts only. It does not yet provide a WASI engine, process supervisor, signature trust store, revocation service or production sandbox. Those must be separate host services; missing services fail closed.

## Host-mediated operation context

`createPluginOperationContext(manifest, operationId, hostServices)` provides only:
- cooperative `AbortSignal`, operation deadline and bounded logical resource budget;
- bounded diagnostic and progress callbacks;
- `requestEffect` only for operations with declared capability requirements.

The request channel rejects undeclared action/resource pairs and budgets larger than the manifest declaration, then delegates to a host-owned callback. The callback must still perform authentication, broker authorization, lease validation and effect journaling. No filesystem, network or process handle is exposed by this API.

The SDK validates the contract; it does not isolate hostile code. A plugin that executes in the host process can bypass JavaScript-level conventions. Do not execute untrusted plugin code in-process. Production admission must be paired with an independently enforced WASI import/fuel/memory policy or a supervised process with OS-enforced identity, filesystem, network and resource restrictions.
