# Omatelier desktop (macOS)

Tauri v2 shell around the existing Bun single-file `oma` sidecar. The shell does not reimplement the Host or WebUI.

## Homebrew

The tap `wyf0931/homebrew-omatelier` distributes the app cask only. User data lives in `~/Library/Application Support/ohmyagent`.

```sh
brew tap wyf0931/omatelier
brew install --cask omatelier
brew upgrade --cask omatelier
brew uninstall --cask omatelier        # keeps user data
brew uninstall --cask --zap omatelier  # removes user data, caches, and logs
```

The app is ad-hoc signed and not notarized. Prefer right-click **Open** on first launch or `xattr -dr com.apple.quarantine /Applications/Omatelier.app`; `brew install --cask --no-quarantine omatelier` skips Gatekeeper quarantine checks and is only appropriate for a trusted release. The tap workflow updates `Casks/omatelier.rb` from the latest stable release dmg and `.sha256`; `HOMEBREW_TAP_TOKEN` in `wyf0931/pi-harness` triggers it immediately after a stable release, with an hourly tap schedule as fallback.

## Layout

- `src-tauri/src/main.rs`: window, menu (`Omatelier`, `Edit`, `Window`), hide-on-close lifecycle, Dock/single-instance reopen, native quit/update confirmation against `GET /api/desktop/activity`, `applicationShouldTerminate:` handler, sidecar spawn/health check, `SIGTERM` → `SIGKILL` shutdown (5s grace), the local startup/error page commands, and the validated `reveal_path` command that opens Finder with the current workspace file selected.
- `src-tauri/tauri.conf.json`: `bundle.externalBin` (`binaries/oma`), `bundle.targets` (`app`, `dmg`), and hardened-runtime macOS config.
- `src-tauri/capabilities/`: local error-page capability plus a minimal remote capability (`remote-drag.json`) that only allows window dragging/maximize and a read-only fullscreen query from the local `http://127.0.0.1:*` WebUI.
- `ui/index.html`: loading/error page shown while the sidecar starts; on failure it displays the error, log path, and a **View Logs** button.
- `ui/desktop-shell.js`: injected into the local WebUI to add desktop-only overlay titlebar spacing, traffic-light row alignment, collapsed-sidebar control offsets (dropping the traffic-light gap in native fullscreen while keeping the open-sidebar collapse button on the right), and `data-tauri-drag-region` markers.
- `src-tauri/icons/`: committed 1024px PNG and `.icns` generated from `apps/web/public/omatelier.svg`.

## Build and verify

```sh
./ops.sh build          # cleans build outputs first, then builds dist/release/oma, Tauri app, and final dmg
./ops.sh clean          # cleans local outputs, caches, and stale build copies in registered git worktrees
./ops.sh install        # verifies and replaces /Applications/Omatelier.app with dist/release/Omatelier.app
./ops.sh clean --installed  # additionally removes /Applications/Omatelier.app
npm run check:rust      # cargo fmt --check; Rust toolchain and rustfmt are pinned in src-tauri/rust-toolchain.toml
npm run build:desktop   # builds dist/release/oma, Tauri app, and final dmg
npm run test:desktop    # handshake, app lifecycle, bundle/signature/dmg, WebKit smoke
npm run test:ops        # ops.sh clean/build/install behavior in isolated fixtures
```

Rust formatting is enforced by `npm run check:rust` locally and in the `desktop-dmg` CI job, using the toolchain pinned in `apps/desktop/src-tauri/rust-toolchain.toml`.

`./ops.sh build` runs `clean` by default; pass `--no-clean` (or `OPS_SKIP_CLEAN=1`) to keep build caches. `./ops.sh clean` also removes stale `dist/release` and Tauri release bundle copies from other registered git worktrees and unregisters those copies from LaunchServices; it refuses to delete a copy that is running. `./ops.sh install` replaces `/Applications/Omatelier.app` only after verifying the staged app's code signature, and refuses to overwrite while Omatelier is running. None of these commands delete user data (`~/Library/Application Support/ohmyagent`).

Only `/Applications/Omatelier.app` should be indexed by Launchpad / Spotlight. `scripts/build-desktop.mjs` writes `.metadata_never_index` into `dist/` and `apps/desktop/src-tauri/target/` before building and removes the intermediate `target/release/bundle/macos/Omatelier.app` after copying/signing `dist/release/Omatelier.app`, so a build leaves a single app bundle. If Launchpad still shows a stale icon after cleaning external worktrees, run `./ops.sh clean` (safe to repeat) and remove any non-installed copies reported by `mdfind "kMDItemCFBundleIdentifier == 'ai.ohmyagent.omatelier'"`.

Outputs:

- `dist/release/Omatelier.app`
- `dist/release/ohmyagent-<version>-darwin-arm64.dmg` + `.dmg.sha256`

The build copies the Bun binary to `Contents/MacOS/oma-aarch64-apple-darwin` (the target triple), signs the app after that rename, and creates the dmg with `Applications` symlink plus `READ ME.txt` first-launch instructions. By default it uses ad-hoc signing (`-`) with Hardened Runtime. Set `APPLE_SIGNING_IDENTITY` to a Developer ID identity to sign with it; notarization credentials (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` or `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_PATH`) can be supplied to Tauri's notarization flow. Do not enable App Sandbox: the Host needs `sandbox-exec`, `git`, worktrees, and SSH.

## Runtime behavior

- Uses an overlay macOS titlebar (`titleBarStyle: Overlay`, hidden title, traffic lights at logical `16, 27`, vertically centered in the 50px header row) so the WebUI fills the window like a native studio app. The 50px topbar/control headers and the sidebar collapse/expand controls share that center line. An initialization script adds a desktop-only class, reserves the sidebar top safe area, moves the sidebar collapse button into the traffic-light row on the right, offsets collapsed-sidebar controls, queries the native fullscreen state to remove the traffic-light gap in fullscreen, and marks sidebar/brand/topbar/control-header as drag regions without changing the browser layout.
- Chooses port `4317` when free, otherwise a system-assigned loopback port.
- Runs `oma webui --port <p> --no-open --host 127.0.0.1 --print-json` and waits for the `{"url":"http://127.0.0.1:<p>"}` handshake plus an HTTP `200` probe before navigating the hidden window and showing it. Before spawning the sidecar it merges the login shell PATH (`/bin/zsh -lc`) into the Host environment, deduped and with a 3-second timeout plus fallback to the inherited PATH, so tools installed via Homebrew, nvm, fnm, Volta, or asdf (including `npx` for skills.sh installs) resolve even when the app is launched from Finder; existing `OMA_*` overrides are inherited unchanged.
- Does not pass `--data-dir`; the sidecar resolves `PI_DATA_DIR` or `~/Library/Application Support/ohmyagent`.
- Logs to `~/Library/Logs/Omatelier/desktop.log`.
- Disables WKWebView rubber-banding on both axes (`_setRubberBandingEnabled:` when available) and back/forward navigation gestures, and applies `overscroll-behavior: none` to the root and main scroll containers so full-screen trackpad scrolling matches a native app instead of a browser.
- Sets `ApplePersistenceIgnoreState` and `NSQuitAlwaysKeepsWindows = false` before AppKit starts so abrupt restarts do not block behind macOS's persistent-UI restore prompt.
- Menu: **Omatelier** (**Check for Updates…**, **Open in Browser**, **Reveal Data Folder**, **Copy Local URL**, **Quit Omatelier**), **Edit** (native roles), and **Window** (**Close Window** `Cmd+W`, **Minimize**).
- Library and Chat files show **Open Folder** for workspace-backed files. The WebUI asks the Host for the canonical `{ root, path }` of a known artifact/file ID (rejecting moved files, workspace escapes, and non-disk entries), then invokes `reveal_path`; the Rust command canonicalizes both paths, requires the file to stay inside the workspace root, and runs `/usr/bin/open -R <file>`. Uploads, inline text, team handoffs, and generated images keep Download as the save entry, and browser WebUI keeps Download everywhere.
- Closing the main window (red close button or `Cmd+W`) hides the window instead of quitting while keeping the WebView state, Dock icon, Host sidecar, and running tasks alive (exiting native fullscreen before hiding when needed). Clicking the Dock icon (`RunEvent::Reopen`) or launching a second instance restores and focuses the same window. Closing a failed startup error window exits cleanly without leaving an orphan sidecar.
- Explicit quit (**Cmd+Q**, menu **Quit Omatelier**, Dock **Quit**, system shutdown/restart, or `quit_app`) and in-app update restarts query `GET /api/desktop/activity` (running chats, active subagents/teams, queued messages, pending approvals, running automations, and running evaluations). If work is in progress, a native macOS `NSAlert` warns that tasks will be interrupted with **Cancel** as the default button; cancelling keeps the app and tasks running. Confirming quit (or quitting when idle) sends `SIGTERM` to the sidecar, waits up to 5 seconds for graceful shutdown, and falls back to `SIGKILL` if needed. External `SIGTERM`/`SIGINT` signals exit gracefully without blocking on a modal dialog.
- `tauri-plugin-single-instance` restores and focuses the existing window on a second launch.
- App updates ship as a new dmg or via `brew upgrade --cask omatelier`.

## Icon regeneration

Icons are committed. To regenerate from the brand SVG (requires `rsvg-convert`, e.g. `brew install librsvg`):

```sh
node scripts/generate-desktop-icon.mjs
```
