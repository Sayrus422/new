# ADR: Isolated Plugin Runtime

- Status: proposed architecture baseline; implementation pending
- Date: 2026-12-05
- Scope: NW-07-04
- Decision owner: NeuroWeave runtime architecture

## Decision

Use an embedded Wasmtime host for WebAssembly plugins, with a separate restricted plugin-runner process as the production isolation boundary. Do not execute untrusted plugin modules inside the main NeuroWeave process and do not treat a JavaScript API facade as a sandbox.

Pin the initial integration candidate to Wasmtime **51.0.1**. This patch release was published 2026-12-04 and includes fixes for several correctness/security issues present in 51.0.0. Re-evaluate the pin against upstream security advisories before each release.

## Why embedded Wasmtime, not the CLI

Wasmtime's WebAssembly model exposes external functionality through explicit imports. Its security documentation describes linear-memory isolation and capability-based filesystem access; filesystem access is unavailable unless a directory is explicitly preopened.

The CLI is not sufficient for the NeuroWeave host contract: it automatically wires WASI imports, but unknown custom imports fail instantiation. NeuroWeave needs a narrow custom host interface for capability requests, diagnostics and progress. Therefore use the embedding API and define a versioned WIT/component interface or a separately versioned low-level ABI.

The CLI may remain a local developer diagnostic tool, never the production admission path.

## Process boundaries

1. **Main NeuroWeave host** owns identity, policy, Capability Broker, Effect Journal and user confirmation.
2. **Plugin runner process** owns Wasmtime instances and receives only a signed/verified artifact reference plus bounded operation input.
3. **Guest module** receives only declared host imports. No ambient filesystem, network, process, environment, clock or random APIs by default.
4. **Host RPC** carries bounded, schema-validated frames. A capability request is data, not a grant. The main host authenticates the principal, evaluates the broker, validates the exact lease, journals the effect and returns only the operation result.
5. The runner must not possess broker signing keys, long-lived credentials, arbitrary project paths or unrestricted network access.

The runner process itself must execute under a restricted OS identity with filesystem and network deny-by-default policy, bounded memory/CPU, bounded output, and a hard termination mechanism. Wasmtime's in-process sandbox is defense-in-depth, not a substitute for OS process isolation.

## Guest interface

Initial host interface:
- `request-effect(request) -> result`: exact declared capability/action/resource, finite budget and idempotency key; broker authorization happens outside the runner.
- `emit-diagnostic(code, message)`: bounded strings only.
- `report-progress(fraction, message)`: bounded values only.
- cancellation/deadline is propagated by the host; a guest that ignores cooperative cancellation is terminated by the runner supervisor.

No generic `filesystem`, `network`, `process`, shell, environment mutation, dynamic library loading or arbitrary host callback is exposed.

## Execution limits

Every invocation must define and enforce:
- Wasm fuel limit for deterministic instruction metering;
- linear-memory maximum and stack limit;
- wall-clock deadline enforced by the runner supervisor;
- maximum request/response/frame size and stdout/stderr bytes;
- host-call count, bytes and duration budgets;
- maximum concurrent instances and per-plugin quotas;
- bounded compilation/cache resources.

Fuel is not a wall-clock limit and does not bound time spent in host callbacks. The supervisor deadline and bounded host functions remain mandatory.

## Admission contract

A plugin is not admitted unless all are true:
- manifest and artifact digest validate;
- publisher key is trusted and signature verifies;
- publisher/plugin/artifact are not revoked;
- API version is supported;
- selected runtime is installed and reports the required enforced isolation profile;
- the exact runtime policy is active for this invocation;
- all operation imports are on the allowlist.

The current SDK requires an injected runtime resolver and fails closed when it is absent. A resolver stub in a unit test is not evidence that a production sandbox exists.

## Implementation sequence

1. Add a Rust `plugin-runner` crate pinned to Wasmtime 51.0.1 and compile it in CI.
2. Define WIT host interface and generated bindings; no ambient WASI interfaces in the first profile.
3. Implement bounded request/response protocol and schema validation.
4. Configure fuel, memory/stack limits, import allowlist and per-instance resource limits.
5. Add host RPC broker bridge that returns results, never authority tokens.
6. Implement OS-specific process supervisor profiles. Windows design is specified in WINDOWS-SANDBOX-DESIGN.md: AppContainer identity, explicit filesystem ACLs, Job Object resource/process limits, suspended launch-before-resume, bounded pipes and hard kill/reap. Linux namespace/seccomp/cgroup and macOS Seatbelt backends remain separate platform work.
7. Add adversarial tests: infinite loop/fuel exhaustion, memory growth, oversized frames, malformed requests, import denial, cancellation, deadline, runner crash, broker denial and attempted host escape.
8. Only after these tests pass may runtime resolver report `isolationEnforced: true`.

## Explicit non-goals

- Do not use Wasmtime `serve` as a production network gateway.
- Do not preopen project directories by default.
- Do not pass user credentials, broker secrets or raw capability leases to guest code.
- Do not claim exactly-once external effects; the Effect Journal and provider idempotency remain separate controls.
- Do not claim sandbox completion based on manifest validation or a mocked runtime resolver.

## References

- Wasmtime security model: https://docs.wasmtime.dev/security.html
- Wasmtime CLI custom-import behavior: https://docs.wasmtime.dev/cli-options.html
- Wasmtime embedded WASIp2 host example: https://docs.wasmtime.dev/examples-wasip2.html
- Wasmtime fuel/interruption model: https://docs.wasmtime.dev/examples-interrupting-wasm.html
- Wasmtime 51.0.1 release: https://github.com/bytecodealliance/wasmtime/releases/tag/v51.0.1
