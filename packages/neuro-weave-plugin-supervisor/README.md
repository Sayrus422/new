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
