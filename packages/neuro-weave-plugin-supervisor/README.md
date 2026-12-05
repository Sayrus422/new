# NeuroWeave Plugin Supervisor contract 0.1 (experimental)

This crate defines process lifecycle orchestration, not a native OS sandbox. It deliberately ships no permissive platform launcher.

- Backend admission requires an explicit isolation-enforced signal.
- The baseline denies filesystem roots, network destinations, child processes and inherited environment.
- Wall time, memory, CPU and stdio are bounded.
- Timeout and output-limit paths require forced termination and reaping.
- Executable paths must be absolute and host-controlled.
- Missing backend fails closed.

A production backend must create a restricted OS identity/container/job, apply filesystem and network restrictions before guest code starts, disable process spawning and inherited handles, enforce CPU/memory limits, kill the entire process tree at deadline, reap descendants, and pass platform-specific escape tests. The included fake backend tests only the orchestration contract; they do not prove OS isolation. Do not enable production plugin admission until a native backend passes its own security suite.

Run cargo test --manifest-path packages/neuro-weave-plugin-supervisor/Cargo.toml.


## Windows backend status

The Windows implementation plan is tracked in [WINDOWS-SANDBOX-DESIGN.md](../../research/neuro-weave-2050/WINDOWS-SANDBOX-DESIGN.md). It specifies AppContainer identity, explicit filesystem ACLs, Job Object limits, suspended launch-before-resume, bounded protocol pipes and a fail-closed admission gate. This is a design document only: no native Windows launcher is present and isolation_enforced must not be enabled by this crate until the Windows integration and adversarial tests pass.

### WIN-02 startup attributes (Windows CI verified)

`AppContainerLaunchAttributes` now owns a `STARTUPINFOEX` process-thread attribute list and binds the invocation's AppContainer SID through `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` with an empty capability array. This is launch preparation only: no process is created, no Job Object assignment occurs, and no filesystem ACLs are configured. Production admission remains fail-closed.


### Implemented WIN-02 foundation (CI pending)

`src/appcontainer.rs` now creates a unique per-invocation AppContainer profile with an empty capability set and owns the returned SID/profile lifecycle through RAII. This is only the identity/profile primitive. It does not yet configure filesystem ACLs, build `STARTUPINFOEX`, launch a suspended process, assign the Job Object, or verify isolation. The backend remains unavailable for production admission.
