use serde::{Deserialize, Serialize};
use std::process::Command;

#[cfg(target_os = "macos")]
const NOTIFICATION_SETTINGS_URL: &str =
    "x-apple.systempreferences:com.apple.Notifications-Settings.extension";

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPayload {
    pub id: String,
    pub title: String,
    pub body: String,
    #[serde(default = "default_sound")]
    pub sound: bool,
    #[serde(default)]
    pub auto_request_permission: bool,
    pub session_id: Option<u64>,
    pub target_page: Option<String>,
    pub trace_run_id: Option<String>,
}

fn default_sound() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationClickPayload {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_page: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trace_run_id: Option<String>,
}

pub fn sanitize_text(raw: &str, max_chars: usize) -> String {
    let mut cleaned = String::with_capacity(raw.len().min(max_chars.saturating_mul(4)));
    let mut prev_space = true;
    for ch in raw.chars() {
        if ch.is_control() || ch.is_whitespace() {
            if !prev_space {
                cleaned.push(' ');
                prev_space = true;
            }
        } else {
            cleaned.push(ch);
            prev_space = false;
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    if max_chars <= 1 {
        return trimmed.chars().take(max_chars).collect();
    }
    let mut out: String = trimmed.chars().take(max_chars - 1).collect();
    out.push('…');
    out
}

pub fn sanitize_identifier(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(128));
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | ':' | '.') {
            out.push(ch);
            if out.len() >= 128 {
                break;
            }
        }
    }
    if out.is_empty() {
        "omatelier-notification".to_string()
    } else {
        out
    }
}

pub fn normalize_target_page(raw: Option<&str>) -> Option<String> {
    match raw.map(str::trim) {
        Some("automations") => Some("automations".to_string()),
        _ => None,
    }
}

pub fn map_authorization_status(status: isize) -> &'static str {
    match status {
        0 => "notDetermined",
        1 => "denied",
        2 => "authorized",
        3 => "provisional",
        4 => "authorized",
        _ => "unsupported",
    }
}

pub fn can_deliver_with_status(status: &str) -> bool {
    matches!(status, "authorized" | "provisional")
}

pub fn decide_send_action(
    status: &str,
    auto_request: bool,
    already_auto_requested: bool,
) -> &'static str {
    if can_deliver_with_status(status) {
        "send"
    } else if status == "notDetermined" && auto_request && !already_auto_requested {
        "request_then_send"
    } else if status == "notDetermined" {
        "notDetermined"
    } else if status == "denied" {
        "denied"
    } else if status == "timeout" {
        "timeout"
    } else {
        "unsupported"
    }
}

pub fn build_click_payload(
    id: String,
    session_id: Option<&str>,
    target_page: Option<&str>,
    trace_run_id: Option<&str>,
) -> NotificationClickPayload {
    NotificationClickPayload {
        id: sanitize_identifier(&id),
        session_id: session_id.and_then(|value| value.trim().parse::<u64>().ok()),
        target_page: normalize_target_page(target_page),
        trace_run_id: trace_run_id
            .map(|value| sanitize_text(value, 128))
            .filter(|value| !value.is_empty()),
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, define_class, msg_send, ClassType};
    use objc2_foundation::{NSBundle, NSError, NSObject, NSObjectProtocol, NSString};
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, OnceLock};
    use std::time::Duration;
    use tauri::AppHandle;

    #[link(name = "UserNotifications", kind = "framework")]
    extern "C" {}

    type ClickHandler = Box<dyn Fn(NotificationClickPayload) + Send + Sync + 'static>;
    type LogHandler = Box<dyn Fn(&str) + Send + Sync + 'static>;

    static CLICK_HANDLER: OnceLock<ClickHandler> = OnceLock::new();
    static LOG_HANDLER: OnceLock<LogHandler> = OnceLock::new();
    static AUTO_REQUESTED: AtomicBool = AtomicBool::new(false);
    // UNUserNotificationCenter keeps only a weak reference to its delegate.
    static DELEGATE_HOLDER: OnceLock<usize> = OnceLock::new();

    fn log_msg(message: &str) {
        if let Some(logger) = LOG_HANDLER.get() {
            logger(message);
        }
    }

    const UN_AUTH_OPTION_BADGE: usize = 1 << 0;
    const UN_AUTH_OPTION_SOUND: usize = 1 << 1;
    const UN_AUTH_OPTION_ALERT: usize = 1 << 2;

    const UN_PRESENT_SOUND: usize = 1 << 1;
    const UN_PRESENT_LIST: usize = 1 << 3;
    const UN_PRESENT_BANNER: usize = 1 << 4;

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "OmatelierNotificationDelegate"]
        struct NotificationDelegate;

        unsafe impl NSObjectProtocol for NotificationDelegate {}

        impl NotificationDelegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            unsafe fn will_present(
                &self,
                _center: *mut AnyObject,
                notification: *mut AnyObject,
                completion_handler: *mut AnyObject,
            ) {
                let mut options = UN_PRESENT_BANNER | UN_PRESENT_LIST;
                if !notification.is_null() {
                    let request: *mut AnyObject = msg_send![notification, request];
                    if !request.is_null() {
                        let content: *mut AnyObject = msg_send![request, content];
                        if !content.is_null() {
                            let sound: *mut AnyObject = msg_send![content, sound];
                            if !sound.is_null() {
                                options |= UN_PRESENT_SOUND;
                            }
                        }
                    }
                }
                if !completion_handler.is_null() {
                    let block = &*(completion_handler as *const block2::DynBlock<dyn Fn(usize)>);
                    block.call((options,));
                }
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            unsafe fn did_receive_response(
                &self,
                _center: *mut AnyObject,
                response: *mut AnyObject,
                completion_handler: *mut AnyObject,
            ) {
                if !response.is_null() {
                    let notification: *mut AnyObject = msg_send![response, notification];
                    if !notification.is_null() {
                        let request: *mut AnyObject = msg_send![notification, request];
                        if !request.is_null() {
                            let identifier = ns_string_to_rust(msg_send![request, identifier])
                                .unwrap_or_else(|| "omatelier-notification".to_string());
                            let content: *mut AnyObject = msg_send![request, content];
                            let user_info: *mut AnyObject = if content.is_null() {
                                std::ptr::null_mut()
                            } else {
                                msg_send![content, userInfo]
                            };
                            let session_id = dict_string(user_info, "sessionId");
                            let target_page = dict_string(user_info, "targetPage");
                            let trace_run_id = dict_string(user_info, "traceRunId");
                            let payload = build_click_payload(
                                identifier,
                                session_id.as_deref(),
                                target_page.as_deref(),
                                trace_run_id.as_deref(),
                            );
                            if let Some(handler) = CLICK_HANDLER.get() {
                                handler(payload);
                            }
                        }
                    }
                }
                if !completion_handler.is_null() {
                    let block = &*(completion_handler as *const block2::DynBlock<dyn Fn()>);
                    block.call(());
                }
            }
        }
    );

    unsafe fn ns_string_to_rust(obj: *mut AnyObject) -> Option<String> {
        if obj.is_null() {
            return None;
        }
        let ns_str = &*(obj as *const NSString);
        Some(ns_str.to_string())
    }

    unsafe fn dict_string(dict: *mut AnyObject, key: &str) -> Option<String> {
        if dict.is_null() {
            return None;
        }
        let key_ns = NSString::from_str(key);
        let value: *mut AnyObject = msg_send![dict, objectForKey: &*key_ns];
        if value.is_null() {
            return None;
        }
        let cls = class!(NSString);
        let is_string: bool = msg_send![value, isKindOfClass: cls];
        if is_string {
            ns_string_to_rust(value)
        } else {
            let desc: *mut AnyObject = msg_send![value, description];
            ns_string_to_rust(desc)
        }
    }

    pub fn has_bundle_identifier() -> bool {
        let bundle = NSBundle::mainBundle();
        bundle
            .bundleIdentifier()
            .map(|id| !id.to_string().trim().is_empty())
            .unwrap_or(false)
    }

    pub fn install_delegate<F, L>(app: AppHandle, on_click: F, on_log: L)
    where
        F: Fn(&AppHandle, &NotificationClickPayload) + Send + Sync + 'static,
        L: Fn(&str) + Send + Sync + 'static,
    {
        let _ = LOG_HANDLER.set(Box::new(on_log));
        if !has_bundle_identifier() {
            log_msg("delegate skipped: missing CFBundleIdentifier");
            return;
        }
        let _ = CLICK_HANDLER.set(Box::new(move |payload| {
            log_msg(&format!(
                "notification clicked: id={} session_id={:?} target_page={:?}",
                payload.id, payload.session_id, payload.target_page
            ));
            on_click(&app, &payload);
        }));
        DELEGATE_HOLDER.get_or_init(|| unsafe {
            let delegate: Retained<NotificationDelegate> =
                msg_send![NotificationDelegate::class(), new];
            let ptr = Retained::into_raw(delegate) as *mut AnyObject;
            let center: *mut AnyObject =
                msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
            if !center.is_null() {
                let _: () = msg_send![center, setDelegate: ptr];
                log_msg("UNUserNotificationCenter delegate installed");
            } else {
                log_msg("UNUserNotificationCenter returned null");
            }
            ptr as *mut c_void as usize
        });
    }

    pub fn permission_status() -> String {
        if !has_bundle_identifier() {
            return "unsupported".to_string();
        }
        let (tx, rx) = mpsc::sync_channel::<String>(1);
        let block = RcBlock::new(move |settings: *mut AnyObject| {
            let status = if settings.is_null() {
                "unsupported"
            } else {
                let raw: isize = unsafe { msg_send![settings, authorizationStatus] };
                map_authorization_status(raw)
            };
            let _ = tx.send(status.to_string());
        });
        unsafe {
            let center: *mut AnyObject =
                msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
            if center.is_null() {
                return "unsupported".to_string();
            }
            let _: () = msg_send![center, getNotificationSettingsWithCompletionHandler: &*block];
        }
        match rx.recv_timeout(Duration::from_secs(2)) {
            Ok(status) => status,
            Err(_) => {
                log_msg("permission_status timed out after 2s");
                "timeout".to_string()
            }
        }
    }

    pub fn request_permission() -> Result<String, String> {
        if !has_bundle_identifier() {
            log_msg("request_permission skipped: missing CFBundleIdentifier");
            return Ok("unsupported".to_string());
        }
        let current = permission_status();
        if current == "authorized" || current == "denied" || current == "provisional" {
            log_msg(&format!(
                "request_permission short-circuit: status={current}"
            ));
            return Ok(current);
        }
        log_msg(
            "request_permission invoking UNUserNotificationCenter.requestAuthorizationWithOptions",
        );
        let (tx, rx) = mpsc::sync_channel::<Result<bool, String>>(1);
        let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            if !error.is_null() {
                let message = unsafe { (*error).localizedDescription().to_string() };
                let _ = tx.send(Err(message));
            } else {
                let _ = tx.send(Ok(granted.as_bool()));
            }
        });
        let options = UN_AUTH_OPTION_BADGE | UN_AUTH_OPTION_SOUND | UN_AUTH_OPTION_ALERT;
        unsafe {
            let center: *mut AnyObject =
                msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
            if center.is_null() {
                return Ok("unsupported".to_string());
            }
            let _: () = msg_send![
                center,
                requestAuthorizationWithOptions: options,
                completionHandler: &*block
            ];
        }
        match rx.recv_timeout(Duration::from_secs(60)) {
            Ok(Ok(true)) => {
                log_msg("request_permission result: authorized");
                Ok("authorized".to_string())
            }
            Ok(Ok(false)) => {
                log_msg("request_permission result: denied");
                Ok("denied".to_string())
            }
            Ok(Err(err)) => {
                log_msg(&format!("request_permission error: {err}"));
                Err(err)
            }
            Err(_) => {
                let after = permission_status();
                log_msg(&format!("request_permission timed out; status={after}"));
                Ok(after)
            }
        }
    }

    pub fn send_notification(payload: NotificationPayload) -> Result<String, String> {
        if !has_bundle_identifier() {
            return Ok("unsupported".to_string());
        }
        let mut status = permission_status();
        let action = decide_send_action(
            &status,
            payload.auto_request_permission,
            AUTO_REQUESTED.load(Ordering::SeqCst),
        );
        if action == "request_then_send" {
            AUTO_REQUESTED.store(true, Ordering::SeqCst);
            log_msg(&format!(
                "send_notification auto-requesting permission (id={})",
                sanitize_identifier(&payload.id)
            ));
            status = request_permission()?;
        }
        if !can_deliver_with_status(&status) {
            log_msg(&format!(
                "send_notification skipped delivery: id={} status={status}",
                sanitize_identifier(&payload.id)
            ));
            return Ok(status);
        }
        let id = sanitize_identifier(&payload.id);
        let title = sanitize_text(&payload.title, 80);
        let body = sanitize_text(&payload.body, 220);
        if title.is_empty() && body.is_empty() {
            return Ok("skipped".to_string());
        }

        let (tx, rx) = mpsc::sync_channel::<Result<(), String>>(1);
        let block = RcBlock::new(move |error: *mut NSError| {
            if !error.is_null() {
                let message = unsafe { (*error).localizedDescription().to_string() };
                let _ = tx.send(Err(message));
            } else {
                let _ = tx.send(Ok(()));
            }
        });

        unsafe {
            let content: *mut AnyObject = msg_send![class!(UNMutableNotificationContent), new];
            if content.is_null() {
                return Err("Could not create notification content.".to_string());
            }
            let title_ns = NSString::from_str(if title.is_empty() {
                "Omatelier"
            } else {
                &title
            });
            let body_ns = NSString::from_str(&body);
            let _: () = msg_send![content, setTitle: &*title_ns];
            let _: () = msg_send![content, setBody: &*body_ns];
            if payload.sound {
                let sound: *mut AnyObject = msg_send![class!(UNNotificationSound), defaultSound];
                if !sound.is_null() {
                    let _: () = msg_send![content, setSound: sound];
                }
            }
            let user_info: *mut AnyObject = msg_send![class!(NSMutableDictionary), new];
            if !user_info.is_null() {
                let id_key = NSString::from_str("id");
                let id_val = NSString::from_str(&id);
                let _: () = msg_send![user_info, setObject: &*id_val, forKey: &*id_key];
                if let Some(session_id) = payload.session_id {
                    let key = NSString::from_str("sessionId");
                    let val = NSString::from_str(&session_id.to_string());
                    let _: () = msg_send![user_info, setObject: &*val, forKey: &*key];
                }
                if let Some(page) = normalize_target_page(payload.target_page.as_deref()) {
                    let key = NSString::from_str("targetPage");
                    let val = NSString::from_str(&page);
                    let _: () = msg_send![user_info, setObject: &*val, forKey: &*key];
                }
                if let Some(trace_run_id) = payload
                    .trace_run_id
                    .as_deref()
                    .map(|value| sanitize_text(value, 128))
                    .filter(|value| !value.is_empty())
                {
                    let key = NSString::from_str("traceRunId");
                    let val = NSString::from_str(&trace_run_id);
                    let _: () = msg_send![user_info, setObject: &*val, forKey: &*key];
                }
                let _: () = msg_send![content, setUserInfo: user_info];
            }
            let id_ns = NSString::from_str(&id);
            let nil_trigger: *mut AnyObject = std::ptr::null_mut();
            let request: *mut AnyObject = msg_send![
                class!(UNNotificationRequest),
                requestWithIdentifier: &*id_ns,
                content: content,
                trigger: nil_trigger
            ];
            if request.is_null() {
                return Err("Could not create notification request.".to_string());
            }
            let center: *mut AnyObject =
                msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
            if center.is_null() {
                return Ok("unsupported".to_string());
            }
            let _: () = msg_send![
                center,
                addNotificationRequest: request,
                withCompletionHandler: &*block
            ];
        }
        match rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(())) => {
                log_msg(&format!(
                    "send_notification delivered to center: id={id} status={status} sound={}",
                    payload.sound
                ));
                Ok("sent".to_string())
            }
            Ok(Err(err)) => {
                log_msg(&format!("send_notification failed: id={id} error={err}"));
                Err(err)
            }
            Err(_) => {
                log_msg(&format!("send_notification timed out: id={id}"));
                Ok("timeout".to_string())
            }
        }
    }

    pub fn open_settings() -> Result<(), String> {
        log_msg("opening macOS Notifications system settings");
        Command::new("/usr/bin/open")
            .arg(NOTIFICATION_SETTINGS_URL)
            .spawn()
            .map(|_| ())
            .map_err(|error| {
                let message = error.to_string();
                log_msg(&format!("open_settings failed: {message}"));
                message
            })
    }
}

#[cfg(target_os = "macos")]
pub use macos::{
    install_delegate, open_settings, permission_status, request_permission, send_notification,
};

#[cfg(not(target_os = "macos"))]
pub fn install_delegate<F, L>(_app: tauri::AppHandle, _on_click: F, _on_log: L)
where
    F: Fn(&tauri::AppHandle, &NotificationClickPayload) + Send + Sync + 'static,
    L: Fn(&str) + Send + Sync + 'static,
{
}

#[cfg(not(target_os = "macos"))]
pub fn permission_status() -> String {
    "unsupported".to_string()
}

#[cfg(not(target_os = "macos"))]
pub fn request_permission() -> Result<String, String> {
    Ok("unsupported".to_string())
}

#[cfg(not(target_os = "macos"))]
pub fn send_notification(_payload: NotificationPayload) -> Result<String, String> {
    Ok("unsupported".to_string())
}

#[cfg(not(target_os = "macos"))]
pub fn open_settings() -> Result<(), String> {
    let _ = Command::new("true");
    Err("System notification settings are only supported on macOS.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_control_chars_whitespace_and_truncates() {
        assert_eq!(
            sanitize_text("  hello\n\t world\u{0000}!  ", 32),
            "hello world !"
        );
        assert_eq!(sanitize_text("abcdefgh", 5), "abcd…");
        assert_eq!(sanitize_text("   ", 10), "");
    }

    #[test]
    fn sanitizes_notification_identifiers() {
        assert_eq!(
            sanitize_identifier("session:42/run$99! ok"),
            "session:42run99ok"
        );
        assert_eq!(sanitize_identifier("!!!"), "omatelier-notification");
        let long = "a".repeat(200);
        assert_eq!(sanitize_identifier(&long).len(), 128);
    }

    #[test]
    fn maps_authorization_statuses() {
        assert_eq!(map_authorization_status(0), "notDetermined");
        assert_eq!(map_authorization_status(1), "denied");
        assert_eq!(map_authorization_status(2), "authorized");
        assert_eq!(map_authorization_status(3), "provisional");
        assert_eq!(map_authorization_status(4), "authorized");
        assert_eq!(map_authorization_status(99), "unsupported");
    }

    #[test]
    fn builds_safe_click_payload() {
        let payload = build_click_payload(
            "session:7:run:1".to_string(),
            Some("42"),
            Some("automations"),
            Some("run-abc"),
        );
        assert_eq!(payload.id, "session:7:run:1");
        assert_eq!(payload.session_id, Some(42));
        assert_eq!(payload.target_page.as_deref(), Some("automations"));
        assert_eq!(payload.trace_run_id.as_deref(), Some("run-abc"));

        let rejected_page = build_click_payload(
            "x".to_string(),
            Some("not-a-number"),
            Some("https://evil.example"),
            Some("   "),
        );
        assert_eq!(rejected_page.session_id, None);
        assert_eq!(rejected_page.target_page, None);
        assert_eq!(rejected_page.trace_run_id, None);
    }

    #[test]
    fn reports_unsupported_when_unbundled() {
        // Test binaries have no CFBundleIdentifier, so UNUserNotificationCenter must not panic.
        assert_eq!(permission_status(), "unsupported");
    }

    #[test]
    fn decides_honest_send_actions_without_false_sent() {
        assert_eq!(decide_send_action("authorized", false, false), "send");
        assert_eq!(decide_send_action("provisional", false, true), "send");
        assert_eq!(
            decide_send_action("notDetermined", true, false),
            "request_then_send"
        );
        assert_eq!(
            decide_send_action("notDetermined", true, true),
            "notDetermined"
        );
        assert_eq!(
            decide_send_action("notDetermined", false, false),
            "notDetermined"
        );
        assert_eq!(decide_send_action("denied", true, false), "denied");
        assert_eq!(decide_send_action("timeout", true, false), "timeout");
        assert_eq!(
            decide_send_action("unsupported", true, false),
            "unsupported"
        );
    }
}
