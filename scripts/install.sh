#!/bin/sh
set -eu

REPO="wyf0931/pi-harness"
API_BASE="${OMA_RELEASE_API_BASE:-https://api.github.com/repos/$REPO}"

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'Omatelier install: %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "Required command not found: $1"
}

detect_platform() {
  os=$(uname -s | tr '[:upper:]' '[:lower:]')
  arch=$(uname -m)
  case "$os" in
    darwin) os="darwin" ;;
    linux) os="linux" ;;
    *) fail "Unsupported OS: $os. Currently verified platform: darwin-arm64." ;;
  esac
  case "$arch" in
    arm64|aarch64) arch="arm64" ;;
    x86_64|amd64) arch="x64" ;;
    *) fail "Unsupported architecture: $arch. Currently verified platform: darwin-arm64." ;;
  esac
  printf '%s-%s' "$os" "$arch"
}

verify_sha256() {
  file="$1"
  expected="$2"
  if command -v shasum >/dev/null 2>&1; then
    actual=$(shasum -a 256 "$file" | awk '{print $1}')
  elif command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$file" | awk '{print $1}')
  else
    fail "Neither shasum nor sha256sum is available to verify the download."
  fi
  [ "$actual" = "$expected" ] || fail "Checksum mismatch for $file (expected $expected, got $actual)."
}

need_cmd curl
need_cmd tar

platform=$(detect_platform)
if [ "$platform" != "darwin-arm64" ] && [ "${OMA_ALLOW_UNVERIFIED_PLATFORM:-0}" != "1" ]; then
  fail "Platform $platform is not yet officially verified (verified: darwin-arm64). Set OMA_ALLOW_UNVERIFIED_PLATFORM=1 to override."
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/ohmyagent-install.XXXXXX")
trap 'rm -rf "$tmp"' EXIT INT TERM

if [ -n "${OMA_VERSION:-}" ]; then
  version="${OMA_VERSION#v}"
  tag="v$version"
  release_url="${OMA_RELEASE_API_URL:-$API_BASE/releases/tags/$tag}"
elif [ "${OMA_PRERELEASE:-0}" = "1" ]; then
  release_url="${OMA_RELEASE_API_URL:-$API_BASE/releases?per_page=20}"
else
  release_url="${OMA_RELEASE_API_URL:-$API_BASE/releases/latest}"
fi

release_json="$tmp/release.json"
curl -fsSL -H "Accept: application/vnd.github+json" "$release_url" -o "$release_json"

# Parse target tag, download URL, and SHA-256 digest without requiring jq or python.
if command -v node >/dev/null 2>&1; then
  parse_cmd="node"
elif command -v bun >/dev/null 2>&1; then
  parse_cmd="bun"
elif command -v python3 >/dev/null 2>&1; then
  parse_cmd="python3"
else
  parse_cmd="awk"
fi

resolved="$tmp/resolved.env"
if [ "$parse_cmd" = "python3" ]; then
  python3 - "$release_json" "$platform" "${OMA_PRERELEASE:-0}" > "$resolved" <<'PY'
import json, re, sys
data = json.load(open(sys.argv[1], 'r', encoding='utf-8'))
platform = sys.argv[2]
allow_pre = sys.argv[3] == '1'
items = data if isinstance(data, list) else [data]
semver_re = re.compile(r'^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$')

def key(rel):
    m = semver_re.match(rel.get('tag_name', ''))
    if not m:
        return None
    pre = m.group(4)
    pre_parts = []
    if pre:
        for p in pre.split('.'):
            pre_parts.append((0, int(p), '') if p.isdigit() else (1, 0, p))
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)), 1 if not pre else 0, pre_parts)

picked = None
for rel in items:
    if rel.get('draft'):
        continue
    k = key(rel)
    if k is None:
        continue
    if not allow_pre and (rel.get('prerelease') or '-' in rel.get('tag_name', '')):
        continue
    if picked is None or k > picked[0]:
        picked = (k, rel)

if picked is None:
    sys.exit("No matching release found.")
rel = picked[1]
tag = rel['tag_name']
version = tag[1:]
name = f"ohmyagent-{version}-{platform}.tar.gz"
asset = next((a for a in rel.get('assets', []) if a.get('name') == name), None)
if not asset:
    sys.exit(f"Release {tag} does not include asset {name}.")
digest = (asset.get('digest') or '').removeprefix('sha256:')
sha_asset = next((a for a in rel.get('assets', []) if a.get('name') == name + '.sha256'), None)
print(tag)
print(version)
print(name)
print(asset['browser_download_url'])
print(digest)
print(sha_asset['browser_download_url'] if sha_asset else '')
PY
elif [ "$parse_cmd" = "node" ] || [ "$parse_cmd" = "bun" ]; then
  "$parse_cmd" -e '
const fs = require("node:fs");
const [file, platform, preFlag] = process.argv.slice(1);
const data = JSON.parse(fs.readFileSync(file, "utf8"));
const items = Array.isArray(data) ? data : [data];
const allowPre = preFlag === "1";
const re = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/;
function cmp(a, b) {
  for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return a.n[i] - b.n[i];
  if (!a.p.length && !b.p.length) return 0;
  if (!a.p.length) return 1;
  if (!b.p.length) return -1;
  const len = Math.max(a.p.length, b.p.length);
  for (let i = 0; i < len; i++) {
    const l = a.p[i], r = b.p[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    if (typeof l === "number" && typeof r === "number") return l - r;
    if (typeof l === "number") return -1;
    if (typeof r === "number") return 1;
    return l < r ? -1 : 1;
  }
  return 0;
}
const cands = [];
for (const rel of items) {
  if (rel.draft) continue;
  const m = re.exec(rel.tag_name || "");
  if (!m) continue;
  if (!allowPre && (rel.prerelease || m[4])) continue;
  const p = m[4] ? m[4].split(".").map(x => (/^\d+$/.test(x) ? Number(x) : x)) : [];
  cands.push({ rel, n: [Number(m[1]), Number(m[2]), Number(m[3])], p });
}
cands.sort((a, b) => cmp(b, a));
if (!cands.length) { console.error("No matching release found."); process.exit(1); }
const rel = cands[0].rel;
const tag = rel.tag_name;
const version = tag.slice(1);
const name = `ohmyagent-${version}-${platform}.tar.gz`;
const asset = (rel.assets || []).find(a => a.name === name);
if (!asset) { console.error(`Release ${tag} does not include asset ${name}.`); process.exit(1); }
const digest = (asset.digest || "").replace(/^sha256:/, "");
const shaAsset = (rel.assets || []).find(a => a.name === `${name}.sha256`);
console.log(tag);
console.log(version);
console.log(name);
console.log(asset.browser_download_url);
console.log(digest);
console.log(shaAsset ? shaAsset.browser_download_url : "");
' "$release_json" "$platform" "${OMA_PRERELEASE:-0}" > "$resolved"
else
  fail "One of python3, node, or bun is required to parse release metadata."
fi

{
  IFS= read -r TAG
  IFS= read -r VERSION
  IFS= read -r ASSET_NAME
  IFS= read -r DOWNLOAD_URL
  IFS= read -r DIGEST
  IFS= read -r SHA_URL
} < "$resolved"

say "Downloading Omatelier ${VERSION} (${platform})..."
archive="$tmp/$ASSET_NAME"
curl -fsSL "$DOWNLOAD_URL" -o "$archive"

expected_sha="$DIGEST"
if [ -z "$expected_sha" ] && [ -n "${SHA_URL:-}" ]; then
  expected_sha=$(curl -fsSL "$SHA_URL" | awk '{print $1}')
fi
[ -n "$expected_sha" ] || fail "Release ${TAG} is missing a SHA-256 checksum for ${ASSET_NAME}."
verify_sha256 "$archive" "$expected_sha"

tar -xzf "$archive" -C "$tmp"
"$tmp/ohmyagent/oma" install
