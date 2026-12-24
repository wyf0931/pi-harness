use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DEFAULT_API_URL: &str =
    "https://api.github.com/repos/wyf0931/pi-harness/releases?per_page=15";
const DEFAULT_RELEASES_URL: &str = "https://github.com/wyf0931/pi-harness/releases";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub prerelease: Vec<PreId>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PreId {
    Num(u64),
    Alpha(String),
}

impl Ord for PreId {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (PreId::Num(a), PreId::Num(b)) => a.cmp(b),
            (PreId::Num(_), PreId::Alpha(_)) => Ordering::Less,
            (PreId::Alpha(_), PreId::Num(_)) => Ordering::Greater,
            (PreId::Alpha(a), PreId::Alpha(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreId {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self.major, self.minor, self.patch).cmp(&(other.major, other.minor, other.patch)) {
            Ordering::Equal => match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => self.prerelease.cmp(&other.prerelease),
            },
            ord => ord,
        }
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

pub fn parse_semver(raw: &str) -> Option<SemVer> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let without_build = stripped.split('+').next()?.trim();
    let (core, pre_raw) = match without_build.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let prerelease = match pre_raw {
        None => Vec::new(),
        Some(pre) if pre.is_empty() => return None,
        Some(pre) => pre
            .split('.')
            .map(|part| {
                if part.is_empty() {
                    return None;
                }
                if part.bytes().all(|b| b.is_ascii_digit()) {
                    part.parse::<u64>().ok().map(PreId::Num)
                } else {
                    Some(PreId::Alpha(part.to_string()))
                }
            })
            .collect::<Option<Vec<_>>>()?,
    };
    Some(SemVer {
        major,
        minor,
        patch,
        prerelease,
    })
}

#[derive(Clone, Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    size: Option<u64>,
}

#[derive(Clone, Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    draft: Option<bool>,
    prerelease: Option<bool>,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReleaseInfo {
    pub version: String,
    pub tag_name: String,
    pub name: String,
    pub body: String,
    pub html_url: String,
    pub published_at: Option<String>,
    pub prerelease: bool,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub checksum_url: Option<String>,
    pub checksum_source: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStateSnapshot {
    pub phase: String,
    pub current_version: String,
    pub channel: String,
    pub homebrew_managed: bool,
    pub checked_at: Option<u64>,
    pub release: Option<UpdateReleaseInfo>,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub download_path: Option<String>,
    pub verified_sha256: Option<String>,
    pub error: Option<String>,
    pub can_auto_install: bool,
    pub releases_url: String,
}

pub struct UpdaterState {
    inner: Mutex<UpdateStateSnapshot>,
    cancel_download: Arc<AtomicBool>,
    busy_check: Arc<AtomicBool>,
    busy_download: Arc<AtomicBool>,
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn current_app_version(fallback: &str) -> String {
    if let Ok(value) = std::env::var("OMATELIER_APP_VERSION") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    fallback.trim().to_string()
}

fn update_api_url() -> String {
    std::env::var("OMATELIER_UPDATE_API_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_API_URL.to_string())
}

fn update_cache_dir() -> PathBuf {
    if let Ok(value) = std::env::var("OMATELIER_UPDATE_CACHE_DIR") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"));
    home.join("Library")
        .join("Caches")
        .join("Omatelier")
        .join("updates")
}

fn current_app_bundle_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let macos_dir = exe.parent()?;
    if macos_dir.file_name()? != "MacOS" {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name()? != "Contents" {
        return None;
    }
    let app_dir = contents_dir.parent()?;
    if app_dir.extension()?.to_str()? == "app" {
        Some(app_dir.to_path_buf())
    } else {
        None
    }
}

pub fn detect_homebrew_managed() -> bool {
    if let Ok(override_val) = std::env::var("OMATELIER_HOMEBREW_CASK") {
        match override_val.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" => return true,
            "0" | "false" | "no" => return false,
            _ => {}
        }
    }
    let Some(bundle) = current_app_bundle_path() else {
        return false;
    };
    if bundle != Path::new("/Applications/Omatelier.app") {
        return false;
    }
    Path::new("/opt/homebrew/Caskroom/omatelier").is_dir()
        || Path::new("/usr/local/Caskroom/omatelier").is_dir()
}

fn is_dir_writable(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let probe = dir.join(format!(".omatelier-write-probe-{}", std::process::id()));
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub fn can_auto_install(homebrew_managed: bool) -> bool {
    if homebrew_managed {
        return false;
    }
    let Some(bundle) = current_app_bundle_path() else {
        return false;
    };
    let Some(parent) = bundle.parent() else {
        return false;
    };
    let path_str = bundle.to_string_lossy();
    if path_str.starts_with("/Volumes/") {
        return false;
    }
    is_dir_writable(parent)
}

fn expected_dmg_suffix() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "darwin-arm64.dmg"
    } else if cfg!(target_arch = "x86_64") {
        "darwin-x64.dmg"
    } else {
        "darwin-arm64.dmg"
    }
}

fn select_release(
    releases: Vec<GhRelease>,
    current_version: &str,
    include_prerelease: bool,
) -> Option<UpdateReleaseInfo> {
    let current = parse_semver(current_version)?;
    let suffix = expected_dmg_suffix();

    let mut best: Option<(SemVer, GhRelease)> = None;
    for release in releases {
        if release.draft.unwrap_or(false) {
            continue;
        }
        let is_pre = release.prerelease.unwrap_or(false);
        if !include_prerelease && is_pre {
            continue;
        }
        let Some(ver) = parse_semver(&release.tag_name) else {
            continue;
        };
        if ver <= current {
            continue;
        }
        match &best {
            Some((best_ver, _)) if ver <= *best_ver => {}
            _ => best = Some((ver, release)),
        }
    }

    let (_ver, release) = best?;
    let clean_version = release
        .tag_name
        .trim()
        .strip_prefix('v')
        .or_else(|| release.tag_name.trim().strip_prefix('V'))
        .unwrap_or(release.tag_name.trim())
        .to_string();

    let dmg_asset = release
        .assets
        .iter()
        .find(|asset| asset.name.ends_with(suffix));
    let (checksum_url, checksum_source) = match dmg_asset {
        Some(dmg) => {
            let sidecar_name = format!("{}.sha256", dmg.name);
            if let Some(asset) = release.assets.iter().find(|a| a.name == sidecar_name) {
                (
                    Some(asset.browser_download_url.clone()),
                    Some("asset".to_string()),
                )
            } else if let Some(asset) = release
                .assets
                .iter()
                .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
            {
                (
                    Some(asset.browser_download_url.clone()),
                    Some("sha256sums".to_string()),
                )
            } else {
                (None, None)
            }
        }
        None => (None, None),
    };

    Some(UpdateReleaseInfo {
        version: clean_version.clone(),
        tag_name: release.tag_name,
        name: release
            .name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("Omatelier {clean_version}")),
        body: release.body.unwrap_or_default(),
        html_url: release.html_url,
        published_at: release.published_at,
        prerelease: release.prerelease.unwrap_or(false),
        asset_name: dmg_asset.map(|a| a.name.clone()),
        asset_url: dmg_asset.map(|a| a.browser_download_url.clone()),
        asset_size: dmg_asset.and_then(|a| a.size),
        checksum_url,
        checksum_source,
    })
}

pub fn parse_sha256_for_asset(
    text: &str,
    asset_name: &str,
    checksum_source: Option<&str>,
) -> Option<String> {
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let hash = parts.next()?;
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let file_part = parts.next().map(|s| s.trim_start_matches('*'));
        if checksum_source == Some("sha256sums") {
            if let Some(name) = file_part {
                if name == asset_name || name.ends_with(&format!("/{asset_name}")) {
                    return Some(hash.to_ascii_lowercase());
                }
            }
        } else {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn fetch_text_with_curl(
    url: &str,
    current_version: &str,
    timeout_secs: u64,
) -> Result<String, String> {
    let output = Command::new("/usr/bin/curl")
        .args([
            "-fsSL",
            "--max-time",
            &timeout_secs.to_string(),
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            &format!("User-Agent: Omatelier/{current_version}"),
            url,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("Could not run curl: {error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("Network request failed ({}).", output.status)
        } else {
            stderr
        });
    }
    String::from_utf8(output.stdout)
        .map_err(|error| format!("Invalid UTF-8 response from update server: {error}"))
}

fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let output = Command::new("/usr/bin/shasum")
        .args(["-a", "256"])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("Could not run shasum: {error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "SHA-256 checksum calculation failed.".to_string()
        } else {
            stderr
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let hash = stdout
        .split_whitespace()
        .next()
        .ok_or_else(|| "Unexpected shasum output.".to_string())?;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid SHA-256 digest returned by shasum.".to_string());
    }
    Ok(hash.to_ascii_lowercase())
}

fn shell_escape(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

impl UpdaterState {
    pub fn new(package_version: &str) -> Self {
        let homebrew_managed = detect_homebrew_managed();
        Self {
            inner: Mutex::new(UpdateStateSnapshot {
                phase: "idle".to_string(),
                current_version: current_app_version(package_version),
                channel: "stable".to_string(),
                homebrew_managed,
                checked_at: None,
                release: None,
                downloaded_bytes: 0,
                total_bytes: 0,
                download_path: None,
                verified_sha256: None,
                error: None,
                can_auto_install: can_auto_install(homebrew_managed),
                releases_url: DEFAULT_RELEASES_URL.to_string(),
            }),
            cancel_download: Arc::new(AtomicBool::new(false)),
            busy_check: Arc::new(AtomicBool::new(false)),
            busy_download: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn snapshot(&self) -> UpdateStateSnapshot {
        self.inner
            .lock()
            .map(|guard| guard.clone())
            .expect("updater mutex poisoned")
    }

    pub fn set_channel(&self, channel: &str) -> UpdateStateSnapshot {
        let normalized = match channel.trim().to_ascii_lowercase().as_str() {
            "beta" | "prerelease" => "beta",
            _ => "stable",
        };
        if let Ok(mut guard) = self.inner.lock() {
            if guard.channel != normalized {
                guard.channel = normalized.to_string();
                guard.error = None;
                if matches!(guard.phase.as_str(), "available" | "upToDate" | "error") {
                    guard.phase = "idle".to_string();
                    guard.release = None;
                    guard.download_path = None;
                    guard.verified_sha256 = None;
                    guard.downloaded_bytes = 0;
                    guard.total_bytes = 0;
                }
            }
        }
        self.snapshot()
    }

    pub fn check_for_updates<F>(&self, emit: F) -> UpdateStateSnapshot
    where
        F: Fn(UpdateStateSnapshot) + Send + Sync + 'static,
    {
        if self.busy_check.swap(true, AtomicOrdering::SeqCst) {
            return self.snapshot();
        }
        if self.busy_download.load(AtomicOrdering::SeqCst) {
            self.busy_check.store(false, AtomicOrdering::SeqCst);
            return self.snapshot();
        }
        let (current_version, channel) = {
            let mut guard = self.inner.lock().expect("updater mutex poisoned");
            guard.phase = "checking".to_string();
            guard.error = None;
            guard.homebrew_managed = detect_homebrew_managed();
            guard.can_auto_install = can_auto_install(guard.homebrew_managed);
            (guard.current_version.clone(), guard.channel.clone())
        };
        let checking = self.snapshot();
        emit(checking.clone());

        let api_url = update_api_url();
        let include_pre = channel == "beta";
        let result = fetch_text_with_curl(&api_url, &current_version, 15).and_then(|body| {
            let releases: Vec<GhRelease> = serde_json::from_str(&body)
                .map_err(|error| format!("Could not parse release metadata: {error}"))?;
            Ok(select_release(releases, &current_version, include_pre))
        });

        let final_snapshot = {
            let mut guard = self.inner.lock().expect("updater mutex poisoned");
            guard.checked_at = Some(unix_now());
            guard.homebrew_managed = detect_homebrew_managed();
            guard.can_auto_install = can_auto_install(guard.homebrew_managed);
            match result {
                Ok(Some(release)) => {
                    guard.phase = "available".to_string();
                    guard.release = Some(release);
                    guard.downloaded_bytes = 0;
                    guard.total_bytes = guard
                        .release
                        .as_ref()
                        .and_then(|r| r.asset_size)
                        .unwrap_or(0);
                    guard.download_path = None;
                    guard.verified_sha256 = None;
                    guard.error = None;
                }
                Ok(None) => {
                    guard.phase = "upToDate".to_string();
                    guard.release = None;
                    guard.downloaded_bytes = 0;
                    guard.total_bytes = 0;
                    guard.download_path = None;
                    guard.verified_sha256 = None;
                    guard.error = None;
                }
                Err(error) => {
                    guard.phase = "error".to_string();
                    guard.error = Some(error);
                }
            }
            guard.clone()
        };

        self.busy_check.store(false, AtomicOrdering::SeqCst);
        emit(final_snapshot.clone());
        final_snapshot
    }

    pub fn cancel_download(&self) -> UpdateStateSnapshot {
        self.cancel_download.store(true, AtomicOrdering::SeqCst);
        self.snapshot()
    }

    pub fn start_download<F>(self: &Arc<Self>, emit: F) -> Result<UpdateStateSnapshot, String>
    where
        F: Fn(UpdateStateSnapshot) + Send + Sync + 'static,
    {
        if self.busy_download.swap(true, AtomicOrdering::SeqCst) {
            return Ok(self.snapshot());
        }
        let release = {
            let guard = self.inner.lock().expect("updater mutex poisoned");
            if guard.homebrew_managed {
                self.busy_download.store(false, AtomicOrdering::SeqCst);
                return Err(
                    "Omatelier is managed by Homebrew. Run `brew upgrade --cask omatelier` to update."
                        .to_string(),
                );
            }
            match guard.release.clone() {
                Some(rel) => rel,
                None => {
                    self.busy_download.store(false, AtomicOrdering::SeqCst);
                    return Err("No update is currently available to download.".to_string());
                }
            }
        };

        let (Some(asset_name), Some(asset_url)) =
            (release.asset_name.clone(), release.asset_url.clone())
        else {
            self.busy_download.store(false, AtomicOrdering::SeqCst);
            return Err(
                "This release does not include a macOS installer asset for your architecture."
                    .to_string(),
            );
        };

        let current_version = self.snapshot().current_version;
        self.cancel_download.store(false, AtomicOrdering::SeqCst);
        {
            let mut guard = self.inner.lock().expect("updater mutex poisoned");
            guard.phase = "downloading".to_string();
            guard.downloaded_bytes = 0;
            guard.total_bytes = release.asset_size.unwrap_or(0);
            guard.download_path = None;
            guard.verified_sha256 = None;
            guard.error = None;
        }
        emit(self.snapshot());

        let state = Arc::clone(self);
        thread::spawn(move || {
            let cache_dir = update_cache_dir().join(&release.version);
            if let Err(error) = fs::create_dir_all(&cache_dir) {
                state.finish_download_error(
                    format!("Could not create update cache folder: {error}"),
                    &emit,
                );
                return;
            }
            let final_path = cache_dir.join(&asset_name);
            let part_path = cache_dir.join(format!("{asset_name}.part"));
            let _ = fs::remove_file(&part_path);

            let mut child = match Command::new("/usr/bin/curl")
                .args([
                    "-fsSL",
                    "--max-time",
                    "600",
                    "-H",
                    &format!("User-Agent: Omatelier/{current_version}"),
                    "-o",
                ])
                .arg(&part_path)
                .arg(&asset_url)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .spawn()
            {
                Ok(child) => child,
                Err(error) => {
                    state
                        .finish_download_error(format!("Could not start download: {error}"), &emit);
                    return;
                }
            };

            let status = loop {
                if state.cancel_download.load(AtomicOrdering::SeqCst) {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = fs::remove_file(&part_path);
                    {
                        let mut guard = state.inner.lock().expect("updater mutex poisoned");
                        guard.phase = "available".to_string();
                        guard.downloaded_bytes = 0;
                        guard.error = None;
                    }
                    state.busy_download.store(false, AtomicOrdering::SeqCst);
                    emit(state.snapshot());
                    return;
                }
                if let Ok(meta) = fs::metadata(&part_path) {
                    let bytes = meta.len();
                    let changed = {
                        let mut guard = state.inner.lock().expect("updater mutex poisoned");
                        if guard.downloaded_bytes != bytes {
                            guard.downloaded_bytes = bytes;
                            true
                        } else {
                            false
                        }
                    };
                    if changed {
                        emit(state.snapshot());
                    }
                }
                match child.try_wait() {
                    Ok(Some(status)) => break Ok(status),
                    Ok(None) => thread::sleep(Duration::from_millis(120)),
                    Err(error) => break Err(format!("Download monitor failed: {error}")),
                }
            };

            let exit_status = match status {
                Ok(status) => status,
                Err(error) => {
                    let _ = fs::remove_file(&part_path);
                    state.finish_download_error(error, &emit);
                    return;
                }
            };

            if !exit_status.success() {
                let mut stderr_text = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    use std::io::Read;
                    let _ = stderr.read_to_string(&mut stderr_text);
                }
                let _ = fs::remove_file(&part_path);
                let msg = stderr_text.trim();
                state.finish_download_error(
                    if msg.is_empty() {
                        "Failed to download update installer.".to_string()
                    } else {
                        msg.to_string()
                    },
                    &emit,
                );
                return;
            }

            let downloaded_len = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
            {
                let mut guard = state.inner.lock().expect("updater mutex poisoned");
                guard.phase = "verifying".to_string();
                guard.downloaded_bytes = downloaded_len;
                if guard.total_bytes < downloaded_len {
                    guard.total_bytes = downloaded_len;
                }
            }
            emit(state.snapshot());

            let Some(checksum_url) = release.checksum_url.as_deref() else {
                let _ = fs::remove_file(&part_path);
                state.finish_download_error(
                    "Release does not provide a SHA-256 checksum. Installation was cancelled for safety."
                        .to_string(),
                    &emit,
                );
                return;
            };

            let checksum_text = match fetch_text_with_curl(checksum_url, &current_version, 15) {
                Ok(text) => text,
                Err(error) => {
                    let _ = fs::remove_file(&part_path);
                    state.finish_download_error(
                        format!("Could not download checksum file: {error}"),
                        &emit,
                    );
                    return;
                }
            };

            let Some(expected_sha) = parse_sha256_for_asset(
                &checksum_text,
                &asset_name,
                release.checksum_source.as_deref(),
            ) else {
                let _ = fs::remove_file(&part_path);
                state.finish_download_error(
                    "Could not find a valid SHA-256 checksum for this installer.".to_string(),
                    &emit,
                );
                return;
            };

            let actual_sha = match compute_file_sha256(&part_path) {
                Ok(hash) => hash,
                Err(error) => {
                    let _ = fs::remove_file(&part_path);
                    state.finish_download_error(error, &emit);
                    return;
                }
            };

            if actual_sha != expected_sha {
                let _ = fs::remove_file(&part_path);
                state.finish_download_error(
                    "Checksum verification failed. The downloaded file was removed for safety."
                        .to_string(),
                    &emit,
                );
                return;
            }

            let _ = fs::remove_file(&final_path);
            if let Err(error) = fs::rename(&part_path, &final_path) {
                let _ = fs::remove_file(&part_path);
                state.finish_download_error(
                    format!("Could not finalize downloaded installer: {error}"),
                    &emit,
                );
                return;
            }

            let ready_snapshot = {
                let mut guard = state.inner.lock().expect("updater mutex poisoned");
                guard.phase = "ready".to_string();
                guard.download_path = Some(final_path.to_string_lossy().into_owned());
                guard.verified_sha256 = Some(actual_sha);
                guard.error = None;
                guard.clone()
            };
            state.busy_download.store(false, AtomicOrdering::SeqCst);
            emit(ready_snapshot);
        });

        Ok(self.snapshot())
    }

    fn finish_download_error<F>(&self, error: String, emit: &F)
    where
        F: Fn(UpdateStateSnapshot),
    {
        let snapshot = {
            let mut guard = self.inner.lock().expect("updater mutex poisoned");
            guard.phase = "error".to_string();
            guard.error = Some(error);
            guard.clone()
        };
        self.busy_download.store(false, AtomicOrdering::SeqCst);
        emit(snapshot);
    }

    pub fn prepare_install(&self, prefer_open_dmg: bool) -> Result<String, String> {
        let snapshot = self.snapshot();
        if snapshot.homebrew_managed {
            return Err(
                "Omatelier is managed by Homebrew. Run `brew upgrade --cask omatelier` to update."
                    .to_string(),
            );
        }
        if snapshot.phase != "ready" {
            return Err("No verified update is ready to install.".to_string());
        }
        let Some(dmg_path_str) = snapshot.download_path else {
            return Err("Downloaded installer file is missing.".to_string());
        };
        let dmg_path = PathBuf::from(&dmg_path_str);
        if !dmg_path.is_file() {
            return Err("Downloaded installer file could not be found.".to_string());
        }

        if prefer_open_dmg || !can_auto_install(snapshot.homebrew_managed) {
            Command::new("/usr/bin/open")
                .arg(&dmg_path)
                .spawn()
                .map_err(|error| format!("Could not open installer image: {error}"))?;
            return Ok("opened_dmg".to_string());
        }

        let target_app = current_app_bundle_path()
            .ok_or_else(|| "Could not determine installed application bundle.".to_string())?;
        let parent_dir = target_app
            .parent()
            .ok_or_else(|| "Invalid application bundle location.".to_string())?;

        if let Ok(mut guard) = self.inner.lock() {
            guard.phase = "installing".to_string();
            guard.error = None;
        }

        let pid = std::process::id();
        let mount_point = update_cache_dir().join(format!("mount-{pid}"));
        let _ = fs::remove_dir_all(&mount_point);
        if let Err(error) = fs::create_dir_all(&mount_point) {
            return Err(format!("Could not prepare mount point: {error}"));
        }

        let attach_output = Command::new("/usr/bin/hdiutil")
            .args(["attach", "-nobrowse", "-readonly", "-mountpoint"])
            .arg(&mount_point)
            .arg(&dmg_path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .map_err(|error| format!("Could not run hdiutil: {error}"))?;
        if !attach_output.status.success() {
            let _ = fs::remove_dir_all(&mount_point);
            let stderr = String::from_utf8_lossy(&attach_output.stderr);
            return Err(format!("Could not mount update image: {}", stderr.trim()));
        }

        let source_app = mount_point.join("Omatelier.app");
        let source_bin = source_app.join("Contents").join("MacOS").join("omatelier");
        let source_plist = source_app.join("Contents").join("Info.plist");
        if !source_bin.is_file() || !source_plist.is_file() {
            let _ = Command::new("/usr/bin/hdiutil")
                .args(["detach", "-quiet"])
                .arg(&mount_point)
                .status();
            let _ = fs::remove_dir_all(&mount_point);
            return Err("Update image does not contain a valid Omatelier.app bundle.".to_string());
        }

        let staging_app = parent_dir.join(format!(".Omatelier.app.update.{pid}"));
        let backup_app = parent_dir.join(format!(".Omatelier.app.backup.{pid}"));
        let _ = fs::remove_dir_all(&staging_app);
        let _ = fs::remove_dir_all(&backup_app);

        let ditto_status = Command::new("/usr/bin/ditto")
            .arg(&source_app)
            .arg(&staging_app)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output();

        let _ = Command::new("/usr/bin/hdiutil")
            .args(["detach", "-quiet"])
            .arg(&mount_point)
            .status();
        let _ = fs::remove_dir_all(&mount_point);

        match ditto_status {
            Ok(out) if out.status.success() => {}
            Ok(out) => {
                let _ = fs::remove_dir_all(&staging_app);
                let stderr = String::from_utf8_lossy(&out.stderr);
                return Err(format!("Could not stage updated app: {}", stderr.trim()));
            }
            Err(error) => {
                let _ = fs::remove_dir_all(&staging_app);
                return Err(format!("Could not run ditto: {error}"));
            }
        }

        let script = format!(
            "PID={pid}\nTARGET={target}\nSTAGING={staging}\nBACKUP={backup}\nDMG={dmg}\n\
            for _ in $(seq 1 100); do\n  if ! kill -0 \"$PID\" 2>/dev/null; then break; fi\n  sleep 0.1\ndone\n\
            if [ -e \"$TARGET\" ]; then\n  mv \"$TARGET\" \"$BACKUP\" || {{ rm -rf \"$STAGING\"; exit 1; }}\nfi\n\
            if mv \"$STAGING\" \"$TARGET\"; then\n  rm -rf \"$BACKUP\" \"$DMG\"\n  /usr/bin/open -n \"$TARGET\"\nelse\n  if [ -e \"$BACKUP\" ]; then mv \"$BACKUP\" \"$TARGET\"; fi\n  /usr/bin/open -n \"$TARGET\"\n  exit 1\nfi\n",
            target = shell_escape(&target_app.to_string_lossy()),
            staging = shell_escape(&staging_app.to_string_lossy()),
            backup = shell_escape(&backup_app.to_string_lossy()),
            dmg = shell_escape(&dmg_path.to_string_lossy()),
        );

        Command::new("/bin/sh")
            .args(["-c", &script])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| {
                let _ = fs::remove_dir_all(&staging_app);
                format!("Could not launch update helper: {error}")
            })?;

        Ok("restarting".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_compares_semver() {
        assert!(parse_semver("0.8.0") > parse_semver("0.7.0"));
        assert!(parse_semver("v1.0.0") > parse_semver("v0.9.9"));
        assert!(parse_semver("1.0.0") > parse_semver("1.0.0-beta.1"));
        assert!(parse_semver("1.0.0-beta.10") > parse_semver("1.0.0-beta.2"));
        assert!(parse_semver("1.0.0-rc.1") > parse_semver("1.0.0-beta.9"));
        assert_eq!(parse_semver("v0.7.0+build.1"), parse_semver("0.7.0"));
        assert_eq!(parse_semver("invalid"), None);
    }

    #[test]
    fn selects_matching_release_by_channel() {
        let releases = vec![
            GhRelease {
                tag_name: "v0.8.0-beta.1".to_string(),
                name: Some("Beta 1".to_string()),
                body: Some("Notes".to_string()),
                html_url: "https://example.com/beta".to_string(),
                published_at: None,
                draft: Some(false),
                prerelease: Some(true),
                assets: vec![],
            },
            GhRelease {
                tag_name: "v0.7.5".to_string(),
                name: Some("0.7.5".to_string()),
                body: Some("Stable notes".to_string()),
                html_url: "https://example.com/stable".to_string(),
                published_at: None,
                draft: Some(false),
                prerelease: Some(false),
                assets: vec![
                    GhAsset {
                        name: format!("ohmyagent-0.7.5-{}", expected_dmg_suffix()),
                        browser_download_url: "https://example.com/app.dmg".to_string(),
                        size: Some(1024),
                    },
                    GhAsset {
                        name: format!("ohmyagent-0.7.5-{}.sha256", expected_dmg_suffix()),
                        browser_download_url: "https://example.com/app.dmg.sha256".to_string(),
                        size: Some(80),
                    },
                ],
            },
            GhRelease {
                tag_name: "v0.9.0".to_string(),
                name: Some("Draft".to_string()),
                body: None,
                html_url: "https://example.com/draft".to_string(),
                published_at: None,
                draft: Some(true),
                prerelease: Some(false),
                assets: vec![],
            },
        ];

        let stable = select_release(releases.clone(), "0.7.0", false).expect("stable release");
        assert_eq!(stable.version, "0.7.5");
        assert_eq!(stable.checksum_source.as_deref(), Some("asset"));

        let beta = select_release(releases, "0.7.0", true).expect("beta release");
        assert_eq!(beta.version, "0.8.0-beta.1");
    }

    #[test]
    fn parses_sha256_sidecar_and_sums_file() {
        let hash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        let sidecar = format!("{hash}  ohmyagent-0.8.0-darwin-arm64.dmg\n");
        assert_eq!(
            parse_sha256_for_asset(&sidecar, "ohmyagent-0.8.0-darwin-arm64.dmg", Some("asset")),
            Some(hash.to_string())
        );
        let sums = format!(
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  other.tar.gz\n{hash} *ohmyagent-0.8.0-darwin-arm64.dmg\n"
        );
        assert_eq!(
            parse_sha256_for_asset(
                &sums,
                "ohmyagent-0.8.0-darwin-arm64.dmg",
                Some("sha256sums")
            ),
            Some(hash.to_string())
        );
        assert_eq!(
            parse_sha256_for_asset(&sums, "missing.dmg", Some("sha256sums")),
            None
        );
    }
}
