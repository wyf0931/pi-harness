use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DEFAULT_FEED_URL: &str = "https://github.com/wyf0931/pi-harness/releases.atom";
const DEFAULT_RELEASES_URL: &str = "https://github.com/wyf0931/pi-harness/releases";
const DEFAULT_DOWNLOAD_BASE_URL: &str = "https://github.com/wyf0931/pi-harness/releases/download";
const BACKGROUND_CHECK_INTERVAL_SECS: u64 = 30 * 60;
const CACHE_STATE_FILE: &str = "state.json";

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

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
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

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StaticUpdateManifest {
    version: Option<String>,
    tag: Option<String>,
    tag_name: Option<String>,
    name: Option<String>,
    body: Option<String>,
    notes: Option<String>,
    html_url: Option<String>,
    url: Option<String>,
    published_at: Option<String>,
    prerelease: Option<bool>,
    asset_name: Option<String>,
    asset_url: Option<String>,
    asset_size: Option<u64>,
    checksum_url: Option<String>,
    checksum_source: Option<String>,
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
    pub error_code: Option<String>,
    pub retry_after_at: Option<u64>,
    pub can_auto_install: bool,
    pub releases_url: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedUpdateCache {
    channel: Option<String>,
    feed_url: Option<String>,
    etag: Option<String>,
    checked_at: Option<u64>,
    release: Option<UpdateReleaseInfo>,
    retry_after_at: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct UpdateError {
    code: &'static str,
    message: String,
    retry_after_at: Option<u64>,
}

impl UpdateError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            retry_after_at: None,
        }
    }

    fn rate_limit(retry_after_at: Option<u64>) -> Self {
        Self {
            code: "rate_limit",
            message: "Update checks are temporarily rate-limited. Please retry later or download from Releases."
                .to_string(),
            retry_after_at,
        }
    }
}

#[derive(Clone, Debug, Default)]
struct HttpHeaders {
    etag: Option<String>,
    content_type: Option<String>,
    ratelimit_remaining: Option<u64>,
    ratelimit_reset: Option<u64>,
    retry_after: Option<u64>,
}

struct HttpResponse {
    status: u16,
    headers: HttpHeaders,
    body: String,
}

pub struct UpdaterState {
    inner: Mutex<UpdateStateSnapshot>,
    cache: Mutex<PersistedUpdateCache>,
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

fn update_feed_url() -> String {
    std::env::var("OMATELIER_UPDATE_API_URL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_FEED_URL.to_string())
}

fn cache_state_path() -> PathBuf {
    update_cache_dir().join(CACHE_STATE_FILE)
}

fn load_persisted_cache() -> PersistedUpdateCache {
    let path = cache_state_path();
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_persisted_cache(cache: &PersistedUpdateCache) {
    let dir = update_cache_dir();
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(json) = serde_json::to_string_pretty(cache) {
        let _ = fs::write(dir.join(CACHE_STATE_FILE), json);
    }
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

fn normalize_tag_version(tag: &str) -> String {
    tag.trim()
        .strip_prefix('v')
        .or_else(|| tag.trim().strip_prefix('V'))
        .unwrap_or(tag.trim())
        .to_string()
}

fn select_manifest_release(
    manifest: StaticUpdateManifest,
    current_version: &str,
    include_prerelease: bool,
) -> Option<UpdateReleaseInfo> {
    let raw_tag = manifest.tag_name.or(manifest.tag).or_else(|| {
        manifest.version.clone().map(|v| {
            if v.starts_with('v') || v.starts_with('V') {
                v
            } else {
                format!("v{v}")
            }
        })
    })?;
    let ver = parse_semver(&raw_tag)?;
    let current = parse_semver(current_version)?;
    let is_pre = manifest.prerelease.unwrap_or(!ver.prerelease.is_empty());
    if !include_prerelease && is_pre {
        return None;
    }
    if ver <= current {
        return None;
    }
    let clean_version = normalize_tag_version(&raw_tag);
    let suffix = expected_dmg_suffix();
    let default_asset_name = format!("ohmyagent-{clean_version}-{suffix}");
    let html_url = manifest
        .html_url
        .or(manifest.url)
        .unwrap_or_else(|| format!("{DEFAULT_RELEASES_URL}/tag/{raw_tag}"));
    let download_base = derive_download_base_url(&html_url);
    let asset_name = manifest
        .asset_name
        .filter(|s| !s.trim().is_empty())
        .or(Some(default_asset_name));
    let asset_url = manifest
        .asset_url
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            asset_name
                .as_deref()
                .map(|name| format!("{download_base}/{raw_tag}/{name}"))
        });
    let (checksum_url, checksum_source) =
        match manifest.checksum_url.filter(|s| !s.trim().is_empty()) {
            Some(url) => (
                Some(url),
                manifest
                    .checksum_source
                    .or_else(|| Some("asset".to_string())),
            ),
            None => match asset_url.as_deref() {
                Some(url) => (Some(format!("{url}.sha256")), Some("asset".to_string())),
                None => (None, None),
            },
        };
    Some(UpdateReleaseInfo {
        version: clean_version.clone(),
        tag_name: raw_tag,
        name: manifest
            .name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("Omatelier {clean_version}")),
        body: manifest.body.or(manifest.notes).unwrap_or_default(),
        html_url,
        published_at: manifest.published_at,
        prerelease: is_pre,
        asset_name,
        asset_url,
        asset_size: manifest.asset_size,
        checksum_url,
        checksum_source,
    })
}

fn derive_download_base_url(html_url: &str) -> String {
    if let Some((prefix, _)) = html_url.split_once("/releases/tag/") {
        return format!("{prefix}/releases/download");
    }
    DEFAULT_DOWNLOAD_BASE_URL.to_string()
}

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

fn html_to_plain_text(html: &str) -> String {
    let decoded = decode_html_entities(html);
    let mut out = String::with_capacity(decoded.len());
    let mut chars = decoded.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '<' {
            let mut tag = String::new();
            for next in chars.by_ref() {
                if next == '>' {
                    break;
                }
                tag.push(next);
            }
            let lower = tag.trim().to_ascii_lowercase();
            if lower.starts_with("br")
                || lower == "/p"
                || lower == "/li"
                || lower == "/h1"
                || lower == "/h2"
                || lower == "/h3"
                || lower == "/h4"
                || lower == "/div"
            {
                if !out.ends_with('\n') {
                    out.push('\n');
                }
            } else if lower.starts_with("li") && !lower.starts_with("link") {
                if !out.ends_with('\n') && !out.is_empty() {
                    out.push('\n');
                }
                out.push_str("- ");
            }
        } else {
            out.push(ch);
        }
    }
    let mut lines = Vec::new();
    let mut last_empty = true;
    for line in out.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if !last_empty {
                lines.push(String::new());
                last_empty = true;
            }
        } else {
            lines.push(trimmed.to_string());
            last_empty = false;
        }
    }
    lines.join("\n").trim().to_string()
}

fn extract_xml_tag_text(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let start = block.find(&open)?;
    let rest = &block[start + open.len()..];
    let gt = rest.find('>')?;
    let inner_start = &rest[gt + 1..];
    let end = inner_start.find(&close)?;
    Some(inner_start[..end].to_string())
}

fn extract_atom_link_href(block: &str) -> Option<String> {
    let mut rest = block;
    while let Some(pos) = rest.find("<link") {
        let after = &rest[pos + 5..];
        let end = after.find('>')?;
        let attrs = &after[..end];
        if let Some(href_pos) = attrs.find("href=\"") {
            let val = &attrs[href_pos + 6..];
            if let Some(close) = val.find('"') {
                return Some(decode_html_entities(&val[..close]));
            }
        }
        rest = &after[end + 1..];
    }
    None
}

fn parse_atom_releases(xml: &str) -> Vec<GhRelease> {
    let suffix = expected_dmg_suffix();
    let mut releases = Vec::new();
    let mut rest = xml;
    while let Some(entry_start) = rest.find("<entry") {
        let after_start = &rest[entry_start..];
        let Some(entry_end) = after_start.find("</entry>") else {
            break;
        };
        let entry = &after_start[..entry_end + "</entry>".len()];
        rest = &after_start[entry_end + "</entry>".len()..];

        let title = extract_xml_tag_text(entry, "title")
            .map(|s| decode_html_entities(s.trim()))
            .unwrap_or_default();
        let html_url = extract_atom_link_href(entry).unwrap_or_default();
        let id = extract_xml_tag_text(entry, "id")
            .map(|s| decode_html_entities(s.trim()))
            .unwrap_or_default();
        let tag_name = html_url
            .split_once("/releases/tag/")
            .map(|(_, tag)| {
                tag.split(['?', '#'])
                    .next()
                    .unwrap_or(tag)
                    .trim()
                    .to_string()
            })
            .filter(|s| !s.is_empty())
            .or_else(|| {
                id.rsplit('/')
                    .next()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or_else(|| title.clone());
        if tag_name.is_empty() {
            continue;
        }
        let Some(ver) = parse_semver(&tag_name) else {
            continue;
        };
        let clean_version = normalize_tag_version(&tag_name);
        let download_base = derive_download_base_url(&html_url);
        let asset_name = format!("ohmyagent-{clean_version}-{suffix}");
        let asset_url = format!("{download_base}/{tag_name}/{asset_name}");
        let body = extract_xml_tag_text(entry, "content")
            .map(|raw| html_to_plain_text(&decode_html_entities(&raw)))
            .unwrap_or_default();
        let published_at = extract_xml_tag_text(entry, "updated")
            .or_else(|| extract_xml_tag_text(entry, "published"))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        releases.push(GhRelease {
            tag_name: tag_name.clone(),
            name: if title.is_empty() { None } else { Some(title) },
            body: Some(body),
            html_url: if html_url.is_empty() {
                format!("{DEFAULT_RELEASES_URL}/tag/{tag_name}")
            } else {
                html_url
            },
            published_at,
            draft: Some(false),
            prerelease: Some(!ver.prerelease.is_empty()),
            assets: vec![
                GhAsset {
                    name: asset_name.clone(),
                    browser_download_url: asset_url.clone(),
                    size: None,
                },
                GhAsset {
                    name: format!("{asset_name}.sha256"),
                    browser_download_url: format!("{asset_url}.sha256"),
                    size: None,
                },
            ],
        });
    }
    releases
}

fn parse_update_feed(
    body: &str,
    content_type: Option<&str>,
    current_version: &str,
    include_prerelease: bool,
) -> Result<Option<UpdateReleaseInfo>, UpdateError> {
    let trimmed = body.trim_start();
    let looks_like_xml = trimmed.starts_with('<')
        || content_type
            .map(|ct| {
                let lower = ct.to_ascii_lowercase();
                lower.contains("atom") || lower.contains("xml")
            })
            .unwrap_or(false);
    if looks_like_xml {
        if !trimmed.contains("<feed") && !trimmed.contains("<entry") {
            return Err(UpdateError::new(
                "parse",
                "Could not parse release feed metadata.",
            ));
        }
        let releases = parse_atom_releases(trimmed);
        return Ok(select_release(
            releases,
            current_version,
            include_prerelease,
        ));
    }
    if trimmed.starts_with('[') {
        let releases: Vec<GhRelease> = serde_json::from_str(trimmed)
            .map_err(|_| UpdateError::new("parse", "Could not parse release metadata."))?;
        return Ok(select_release(
            releases,
            current_version,
            include_prerelease,
        ));
    }
    if trimmed.starts_with('{') {
        let manifest: StaticUpdateManifest = serde_json::from_str(trimmed)
            .map_err(|_| UpdateError::new("parse", "Could not parse update manifest."))?;
        return Ok(select_manifest_release(
            manifest,
            current_version,
            include_prerelease,
        ));
    }
    Err(UpdateError::new(
        "parse",
        "Could not parse release metadata.",
    ))
}

fn parse_http_headers(raw: &str) -> HttpHeaders {
    let mut last_block: &str = "";
    for block in raw.split("\r\n\r\n") {
        let trimmed = block.trim();
        if trimmed.starts_with("HTTP/") {
            last_block = trimmed;
        }
    }
    if last_block.is_empty() {
        for block in raw.split("\n\n") {
            let trimmed = block.trim();
            if trimmed.starts_with("HTTP/") {
                last_block = trimmed;
            }
        }
    }
    let mut headers = HttpHeaders::default();
    for line in last_block.lines().skip(1) {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let key = name.trim().to_ascii_lowercase();
        let val = value.trim();
        match key.as_str() {
            "etag" if !val.is_empty() => headers.etag = Some(val.to_string()),
            "content-type" if !val.is_empty() => headers.content_type = Some(val.to_string()),
            "x-ratelimit-remaining" => headers.ratelimit_remaining = val.parse::<u64>().ok(),
            "x-ratelimit-reset" => headers.ratelimit_reset = val.parse::<u64>().ok(),
            "retry-after" => headers.retry_after = val.parse::<u64>().ok(),
            _ => {}
        }
    }
    headers
}

fn classify_http_error(status: u16, headers: &HttpHeaders, body: &str, now: u64) -> UpdateError {
    let lower_body = body.to_ascii_lowercase();
    let is_rate_limited = status == 429
        || (status == 403
            && (headers.ratelimit_remaining == Some(0) || lower_body.contains("rate limit")));
    if is_rate_limited {
        let retry_after_at = headers
            .ratelimit_reset
            .filter(|ts| *ts > 0)
            .or_else(|| headers.retry_after.map(|secs| now.saturating_add(secs)));
        return UpdateError::rate_limit(retry_after_at);
    }
    match status {
        404 => UpdateError::new("http", "Release metadata was not found (HTTP 404)."),
        500..=599 => UpdateError::new(
            "http",
            format!("Update server returned a temporary error (HTTP {status})."),
        ),
        _ => UpdateError::new("http", format!("Update request failed (HTTP {status}).")),
    }
}

fn classify_curl_failure(exit_code: Option<i32>) -> UpdateError {
    match exit_code {
        Some(28) => UpdateError::new("timeout", "Update check timed out. Please try again."),
        Some(6 | 7 | 35 | 52 | 56) => UpdateError::new(
            "network",
            "Could not reach the update server. Check your network connection.",
        ),
        _ => UpdateError::new(
            "network",
            "Network request failed while checking for updates.",
        ),
    }
}

fn fetch_http_with_curl(
    url: &str,
    current_version: &str,
    timeout_secs: u64,
    if_none_match: Option<&str>,
    accept: &str,
) -> Result<HttpResponse, UpdateError> {
    let pid = std::process::id();
    let stamp = unix_now();
    let temp_dir = std::env::temp_dir();
    let header_path = temp_dir.join(format!("omatelier-update-headers-{pid}-{stamp}.tmp"));
    let body_path = temp_dir.join(format!("omatelier-update-body-{pid}-{stamp}.tmp"));

    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args(["-sSL", "--max-time", &timeout_secs.to_string(), "-D"])
        .arg(&header_path)
        .arg("-o")
        .arg(&body_path)
        .args([
            "-w",
            "%{http_code}",
            "-H",
            &format!("Accept: {accept}"),
            "-H",
            &format!("User-Agent: Omatelier/{current_version}"),
        ]);
    if let Some(etag) = if_none_match {
        let trimmed = etag.trim();
        if !trimmed.is_empty() {
            cmd.args(["-H", &format!("If-None-Match: {trimmed}")]);
        }
    }
    let output = cmd
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output();

    let raw_headers = fs::read_to_string(&header_path).unwrap_or_default();
    let raw_body = fs::read(&body_path).unwrap_or_default();
    let _ = fs::remove_file(&header_path);
    let _ = fs::remove_file(&body_path);

    let output = output.map_err(|_| {
        UpdateError::new("network", "Could not run network client for update check.")
    })?;
    if !output.status.success() {
        return Err(classify_curl_failure(output.status.code()));
    }
    let status = String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<u16>()
        .unwrap_or(0);
    let headers = parse_http_headers(&raw_headers);
    let body = String::from_utf8(raw_body)
        .map_err(|_| UpdateError::new("parse", "Invalid UTF-8 response from update server."))?;
    Ok(HttpResponse {
        status,
        headers,
        body,
    })
}

fn fetch_text_with_curl(
    url: &str,
    current_version: &str,
    timeout_secs: u64,
) -> Result<String, String> {
    let response = fetch_http_with_curl(url, current_version, timeout_secs, None, "*/*")
        .map_err(|err| err.message)?;
    if !(200..300).contains(&response.status) {
        return Err(classify_http_error(
            response.status,
            &response.headers,
            &response.body,
            unix_now(),
        )
        .message);
    }
    Ok(response.body)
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
        let current_version = current_app_version(package_version);
        let persisted = load_persisted_cache();
        let channel = persisted
            .channel
            .clone()
            .filter(|c| c == "beta" || c == "stable")
            .unwrap_or_else(|| "stable".to_string());
        let valid_release = persisted.release.clone().filter(|rel| {
            matches!(
                (parse_semver(&rel.version), parse_semver(&current_version)),
                (Some(r), Some(c)) if r > c
            )
        });
        let phase = if valid_release.is_some() {
            "available"
        } else if persisted.checked_at.is_some() {
            "upToDate"
        } else {
            "idle"
        };
        let total_bytes = valid_release
            .as_ref()
            .and_then(|r| r.asset_size)
            .unwrap_or(0);
        Self {
            inner: Mutex::new(UpdateStateSnapshot {
                phase: phase.to_string(),
                current_version,
                channel,
                homebrew_managed,
                checked_at: persisted.checked_at,
                release: valid_release,
                downloaded_bytes: 0,
                total_bytes,
                download_path: None,
                verified_sha256: None,
                error: None,
                error_code: None,
                retry_after_at: persisted.retry_after_at.filter(|ts| *ts > unix_now()),
                can_auto_install: can_auto_install(homebrew_managed),
                releases_url: DEFAULT_RELEASES_URL.to_string(),
            }),
            cache: Mutex::new(persisted),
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
        let mut changed = false;
        if let Ok(mut guard) = self.inner.lock() {
            if guard.channel != normalized {
                changed = true;
                guard.channel = normalized.to_string();
                guard.error = None;
                guard.error_code = None;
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
        if changed {
            if let Ok(mut cache) = self.cache.lock() {
                cache.channel = Some(normalized.to_string());
                cache.etag = None;
                cache.release = None;
                cache.checked_at = None;
                save_persisted_cache(&cache);
            }
        }
        self.snapshot()
    }

    pub fn check_for_updates_if_due<F>(&self, emit: F) -> UpdateStateSnapshot
    where
        F: Fn(UpdateStateSnapshot) + Send + Sync + 'static,
    {
        let now = unix_now();
        let should_skip = {
            let cache = self.cache.lock().expect("updater cache mutex poisoned");
            if let Some(reset_at) = cache.retry_after_at {
                if now < reset_at {
                    true
                } else {
                    false
                }
            } else if let Some(checked_at) = cache.checked_at {
                now.saturating_sub(checked_at) < BACKGROUND_CHECK_INTERVAL_SECS
            } else {
                false
            }
        };
        if should_skip {
            return self.snapshot();
        }
        self.check_for_updates(emit)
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
        let now = unix_now();
        let feed_url = update_feed_url();
        let (current_version, channel, cached_etag, active_retry_after) = {
            let guard = self.inner.lock().expect("updater mutex poisoned");
            let cache = self.cache.lock().expect("updater cache mutex poisoned");
            let etag = if cache.feed_url.as_deref() == Some(feed_url.as_str())
                && cache.channel.as_deref() == Some(guard.channel.as_str())
            {
                cache.etag.clone()
            } else {
                None
            };
            let retry_after = cache.retry_after_at.filter(|ts| *ts > now);
            (
                guard.current_version.clone(),
                guard.channel.clone(),
                etag,
                retry_after,
            )
        };

        if let Some(reset_at) = active_retry_after {
            let err = UpdateError::rate_limit(Some(reset_at));
            let snapshot = {
                let mut guard = self.inner.lock().expect("updater mutex poisoned");
                guard.phase = "error".to_string();
                guard.error = Some(err.message);
                guard.error_code = Some(err.code.to_string());
                guard.retry_after_at = Some(reset_at);
                guard.clone()
            };
            self.busy_check.store(false, AtomicOrdering::SeqCst);
            emit(snapshot.clone());
            return snapshot;
        }

        {
            let mut guard = self.inner.lock().expect("updater mutex poisoned");
            guard.phase = "checking".to_string();
            guard.error = None;
            guard.error_code = None;
            guard.retry_after_at = None;
            guard.homebrew_managed = detect_homebrew_managed();
            guard.can_auto_install = can_auto_install(guard.homebrew_managed);
        }
        emit(self.snapshot());

        let include_pre = channel == "beta";
        let accept = if feed_url.ends_with(".atom") || feed_url.ends_with(".xml") {
            "application/atom+xml, application/xml;q=0.9, */*;q=0.8"
        } else {
            "application/json, application/atom+xml;q=0.9, */*;q=0.8"
        };

        let result = fetch_http_with_curl(
            &feed_url,
            &current_version,
            15,
            cached_etag.as_deref(),
            accept,
        )
        .and_then(|resp| {
            if resp.status == 304 {
                return Ok((None, resp.headers.etag.or(cached_etag), true));
            }
            if !(200..300).contains(&resp.status) {
                return Err(classify_http_error(
                    resp.status,
                    &resp.headers,
                    &resp.body,
                    unix_now(),
                ));
            }
            let release = parse_update_feed(
                &resp.body,
                resp.headers.content_type.as_deref(),
                &current_version,
                include_pre,
            )?;
            Ok((release, resp.headers.etag, false))
        });

        let checked_at = unix_now();
        let final_snapshot = {
            let mut guard = self.inner.lock().expect("updater mutex poisoned");
            let mut cache = self.cache.lock().expect("updater cache mutex poisoned");
            guard.checked_at = Some(checked_at);
            guard.homebrew_managed = detect_homebrew_managed();
            guard.can_auto_install = can_auto_install(guard.homebrew_managed);
            match result {
                Ok((_unused, new_etag, true)) => {
                    // HTTP 304 Not Modified: retain existing release / upToDate state.
                    cache.channel = Some(channel);
                    cache.feed_url = Some(feed_url);
                    cache.etag = new_etag;
                    cache.checked_at = Some(checked_at);
                    cache.retry_after_at = None;
                    save_persisted_cache(&cache);
                    guard.error = None;
                    guard.error_code = None;
                    guard.retry_after_at = None;
                    guard.phase = if guard.release.is_some() {
                        "available".to_string()
                    } else {
                        "upToDate".to_string()
                    };
                }
                Ok((Some(release), new_etag, false)) => {
                    cache.channel = Some(channel);
                    cache.feed_url = Some(feed_url);
                    cache.etag = new_etag;
                    cache.checked_at = Some(checked_at);
                    cache.release = Some(release.clone());
                    cache.retry_after_at = None;
                    save_persisted_cache(&cache);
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
                    guard.error_code = None;
                    guard.retry_after_at = None;
                }
                Ok((None, new_etag, false)) => {
                    cache.channel = Some(channel);
                    cache.feed_url = Some(feed_url);
                    cache.etag = new_etag;
                    cache.checked_at = Some(checked_at);
                    cache.release = None;
                    cache.retry_after_at = None;
                    save_persisted_cache(&cache);
                    guard.phase = "upToDate".to_string();
                    guard.release = None;
                    guard.downloaded_bytes = 0;
                    guard.total_bytes = 0;
                    guard.download_path = None;
                    guard.verified_sha256 = None;
                    guard.error = None;
                    guard.error_code = None;
                    guard.retry_after_at = None;
                }
                Err(error) => {
                    if error.code == "rate_limit" {
                        cache.retry_after_at = error.retry_after_at;
                        save_persisted_cache(&cache);
                    }
                    guard.phase = "error".to_string();
                    guard.error = Some(error.message);
                    guard.error_code = Some(error.code.to_string());
                    guard.retry_after_at = error.retry_after_at;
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
            guard.error_code = Some("download".to_string());
            guard.retry_after_at = None;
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

    #[test]
    fn parses_atom_feed_and_selects_by_channel() {
        let atom = r#"<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from pi-harness</title>
  <entry>
    <id>tag:github.com,2008:Repository/1479216568/v0.9.0-beta.1</id>
    <updated>2026-12-24T08:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/wyf0931/pi-harness/releases/tag/v0.9.0-beta.1"/>
    <title>v0.9.0-beta.1</title>
    <content type="html">&lt;h3&gt;Beta&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Preview &amp;amp; fix&lt;/li&gt;&lt;/ul&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/1479216568/v0.8.0</id>
    <updated>2026-12-23T05:29:51Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/wyf0931/pi-harness/releases/tag/v0.8.0"/>
    <title>v0.8.0</title>
    <content type="html">&lt;h3&gt;Added&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Non-API update source&lt;/li&gt;&lt;/ul&gt;</content>
  </entry>
</feed>"#;

        let stable = parse_update_feed(atom, Some("application/atom+xml"), "0.7.0", false)
            .expect("parse atom")
            .expect("stable release");
        assert_eq!(stable.version, "0.8.0");
        assert_eq!(stable.tag_name, "v0.8.0");
        assert!(!stable.prerelease);
        assert_eq!(
            stable.asset_name.as_deref(),
            Some(format!("ohmyagent-0.8.0-{}", expected_dmg_suffix()).as_str())
        );
        assert_eq!(
            stable.asset_url.as_deref(),
            Some(
                format!(
                    "https://github.com/wyf0931/pi-harness/releases/download/v0.8.0/ohmyagent-0.8.0-{}",
                    expected_dmg_suffix()
                )
                .as_str()
            )
        );
        assert_eq!(
            stable.checksum_url.as_deref(),
            Some(
                format!(
                    "https://github.com/wyf0931/pi-harness/releases/download/v0.8.0/ohmyagent-0.8.0-{}.sha256",
                    expected_dmg_suffix()
                )
                .as_str()
            )
        );
        assert_eq!(stable.checksum_source.as_deref(), Some("asset"));
        assert!(stable.body.contains("Added"));
        assert!(stable.body.contains("- Non-API update source"));

        let beta = parse_update_feed(atom, Some("application/atom+xml"), "0.7.0", true)
            .expect("parse atom beta")
            .expect("beta release");
        assert_eq!(beta.version, "0.9.0-beta.1");
        assert!(beta.prerelease);
        assert!(beta.body.contains("Preview & fix"));
    }

    #[test]
    fn parses_static_manifest_json() {
        let json = r#"{
            "version": "0.8.0",
            "tagName": "v0.8.0",
            "notes": "Static manifest notes",
            "htmlUrl": "https://github.com/wyf0931/pi-harness/releases/tag/v0.8.0",
            "prerelease": false,
            "assetSize": 42000000
        }"#;
        let rel = parse_update_feed(json, Some("application/json"), "0.7.0", false)
            .expect("parse manifest")
            .expect("manifest release");
        assert_eq!(rel.version, "0.8.0");
        assert_eq!(rel.body, "Static manifest notes");
        assert_eq!(rel.asset_size, Some(42_000_000));
        assert!(rel
            .checksum_url
            .as_deref()
            .unwrap_or_default()
            .ends_with(".dmg.sha256"));
    }

    #[test]
    fn parses_headers_after_proxy_and_redirect_blocks() {
        let raw = "HTTP/1.1 200 Connection established\r\n\r\n\
HTTP/2 302 \r\nlocation: https://example.com/final\r\n\r\n\
HTTP/2 403 \r\n\
etag: W/\"abc123\"\r\n\
content-type: application/json; charset=utf-8\r\n\
x-ratelimit-remaining: 0\r\n\
x-ratelimit-reset: 1798088180\r\n\r\n";
        let headers = parse_http_headers(raw);
        assert_eq!(headers.etag.as_deref(), Some("W/\"abc123\""));
        assert_eq!(
            headers.content_type.as_deref(),
            Some("application/json; charset=utf-8")
        );
        assert_eq!(headers.ratelimit_remaining, Some(0));
        assert_eq!(headers.ratelimit_reset, Some(1_798_088_180));
    }

    #[test]
    fn classifies_rate_limit_and_network_errors_without_raw_curl() {
        let headers = HttpHeaders {
            ratelimit_remaining: Some(0),
            ratelimit_reset: Some(1_798_088_180),
            ..Default::default()
        };
        let err = classify_http_error(
            403,
            &headers,
            r#"{"message":"API rate limit exceeded for 218.33.111.4"}"#,
            1_798_087_000,
        );
        assert_eq!(err.code, "rate_limit");
        assert_eq!(err.retry_after_at, Some(1_798_088_180));
        assert!(!err.message.contains("curl:"));

        let err_429 = classify_http_error(
            429,
            &HttpHeaders {
                retry_after: Some(120),
                ..Default::default()
            },
            "",
            1_000,
        );
        assert_eq!(err_429.code, "rate_limit");
        assert_eq!(err_429.retry_after_at, Some(1_120));

        let err_500 = classify_http_error(502, &HttpHeaders::default(), "bad gateway", 1_000);
        assert_eq!(err_500.code, "http");
        assert!(err_500.message.contains("502"));

        let err_timeout = classify_curl_failure(Some(28));
        assert_eq!(err_timeout.code, "timeout");
        assert!(!err_timeout.message.contains("curl:"));

        let err_net = classify_curl_failure(Some(7));
        assert_eq!(err_net.code, "network");
        assert!(!err_net.message.contains("curl:"));
    }
}
