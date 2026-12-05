//! Minimal fail-closed WebAssembly runner for NeuroWeave plugins.
//!
//! This crate is defense-in-depth only. It does not provide an OS process
//! sandbox, publisher trust store, artifact signature verification, or broker.
//! Never execute untrusted modules in the main NeuroWeave process.

use std::fmt;

use thiserror::Error;
use wasmtime::{Caller, Config, Engine, Extern, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};

pub const WASMTIME_VERSION: &str = "51.0.1";
pub const MAX_FUEL: u64 = 10_000_000;
pub const DEFAULT_FUEL: u64 = 1_000_000;
pub const MAX_MEMORY_BYTES: usize = 16 * 1024 * 1024;
pub const MAX_DIAGNOSTIC_BYTES: usize = 4 * 1024;
pub const MAX_DIAGNOSTICS: usize = 64;
pub const MAX_PROGRESS_MESSAGE_BYTES: usize = 1024;
pub const MAX_PROGRESS_EVENTS: usize = 128;

#[derive(Debug, Error)]
pub enum RunnerError {
    #[error("invalid fuel budget: {0}")]
    InvalidFuel(u64),
    #[error("Wasm module rejected: {0}")]
    InvalidModule(String),
    #[error("undeclared Wasm import: {module}.{name}")]
    UndeclaredImport { module: String, name: String },
    #[error("required export `run: () -> i32` is missing or has the wrong type")]
    MissingRunExport,
    #[error("Wasm execution failed: {0}")]
    Execution(String),
    #[error("host call rejected: {0}")]
    HostCall(String),
}

#[derive(Clone, Debug, PartialEq)]
pub struct ProgressEvent {
    pub fraction: f32,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ExecutionReport {
    pub exit_code: i32,
    pub fuel_consumed: u64,
    pub diagnostics: Vec<String>,
    pub progress: Vec<ProgressEvent>,
}

#[derive(Default)]
struct HostState {
    limits: StoreLimits,
    diagnostics: Vec<String>,
    progress: Vec<ProgressEvent>,
}

impl fmt::Debug for HostState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HostState")
            .field("diagnostics", &self.diagnostics.len())
            .field("progress", &self.progress.len())
            .finish()
    }
}

fn read_guest_string(caller: &mut Caller<'_, HostState>, ptr: i32, len: i32, max: usize) -> anyhow::Result<String> {
    let start = usize::try_from(ptr).map_err(|_| anyhow::anyhow!("negative guest pointer"))?;
    let length = usize::try_from(len).map_err(|_| anyhow::anyhow!("negative guest length"))?;
    if length > max {
        anyhow::bail!("guest string exceeds {max} bytes");
    }
    let memory = caller
        .get_export("memory")
        .and_then(Extern::into_memory)
        .ok_or_else(|| anyhow::anyhow!("guest must export linear memory as `memory`"))?;
    let mut bytes = vec![0; length];
    memory.read(&*caller, start, &mut bytes)?;
    let value = String::from_utf8(bytes)?;
    if value.chars().any(char::is_control) && value.contains('\0') {
        anyhow::bail!("NUL is not allowed in host strings");
    }
    Ok(value)
}

fn build_engine() -> Result<Engine, RunnerError> {
    let mut config = Config::new();
    config.consume_fuel(true);
    config.max_wasm_stack(512 * 1024);
    Engine::new(&config).map_err(|error| RunnerError::Execution(error.to_string()))
}

/// Execute a module that exports `run: () -> i32`.
///
/// The only permitted imports are:
/// - `neuro_weave.emit_diagnostic(i32 ptr, i32 len)`
/// - `neuro_weave.report_progress(f32 fraction, i32 ptr, i32 len)`
///
/// No WASI linker is installed. No filesystem, network, process, environment,
/// clock, random, or broker capability is exposed to the guest.
pub fn execute(wasm: &[u8], fuel: u64) -> Result<ExecutionReport, RunnerError> {
    if fuel == 0 || fuel > MAX_FUEL {
        return Err(RunnerError::InvalidFuel(fuel));
    }

    let engine = build_engine()?;
    let module = Module::new(&engine, wasm).map_err(|error| RunnerError::InvalidModule(error.to_string()))?;

    for import in module.imports() {
        let allowed = import.module() == "neuro_weave"
            && matches!(import.name(), "emit_diagnostic" | "report_progress");
        if !allowed {
            return Err(RunnerError::UndeclaredImport {
                module: import.module().to_owned(),
                name: import.name().to_owned(),
            });
        }
    }

    let limits = StoreLimitsBuilder::new()
        .memory_size(MAX_MEMORY_BYTES)
        .memories(1)
        .tables(4)
        .instances(1)
        .build();
    let mut store = Store::new(
        &engine,
        HostState {
            limits,
            diagnostics: Vec::new(),
            progress: Vec::new(),
        },
    );
    store.limiter(|state| &mut state.limits);
    store.set_fuel(fuel).map_err(|error| RunnerError::Execution(error.to_string()))?;

    let mut linker = Linker::new(&engine);
    linker
        .func_wrap(
            "neuro_weave",
            "emit_diagnostic",
            |mut caller: Caller<'_, HostState>, ptr: i32, len: i32| -> wasmtime::Result<()> {
                if caller.data().diagnostics.len() >= MAX_DIAGNOSTICS {
                    return Err(wasmtime::Error::from_anyhow(anyhow::anyhow!(
                        "diagnostic event limit exceeded"
                    )));
                }
                let message = read_guest_string(&mut caller, ptr, len, MAX_DIAGNOSTIC_BYTES)
                    .map_err(wasmtime::Error::from_anyhow)?;
                caller.data_mut().diagnostics.push(message);
                Ok(())
            },
        )
        .map_err(|error| RunnerError::Execution(error.to_string()))?;
    linker
        .func_wrap(
            "neuro_weave",
            "report_progress",
            |mut caller: Caller<'_, HostState>, fraction: f32, ptr: i32, len: i32| -> wasmtime::Result<()> {
                if !fraction.is_finite() || !(0.0..=1.0).contains(&fraction) {
                    return Err(wasmtime::Error::from_anyhow(anyhow::anyhow!(
                        "progress fraction must be finite and within [0, 1]"
                    )));
                }
                if caller.data().progress.len() >= MAX_PROGRESS_EVENTS {
                    return Err(wasmtime::Error::from_anyhow(anyhow::anyhow!(
                        "progress event limit exceeded"
                    )));
                }
                let message = read_guest_string(&mut caller, ptr, len, MAX_PROGRESS_MESSAGE_BYTES)
                    .map_err(wasmtime::Error::from_anyhow)?;
                caller.data_mut().progress.push(ProgressEvent { fraction, message });
                Ok(())
            },
        )
        .map_err(|error| RunnerError::Execution(error.to_string()))?;

    let instance = linker
        .instantiate(&mut store, &module)
        .map_err(|error| RunnerError::Execution(error.to_string()))?;
    let run = instance
        .get_typed_func::<(), i32>(&mut store, "run")
        .map_err(|_| RunnerError::MissingRunExport)?;
    let exit_code = run
        .call(&mut store, ())
        .map_err(|error| RunnerError::Execution(error.to_string()))?;
    let fuel_remaining = store
        .get_fuel()
        .map_err(|error| RunnerError::Execution(error.to_string()))?;

    let state = store.into_data();
    Ok(ExecutionReport {
        exit_code,
        fuel_consumed: fuel - fuel_remaining,
        diagnostics: state.diagnostics,
        progress: state.progress,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_wat(source: &str, fuel: u64) -> Result<ExecutionReport, RunnerError> {
        let wasm = wat::parse_str(source).expect("valid WAT fixture");
        execute(&wasm, fuel)
    }

    #[test]
    fn runs_guest_and_accepts_only_bounded_host_diagnostics() {
        let report = run_wat(
            r#"(module
                (import "neuro_weave" "emit_diagnostic" (func $diag (param i32 i32)))
                (import "neuro_weave" "report_progress" (func $progress (param f32 i32 i32)))
                (memory (export "memory") 1)
                (data (i32.const 0) "started")
                (data (i32.const 16) "halfway")
                (func (export "run") (result i32)
                    i32.const 0 i32.const 7 call $diag
                    f32.const 0.5 i32.const 16 i32.const 7 call $progress
                    i32.const 7))"#,
            DEFAULT_FUEL,
        )
        .unwrap();

        assert_eq!(report.exit_code, 7);
        assert!(report.fuel_consumed > 0);
        assert_eq!(report.diagnostics, vec!["started"]);
        assert_eq!(report.progress, vec![ProgressEvent { fraction: 0.5, message: "halfway".into() }]);
    }

    #[test]
    fn rejects_unknown_imports_before_instantiation() {
        let error = run_wat(
            r#"(module (import "wasi_snapshot_preview1" "fd_write" (func)) (func (export "run") (result i32) i32.const 0))"#,
            DEFAULT_FUEL,
        )
        .unwrap_err();
        assert!(matches!(error, RunnerError::UndeclaredImport { .. }));
    }

    #[test]
    fn fuel_exhaustion_stops_an_infinite_guest_loop() {
        let error = run_wat(
            r#"(module (func (export "run") (result i32) (loop $forever br $forever) i32.const 0))"#,
            10_000,
        )
        .unwrap_err();
        assert!(matches!(error, RunnerError::Execution(_)));
    }

    #[test]
    fn memory_growth_is_limited() {
        let report = run_wat(
            r#"(module
                (memory (export "memory") 1 1024)
                (func (export "run") (result i32)
                    i32.const 300 memory.grow))"#,
            DEFAULT_FUEL,
        )
        .unwrap();
        assert_eq!(report.exit_code, -1, "growth beyond the configured 16 MiB limit must fail");
    }

    #[test]
    fn rejects_invalid_fuel_budgets() {
        assert!(matches!(execute(b"not wasm", 0), Err(RunnerError::InvalidFuel(0))));
        assert!(matches!(execute(b"not wasm", MAX_FUEL + 1), Err(RunnerError::InvalidFuel(_))));
    }

    #[test]
    fn rejects_modules_without_the_required_entrypoint() {
        let error = run_wat(r#"(module (func (export "other")))"#, DEFAULT_FUEL).unwrap_err();
        assert!(matches!(error, RunnerError::MissingRunExport));
    }

    #[test]
    fn rejects_host_strings_outside_the_guest_memory_bounds() {
        let error = run_wat(
            r#"(module
                (import "neuro_weave" "emit_diagnostic" (func $diag (param i32 i32)))
                (memory (export "memory") 1)
                (func (export "run") (result i32)
                    i32.const 65530 i32.const 32 call $diag
                    i32.const 0))"#,
            DEFAULT_FUEL,
        )
        .unwrap_err();
        assert!(matches!(error, RunnerError::Execution(_)));
    }

    #[test]
    fn rejects_non_finite_progress() {
        let error = run_wat(
            r#"(module
                (import "neuro_weave" "report_progress" (func $progress (param f32 i32 i32)))
                (memory (export "memory") 1)
                (func (export "run") (result i32)
                    f32.const nan i32.const 0 i32.const 0 call $progress
                    i32.const 0))"#,
            DEFAULT_FUEL,
        )
        .unwrap_err();
        assert!(matches!(error, RunnerError::Execution(_)));
    }
}
