use serde::{Deserialize, Serialize};
use std::sync::Mutex;

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const ASSERTION_TYPE: &str = "PreventUserIdleSystemSleep";
pub const ASSERTION_REASON: &str = "Omatelier: Keep system awake while running";

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeepAwakeStatus {
    pub supported: bool,
    pub enabled: bool,
    pub active: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeepAwakePreference {
    #[serde(default)]
    pub enabled: bool,
}

pub trait PowerAssertionBackend: Send + Sync {
    fn is_supported(&self) -> bool;
    fn acquire(&self, reason: &str) -> Result<u32, String>;
    fn release(&self, assertion_id: u32) -> Result<(), String>;
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{PowerAssertionBackend, ASSERTION_TYPE};
    use std::ffi::c_void;
    use std::ptr;

    const CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const IOPM_ASSERTION_LEVEL_ON: u32 = 255;

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type IOPMAssertionID = u32;
    type IOReturn = i32;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithBytes(
            alloc: CFTypeRef,
            bytes: *const u8,
            num_bytes: isize,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOPMAssertionCreateWithName(
            assertion_type: CFStringRef,
            assertion_level: u32,
            assertion_name: CFStringRef,
            assertion_id: *mut IOPMAssertionID,
        ) -> IOReturn;
        fn IOPMAssertionRelease(assertion_id: IOPMAssertionID) -> IOReturn;
    }

    struct CfString(CFStringRef);

    impl CfString {
        fn from_str(value: &str) -> Result<Self, String> {
            let bytes = value.as_bytes();
            let raw = unsafe {
                CFStringCreateWithBytes(
                    ptr::null(),
                    bytes.as_ptr(),
                    bytes.len() as isize,
                    CF_STRING_ENCODING_UTF8,
                    0,
                )
            };
            if raw.is_null() {
                Err("CFStringCreateWithBytes returned null.".to_string())
            } else {
                Ok(Self(raw))
            }
        }

        fn as_ptr(&self) -> CFStringRef {
            self.0
        }
    }

    impl Drop for CfString {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CFRelease(self.0);
                }
            }
        }
    }

    pub struct PlatformBackend;

    impl PowerAssertionBackend for PlatformBackend {
        fn is_supported(&self) -> bool {
            true
        }

        fn acquire(&self, reason: &str) -> Result<u32, String> {
            let assertion_type = CfString::from_str(ASSERTION_TYPE)?;
            let assertion_name = CfString::from_str(reason)?;
            let mut id: IOPMAssertionID = 0;
            let ret = unsafe {
                IOPMAssertionCreateWithName(
                    assertion_type.as_ptr(),
                    IOPM_ASSERTION_LEVEL_ON,
                    assertion_name.as_ptr(),
                    &mut id,
                )
            };
            if ret == 0 {
                Ok(id)
            } else {
                Err(format!(
                    "IOPMAssertionCreateWithName failed with IOReturn 0x{ret:08x}"
                ))
            }
        }

        fn release(&self, assertion_id: u32) -> Result<(), String> {
            let ret = unsafe { IOPMAssertionRelease(assertion_id) };
            if ret == 0 {
                Ok(())
            } else {
                Err(format!(
                    "IOPMAssertionRelease failed with IOReturn 0x{ret:08x}"
                ))
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod fallback {
    use super::PowerAssertionBackend;

    pub struct PlatformBackend;

    impl PowerAssertionBackend for PlatformBackend {
        fn is_supported(&self) -> bool {
            false
        }

        fn acquire(&self, _reason: &str) -> Result<u32, String> {
            Ok(0)
        }

        fn release(&self, _assertion_id: u32) -> Result<(), String> {
            Ok(())
        }
    }
}

#[derive(Default)]
struct PowerInner {
    enabled: bool,
    assertion_id: Option<u32>,
}

pub struct PowerManager {
    inner: Mutex<PowerInner>,
    backend: Box<dyn PowerAssertionBackend>,
}

impl PowerManager {
    pub fn new() -> Self {
        #[cfg(target_os = "macos")]
        let backend = Box::new(macos::PlatformBackend);
        #[cfg(not(target_os = "macos"))]
        let backend = Box::new(fallback::PlatformBackend);
        Self::with_backend(backend)
    }

    pub fn with_backend(backend: Box<dyn PowerAssertionBackend>) -> Self {
        Self {
            inner: Mutex::new(PowerInner::default()),
            backend,
        }
    }

    pub fn status(&self) -> KeepAwakeStatus {
        let supported = self.backend.is_supported();
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        KeepAwakeStatus {
            supported,
            enabled: inner.enabled,
            active: supported && inner.assertion_id.is_some(),
        }
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<KeepAwakeStatus, String> {
        let supported = self.backend.is_supported();
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if enabled {
            if !supported {
                inner.enabled = true;
                return Ok(KeepAwakeStatus {
                    supported: false,
                    enabled: true,
                    active: false,
                });
            }
            if inner.assertion_id.is_some() {
                inner.enabled = true;
                return Ok(KeepAwakeStatus {
                    supported: true,
                    enabled: true,
                    active: true,
                });
            }
            match self.backend.acquire(ASSERTION_REASON) {
                Ok(id) => {
                    inner.enabled = true;
                    inner.assertion_id = Some(id);
                    Ok(KeepAwakeStatus {
                        supported: true,
                        enabled: true,
                        active: true,
                    })
                }
                Err(error) => {
                    inner.enabled = false;
                    inner.assertion_id = None;
                    Err(error)
                }
            }
        } else {
            inner.enabled = false;
            if let Some(id) = inner.assertion_id.take() {
                self.backend.release(id)?;
            }
            Ok(KeepAwakeStatus {
                supported,
                enabled: false,
                active: false,
            })
        }
    }

    pub fn release_on_shutdown(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.enabled = false;
        if let Some(id) = inner.assertion_id.take() {
            let _ = self.backend.release(id);
        }
    }
}

impl Default for PowerManager {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for PowerManager {
    fn drop(&mut self) {
        self.release_on_shutdown();
    }
}

pub fn parse_keep_awake_preference(body: &str) -> Option<KeepAwakePreference> {
    serde_json::from_str::<KeepAwakePreference>(body).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    struct MockBackend {
        supported: bool,
        fail_acquire: AtomicBool,
        next_id: AtomicUsize,
        acquires: AtomicUsize,
        releases: AtomicUsize,
        held: Mutex<Vec<u32>>,
    }

    impl MockBackend {
        fn new(supported: bool) -> Arc<Self> {
            Arc::new(Self {
                supported,
                fail_acquire: AtomicBool::new(false),
                next_id: AtomicUsize::new(1),
                acquires: AtomicUsize::new(0),
                releases: AtomicUsize::new(0),
                held: Mutex::new(Vec::new()),
            })
        }
    }

    struct SharedMock(Arc<MockBackend>);

    impl PowerAssertionBackend for SharedMock {
        fn is_supported(&self) -> bool {
            self.0.supported
        }

        fn acquire(&self, _reason: &str) -> Result<u32, String> {
            self.0.acquires.fetch_add(1, Ordering::SeqCst);
            if self.0.fail_acquire.load(Ordering::SeqCst) {
                return Err("mock acquire failure".to_string());
            }
            let id = self.0.next_id.fetch_add(1, Ordering::SeqCst) as u32;
            self.0.held.lock().unwrap().push(id);
            Ok(id)
        }

        fn release(&self, assertion_id: u32) -> Result<(), String> {
            self.0.releases.fetch_add(1, Ordering::SeqCst);
            self.0.held.lock().unwrap().retain(|id| *id != assertion_id);
            Ok(())
        }
    }

    #[test]
    fn defaults_off_and_toggles_idempotently() {
        let mock = MockBackend::new(true);
        let manager = PowerManager::with_backend(Box::new(SharedMock(Arc::clone(&mock))));

        assert_eq!(
            manager.status(),
            KeepAwakeStatus {
                supported: true,
                enabled: false,
                active: false,
            }
        );

        let on1 = manager.set_enabled(true).expect("enable 1");
        let on2 = manager.set_enabled(true).expect("enable 2");
        assert_eq!(on1, on2);
        assert!(on1.active);
        assert_eq!(mock.acquires.load(Ordering::SeqCst), 1);
        assert_eq!(mock.held.lock().unwrap().len(), 1);

        let off1 = manager.set_enabled(false).expect("disable 1");
        let off2 = manager.set_enabled(false).expect("disable 2");
        assert_eq!(off1, off2);
        assert!(!off1.active);
        assert_eq!(mock.releases.load(Ordering::SeqCst), 1);
        assert!(mock.held.lock().unwrap().is_empty());

        manager.set_enabled(true).expect("re-enable");
        assert_eq!(mock.acquires.load(Ordering::SeqCst), 2);
        assert_eq!(mock.held.lock().unwrap().len(), 1);
    }

    #[test]
    fn rolls_back_state_on_acquire_error() {
        let mock = MockBackend::new(true);
        mock.fail_acquire.store(true, Ordering::SeqCst);
        let manager = PowerManager::with_backend(Box::new(SharedMock(Arc::clone(&mock))));

        let err = manager.set_enabled(true).expect_err("should fail");
        assert!(err.contains("mock acquire failure"));
        assert_eq!(
            manager.status(),
            KeepAwakeStatus {
                supported: true,
                enabled: false,
                active: false,
            }
        );
        assert!(mock.held.lock().unwrap().is_empty());
    }

    #[test]
    fn releases_on_shutdown_and_drop() {
        let mock = MockBackend::new(true);
        {
            let manager = PowerManager::with_backend(Box::new(SharedMock(Arc::clone(&mock))));
            manager.set_enabled(true).expect("enable");
            manager.release_on_shutdown();
            manager.release_on_shutdown();
            assert_eq!(mock.releases.load(Ordering::SeqCst), 1);
            assert!(!manager.status().active);
            assert!(!manager.status().enabled);

            manager.set_enabled(true).expect("re-enable before drop");
            assert_eq!(mock.held.lock().unwrap().len(), 1);
        }
        assert_eq!(mock.releases.load(Ordering::SeqCst), 2);
        assert!(mock.held.lock().unwrap().is_empty());
    }

    #[test]
    fn unsupported_backend_is_safe_noop() {
        let mock = MockBackend::new(false);
        let manager = PowerManager::with_backend(Box::new(SharedMock(Arc::clone(&mock))));

        let status = manager.set_enabled(true).expect("noop enable");
        assert_eq!(
            status,
            KeepAwakeStatus {
                supported: false,
                enabled: true,
                active: false,
            }
        );
        assert_eq!(mock.acquires.load(Ordering::SeqCst), 0);

        let off = manager.set_enabled(false).expect("noop disable");
        assert!(!off.enabled);
        assert!(!off.active);
        assert_eq!(mock.releases.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn parses_keep_awake_preference_payload() {
        assert_eq!(
            parse_keep_awake_preference("{\"enabled\":true}"),
            Some(KeepAwakePreference { enabled: true })
        );
        assert_eq!(
            parse_keep_awake_preference("{\"enabled\":false}"),
            Some(KeepAwakePreference { enabled: false })
        );
        assert_eq!(
            parse_keep_awake_preference("{}"),
            Some(KeepAwakePreference { enabled: false })
        );
        assert_eq!(parse_keep_awake_preference("not json"), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_iokit_assertion_visible_in_pmset_and_released() {
        let pid_marker = format!("pid {}", std::process::id());
        let pmset = || {
            let output = std::process::Command::new("/usr/bin/pmset")
                .args(["-g", "assertions"])
                .output()
                .expect("run pmset -g assertions");
            assert!(output.status.success(), "pmset exited with non-zero status");
            String::from_utf8_lossy(&output.stdout).into_owned()
        };
        let has_our_assertion = |text: &str| {
            text.lines().any(|line| {
                line.contains(&pid_marker)
                    && line.contains(ASSERTION_TYPE)
                    && line.contains(ASSERTION_REASON)
            })
        };

        let manager = PowerManager::new();
        let on = manager.set_enabled(true).expect("acquire IOKit assertion");
        assert!(on.supported && on.enabled && on.active);

        let assertions_on = pmset();
        assert!(
            has_our_assertion(&assertions_on),
            "expected pmset output to contain {pid_marker} / {ASSERTION_TYPE} / {ASSERTION_REASON}\n{assertions_on}"
        );

        let off = manager.set_enabled(false).expect("release IOKit assertion");
        assert!(off.supported && !off.enabled && !off.active);

        let assertions_off = pmset();
        assert!(
            !has_our_assertion(&assertions_off),
            "expected pmset output to stop containing {pid_marker} assertion after release\n{assertions_off}"
        );
    }
}
