#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod notifications;
mod power;
mod updater;

use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{
    AppHandle, Manager, RunEvent, Runtime, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

const MAIN_WINDOW: &str = "main";
const PREFERRED_PORT: u16 = 4317;

const DESKTOP_SHELL_SCRIPT: &str = include_str!("../../ui/desktop-shell.js");
const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);
const ACTIVITY_TIMEOUT: Duration = Duration::from_millis(1500);
const FULLSCREEN_EXIT_TIMEOUT: Duration = Duration::from_secs(2);

static SIGNAL_RECEIVED: AtomicBool = AtomicBool::new(false);
static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

extern "C" fn handle_signal(_signal: libc::c_int) {
    SIGNAL_RECEIVED.store(true, Ordering::SeqCst);
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StartupStatus {
    phase: String,
    url: Option<String>,
    error: Option<String>,
    log_path: String,
    data_dir: String,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DesktopActivity {
    #[serde(default)]
    busy: bool,
    #[serde(default)]
    running_sessions: usize,
    #[serde(default)]
    queued_inputs: usize,
    #[serde(default)]
    pending_approvals: usize,
    #[serde(default)]
    pending_questions: usize,
    #[serde(default)]
    running_automations: usize,
    #[serde(default)]
    running_delegations: usize,
    #[serde(default)]
    running_evals: usize,
    #[serde(default)]
    total: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CloseAction {
    Hide,
    Quit,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ConfirmAction {
    Quit,
    Update,
}

struct AppState {
    child: Mutex<Option<Child>>,
    status: Mutex<StartupStatus>,
    log_file: Mutex<File>,
    log_path: PathBuf,
    data_dir: PathBuf,
    host_token: String,
    power: Arc<power::PowerManager>,
    shutting_down: AtomicBool,
    allow_exit: AtomicBool,
    confirming_exit: AtomicBool,
    user_hid_window: AtomicBool,
    hide_token: AtomicU64,
}

fn generate_host_token() -> String {
    let mut bytes = [0u8; 32];
    if let Ok(mut random) = File::open("/dev/urandom") {
        if random.read_exact(&mut bytes).is_ok() {
            return bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        }
    }
    // Fallback if /dev/urandom is unavailable (should never occur on macOS/Unix).
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    format!("{nanos:032x}{pid:032x}")
}

fn format_bootstrap_url(base_url: &str, token: &str) -> String {
    format!("{}/?token={token}", base_url.trim_end_matches('/'))
}

impl AppState {
    fn new() -> Self {
        let data_dir = resolve_data_dir();
        let (log_path, file) = open_log_file();
        let host_token = generate_host_token();
        let state = Self {
            child: Mutex::new(None),
            status: Mutex::new(StartupStatus {
                phase: "starting".to_string(),
                url: None,
                error: None,
                log_path: log_path.to_string_lossy().into_owned(),
                data_dir: data_dir.to_string_lossy().into_owned(),
            }),
            log_file: Mutex::new(file),
            log_path,
            data_dir,
            host_token,
            power: Arc::new(power::PowerManager::new()),
            shutting_down: AtomicBool::new(false),
            allow_exit: AtomicBool::new(false),
            confirming_exit: AtomicBool::new(false),
            user_hid_window: AtomicBool::new(false),
            hide_token: AtomicU64::new(0),
        };
        state.log("=== Omatelier desktop starting ===");
        state
    }

    fn bootstrap_url(&self, base_url: &str) -> String {
        format_bootstrap_url(base_url, &self.host_token)
    }

    fn log(&self, line: &str) {
        if let Ok(mut file) = self.log_file.lock() {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|value| value.as_secs())
                .unwrap_or(0);
            let _ = writeln!(file, "[{stamp}] {line}");
            let _ = file.flush();
        }
    }

    fn current_url(&self) -> Option<String> {
        self.status
            .lock()
            .ok()
            .and_then(|status| status.url.clone())
    }

    fn current_phase(&self) -> String {
        self.status
            .lock()
            .map(|status| status.phase.clone())
            .unwrap_or_else(|_| "error".to_string())
    }

    fn set_ready(&self, url: &str) {
        if let Ok(mut status) = self.status.lock() {
            status.phase = "ready".to_string();
            status.url = Some(url.to_string());
            status.error = None;
        }
    }

    fn set_error(&self, error: String) {
        if let Ok(mut status) = self.status.lock() {
            status.phase = "error".to_string();
            status.url = None;
            status.error = Some(error);
        }
    }
}

fn resolve_home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

fn resolve_data_dir() -> PathBuf {
    let home = resolve_home();
    if let Some(value) = std::env::var_os("PI_DATA_DIR") {
        let path = PathBuf::from(value);
        if !path.as_os_str().is_empty() {
            return if path.is_absolute() {
                path
            } else {
                home.join(path)
            };
        }
    }
    home.join("Library")
        .join("Application Support")
        .join("ohmyagent")
}

fn open_log_file() -> (PathBuf, File) {
    let preferred = resolve_home()
        .join("Library")
        .join("Logs")
        .join("Omatelier")
        .join("desktop.log");
    if let Some(parent) = preferred.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&preferred)
    {
        return (preferred, file);
    }
    let fallback = std::env::temp_dir().join("omatelier-desktop.log");
    match OpenOptions::new().create(true).append(true).open(&fallback) {
        Ok(file) => (fallback, file),
        Err(error) => {
            eprintln!("Omatelier: could not open desktop log: {error}");
            let sink = OpenOptions::new()
                .create(true)
                .append(true)
                .open("/dev/null")
                .expect("could not open /dev/null for desktop log fallback");
            (fallback, sink)
        }
    }
}

fn sidecar_path() -> PathBuf {
    let triple = env!("OMATELIER_TARGET_TRIPLE");
    let named = format!("oma-{triple}");
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(&named));
            candidates.push(dir.join("oma"));
        }
    }
    candidates.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(&named),
    );
    for candidate in &candidates {
        if candidate.is_file() {
            return candidate.clone();
        }
    }
    candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| PathBuf::from(named))
}

fn choose_port() -> io::Result<u16> {
    match TcpListener::bind(("127.0.0.1", PREFERRED_PORT)) {
        Ok(listener) => {
            let port = listener.local_addr()?.port();
            drop(listener);
            Ok(port)
        }
        Err(_) => {
            let listener = TcpListener::bind(("127.0.0.1", 0))?;
            let port = listener.local_addr()?.port();
            drop(listener);
            Ok(port)
        }
    }
}

fn probe_http(url: &str, token: Option<&str>) -> bool {
    http_get_local(url, "/api/health", token, Duration::from_millis(800)).is_some()
}

fn describe_exit(status: ExitStatus) -> String {
    if let Some(code) = status.code() {
        return format!("exit code {code}");
    }
    if let Some(signal) = status.signal() {
        return format!("signal {signal}");
    }
    "unknown status".to_string()
}

fn child_exit_if_done(state: &AppState) -> Option<String> {
    let mut guard = state.child.lock().ok()?;
    let child = guard.as_mut()?;
    match child.try_wait() {
        Ok(Some(status)) => {
            *guard = None;
            Some(describe_exit(status))
        }
        _ => None,
    }
}

fn log_tail(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let start = bytes.len().saturating_sub(4000);
    let slice = &bytes[start..];
    let text = String::from_utf8_lossy(slice).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn parse_http_json_body(raw: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(raw).ok()?;
    let (head, body) = text.split_once("\r\n\r\n")?;
    let mut lines = head.lines();
    let status = lines.next()?;
    if !status.starts_with("HTTP/1.1 200") && !status.starts_with("HTTP/1.0 200") {
        return None;
    }
    let chunked = lines.any(|line| {
        let lower = line.to_ascii_lowercase();
        lower.starts_with("transfer-encoding:") && lower.contains("chunked")
    });
    if !chunked {
        return Some(body.to_string());
    }
    let mut decoded = Vec::new();
    let mut rest = body.as_bytes();
    loop {
        let pos = rest.windows(2).position(|w| w == b"\r\n")?;
        let size_line = std::str::from_utf8(&rest[..pos]).ok()?.trim();
        let size_hex = size_line.split(';').next()?.trim();
        let size = usize::from_str_radix(size_hex, 16).ok()?;
        rest = &rest[pos + 2..];
        if size == 0 {
            break;
        }
        if rest.len() < size + 2 {
            return None;
        }
        decoded.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
    String::from_utf8(decoded).ok()
}

fn parse_desktop_activity(body: &str) -> Option<DesktopActivity> {
    serde_json::from_str::<DesktopActivity>(body).ok()
}

fn http_get_local(url: &str, path: &str, token: Option<&str>, timeout: Duration) -> Option<String> {
    let port = url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|rest| rest.trim_end_matches('/').parse::<u16>().ok())?;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, timeout).ok()?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let auth_header = token
        .filter(|value| !value.is_empty())
        .map(|value| format!("Authorization: Bearer {value}\r\n"))
        .unwrap_or_default();
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{auth_header}Connection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(count) => {
                buffer.extend_from_slice(&chunk[..count]);
                if buffer.len() > 256 * 1024 {
                    return None;
                }
            }
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                return None;
            }
            Err(_) => return None,
        }
    }
    parse_http_json_body(&buffer)
}

fn fetch_desktop_activity(state: &AppState) -> Option<DesktopActivity> {
    if state.current_phase() != "ready" {
        return None;
    }
    let url = state.current_url()?;
    match http_get_local(
        &url,
        "/api/desktop/activity",
        Some(&state.host_token),
        ACTIVITY_TIMEOUT,
    ) {
        Some(body) => {
            let parsed = parse_desktop_activity(&body);
            if parsed.is_none() {
                state.log("[desktop] failed to parse /api/desktop/activity response");
            }
            parsed
        }
        None => {
            state.log("[desktop] could not query /api/desktop/activity");
            None
        }
    }
}

fn decide_close_action(phase: &str, allow_exit: bool, shutting_down: bool) -> CloseAction {
    if allow_exit || shutting_down || phase == "error" {
        CloseAction::Quit
    } else {
        CloseAction::Hide
    }
}

fn format_activity_count(count: usize, singular: &str, plural: &str) -> String {
    if count == 1 {
        format!("1 {singular}")
    } else {
        format!("{count} {plural}")
    }
}

fn format_confirm_prompt(
    activity: &DesktopActivity,
    action: ConfirmAction,
) -> (String, String, String) {
    let mut parts = Vec::new();
    if activity.running_sessions > 0 {
        parts.push(format_activity_count(
            activity.running_sessions,
            "running chat",
            "running chats",
        ));
    }
    if activity.running_delegations > 0 {
        parts.push(format_activity_count(
            activity.running_delegations,
            "active subagent",
            "active subagents",
        ));
    }
    if activity.queued_inputs > 0 {
        parts.push(format_activity_count(
            activity.queued_inputs,
            "queued message",
            "queued messages",
        ));
    }
    if activity.pending_approvals > 0 {
        parts.push(format_activity_count(
            activity.pending_approvals,
            "pending approval",
            "pending approvals",
        ));
    }
    if activity.pending_questions > 0 {
        parts.push(format_activity_count(
            activity.pending_questions,
            "pending question",
            "pending questions",
        ));
    }
    if activity.running_automations > 0 {
        parts.push(format_activity_count(
            activity.running_automations,
            "running automation",
            "running automations",
        ));
    }
    if activity.running_evals > 0 {
        parts.push(format_activity_count(
            activity.running_evals,
            "running evaluation",
            "running evaluations",
        ));
    }
    let summary = if parts.is_empty() {
        format_activity_count(activity.total.max(1), "active task", "active tasks")
    } else {
        parts.join(", ")
    };
    match action {
        ConfirmAction::Quit => (
            "Quit Omatelier?".to_string(),
            format!(
                "You have {summary} in progress. Quitting will interrupt them and stop the local Host. You can close the window instead to keep tasks running in the background."
            ),
            "Quit".to_string(),
        ),
        ConfirmAction::Update => (
            "Install Update and Restart?".to_string(),
            format!(
                "You have {summary} in progress. Restarting to install the update will interrupt them and stop the local Host."
            ),
            "Restart & Update".to_string(),
        ),
    }
}

#[cfg(target_os = "macos")]
fn activate_app() {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    unsafe {
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        if !ns_app.is_null() {
            let _: () = msg_send![ns_app, activateIgnoringOtherApps: true];
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn activate_app() {}

#[cfg(target_os = "macos")]
fn show_native_confirm(title: &str, message: &str, confirm_label: &str) -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send, sel};
    use objc2_foundation::NSString;

    activate_app();
    unsafe {
        let alert: *mut AnyObject = msg_send![class!(NSAlert), alloc];
        let alert: *mut AnyObject = msg_send![alert, init];
        if alert.is_null() {
            return true;
        }
        // NSAlertStyleWarning = 0
        let _: () = msg_send![alert, setAlertStyle: 0isize];
        let title_ns = NSString::from_str(title);
        let message_ns = NSString::from_str(message);
        let cancel_ns = NSString::from_str("Cancel");
        let confirm_ns = NSString::from_str(confirm_label);
        let _: () = msg_send![alert, setMessageText: &*title_ns];
        let _: () = msg_send![alert, setInformativeText: &*message_ns];
        // First button is the default (Return) rightmost button on macOS.
        let _: *mut AnyObject = msg_send![alert, addButtonWithTitle: &*cancel_ns];
        let confirm_button: *mut AnyObject = msg_send![alert, addButtonWithTitle: &*confirm_ns];
        if !confirm_button.is_null() {
            let selector = sel!(setHasDestructiveAction:);
            let responds: bool = msg_send![confirm_button, respondsToSelector: selector];
            if responds {
                let _: () = msg_send![confirm_button, setHasDestructiveAction: true];
            }
        }
        // NSAlertFirstButtonReturn = 1000 (Cancel), NSAlertSecondButtonReturn = 1001 (Quit/Restart)
        let response: isize = msg_send![alert, runModal];
        response == 1001
    }
}

#[cfg(not(target_os = "macos"))]
fn show_native_confirm(_title: &str, _message: &str, _confirm_label: &str) -> bool {
    true
}

fn confirm_active_work(app: &AppHandle, activity: &DesktopActivity, action: ConfirmAction) -> bool {
    let state = app.state::<Arc<AppState>>().inner().clone();
    if state.confirming_exit.swap(true, Ordering::SeqCst) {
        return false;
    }
    let (title, message, confirm_label) = format_confirm_prompt(activity, action);
    #[cfg(target_os = "macos")]
    let confirmed = if objc2::MainThreadMarker::new().is_some() {
        show_native_confirm(&title, &message, &confirm_label)
    } else {
        let (tx, rx) = mpsc::sync_channel(1);
        let title_owned = title.clone();
        let message_owned = message.clone();
        let label_owned = confirm_label.clone();
        if app
            .run_on_main_thread(move || {
                let _ = tx.send(show_native_confirm(
                    &title_owned,
                    &message_owned,
                    &label_owned,
                ));
            })
            .is_ok()
        {
            rx.recv().unwrap_or(false)
        } else {
            false
        }
    };
    #[cfg(not(target_os = "macos"))]
    let confirmed = show_native_confirm(&title, &message, &confirm_label);
    state.confirming_exit.store(false, Ordering::SeqCst);
    confirmed
}

fn show_main_window(app: &AppHandle) {
    let state = app.state::<Arc<AppState>>().inner().clone();
    state.hide_token.fetch_add(1, Ordering::SeqCst);
    state.user_hid_window.store(false, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        let _ = window.set_focus();
    }
    activate_app();
}

fn hide_main_window(app: &AppHandle) {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let token = state.hide_token.fetch_add(1, Ordering::SeqCst) + 1;
    state.user_hid_window.store(true, Ordering::SeqCst);
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    if window.is_fullscreen().unwrap_or(false) {
        state.log("[desktop] exiting fullscreen before hiding main window");
        let _ = window.set_fullscreen(false);
        let app_handle = app.clone();
        let watch_state = Arc::clone(&state);
        thread::spawn(move || {
            let deadline = Instant::now() + FULLSCREEN_EXIT_TIMEOUT;
            loop {
                if watch_state.hide_token.load(Ordering::SeqCst) != token
                    || watch_state.shutting_down.load(Ordering::SeqCst)
                {
                    return;
                }
                let (tx, rx) = mpsc::sync_channel(1);
                let query_app = app_handle.clone();
                if app_handle
                    .run_on_main_thread(move || {
                        let fs = query_app
                            .get_webview_window(MAIN_WINDOW)
                            .and_then(|win| win.is_fullscreen().ok())
                            .unwrap_or(false);
                        let _ = tx.send(fs);
                    })
                    .is_err()
                {
                    return;
                }
                let still_fullscreen = rx.recv().unwrap_or(false);
                if !still_fullscreen || Instant::now() >= deadline {
                    let hide_app = app_handle.clone();
                    let hide_state = Arc::clone(&watch_state);
                    let _ = app_handle.run_on_main_thread(move || {
                        if hide_state.hide_token.load(Ordering::SeqCst) != token
                            || hide_state.shutting_down.load(Ordering::SeqCst)
                        {
                            return;
                        }
                        if let Some(win) = hide_app.get_webview_window(MAIN_WINDOW) {
                            let _ = win.hide();
                            hide_state.log("[desktop] main window hidden");
                        }
                    });
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
        });
        return;
    }
    let _ = window.hide();
    state.log("[desktop] main window hidden");
}

fn handle_close_request(app: &AppHandle) {
    let state = app.state::<Arc<AppState>>().inner().clone();
    match decide_close_action(
        &state.current_phase(),
        state.allow_exit.load(Ordering::SeqCst),
        state.shutting_down.load(Ordering::SeqCst),
    ) {
        CloseAction::Hide => {
            hide_main_window(app);
        }
        CloseAction::Quit => {
            state.allow_exit.store(true, Ordering::SeqCst);
            shutdown_sidecar(&state);
            app.exit(0);
        }
    }
}

fn approve_quit(app: &AppHandle, source: &str) -> bool {
    let state = app.state::<Arc<AppState>>().inner().clone();
    if state.allow_exit.load(Ordering::SeqCst) {
        return true;
    }
    if state.confirming_exit.load(Ordering::SeqCst) {
        return false;
    }
    if let Some(activity) = fetch_desktop_activity(&state) {
        if activity.busy {
            state.log(&format!(
                "[desktop] quit requested ({source}) with active work: total={}",
                activity.total
            ));
            if !confirm_active_work(app, &activity, ConfirmAction::Quit) {
                state.log(&format!("[desktop] quit cancelled by user ({source})"));
                return false;
            }
        }
    }
    state.log(&format!("[desktop] quit confirmed ({source})"));
    state.allow_exit.store(true, Ordering::SeqCst);
    shutdown_sidecar(&state);
    true
}

fn request_quit(app: &AppHandle, source: &str) {
    if approve_quit(app, source) {
        app.exit(0);
    }
}

fn fail_startup(app: &AppHandle, state: &AppState, reason: String) {
    if state.shutting_down.load(Ordering::SeqCst) {
        return;
    }
    let mut message = reason;
    if let Some(tail) = log_tail(&state.log_path) {
        message.push_str("\n\nRecent log:\n");
        message.push_str(&tail);
    }
    state.log(&format!("[desktop] startup failed: {message}"));
    state.set_error(message);
    state.user_hid_window.store(false, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn kill_child_now(state: &AppState) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(child) = guard.as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *guard = None;
    }
}

fn shutdown_sidecar(state: &AppState) {
    state.shutting_down.store(true, Ordering::SeqCst);
    state.power.release_on_shutdown();
    let Ok(mut guard) = state.child.lock() else {
        return;
    };
    if let Some(child) = guard.as_mut() {
        if child.try_wait().ok().flatten().is_none() {
            state.log("[desktop] sending SIGTERM to Host sidecar");
            #[cfg(unix)]
            unsafe {
                libc::kill(child.id() as i32, libc::SIGTERM);
            }
            let deadline = Instant::now() + SHUTDOWN_GRACE;
            while Instant::now() < deadline {
                if child.try_wait().ok().flatten().is_some() {
                    break;
                }
                thread::sleep(Duration::from_millis(50));
            }
            if child.try_wait().ok().flatten().is_none() {
                state.log("[desktop] Host sidecar did not exit after SIGTERM; sending SIGKILL");
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
    *guard = None;
    state.log("[desktop] Host sidecar stopped");
}

fn login_shell_path() -> Option<String> {
    let shell = Path::new("/bin/zsh");
    if !shell.is_file() {
        return None;
    }
    let mut child = Command::new(shell)
        .args(["-lc", "printf '\\n__OMA_LOGIN_PATH__%s\\n' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buffer = String::new();
        let _ = stdout.read_to_string(&mut buffer);
        let _ = tx.send(buffer);
    });
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                break;
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let output = rx.recv_timeout(Duration::from_secs(1)).ok()?;
    output
        .lines()
        .find_map(|line| line.strip_prefix("__OMA_LOGIN_PATH__"))
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(str::to_string)
}

fn push_unique_path(entries: &mut Vec<String>, raw: &str) {
    let entry = raw.trim();
    if entry.is_empty() || entries.iter().any(|existing| existing == entry) {
        return;
    }
    entries.push(entry.to_string());
}

fn merge_sidecar_path(current: Option<&str>, login_shell: Option<&str>) -> Option<String> {
    let mut entries = Vec::new();
    if let Some(current) = current {
        for entry in current.split(':') {
            push_unique_path(&mut entries, entry);
        }
    }
    if let Some(login_shell) = login_shell {
        for entry in login_shell.split(':') {
            push_unique_path(&mut entries, entry);
        }
    }
    if entries.is_empty() {
        None
    } else {
        Some(entries.join(":"))
    }
}

fn spawn_sidecar(app: AppHandle, state: Arc<AppState>) -> io::Result<()> {
    if state.shutting_down.load(Ordering::SeqCst) {
        return Ok(());
    }
    let port = choose_port()?;
    let binary = sidecar_path();
    if !binary.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("Host sidecar not found at {}", binary.display()),
        ));
    }
    let port_arg = port.to_string();
    let mut command = Command::new(&binary);
    command
        .args([
            "webui",
            "--port",
            &port_arg,
            "--no-open",
            "--host",
            "127.0.0.1",
            "--print-json",
        ])
        .env("OMA_NO_OPEN", "1")
        .env("PI_HOST_TOKEN", &state.host_token)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let current_path = std::env::var("PATH").ok();
    let login_path = login_shell_path();
    if let Some(path) = merge_sidecar_path(current_path.as_deref(), login_path.as_deref()) {
        command.env("PATH", path);
    }
    if let Ok(home) = std::env::var("HOME") {
        command.current_dir(home);
    }
    state.log(&format!(
        "[desktop] spawning {} webui --port {} --no-open --host 127.0.0.1 --print-json",
        binary.display(),
        port
    ));
    let mut child = command.spawn()?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let pid = child.id();
    state.log(&format!("[desktop] Host sidecar pid {pid}"));
    if let Ok(mut guard) = state.child.lock() {
        *guard = Some(child);
    }

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = stdout {
        let reader_state = Arc::clone(&state);
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                reader_state.log(&format!("[sidecar] {line}"));
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) {
                    if let Some(url) = value.get("url").and_then(|item| item.as_str()) {
                        if url.starts_with("http://127.0.0.1:") {
                            let _ = tx.send(url.to_string());
                        }
                    }
                }
            }
        });
    }
    if let Some(stderr) = stderr {
        let reader_state = Arc::clone(&state);
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                reader_state.log(&format!("[sidecar:err] {line}"));
            }
        });
    }

    thread::spawn(move || wait_for_host(app, state, rx));
    Ok(())
}

fn sync_keep_awake_from_host(state: &AppState) {
    let Some(url) = state.current_url() else {
        return;
    };
    let Some(body) = http_get_local(
        &url,
        "/api/settings/keep-awake",
        Some(&state.host_token),
        ACTIVITY_TIMEOUT,
    ) else {
        state.log("[desktop] could not query /api/settings/keep-awake");
        return;
    };
    let Some(pref) = power::parse_keep_awake_preference(&body) else {
        state.log("[desktop] failed to parse /api/settings/keep-awake response");
        return;
    };
    match state.power.set_enabled(pref.enabled) {
        Ok(status) => {
            state.log(&format!(
                "[desktop] keep-awake synced from Host: enabled={}, active={}, supported={}",
                status.enabled, status.active, status.supported
            ));
        }
        Err(error) => {
            state.log(&format!(
                "[desktop] failed to apply keep-awake preference ({}): {error}",
                pref.enabled
            ));
        }
    }
}

fn wait_for_host(app: AppHandle, state: Arc<AppState>, rx: mpsc::Receiver<String>) {
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    let mut handshake: Option<String> = None;
    loop {
        if state.shutting_down.load(Ordering::SeqCst) {
            return;
        }
        if handshake.is_none() {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(url) => handshake = Some(url),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    let detail = child_exit_if_done(&state)
                        .map(|value| format!(" ({value})"))
                        .unwrap_or_default();
                    fail_startup(
                        &app,
                        &state,
                        format!("Omatelier Host stopped before it was ready{detail}."),
                    );
                    return;
                }
            }
        }
        if let Some(url) = handshake.as_ref() {
            if probe_http(url, Some(&state.host_token)) {
                state.set_ready(url);
                state.log(&format!("[desktop] Host ready at {url}"));
                sync_keep_awake_from_host(&state);
                if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                    let authenticated_url = state.bootstrap_url(url);
                    match tauri::Url::parse(&authenticated_url) {
                        Ok(parsed) => {
                            if let Err(error) = window.navigate(parsed) {
                                fail_startup(
                                    &app,
                                    &state,
                                    format!("Could not load the Omatelier WebUI: {error}"),
                                );
                                return;
                            }
                            if !state.user_hid_window.load(Ordering::SeqCst) {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                            schedule_background_update_check(app.clone());
                        }
                        Err(error) => {
                            fail_startup(
                                &app,
                                &state,
                                format!("Invalid Host URL \"{url}\": {error}"),
                            );
                            return;
                        }
                    }
                }
                return;
            }
        }
        if let Some(exit) = child_exit_if_done(&state) {
            fail_startup(
                &app,
                &state,
                format!("Omatelier Host exited during startup ({exit})."),
            );
            return;
        }
        if Instant::now() >= deadline {
            kill_child_now(&state);
            fail_startup(
                &app,
                &state,
                "Timed out waiting for Omatelier Host to become ready.".to_string(),
            );
            return;
        }
    }
}

fn emit_update_state(app: &AppHandle, snapshot: &updater::UpdateStateSnapshot) {
    if let Ok(json) = serde_json::to_string(snapshot) {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
            let script = format!(
                "window.dispatchEvent(new CustomEvent('omatelier:update-state', {{ detail: {json} }}));"
            );
            let _ = window.eval(&script);
        }
    }
}

fn emit_notification_click(app: &AppHandle, payload: &notifications::NotificationClickPayload) {
    let click_app = app.clone();
    let payload_owned = payload.clone();
    let _ = app.run_on_main_thread(move || {
        show_main_window(&click_app);
        if let Ok(json) = serde_json::to_string(&payload_owned) {
            if let Some(window) = click_app.get_webview_window(MAIN_WINDOW) {
                let script = format!(
                    "window.dispatchEvent(new CustomEvent('omatelier:notification-click', {{ detail: {json} }}));"
                );
                let _ = window.eval(&script);
            }
        }
    });
}

fn schedule_background_update_check(app: AppHandle) {
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(4));
        if app
            .state::<Arc<AppState>>()
            .shutting_down
            .load(Ordering::SeqCst)
        {
            return;
        }
        let updater = app.state::<Arc<updater::UpdaterState>>().inner().clone();
        let emit_app = app.clone();
        let _ = updater.check_for_updates_if_due(move |snapshot| {
            emit_update_state(&emit_app, &snapshot);
        });
    });
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    let check_updates =
        MenuItemBuilder::with_id("check_updates", "Check for Updates…").build(app)?;
    let open = MenuItemBuilder::with_id("open_browser", "Open in Browser")
        .accelerator("CmdOrCtrl+Alt+O")
        .build(app)?;
    let reveal = MenuItemBuilder::with_id("reveal_data", "Reveal Data Folder")
        .accelerator("CmdOrCtrl+Shift+D")
        .build(app)?;
    let copy = MenuItemBuilder::with_id("copy_url", "Copy Local URL")
        .accelerator("CmdOrCtrl+Shift+C")
        .build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit Omatelier")
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;
    let app_submenu = SubmenuBuilder::new(app, "Omatelier")
        .item(&check_updates)
        .separator()
        .item(&open)
        .item(&reveal)
        .item(&copy)
        .separator()
        .item(&quit)
        .build()?;
    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let close_window = MenuItemBuilder::with_id("close_window", "Close Window")
        .accelerator("CmdOrCtrl+W")
        .build(app)?;
    let window_submenu = SubmenuBuilder::new(app, "Window")
        .item(&close_window)
        .minimize()
        .build()?;
    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&edit_submenu)
        .item(&window_submenu)
        .build()
}

fn copy_to_clipboard(text: &str) {
    let Ok(mut child) = Command::new("/usr/bin/pbcopy")
        .stdin(Stdio::piped())
        .spawn()
    else {
        return;
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(text.as_bytes());
    }
    let _ = child.wait();
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    let state = app.state::<Arc<AppState>>().inner().clone();
    match id {
        "check_updates" => {
            show_main_window(app);
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                let _ = window
                    .eval("window.dispatchEvent(new CustomEvent('omatelier:check-for-updates'));");
            }
            let updater = app.state::<Arc<updater::UpdaterState>>().inner().clone();
            let emit_app = app.clone();
            thread::spawn(move || {
                let _ = updater.check_for_updates(move |snapshot| {
                    emit_update_state(&emit_app, &snapshot);
                });
            });
        }
        "close_window" => {
            handle_close_request(app);
        }
        "open_browser" => {
            if let Some(url) = state.current_url() {
                let _ = Command::new("/usr/bin/open")
                    .arg(state.bootstrap_url(&url))
                    .spawn();
            }
        }
        "reveal_data" => {
            let _ = fs::create_dir_all(&state.data_dir);
            let _ = Command::new("/usr/bin/open").arg(&state.data_dir).spawn();
        }
        "copy_url" => {
            if let Some(url) = state.current_url() {
                copy_to_clipboard(&url);
            }
        }
        "quit" => {
            request_quit(app, "menu");
        }
        _ => {}
    }
}

#[tauri::command]
fn desktop_status(state: State<'_, Arc<AppState>>) -> StartupStatus {
    state
        .status
        .lock()
        .map(|status| status.clone())
        .unwrap_or(StartupStatus {
            phase: "error".to_string(),
            url: None,
            error: Some("Desktop status is unavailable.".to_string()),
            log_path: state.log_path.to_string_lossy().into_owned(),
            data_dir: state.data_dir.to_string_lossy().into_owned(),
        })
}

#[tauri::command]
fn reveal_path(root: String, path: String) -> Result<(), String> {
    let root_path = PathBuf::from(root);
    let target_path = PathBuf::from(path);
    if !root_path.is_absolute() || !target_path.is_absolute() {
        return Err("File paths must be absolute.".to_string());
    }
    let canonical_root = fs::canonicalize(&root_path)
        .map_err(|_| "The workspace folder is unavailable.".to_string())?;
    let canonical_target =
        fs::canonicalize(&target_path).map_err(|_| "The file is unavailable.".to_string())?;
    if canonical_root.parent().is_none() || !canonical_root.is_dir() {
        return Err("The workspace folder is invalid.".to_string());
    }
    if !canonical_target.starts_with(&canonical_root) || canonical_target == canonical_root {
        return Err("The file is outside the workspace folder.".to_string());
    }
    let metadata =
        fs::metadata(&canonical_target).map_err(|_| "The file is unavailable.".to_string())?;
    if !metadata.is_file() {
        return Err("Only regular files can be revealed.".to_string());
    }
    Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&canonical_target)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_logs(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let path = state.log_path.clone();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = OpenOptions::new().create(true).append(true).open(&path);
    Command::new("/usr/bin/open")
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn update_status(updater: State<'_, Arc<updater::UpdaterState>>) -> updater::UpdateStateSnapshot {
    updater.snapshot()
}

#[tauri::command]
fn check_for_updates(
    app: AppHandle,
    updater: State<'_, Arc<updater::UpdaterState>>,
) -> updater::UpdateStateSnapshot {
    let updater = updater.inner().clone();
    let emit_app = app.clone();
    thread::spawn(move || {
        let _ = updater.check_for_updates(move |snapshot| {
            emit_update_state(&emit_app, &snapshot);
        });
    });
    app.state::<Arc<updater::UpdaterState>>().snapshot()
}

#[tauri::command]
fn download_update(
    app: AppHandle,
    updater: State<'_, Arc<updater::UpdaterState>>,
) -> Result<updater::UpdateStateSnapshot, String> {
    let updater = updater.inner().clone();
    let emit_app = app.clone();
    updater.start_download(move |snapshot| {
        emit_update_state(&emit_app, &snapshot);
    })
}

#[tauri::command]
fn cancel_update_download(
    updater: State<'_, Arc<updater::UpdaterState>>,
) -> updater::UpdateStateSnapshot {
    updater.cancel_download()
}

#[tauri::command]
fn set_update_channel(
    channel: String,
    app: AppHandle,
    updater: State<'_, Arc<updater::UpdaterState>>,
) -> updater::UpdateStateSnapshot {
    let snapshot = updater.set_channel(&channel);
    emit_update_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
fn install_update(
    prefer_open_dmg: Option<bool>,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    updater: State<'_, Arc<updater::UpdaterState>>,
) -> Result<String, String> {
    let open_dmg = prefer_open_dmg.unwrap_or(false);
    if !open_dmg {
        let snapshot = updater.snapshot();
        if snapshot.phase == "ready" && snapshot.can_auto_install {
            if let Some(activity) = fetch_desktop_activity(&state) {
                if activity.busy {
                    state.log(&format!(
                        "[desktop] update restart requested with active work: total={}",
                        activity.total
                    ));
                    if !confirm_active_work(&app, &activity, ConfirmAction::Update) {
                        state.log("[desktop] update restart cancelled by user");
                        return Ok("cancelled".to_string());
                    }
                }
            }
        }
    }
    let result = updater.prepare_install(open_dmg)?;
    if result == "restarting" {
        let app_handle = app.clone();
        let app_state = state.inner().clone();
        app_state.allow_exit.store(true, Ordering::SeqCst);
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(180));
            shutdown_sidecar(&app_state);
            app_handle.exit(0);
        });
    }
    Ok(result)
}

#[tauri::command]
fn open_update_url(url: String) -> Result<(), String> {
    let allowed = url.starts_with("https://github.com/wyf0931/pi-harness/")
        || url.starts_with("http://127.0.0.1:");
    if !allowed {
        return Err("Unsupported update URL.".to_string());
    }
    open_in_system_browser(&url)
}

fn is_external_web_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|ch| ch.is_control()) {
        return false;
    }
    let Ok(parsed) = tauri::Url::parse(trimmed) else {
        return false;
    };
    matches!(parsed.scheme(), "http" | "https" | "mailto")
}

fn is_allowed_app_navigation(url: &tauri::Url, host_url: Option<&str>) -> bool {
    match url.scheme() {
        "tauri" | "asset" | "about" | "blob" | "data" => return true,
        "http" | "https" => {}
        _ => return false,
    }
    let Some(expected) = host_url.and_then(|raw| tauri::Url::parse(raw).ok()) else {
        return false;
    };
    url.scheme() == expected.scheme()
        && url.host_str() == expected.host_str()
        && url.port_or_known_default() == expected.port_or_known_default()
}

fn open_in_system_browser(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !is_external_web_url(trimmed) {
        return Err(
            "Only http, https, and mailto URLs can be opened in the system browser.".to_string(),
        );
    }
    Command::new("/usr/bin/open")
        .arg(trimmed)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    open_in_system_browser(&url)
}

#[tauri::command]
fn notification_permission_status() -> String {
    notifications::permission_status()
}

#[tauri::command]
async fn request_notification_permission() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(notifications::request_permission)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn send_desktop_notification(
    payload: notifications::NotificationPayload,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || notifications::send_notification(payload))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
fn open_notification_settings() -> Result<(), String> {
    notifications::open_settings()
}

#[tauri::command]
fn keep_awake_status(state: State<'_, Arc<AppState>>) -> power::KeepAwakeStatus {
    state.power.status()
}

#[tauri::command]
fn set_keep_awake(
    enabled: bool,
    state: State<'_, Arc<AppState>>,
) -> Result<power::KeepAwakeStatus, String> {
    match state.power.set_enabled(enabled) {
        Ok(status) => {
            state.log(&format!(
                "[desktop] keep-awake updated: enabled={}, active={}, supported={}",
                status.enabled, status.active, status.supported
            ));
            Ok(status)
        }
        Err(error) => {
            state.log(&format!(
                "[desktop] keep-awake update failed (enabled={enabled}): {error}"
            ));
            Err(error)
        }
    }
}

#[tauri::command]
fn quit_app(app: AppHandle, _state: State<'_, Arc<AppState>>) {
    request_quit(&app, "command");
}

#[cfg(target_os = "macos")]
unsafe extern "C-unwind" fn application_should_terminate(
    _this: *mut objc2::runtime::AnyObject,
    _sel: objc2::runtime::Sel,
    _sender: *mut objc2::runtime::AnyObject,
) -> usize {
    // NSTerminateCancel = 0, NSTerminateNow = 1
    let Some(app) = APP_HANDLE.get() else {
        return 1;
    };
    if approve_quit(app, "system") {
        1
    } else {
        0
    }
}

#[cfg(target_os = "macos")]
fn install_termination_handler() {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send, sel};
    unsafe {
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        if ns_app.is_null() {
            return;
        }
        let delegate: *mut AnyObject = msg_send![ns_app, delegate];
        if delegate.is_null() {
            return;
        }
        let cls = (*delegate).class();
        let selector = sel!(applicationShouldTerminate:);
        let imp: objc2::runtime::Imp = std::mem::transmute(
            application_should_terminate
                as unsafe extern "C-unwind" fn(
                    *mut AnyObject,
                    objc2::runtime::Sel,
                    *mut AnyObject,
                ) -> usize,
        );
        let _ = objc2::ffi::class_addMethod(
            cls as *const objc2::runtime::AnyClass as *mut objc2::runtime::AnyClass,
            selector,
            imp,
            c"Q@:@".as_ptr(),
        );
    }
}

#[cfg(target_os = "macos")]
fn disable_persistent_ui_restoration() {
    use objc2_foundation::{NSString, NSUserDefaults};
    let defaults = NSUserDefaults::standardUserDefaults();
    defaults.setBool_forKey(true, &NSString::from_str("ApplePersistenceIgnoreState"));
    defaults.setBool_forKey(false, &NSString::from_str("NSQuitAlwaysKeepsWindows"));
}

#[cfg(target_os = "macos")]
fn configure_native_scroll(window: &tauri::WebviewWindow) {
    let result = window.with_webview(|webview| unsafe {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;

        let webview_object = webview.inner().cast::<AnyObject>();
        let _: () = msg_send![webview_object, setAllowsBackForwardNavigationGestures: false];
        let selector = objc2::sel!(_setRubberBandingEnabled:);
        let responds: bool = msg_send![webview_object, respondsToSelector: selector];
        if responds {
            let _: () = msg_send![webview_object, _setRubberBandingEnabled: false];
        }
    });
    if let Err(error) = result {
        eprintln!("Omatelier: could not configure native scroll behavior: {error}");
    }
}

fn main() {
    #[cfg(target_os = "macos")]
    disable_persistent_ui_restoration();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .invoke_handler(tauri::generate_handler![
            desktop_status,
            open_logs,
            reveal_path,
            quit_app,
            update_status,
            check_for_updates,
            download_update,
            cancel_update_download,
            install_update,
            set_update_channel,
            open_update_url,
            open_external_url,
            notification_permission_status,
            request_notification_permission,
            send_desktop_notification,
            open_notification_settings,
            keep_awake_status,
            set_keep_awake
        ])
        .setup(move |app| {
            let state = Arc::new(AppState::new());
            app.manage(Arc::clone(&state));
            let version = app.package_info().version.to_string();
            let updater_state = Arc::new(updater::UpdaterState::new(&version));
            app.manage(updater_state);
            let handle = app.handle().clone();
            let _ = APP_HANDLE.set(handle.clone());
            #[cfg(target_os = "macos")]
            install_termination_handler();
            let log_state = Arc::clone(&state);
            notifications::install_delegate(handle.clone(), emit_notification_click, move |msg| {
                log_state.log(&format!("[notifications] {msg}"));
            });
            let menu = build_menu(&handle)?;
            handle.set_menu(menu)?;
            #[cfg(unix)]
            unsafe {
                libc::signal(libc::SIGTERM, handle_signal as libc::sighandler_t);
                libc::signal(libc::SIGINT, handle_signal as libc::sighandler_t);
            }
            let signal_handle = handle.clone();
            let signal_state = Arc::clone(&state);
            thread::spawn(move || loop {
                if signal_state.shutting_down.load(Ordering::SeqCst) {
                    return;
                }
                if SIGNAL_RECEIVED.load(Ordering::SeqCst) {
                    let managed = signal_handle.state::<Arc<AppState>>().inner().clone();
                    managed.allow_exit.store(true, Ordering::SeqCst);
                    shutdown_sidecar(&managed);
                    signal_handle.exit(0);
                    return;
                }
                thread::sleep(Duration::from_millis(100));
            });
            let nav_state = Arc::clone(&state);
            let window = WebviewWindowBuilder::new(
                &handle,
                MAIN_WINDOW,
                WebviewUrl::App("index.html".into()),
            )
            .title("Omatelier")
            .inner_size(1280.0, 820.0)
            .min_inner_size(860.0, 600.0)
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(16.0, 27.0))
            .initialization_script(DESKTOP_SHELL_SCRIPT)
            .on_navigation(move |url| {
                let current_host = nav_state.current_url();
                if is_allowed_app_navigation(url, current_host.as_deref()) {
                    return true;
                }
                if is_external_web_url(url.as_str()) {
                    let _ = open_in_system_browser(url.as_str());
                }
                false
            })
            .on_new_window(|url, _features| {
                if is_external_web_url(url.as_str()) {
                    let _ = open_in_system_browser(url.as_str());
                }
                tauri::webview::NewWindowResponse::Deny
            })
            .visible(false)
            .build()?;
            #[cfg(target_os = "macos")]
            configure_native_scroll(&window);
            if let Err(error) = spawn_sidecar(handle.clone(), Arc::clone(&state)) {
                fail_startup(
                    &handle,
                    &state,
                    format!("Could not start the Omatelier Host sidecar: {error}"),
                );
                let _ = window.show();
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            handle_menu_event(app, event.id().0.as_str());
        })
        .build(tauri::generate_context!())
        .expect("error while building Omatelier")
        .run(|app, event| match event {
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } if label == MAIN_WINDOW => {
                let state = app.state::<Arc<AppState>>().inner().clone();
                match decide_close_action(
                    &state.current_phase(),
                    state.allow_exit.load(Ordering::SeqCst),
                    state.shutting_down.load(Ordering::SeqCst),
                ) {
                    CloseAction::Hide => {
                        api.prevent_close();
                        hide_main_window(app);
                    }
                    CloseAction::Quit => {
                        state.allow_exit.store(true, Ordering::SeqCst);
                        shutdown_sidecar(&state);
                    }
                }
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => {
                show_main_window(app);
            }
            RunEvent::ExitRequested { api, code, .. } => {
                let state = app.state::<Arc<AppState>>().inner().clone();
                if state.allow_exit.load(Ordering::SeqCst) {
                    shutdown_sidecar(&state);
                    return;
                }
                if code.is_none() {
                    api.prevent_exit();
                    request_quit(app, "exit-requested");
                } else {
                    shutdown_sidecar(&state);
                }
            }
            RunEvent::Exit => {
                let state = app.state::<Arc<AppState>>().inner().clone();
                shutdown_sidecar(&state);
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decides_close_action_by_startup_and_exit_state() {
        assert_eq!(
            decide_close_action("starting", false, false),
            CloseAction::Hide
        );
        assert_eq!(
            decide_close_action("ready", false, false),
            CloseAction::Hide
        );
        assert_eq!(
            decide_close_action("error", false, false),
            CloseAction::Quit
        );
        assert_eq!(decide_close_action("ready", true, false), CloseAction::Quit);
        assert_eq!(decide_close_action("ready", false, true), CloseAction::Quit);
    }

    #[test]
    fn parses_desktop_activity_and_http_bodies() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"busy\":true,\"runningSessions\":1,\"queuedInputs\":2,\"pendingApprovals\":0,\"runningAutomations\":1,\"runningDelegations\":0,\"runningEvals\":0,\"total\":4}";
        let body = parse_http_json_body(raw).expect("body");
        let activity = parse_desktop_activity(&body).expect("activity");
        assert!(activity.busy);
        assert_eq!(activity.running_sessions, 1);
        assert_eq!(activity.queued_inputs, 2);
        assert_eq!(activity.running_automations, 1);
        assert_eq!(activity.total, 4);

        let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n10\r\n{\"busy\":false,\"t\r\n9\r\notal\":0}\n\r\n0\r\n\r\n";
        let chunked_body = parse_http_json_body(chunked).expect("chunked body");
        let idle = parse_desktop_activity(&chunked_body).expect("idle activity");
        assert!(!idle.busy);
        assert_eq!(idle.total, 0);

        assert!(parse_http_json_body(b"HTTP/1.1 500 Internal Server Error\r\n\r\n{}").is_none());
        assert!(parse_desktop_activity("not json").is_none());
    }

    #[test]
    fn formats_quit_and_update_confirmation_prompts() {
        let activity = DesktopActivity {
            busy: true,
            running_sessions: 1,
            queued_inputs: 2,
            pending_approvals: 0,
            pending_questions: 0,
            running_automations: 1,
            running_delegations: 1,
            running_evals: 0,
            total: 5,
        };
        let (title, message, button) = format_confirm_prompt(&activity, ConfirmAction::Quit);
        assert_eq!(title, "Quit Omatelier?");
        assert_eq!(button, "Quit");
        assert!(message.contains("1 running chat"));
        assert!(message.contains("1 active subagent"));
        assert!(message.contains("2 queued messages"));
        assert!(message.contains("1 running automation"));
        assert!(message.contains("close the window instead"));

        let (update_title, update_message, update_button) =
            format_confirm_prompt(&activity, ConfirmAction::Update);
        assert_eq!(update_title, "Install Update and Restart?");
        assert_eq!(update_button, "Restart & Update");
        assert!(update_message.contains("interrupt them"));
    }

    #[test]
    fn guards_app_navigation_and_external_web_urls() {
        let host = Some("http://127.0.0.1:43210");
        assert!(is_allowed_app_navigation(
            &tauri::Url::parse("tauri://localhost/index.html").unwrap(),
            host
        ));
        assert!(is_allowed_app_navigation(
            &tauri::Url::parse("http://127.0.0.1:43210/?session=42").unwrap(),
            host
        ));
        assert!(!is_allowed_app_navigation(
            &tauri::Url::parse("https://github.com/wyf0931/minfadian-rag").unwrap(),
            host
        ));
        assert!(!is_allowed_app_navigation(
            &tauri::Url::parse("http://127.0.0.1:8024/").unwrap(),
            host
        ));
        assert!(is_external_web_url(
            "https://github.com/wyf0931/minfadian-rag"
        ));
        assert!(is_external_web_url("http://127.0.0.1:8024/"));
        assert!(is_external_web_url("mailto:test@example.com"));
        assert!(!is_external_web_url("file:///etc/passwd"));
        assert!(!is_external_web_url("javascript:alert(1)"));
    }

    #[test]
    fn generates_host_token_and_attaches_bearer_auth() {
        let token_a = generate_host_token();
        let token_b = generate_host_token();
        assert_eq!(token_a.len(), 64);
        assert!(token_a.chars().all(|ch| ch.is_ascii_hexdigit()));
        assert_ne!(token_a, token_b);
        assert_eq!(
            format_bootstrap_url("http://127.0.0.1:4317/", &token_a),
            format!("http://127.0.0.1:4317/?token={token_a}")
        );

        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let expected_auth = format!("Authorization: Bearer {token_a}");
        let server = thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut buf = [0u8; 1024];
                let count = stream.read(&mut buf).expect("read");
                let req = String::from_utf8_lossy(&buf[..count]);
                if req.contains(&expected_auth) {
                    let body = "{\"ok\":true}";
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else {
                    let _ =
                        stream.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
                }
            }
        });

        let url = format!("http://127.0.0.1:{port}");
        assert!(!probe_http(&url, Some("wrong-token")));
        assert!(probe_http(&url, Some(&token_a)));
        server.join().expect("server thread");
    }
}
