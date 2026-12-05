# Windows Plugin Sandbox Backend — Design 0.1

- Status: implementation plan with an initial AppContainer identity primitive; NOT an implemented or verified sandbox
- Scope: NW-07-04 / Windows x64
- Target baseline: Windows 10 1809+ x64

## Security objective

Run each untrusted plugin runner in a per-invocation AppContainer identity and a kill-on-close Job Object. The backend must fail closed if any required primitive or policy cannot be established before guest code starts. A restricted token or Job Object alone is not sufficient.

## Required launch sequence

1. Validate a host-owned absolute executable path, immutable artifact digest, bounded argv and input frame. Resolve/reject reparse-point traversal in host-controlled paths.
2. Create or obtain a dedicated AppContainer profile with no network capabilities. Do not reuse a broad application identity.
3. Construct the AppContainer SID and apply explicit ACLs only to the runner image/runtime dependencies and exact per-invocation scratch roots. With empty filesystem allowlists, expose no writable project/user roots.
4. Create a Job Object before launch. Configure JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, active-process limit 1, per-process and job memory limits, and CPU rate control. Reject unsupported limits rather than silently dropping them.
5. Prepare STARTUPINFOEX with PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES; set bInheritHandles=FALSE, provide a minimal environment block, and do not pass broker credentials or ambient handles.
6. Create the process suspended with the AppContainer security capabilities, assign it to the Job Object, verify assignment and queried limits, then resume its primary thread. Any failure before resume terminates and reaps the suspended child.
7. Enforce a monotonic wall-clock deadline from the host. On timeout, terminate the Job Object, wait for process exit, collect exit status and close all handles. Job close is the final kill-on-close backstop.
8. Bound stdout/stderr and protocol pipes while draining asynchronously to avoid pipe deadlocks. Treat malformed, truncated and oversized frames as fatal.
9. Return isolation_enforced=true only after a backend capability self-check confirms AppContainer identity, no network capabilities, Job Object membership/limits, handle policy and filesystem ACL policy for this invocation.

## Important limitations and design constraints

- AppContainer network isolation is default-deny only when no network capabilities are granted; do not infer network denial from a restricted token.
- AppContainer filesystem access is ACL-based. The backend must not grant broad profile, user, repository or temporary-directory access.
- Job Objects constrain process count/resources and provide process-tree termination; they do not by themselves restrict filesystem or network access.
- The runner executable and required runtime DLLs must remain loadable under the AppContainer ACL policy. This is a narrow read/execute exception, not permission to read arbitrary host paths.
- Do not use shell command construction. Build a correctly quoted Windows command line from validated arguments and use an explicit application name.
- Do not inherit standard handles or arbitrary parent handles. Use only the three explicitly created bounded protocol pipes.
- AppContainer profile lifecycle, ACL cleanup, crash recovery and stale per-run directories require tests.
- This design does not claim protection against kernel vulnerabilities, administrator compromise, or all side channels.

## Implementation slices

### WIN-01 — Native primitives
- Rust windows-sys bindings behind cfg(windows).
- RAII wrappers for Job Object, process, thread, pipe and AppContainer profile resources.
- Unit tests for policy translation and handle cleanup.

### WIN-02 — AppContainer launch
- [x] Profile/SID creation primitive in `src/appcontainer.rs`; creates a unique profile with zero declared capabilities and owns SID/profile cleanup (Windows CI run 47559674168 passed).
- [x] `AppContainerLaunchAttributes` RAII helper builds the `STARTUPINFOEX` attribute list and binds `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` to the profile SID with zero capabilities; full CI run 47560027147 passed 7/7 jobs, with 12/12 Windows supervisor tests passing.
- [ ] Explicit filesystem ACLs for exact runtime and scratch paths; no broad user/project access.
- [ ] `CreateProcessW` suspended launch, Job Object assignment and resume only after verification.
- [ ] Windows integration tests for identity, capability absence, ACL boundaries and launch ordering.

### WIN-03 — Runtime enforcement
- CPU/memory/process-count limits, monotonic deadline, Job termination and reap.
- Bounded asynchronous stdio/protocol framing and crash handling.

### WIN-04 — Adversarial validation
- Verify denied user-profile/project/network access, child-process denial, memory/CPU limits, timeout kill, output flood handling, crash cleanup and no inherited handles.
- Run on supported Windows 10 x64 and Windows Server CI images.
- Record OS build, test identity, policy, evidence and known limitations.

## Release gate

The Windows backend must remain unavailable to production admission until WIN-01..WIN-04 pass on Windows. Linux CI compilation or mocked tests do not establish Windows enforcement. Any missing AppContainer, ACL, Job Object or deadline guarantee must leave the backend fail-closed.
