#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod updater;

use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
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
const SHUTDOWN_GRACE: Duration = Duration::from_secs(3);

static SIGNAL_RECEIVED: AtomicBool = AtomicBool::new(false);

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

struct AppState {
    child: Mutex<Option<Child>>,
    status: Mutex<StartupStatus>,
    log_file: Mutex<File>,
    log_path: PathBuf,
    data_dir: PathBuf,
    shutting_down: AtomicBool,
}

impl AppState {
    fn new() -> Self {
        let data_dir = resolve_data_dir();
        let (log_path, file) = open_log_file();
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
            shutting_down: AtomicBool::new(false),
        };
        state.log("=== Omatelier desktop starting ===");
        state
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

fn probe_http(url: &str) -> bool {
    let Some(port) = url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|rest| rest.trim_end_matches('/').parse::<u16>().ok())
    else {
        return false;
    };
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(300)));
    let request = format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut buffer = [0u8; 64];
    match stream.read(&mut buffer) {
        Ok(count) if count > 0 => {
            let head = String::from_utf8_lossy(&buffer[..count]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        _ => false,
    }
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
            if probe_http(url) {
                state.set_ready(url);
                state.log(&format!("[desktop] Host ready at {url}"));
                if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                    match tauri::Url::parse(url) {
                        Ok(parsed) => {
                            if let Err(error) = window.navigate(parsed) {
                                fail_startup(
                                    &app,
                                    &state,
                                    format!("Could not load the Omatelier WebUI: {error}"),
                                );
                                return;
                            }
                            let _ = window.show();
                            let _ = window.set_focus();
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
        let _ = updater.check_for_updates(move |snapshot| {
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
    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&edit_submenu)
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
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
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
        "open_browser" => {
            if let Some(url) = state.current_url() {
                let _ = Command::new("/usr/bin/open").arg(url).spawn();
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
            shutdown_sidecar(&state);
            app.exit(0);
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
    let result = updater.prepare_install(prefer_open_dmg.unwrap_or(false))?;
    if result == "restarting" {
        let app_handle = app.clone();
        let app_state = state.inner().clone();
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
    Command::new("/usr/bin/open")
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn quit_app(app: AppHandle, state: State<'_, Arc<AppState>>) {
    shutdown_sidecar(&state);
    app.exit(0);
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
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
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
            open_update_url
        ])
        .setup(move |app| {
            let state = Arc::new(AppState::new());
            app.manage(Arc::clone(&state));
            let version = app.package_info().version.to_string();
            let updater_state = Arc::new(updater::UpdaterState::new(&version));
            app.manage(updater_state);
            let handle = app.handle().clone();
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
                    shutdown_sidecar(&managed);
                    signal_handle.exit(0);
                    return;
                }
                thread::sleep(Duration::from_millis(100));
            });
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
                event: WindowEvent::CloseRequested { .. },
                ..
            } if label == MAIN_WINDOW => {
                let state = app.state::<Arc<AppState>>().inner().clone();
                shutdown_sidecar(&state);
                app.exit(0);
            }
            RunEvent::ExitRequested { .. } | RunEvent::Exit => {
                let state = app.state::<Arc<AppState>>().inner().clone();
                shutdown_sidecar(&state);
            }
            _ => {}
        });
}
