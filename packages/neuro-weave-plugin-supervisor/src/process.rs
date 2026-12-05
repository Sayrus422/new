//! Experimental Windows AppContainer process launcher (WIN-02).
//!
//! The child is created suspended, assigned to its preconfigured Job Object,
//! and resumed only after assignment succeeds. Filesystem ACL provisioning,
//! bounded stdio pipes, wall-clock supervision and production admission are
//! intentionally not implemented by this slice.

use std::ffi::OsStr;
use std::io;
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::ptr::null;

use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::Threading::{
    CreateProcessW, GetExitCodeProcess, ResumeThread, TerminateProcess, WaitForSingleObject,
    CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT, INFINITE,
    PROCESS_INFORMATION, STARTUPINFOEXW, STARTUPINFOW,
};

use crate::appcontainer::{AppContainerIdentity, AppContainerLaunchAttributes};
use crate::windows::WindowsJobObject;
use crate::PluginCommand;

struct OwnedHandle(HANDLE);

impl OwnedHandle {
    fn raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: this wrapper uniquely owns the process or thread handle.
            unsafe { CloseHandle(self.0) };
        }
    }
}

/// A child process whose AppContainer identity and Job Object remain alive
/// until this owner is dropped. This is not yet a production sandbox backend.
pub struct WindowsSandboxProcess {
    // Drop the Job Object first: KILL_ON_JOB_CLOSE is the final cleanup backstop.
    _job: WindowsJobObject,
    _identity: AppContainerIdentity,
    process: OwnedHandle,
}

impl Drop for WindowsSandboxProcess {
    fn drop(&mut self) {
        // Ensure the process has exited before AppContainerIdentity is dropped
        // and attempts to remove its per-invocation profile.
        // SAFETY: process is a valid owned handle; a failed terminate normally
        // means it has already exited, and the wait then returns immediately.
        unsafe {
            TerminateProcess(self.process.raw(), 1);
            WaitForSingleObject(self.process.raw(), INFINITE);
        }
    }
}

impl WindowsSandboxProcess {
    /// Launch a command in the supplied AppContainer and Job Object.
    ///
    /// The current directory must be a host-created, absolute per-invocation
    /// directory. Until the ACL slice lands, this launcher is experimental and
    /// must not be used for untrusted production plugins.
    pub fn launch(
        identity: AppContainerIdentity,
        job: WindowsJobObject,
        command: &PluginCommand,
        current_directory: &Path,
    ) -> io::Result<Self> {
        command
            .validate()
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error.to_string()))?;
        if !command.stdin.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "stdin transport is not available in this launcher slice",
            ));
        }
        if !current_directory.is_absolute()
            || current_directory
                .as_os_str()
                .encode_wide()
                .any(|unit| unit == 0)
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "working directory must be an absolute NUL-free path",
            ));
        }

        let executable_wide: Vec<u16> = OsStr::new(&command.executable)
            .encode_wide()
            .chain(Some(0))
            .collect();
        let mut command_line = build_command_line(&command.executable, &command.args)?;
        let current_directory_wide: Vec<u16> = current_directory
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let system_root = std::env::var_os("SystemRoot").ok_or_else(|| {
            io::Error::new(io::ErrorKind::NotFound, "SystemRoot is not available")
        })?;
        let environment = build_environment_block(&system_root)?;

        let mut attributes = AppContainerLaunchAttributes::new(&identity)?;
        // STARTUPINFO.cb must describe STARTUPINFOEX when the extended flag is set.
        let mut startup_info: STARTUPINFOW = unsafe { zeroed() };
        startup_info.cb = size_of::<STARTUPINFOEXW>() as u32;
        let startup_info_ex = STARTUPINFOEXW {
            StartupInfo: startup_info,
            lpAttributeList: attributes.as_ptr() as _,
        };
        let mut process_info: PROCESS_INFORMATION = unsafe { zeroed() };

        // SAFETY: all UTF-16 buffers are NUL-terminated and remain alive for
        // the call. The command line is mutable as required by CreateProcessW.
        // Handles are not inherited; the child starts suspended; its AppContainer
        // identity is supplied through STARTUPINFOEX security capabilities.
        let created = unsafe {
            CreateProcessW(
                executable_wide.as_ptr(),
                command_line.as_mut_ptr(),
                null(),
                null(),
                0,
                CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT,
                environment.as_ptr() as _,
                current_directory_wide.as_ptr(),
                &startup_info_ex as *const STARTUPINFOEXW as *const STARTUPINFOW,
                &mut process_info,
            )
        };
        // Release the attribute list before moving the borrowed identity into
        // the process owner; Windows has consumed the attributes at creation.
        drop(attributes);
        if created == 0 {
            return Err(io::Error::last_os_error());
        }

        if process_info.hProcess.is_null() || process_info.hThread.is_null() {
            if !process_info.hProcess.is_null() {
                // SAFETY: this is the newly created suspended child handle.
                unsafe {
                    TerminateProcess(process_info.hProcess, 1);
                    WaitForSingleObject(process_info.hProcess, INFINITE);
                    CloseHandle(process_info.hProcess);
                }
            }
            if !process_info.hThread.is_null() {
                // SAFETY: this is the primary thread handle returned by CreateProcessW.
                unsafe { CloseHandle(process_info.hThread) };
            }
            return Err(io::Error::new(
                io::ErrorKind::Other,
                "CreateProcessW succeeded without returning both process handles",
            ));
        }
        let process = OwnedHandle(process_info.hProcess);
        let thread = OwnedHandle(process_info.hThread);

        if let Err(error) = job.assign_process(process.raw()) {
            // Never resume a child that could not be placed in its Job Object.
            // SAFETY: process is the newly created suspended child.
            unsafe {
                TerminateProcess(process.raw(), 1);
                WaitForSingleObject(process.raw(), INFINITE);
            }
            return Err(error);
        }

        // SAFETY: the primary thread belongs to the suspended process above.
        let previous_suspend_count = unsafe { ResumeThread(thread.raw()) };
        if previous_suspend_count != 1 {
            // SAFETY: process is owned and assigned to this Job Object.
            unsafe {
                TerminateProcess(process.raw(), 1);
                WaitForSingleObject(process.raw(), INFINITE);
            }
            return Err(if previous_suspend_count == u32::MAX {
                io::Error::last_os_error()
            } else {
                io::Error::new(
                    io::ErrorKind::Other,
                    "primary thread did not have the expected single suspend count",
                )
            });
        }

        drop(thread);
        Ok(Self {
            _job: job,
            _identity: identity,
            process,
        })
    }

    /// Wait for process termination and return its Win32 exit code.
    pub fn wait(&self) -> io::Result<u32> {
        // SAFETY: process is a valid owned process handle.
        let wait_result = unsafe { WaitForSingleObject(self.process.raw(), INFINITE) };
        if wait_result != 0 {
            return Err(io::Error::last_os_error());
        }
        let mut exit_code = 0u32;
        // SAFETY: exit_code is writable and process is a valid process handle.
        if unsafe { GetExitCodeProcess(self.process.raw(), &mut exit_code) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(exit_code)
    }

    /// Forcefully terminate the child process. The Job Object remains owned
    /// until this value is dropped and is the process-tree cleanup backstop.
    pub fn terminate(&self) -> io::Result<()> {
        // SAFETY: process is a valid owned process handle.
        if unsafe { TerminateProcess(self.process.raw(), 1) } == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: wait on the same owned process handle after termination.
        let wait_result = unsafe { WaitForSingleObject(self.process.raw(), INFINITE) };
        if wait_result != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

fn quote_windows_argument(argument: &str, output: &mut String) {
    output.push('"');
    let mut backslashes = 0usize;
    for character in argument.chars() {
        match character {
            '\\' => backslashes += 1,
            '"' => {
                output.extend(std::iter::repeat('\\').take(backslashes * 2 + 1));
                output.push('"');
                backslashes = 0;
            }
            _ => {
                output.extend(std::iter::repeat('\\').take(backslashes));
                output.push(character);
                backslashes = 0;
            }
        }
    }
    output.extend(std::iter::repeat('\\').take(backslashes * 2));
    output.push('"');
}

fn build_command_line(executable: &str, arguments: &[String]) -> io::Result<Vec<u16>> {
    let mut command_line = String::new();
    quote_windows_argument(executable, &mut command_line);
    for argument in arguments {
        if argument.contains('\0') {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "command argument contains NUL",
            ));
        }
        command_line.push(' ');
        quote_windows_argument(argument, &mut command_line);
    }
    let encoded: Vec<u16> = command_line.encode_utf16().collect();
    if encoded.len() + 1 > 32_767 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Windows command line exceeds 32767 UTF-16 code units",
        ));
    }
    let mut terminated = encoded;
    terminated.push(0);
    Ok(terminated)
}

fn build_environment_block(system_root: &OsStr) -> io::Result<Vec<u16>> {
    if !Path::new(system_root).is_absolute() || system_root.encode_wide().any(|unit| unit == 0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "SystemRoot must be an absolute NUL-free path",
        ));
    }
    let mut block: Vec<u16> = "SystemRoot=".encode_utf16().collect();
    block.extend(system_root.encode_wide());
    block.push(0);
    block.push(0);
    Ok(block)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_empty_and_space_containing_arguments() {
        let mut output = String::new();
        quote_windows_argument("", &mut output);
        assert_eq!(output, r#""""#);
        output.clear();
        quote_windows_argument("two words", &mut output);
        assert_eq!(output, r#""two words""#);
    }

    #[test]
    fn doubles_backslashes_before_quotes_and_at_argument_end() {
        let mut output = String::new();
        quote_windows_argument(r#"a\"b"#, &mut output);
        assert_eq!(output, r#""a\\\"b""#);
        output.clear();
        quote_windows_argument(r"C:\plugin\", &mut output);
        assert_eq!(output, r#""C:\plugin\\""#);
    }

    #[test]
    fn command_line_is_utf16_terminated_and_bounded() {
        let line = build_command_line(
            r"C:\Program Files\NeuroWeave\runner.exe",
            &["--mode".into(), "safe test".into()],
        )
        .unwrap();
        assert_eq!(line.last(), Some(&0));
        assert!(line.len() < 32_767);
    }

    #[test]
    fn rejects_command_line_over_windows_limit() {
        let argument = "x".repeat(32_767);
        assert_eq!(
            build_command_line("runner.exe", &[argument])
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidInput
        );
    }

    #[test]
    fn builds_a_minimal_double_nul_terminated_environment() {
        let block = build_environment_block(OsStr::new(r"C:\Windows")).unwrap();
        assert_eq!(block.last(), Some(&0));
        assert_eq!(block[block.len() - 2], 0);
        assert!(String::from_utf16_lossy(&block).starts_with("SystemRoot=C:\\Windows"));
    }

    #[test]
    fn rejects_relative_system_root() {
        assert_eq!(
            build_environment_block(OsStr::new("Windows"))
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidInput
        );
    }
}
