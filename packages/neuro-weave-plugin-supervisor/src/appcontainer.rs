//! Per-invocation AppContainer profile identity (WIN-02 foundation).
//!
//! This module creates a fresh AppContainer profile with zero declared
//! capabilities. It does not create ACLs or launch a process; callers must not
//! treat this identity alone as an enforced sandbox.

use std::io;
use std::marker::PhantomData;
use std::mem::size_of;
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use windows_sys::Win32::Security::Isolation::{
    CreateAppContainerProfile, DeleteAppContainerProfile,
};
use windows_sys::Win32::Security::{FreeSid, PSID, SECURITY_CAPABILITIES};
use windows_sys::Win32::System::Threading::{
    DeleteProcThreadAttributeList, InitializeProcThreadAttributeList, UpdateProcThreadAttribute,
    PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
};

static PROFILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Owns the profile SID and profile registration. Drop releases the SID and
/// requests profile deletion; deletion errors cannot be reported from Drop.
pub struct AppContainerIdentity {
    profile_name: String,
    profile_name_wide: Vec<u16>,
    sid: PSID,
}

impl AppContainerIdentity {
    /// Create a unique profile with no network or other capabilities.
    pub fn create() -> io::Result<Self> {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| io::Error::new(io::ErrorKind::Other, "system clock precedes epoch"))?
            .as_nanos();
        let sequence = PROFILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let profile_name = format!(
            "neuro-weave-plugin-{}-{nanos}-{sequence}",
            std::process::id()
        );
        let profile_name_wide: Vec<u16> = profile_name.encode_utf16().chain(Some(0)).collect();
        let display_name: Vec<u16> = "NeuroWeave Plugin".encode_utf16().chain(Some(0)).collect();
        let description: Vec<u16> = "Ephemeral least-privilege plugin identity"
            .encode_utf16()
            .chain(Some(0))
            .collect();

        let mut sid: PSID = null_mut();
        // SAFETY: all strings are NUL-terminated UTF-16 buffers that remain
        // alive for the call. A null capability pointer and zero count grant
        // no AppContainer capabilities.
        let result = unsafe {
            CreateAppContainerProfile(
                profile_name_wide.as_ptr(),
                display_name.as_ptr(),
                description.as_ptr(),
                null_mut(),
                0,
                &mut sid,
            )
        };
        if result < 0 || sid.is_null() {
            if !sid.is_null() {
                // SAFETY: a non-null SID returned by CreateAppContainerProfile
                // is allocated by the Windows security API and owned here.
                unsafe { FreeSid(sid) };
            }
            return Err(io::Error::new(
                io::ErrorKind::Other,
                format!(
                    "CreateAppContainerProfile failed (HRESULT 0x{:08X})",
                    result as u32
                ),
            ));
        }

        Ok(Self {
            profile_name,
            profile_name_wide,
            sid,
        })
    }

    /// The unique profile moniker, useful for diagnostics and cleanup audits.
    pub fn profile_name(&self) -> &str {
        &self.profile_name
    }

    /// Borrow the native SID for constructing SECURITY_CAPABILITIES.
    pub(crate) fn sid(&self) -> PSID {
        self.sid
    }

    /// This implementation always requests an empty capability set.
    pub const fn capability_count(&self) -> u32 {
        0
    }
}

/// Owns the STARTUPINFOEX attribute-list storage for an AppContainer launch.
///
/// The list binds the profile SID to PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES
/// with an explicitly empty capability array. This prepares process creation;
/// it does not launch a process or establish filesystem ACLs.
pub(crate) struct AppContainerLaunchAttributes<'a> {
    storage: Vec<usize>,
    initialized: bool,
    _capabilities: Box<SECURITY_CAPABILITIES>,
    _identity: PhantomData<&'a AppContainerIdentity>,
}

impl<'a> AppContainerLaunchAttributes<'a> {
    pub(crate) fn new(identity: &'a AppContainerIdentity) -> io::Result<Self> {
        let mut required_size = 0usize;
        // SAFETY: the documented sizing call uses a null list and returns the
        // required storage size through required_size.
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut required_size);
        }
        if required_size == 0 {
            return Err(io::Error::last_os_error());
        }

        let word_count = required_size
            .checked_add(size_of::<usize>() - 1)
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidInput, "attribute list size overflow")
            })?
            / size_of::<usize>();
        let mut storage = vec![0usize; word_count];
        let list = storage.as_mut_ptr() as *mut _;

        // SAFETY: storage is suitably aligned and large enough as reported by
        // InitializeProcThreadAttributeList's sizing call.
        let initialized =
            unsafe { InitializeProcThreadAttributeList(list, 1, 0, &mut required_size) };
        if initialized == 0 {
            return Err(io::Error::last_os_error());
        }

        let capabilities = Box::new(SECURITY_CAPABILITIES {
            AppContainerSid: identity.sid(),
            Capabilities: null_mut(),
            CapabilityCount: 0,
            Reserved: 0,
        });
        // SAFETY: both the attribute list and boxed SECURITY_CAPABILITIES
        // remain alive for the lifetime of this owner; identity is borrowed
        // for the same lifetime, keeping its SID valid.
        let updated = unsafe {
            UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize,
                &*capabilities as *const SECURITY_CAPABILITIES as *const _,
                size_of::<SECURITY_CAPABILITIES>(),
                null_mut(),
                null_mut(),
            )
        };
        if updated == 0 {
            // SAFETY: initialization succeeded and list points to its storage.
            unsafe { DeleteProcThreadAttributeList(list) };
            return Err(io::Error::last_os_error());
        }

        Ok(Self {
            storage,
            initialized: true,
            _capabilities: capabilities,
            _identity: PhantomData,
        })
    }

    pub(crate) fn as_ptr(&mut self) -> *mut std::ffi::c_void {
        self.storage.as_mut_ptr() as *mut _
    }
}

impl Drop for AppContainerLaunchAttributes<'_> {
    fn drop(&mut self) {
        if self.initialized {
            // SAFETY: the attribute list was initialized in this object's
            // storage and is deleted exactly once before that storage drops.
            unsafe { DeleteProcThreadAttributeList(self.storage.as_mut_ptr() as *mut _) };
            self.initialized = false;
        }
    }
}

impl Drop for AppContainerIdentity {
    fn drop(&mut self) {
        // SAFETY: profile_name_wide is NUL-terminated and remains alive for
        // the duration of the API call. Deletion is best-effort in Drop.
        unsafe {
            DeleteAppContainerProfile(self.profile_name_wide.as_ptr());
            if !self.sid.is_null() {
                FreeSid(self.sid);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_startup_attribute_list_with_zero_capabilities() {
        let identity = AppContainerIdentity::create().unwrap();
        let mut attributes = AppContainerLaunchAttributes::new(&identity).unwrap();
        assert!(!attributes.as_ptr().is_null());
        assert_eq!(identity.capability_count(), 0);
    }

    #[test]
    fn creates_unique_appcontainer_profiles_without_capabilities() {
        let first = AppContainerIdentity::create().unwrap();
        let second = AppContainerIdentity::create().unwrap();

        assert_ne!(first.profile_name(), second.profile_name());
        assert_eq!(first.capability_count(), 0);
        assert_eq!(second.capability_count(), 0);
        assert!(!first.sid().is_null());
        assert!(!second.sid().is_null());
    }
}
