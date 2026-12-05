//! Windows-native resource primitives for the plugin supervisor.
//!
//! WIN-01 only: this module owns kernel handles and creates a configured Job
//! Object. It does not launch a process, create an AppContainer, or claim that
//! plugin isolation is enforced.
use std::io;
use std::mem::{size_of, zeroed};
use std::ptr::null;

use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_BASIC_LIMIT_INFORMATION,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_ACTIVE_PROCESS,
    JOB_OBJECT_LIMIT_JOB_MEMORY, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOB_OBJECT_LIMIT_PROCESS_MEMORY, JOB_OBJECT_LIMIT_PROCESS_TIME,
};

use crate::SandboxPolicy;

struct OwnedHandle(HANDLE);

impl OwnedHandle {
    fn new(handle: HANDLE) -> io::Result<Self> {
        if handle.is_null() {
            Err(io::Error::last_os_error())
        } else {
            Ok(Self(handle))
        }
    }

    fn raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: this wrapper uniquely owns the kernel handle.
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct JobLimits {
    flags: u32,
    active_process_limit: u32,
    process_memory_bytes: usize,
    job_memory_bytes: usize,
    process_user_time_100ns: i64,
}

impl JobLimits {
    fn from_policy(policy: &SandboxPolicy) -> io::Result<Self> {
        policy
            .validate()
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "invalid sandbox policy"))?;

        let process_memory_bytes = usize::try_from(policy.memory_bytes).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "memory limit does not fit usize",
            )
        })?;
        let job_memory_bytes = process_memory_bytes;
        let process_user_time_100ns = i64::try_from(policy.cpu_millis * 10_000).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "CPU budget does not fit Windows time units",
            )
        })?;

        Ok(Self {
            flags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
                | JOB_OBJECT_LIMIT_PROCESS_MEMORY
                | JOB_OBJECT_LIMIT_JOB_MEMORY
                | JOB_OBJECT_LIMIT_PROCESS_TIME,
            active_process_limit: 1,
            process_memory_bytes,
            job_memory_bytes,
            process_user_time_100ns,
        })
    }
}

/// RAII-owned Job Object configured with kill-on-close, one-process and memory
/// limits. Closing or dropping this value closes the Job Object handle.
pub struct WindowsJobObject {
    handle: OwnedHandle,
}

impl WindowsJobObject {
    /// Create and configure a Job Object before any guest process is started.
    pub fn create(policy: &SandboxPolicy) -> io::Result<Self> {
        let limits = JobLimits::from_policy(policy)?;

        // SAFETY: null security attributes and name request a private,
        // unnamed Job Object with default handle security.
        let raw = unsafe { CreateJobObjectW(null(), null()) };
        let handle = OwnedHandle::new(raw)?;

        // SAFETY: the structure is zero-initialized, then all fields relevant
        // to the selected limit flags are populated before the Win32 call.
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
        let basic: &mut JOBOBJECT_BASIC_LIMIT_INFORMATION = &mut info.BasicLimitInformation;
        basic.LimitFlags = limits.flags;
        basic.ActiveProcessLimit = limits.active_process_limit;
        basic.PerProcessUserTimeLimit = limits.process_user_time_100ns;
        info.ProcessMemoryLimit = limits.process_memory_bytes;
        info.JobMemoryLimit = limits.job_memory_bytes;

        // SAFETY: info is valid for the duration of the call and its size
        // exactly matches JOBOBJECT_EXTENDED_LIMIT_INFORMATION.
        let result = unsafe {
            SetInformationJobObject(
                handle.raw(),
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if result == 0 {
            return Err(io::Error::last_os_error());
        }

        Ok(Self { handle })
    }

    pub(crate) fn assign_process(&self, process: HANDLE) -> io::Result<()> {
        // SAFETY: the process handle is owned by the suspended child wrapper
        // and this Job Object is configured before the process is resumed.
        let assigned = unsafe { AssignProcessToJobObject(self.handle.raw(), process) };
        if assigned == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// Returns true while the owned kernel handle is valid.
    pub fn is_valid(&self) -> bool {
        !self.handle.raw().is_null()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn policy() -> SandboxPolicy {
        SandboxPolicy::deny_by_default(Duration::from_secs(5), 64 * 1024 * 1024, 5_000)
    }

    #[test]
    fn translates_policy_to_kill_on_close_single_process_and_memory_limits() {
        let limits = JobLimits::from_policy(&policy()).unwrap();
        assert_eq!(
            limits.flags,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
                | JOB_OBJECT_LIMIT_PROCESS_MEMORY
                | JOB_OBJECT_LIMIT_JOB_MEMORY
                | JOB_OBJECT_LIMIT_PROCESS_TIME
        );
        assert_eq!(limits.active_process_limit, 1);
        assert_eq!(limits.process_memory_bytes, 64 * 1024 * 1024);
        assert_eq!(limits.job_memory_bytes, 64 * 1024 * 1024);
        assert_eq!(limits.process_user_time_100ns, 50_000_000);
    }

    #[test]
    fn rejects_invalid_policy_before_creating_native_resources() {
        let mut invalid = policy();
        invalid.memory_bytes = 0;
        assert_eq!(
            JobLimits::from_policy(&invalid).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
    }

    #[test]
    fn creates_and_raii_owns_a_configured_job_object() {
        let job = WindowsJobObject::create(&policy()).unwrap();
        assert!(job.is_valid());
        drop(job);
    }
}
