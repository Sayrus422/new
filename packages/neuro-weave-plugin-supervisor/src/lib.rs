//! Fail-closed process supervision contract. Native Windows launch primitives are experimental; no production sandbox backend is included.

#[cfg(windows)]
pub mod appcontainer;
#[cfg(windows)]
pub mod process;
#[cfg(windows)]
pub mod windows;
use std::time::Duration;
use thiserror::Error;

pub const MAX_WALL_TIME: Duration = Duration::from_secs(300);
pub const MAX_MEMORY_BYTES: u64 = 512 * 1024 * 1024;
pub const MAX_CPU_MILLIS: u64 = 300_000;
pub const MAX_STDIO_BYTES: usize = 64 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SandboxPolicy {
    pub wall_time: Duration,
    pub memory_bytes: u64,
    pub cpu_millis: u64,
    pub filesystem_read_roots: Vec<String>,
    pub filesystem_write_roots: Vec<String>,
    pub network_allowlist: Vec<String>,
    pub allow_process_spawn: bool,
    pub allow_environment_inheritance: bool,
}

impl SandboxPolicy {
    pub fn deny_by_default(wall_time: Duration, memory_bytes: u64, cpu_millis: u64) -> Self {
        Self {
            wall_time,
            memory_bytes,
            cpu_millis,
            filesystem_read_roots: vec![],
            filesystem_write_roots: vec![],
            network_allowlist: vec![],
            allow_process_spawn: false,
            allow_environment_inheritance: false,
        }
    }

    pub fn validate(&self) -> Result<(), SupervisorError> {
        if self.wall_time.is_zero() || self.wall_time > MAX_WALL_TIME {
            return Err(SupervisorError::InvalidPolicy("wall time out of range"));
        }
        if self.memory_bytes == 0 || self.memory_bytes > MAX_MEMORY_BYTES {
            return Err(SupervisorError::InvalidPolicy("memory out of range"));
        }
        if self.cpu_millis == 0 || self.cpu_millis > MAX_CPU_MILLIS {
            return Err(SupervisorError::InvalidPolicy("CPU budget out of range"));
        }
        if self
            .filesystem_read_roots
            .iter()
            .chain(&self.filesystem_write_roots)
            .chain(&self.network_allowlist)
            .any(|v| v.trim().is_empty())
        {
            return Err(SupervisorError::InvalidPolicy(
                "allowlist entries must be non-empty",
            ));
        }
        Ok(())
    }

    pub fn is_strictly_deny_by_default(&self) -> bool {
        self.filesystem_read_roots.is_empty()
            && self.filesystem_write_roots.is_empty()
            && self.network_allowlist.is_empty()
            && !self.allow_process_spawn
            && !self.allow_environment_inheritance
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginCommand {
    pub executable: String,
    pub args: Vec<String>,
    pub stdin: Vec<u8>,
}

impl PluginCommand {
    pub fn validate(&self) -> Result<(), SupervisorError> {
        if !std::path::Path::new(&self.executable).is_absolute() {
            return Err(SupervisorError::InvalidCommand(
                "executable must be an absolute host-controlled path",
            ));
        }
        if self.executable.contains('\0') || self.args.iter().any(|a| a.contains('\0')) {
            return Err(SupervisorError::InvalidCommand("NUL is not permitted"));
        }
        if self.stdin.len() > MAX_STDIO_BYTES {
            return Err(SupervisorError::InvalidCommand(
                "stdin exceeds protocol frame limit",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProcessOutput {
    pub exit_code: i32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum SupervisorError {
    #[error("invalid sandbox policy: {0}")]
    InvalidPolicy(&'static str),
    #[error("invalid plugin command: {0}")]
    InvalidCommand(&'static str),
    #[error("no verified OS sandbox backend is installed")]
    BackendUnavailable,
    #[error("sandbox backend failed: {0}")]
    Backend(String),
    #[error("plugin exceeded its wall-clock deadline")]
    TimedOut,
    #[error("plugin output exceeded configured bound")]
    OutputLimitExceeded,
    #[error("process cleanup failed: {0}")]
    Cleanup(String),
}

/// wait_timeout must be a real bounded OS wait; terminate must forcefully stop
/// the process tree; reap must collect its final status.
pub trait SupervisedChild {
    fn wait_timeout(&mut self, timeout: Duration) -> Result<Option<ProcessOutput>, String>;
    fn terminate(&mut self) -> Result<(), String>;
    fn reap(&mut self) -> Result<(), String>;
}

/// A backend must enforce OS identity, filesystem, network and resource policy
/// before starting guest code. No production implementation is shipped here.
pub trait SandboxBackend: Send + Sync {
    fn launch(
        &self,
        policy: &SandboxPolicy,
        command: &PluginCommand,
    ) -> Result<Box<dyn SupervisedChild>, String>;
    fn isolation_enforced(&self) -> bool;
}

pub struct PluginSupervisor<B> {
    backend: B,
}

impl<B: SandboxBackend> PluginSupervisor<B> {
    pub fn new(backend: B) -> Result<Self, SupervisorError> {
        if !backend.isolation_enforced() {
            return Err(SupervisorError::BackendUnavailable);
        }
        Ok(Self { backend })
    }

    pub fn run(
        &self,
        policy: &SandboxPolicy,
        command: &PluginCommand,
    ) -> Result<ProcessOutput, SupervisorError> {
        policy.validate()?;
        command.validate()?;
        if !policy.is_strictly_deny_by_default() {
            return Err(SupervisorError::InvalidPolicy(
                "baseline must deny filesystem, network, process and inherited environment",
            ));
        }
        if !self.backend.isolation_enforced() {
            return Err(SupervisorError::BackendUnavailable);
        }
        let mut child = self
            .backend
            .launch(policy, command)
            .map_err(SupervisorError::Backend)?;
        match child.wait_timeout(policy.wall_time) {
            Ok(Some(output))
                if output.stdout.len() <= MAX_STDIO_BYTES
                    && output.stderr.len() <= MAX_STDIO_BYTES =>
            {
                child.reap().map_err(SupervisorError::Cleanup)?;
                Ok(output)
            }
            Ok(Some(_)) => {
                child.reap().map_err(SupervisorError::Cleanup)?;
                Err(SupervisorError::OutputLimitExceeded)
            }
            Ok(None) => {
                cleanup(child.as_mut())?;
                Err(SupervisorError::TimedOut)
            }
            Err(error) => {
                cleanup(child.as_mut())?;
                Err(SupervisorError::Backend(error))
            }
        }
    }
}

fn cleanup(child: &mut dyn SupervisedChild) -> Result<(), SupervisorError> {
    let terminated = child.terminate();
    let reaped = child.reap();
    terminated.and(reaped).map_err(SupervisorError::Cleanup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct State {
        terminated: bool,
        reaped: bool,
        launches: usize,
    }

    struct Child {
        state: Arc<Mutex<State>>,
        output: Option<ProcessOutput>,
    }

    impl SupervisedChild for Child {
        fn wait_timeout(&mut self, _: Duration) -> Result<Option<ProcessOutput>, String> {
            Ok(self.output.take())
        }

        fn terminate(&mut self) -> Result<(), String> {
            self.state.lock().unwrap().terminated = true;
            Ok(())
        }

        fn reap(&mut self) -> Result<(), String> {
            self.state.lock().unwrap().reaped = true;
            Ok(())
        }
    }

    struct Backend {
        state: Arc<Mutex<State>>,
        enforced: bool,
        output: Option<ProcessOutput>,
    }

    impl SandboxBackend for Backend {
        fn launch(
            &self,
            _: &SandboxPolicy,
            _: &PluginCommand,
        ) -> Result<Box<dyn SupervisedChild>, String> {
            self.state.lock().unwrap().launches += 1;
            Ok(Box::new(Child {
                state: self.state.clone(),
                output: self.output.clone(),
            }))
        }

        fn isolation_enforced(&self) -> bool {
            self.enforced
        }
    }

    fn setup(
        enforced: bool,
        output: Option<ProcessOutput>,
    ) -> (PluginSupervisor<Backend>, Arc<Mutex<State>>) {
        let state = Arc::new(Mutex::new(State::default()));
        let backend = Backend {
            state: state.clone(),
            enforced,
            output,
        };
        (PluginSupervisor::new(backend).unwrap(), state)
    }

    fn policy() -> SandboxPolicy {
        SandboxPolicy::deny_by_default(Duration::from_secs(2), 32 * 1024 * 1024, 2000)
    }

    fn command() -> PluginCommand {
        #[cfg(windows)]
        let executable = r"C:\\neuro-weave\\plugin-host.exe";
        #[cfg(not(windows))]
        let executable = "/opt/neuro-weave/plugin-host";
        PluginCommand {
            executable: executable.into(),
            args: vec![],
            stdin: vec![],
        }
    }

    #[test]
    fn rejects_backend_without_enforced_isolation() {
        let state = Arc::new(Mutex::new(State::default()));
        let b = Backend {
            state: state.clone(),
            enforced: false,
            output: None,
        };
        assert!(matches!(
            PluginSupervisor::new(b),
            Err(SupervisorError::BackendUnavailable)
        ));
        assert_eq!(state.lock().unwrap().launches, 0);
    }

    #[test]
    fn validates_deny_by_default_policy() {
        assert!(policy().validate().is_ok());
        assert!(policy().is_strictly_deny_by_default());
    }

    #[test]
    fn rejects_excessive_wall_time() {
        let mut p = policy();
        p.wall_time = MAX_WALL_TIME + Duration::from_secs(1);
        assert!(matches!(
            p.validate(),
            Err(SupervisorError::InvalidPolicy(_))
        ));
    }

    #[test]
    fn rejects_relative_executable() {
        let mut c = command();
        c.executable = "./plugin".into();
        assert!(matches!(
            c.validate(),
            Err(SupervisorError::InvalidCommand(_))
        ));
    }

    #[test]
    fn returns_successful_child_output() {
        let expected = ProcessOutput {
            exit_code: 0,
            stdout: b"ok".to_vec(),
            stderr: vec![],
        };
        let (s, state) = setup(true, Some(expected.clone()));
        assert_eq!(s.run(&policy(), &command()).unwrap(), expected);
        let state = state.lock().unwrap();
        assert!(state.reaped);
        assert!(!state.terminated);
    }

    #[test]
    fn timeout_terminates_and_reaps_child() {
        let (s, state) = setup(true, None);
        assert_eq!(s.run(&policy(), &command()), Err(SupervisorError::TimedOut));
        let state = state.lock().unwrap();
        assert!(state.terminated && state.reaped);
    }

    #[test]
    fn oversized_output_is_rejected_and_child_is_reaped() {
        let output = ProcessOutput {
            exit_code: 0,
            stdout: vec![0; MAX_STDIO_BYTES + 1],
            stderr: vec![],
        };
        let (s, state) = setup(true, Some(output));
        assert_eq!(
            s.run(&policy(), &command()),
            Err(SupervisorError::OutputLimitExceeded)
        );
        let state = state.lock().unwrap();
        assert!(state.reaped);
        assert!(!state.terminated);
    }
}
