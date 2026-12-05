# NeuroWeave Plugin Supervisor contract 0.1 (experimental)

This crate defines process lifecycle orchestration and experimental Windows-native launch primitives. It is not a production OS sandbox.

- Backend admission requires an explicit isolation-enforced signal.
- The baseline denies filesystem roots, network destinations, child processes and inherited environment.
- Wall time, memory, CPU and stdio are bounded by the orchestration contract.
- Timeout and output-limit paths require forced termination and reaping.
- Executable paths must be absolute and host-controlled.
- Missing or unverified backend fails closed.

## Windows backend status

The implementation plan is tracked in [WINDOWS-SANDBOX-DESIGN.md](../../research/neuro-weave-2050/WINDOWS-SANDBOX-DESIGN.md).

### Verified primitives

- WIN-01: RAII Job Object with kill-on-close, one-process, process/job memory and per-process CPU user-time limits.
- WIN-02: unique per-invocation AppContainer identity with zero declared capabilities.
- WIN-02: RAII STARTUPINFOEX attribute list binding the AppContainer SID through PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES.
- WIN-02: experimental Windows process launcher in src/process.rs. It calls CreateProcessW with CREATE_SUSPENDED, EXTENDED_STARTUPINFO_PRESENT, an explicit minimal Unicode environment, and bInheritHandles=FALSE. It assigns the suspended process to the preconfigured Job Object before ResumeThread. Assignment/resume failure paths terminate and wait for the child. Command-line quoting and environment-block validation are unit tested.

Windows CI run [47560940930](https://github.com/Sayrus422/new/actions/runs/47560940930) passed all 7 jobs. The Windows supervisor job passed rustfmt and 18/18 tests on windows-latest. The launcher was compiled, but the tests do not yet execute a real AppContainer child process or prove filesystem/network isolation.

### Remaining release blockers

- Explicit, narrow ACLs for exact runtime files/dependencies and a per-invocation scratch directory.
- Real Windows integration tests for suspended launch ordering, Job Object membership, AppContainer identity, denied filesystem paths and cleanup.
- Bounded asynchronous stdin/stdout/stderr pipes and protocol framing.
- Monotonic wall-clock enforcement and process-tree termination/reaping.
- Independent policy self-check before any backend may report isolation_enforced=true.

The Windows CI runner is not evidence that the user's Windows 10 machine has been tested. The native backend remains experimental; production admission must remain fail-closed.