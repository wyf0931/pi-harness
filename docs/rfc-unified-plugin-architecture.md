# RFC: Omatelier Unified Plugin Architecture (`omatelier.plugin.json` v1)

- **Status**: Proposed (Architecture Decision RFC — W3-2)
- **Author**: Omatelier Architecture
- **Target Baseline**: `pi-harness` `0.10.0` (`@earendil-works/pi-durable@1.11.0`, `@earendil-works/chord@1.11.0`, `@deepseek-ai/cordis@4.1.0`)
- **Related Docs**: [DESIGN.md](DESIGN.md) · [DECISIONS.md](DECISIONS.md) · [os-sandbox.md](os-sandbox.md)

---

## Executive Summary

Omatelier currently extends the workbench through **six independent, non-composable mechanisms** split across **two disconnected seams**: a static build-time `@deepseek-ai/cordis` UI slot tree on the frontend and an in-process, headless-shimmed `pi-extension-bridge` on the backend. This split creates three acute architectural liabilities:

1. **Host-process trust collapse**: Third-party Pi Extensions execute arbitrary JS/TS inside the privileged Host process (`preferences.json` API keys, `sessions.sqlite`, all workspaces), while `stdio` MCP servers execute outside `SandboxManager`.
2. **Zero third-party UI extensibility**: `@deepseek-ai/cordis` is imported by only two files (`apps/web/src/plugins.tsx` and `apps/web/src/builtins.tsx`) to wire 13 build-time modules with a single `localStorage` toggle, while backend Pi Extensions have `hasUI: false` and all 4 renderer hooks skipped.
3. **Fragmented packaging & authoring**: A plugin that wants to ship a tool + a slash command + a skill + a custom UI inspector must be authored, discovered, installed, and upgraded across four incompatible persistence layers.

After auditing our codebase and deeply evaluating **`@earendil-works/chord@1.11.0`** (already in `package.json`), this RFC recommends:

- **Primary Recommendation (Option A — Near-Term)**: Replace static `@deepseek-ai/cordis` with a **~50-line typed React Slot Registry**; introduce a single declarative manifest (**`omatelier.plugin.json` v1**) unifying `tools`, `hooks`, `commands`, `skills`, `mcp`, and sandboxed **`canvasApps`** (strict-CSP opaque-origin iframes); and move untrusted backend extensions out of the Host process into **OS-sandboxed worker/subprocess runtimes** (`SandboxManager`: macOS Seatbelt / Linux `bwrap`).
- **Complementary Selective Adoption (Option B — Incremental)**: Adopt **`@earendil-works/chord/delta`** and **`@earendil-works/chord/watch`** (zero peer dependencies, already installed) for incremental SSE session/UI state sync when snapshot bandwidth justifies it, while deferring Chord's full `esbuild` + `createHost` + `webSurface` plugin runtime to a v1.x evaluation gate due to Bun single-file sidecar packaging and security-boundary mismatches.

---

## 1. Current State Audit (Code-Backed)

### 1.1 The Six Fragmented Extension Mechanisms

| # | Mechanism | Primary Code | Discovery & Storage | Runtime Execution Boundary | Declared Capabilities |
| --- | --- | --- | --- | --- | --- |
| 1 | **WebUI Builtin Slots (Cordis)** | `apps/web/src/plugins.tsx` (179 L)<br>`apps/web/src/builtins.tsx` (154 L) | Hardcoded `builtins[]` array at Vite build time; 1 optional toggle (`developer-tools`) in `localStorage` (`ohmyagent.removed-ui-plugins`) | Main browser bundle, full DOM & Host API access | 16 typed React `<Slot>` names across 13 builtin UI modules |
| 2 | **Pi Extensions (Headless Bridge)** | `packages/pi-adapter/pi-extension-bridge.ts` (1,306 L)<br>`packages/pi-adapter/pi-extension-discovery.ts` (188 L)<br>`packages/pi-adapter/shims/*` | `~/.pi/agent/extensions`, `~/.pi/agent/npm` (`settings.json#packages`), `userPaths`, `<workspace>/.pi/extensions` | **In-process inside Host** via `jiti` (Node) or embedded Babel + virtual shims (Bun); `pi.exec()` optionally routed to `SandboxManager`, raw Node APIs unrestricted | Pi Durable `tools`, 13 lifecycle `hooks` (`ToolTask` / `GenerationTask` / `CompactionTask`), runnable `commands`; `hasUI: false` |
| 3 | **MCP Servers** | `packages/pi-adapter/mcp.ts` (353 L) | `~/.pi/agent/mcp.json` (read-only) + `preferences.json#mcp`; mounted explicitly per Profile | `StdioTransport` child process (allowlisted env, **outside OS sandbox**) or `StreamableHttpTransport` | Dynamic remote/local `tools` (published as direct + `-deferred` Pi Durable extensions) |
| 4 | **Skills (`SKILL.md`)** | `apps/server/skills.ts` (113 L)<br>`apps/server/skill-registry.ts` | `~/.pi/agent/skills`, `~/.agents/skills`, `userPaths`, `<workspace>/.agents/skills`, `<workspace>/.pi/skills` | Pure Markdown text (≤50 KB, YAML frontmatter); zero code execution | On-demand prompt instructions via `list_skills` / `load_skill` + auto `skill:<name>` slash command |
| 5 | **Slash Commands** | `apps/server/commands.ts` (150 L) | Merges `builtins` (`/handbook`), `plugins` (`pi.registerCommand`), `preferences.json#commands` (`prompt`/`skill`), and `skill:<name>` | Prompt template expansion (`{{args}}`) or in-process extension command handler | Chat `/` autocomplete & prompt/command dispatch |
| 6 | **Resource Registry** | `apps/server/resource-registry.ts` (2,303 L)<br>`registry/*.json` | Bundled official JSON, custom HTTP JSON registries, `skills.sh`; tracks `registryInstalls` hashes in `preferences.json` | Install/upgrade/uninstall orchestrator spanning 5 separate on-disk targets (including `npm install --ignore-scripts` into `~/.pi/agent/npm`) | Catalog metadata, SHA-256 drift detection, Agent dependency auto-install (`recommendedSkills`/`McpServers`/`Extensions`) |

### 1.2 The "Two Seams" Problem

As documented in [DESIGN.md](DESIGN.md#扩展入口) and [DECISIONS.md](DECISIONS.md#2026-12-15--收敛-plugins-标签页与-webui-cordis-插件边界81), Omatelier's frontend and backend extension architectures never converged:

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ SEAM 1: Frontend (Static Build-Time Cordis)                                │
│   apps/web/src/plugins.tsx ──▶ @deepseek-ai/cordis (only 2 files import)   │
│   • 16 typed React slots, 13 hardcoded builtins, 0 dynamic third-party UI  │
│   • #81 already hid the Cordis catalog from the user-facing Plugins page   │
└────────────────────────────────────────────────────────────────────────────┘
                          ╳  NO SHARED CONTRACT / NO UI BRIDGE  ╳
┌────────────────────────────────────────────────────────────────────────────┐
│ SEAM 2: Backend (In-Process Headless Pi Extension Bridge)                  │
│   packages/pi-adapter/pi-extension-bridge.ts ──▶ jiti / embedded Babel     │
│   • Full Host-process privileges (can read preferences.json & SQLite!)     │
│   • createHeadlessUi() stubs 24+ TUI methods; skips all 4 UI renderers     │
│   • Requires maintaining 4 module shims (@mariozechner/*, @earendil/*)     │
│   • Unrelated to MCP (pi-mcp), Skills (SKILL.md), and Commands registries  │
└────────────────────────────────────────────────────────────────────────────┘
```

**Concrete Failure Modes Caused by the Two Seams**:

1. **Security Asymmetry**: We invest heavily in OS-level kernel sandboxing (`SandboxManager` with macOS Seatbelt and Linux `bubblewrap`, protecting `PI_DATA_DIR`, credentials, and network) for the LLM's `bash` tool, yet installing a single community Pi Extension executes arbitrary JS/TS directly in the Host process with full read/write access to `preferences.json` (every BYOK API key), `sessions.sqlite`, and `$HOME`. Even `apps/server/resource-registry.ts` explicitly warns users: *"Extensions execute JavaScript/TypeScript inside the ohmyagent Host process."*
2. **No Rich Plugin UI**: A database explorer, diagram viewer, PR diff reviewer, or interactive approval form cannot be packaged as a plugin. Pi Extensions call `registerMessageRenderer` / `registerToolRenderer` / `ui.custom()` and get silently downgraded to `compatibility: 'partial'` or `'tui-only'`.
3. **Maintenance Drag of Cordis + Dual Loaders**: Carrying `@deepseek-ai/cordis` in the web bundle provides zero dynamic plugin loading while obscuring a trivial typed slot map. Simultaneously, maintaining both Node `jiti` aliases and Bun's embedded `babel.cjs` + `new Function(...)` transform in `pi-extension-bridge.ts` is fragile across Bun upgrades.
4. **No Capability Governance**: Neither Pi Extensions nor MCP servers declare requested permissions (`fs`, `network`, `subprocess`, `secrets`). Users face an all-or-nothing trust prompt with no runtime enforcement.

---

## 2. Deep Evaluation: Pi Roam / `@earendil-works/chord@1.11.0`

`@earendil-works/chord@1.11.0` is already a direct dependency in `package.json`. Auditing every import across `apps/` and `packages/` reveals we currently use **only three lightweight subpaths**:

- `@earendil-works/chord/context` (`Context`, `BACKGROUND_CONTEXT`) — 11 files in `packages/pi-adapter/`
- `@earendil-works/chord/json` (`JsonValue`) — 3 files in `packages/pi-adapter/`
- `@earendil-works/chord/sqlite` (`SqliteDatabase`, `SqliteExecutor`, `SqliteValue`) — `packages/pi-adapter/sqlite.ts`

### 2.1 What Chord v2 Full Platform Provides

From `node_modules/@earendil-works/chord/README.md`, `docs/design.md`, and `docs/plugin-authoring.md`, Chord v2 is a full distributed object runtime built for multi-process, hot-reloadable apps (such as Pi Roam):

| Chord Subpath / Concept | Capabilities | Key Dependencies & Assumptions |
| --- | --- | --- |
| **Contracts & Hosts** (`@earendil-works/chord`) | Typed `local` / `remote` object contracts with `@earendil-works/pi-schema` fingerprints, `hostAddress` placement, `principal` admission, reference counting, `defineDocument`, `defineTable`, live `self.query` / `self.list`, `defineRegistry`, `defineJob`. | Assumes app state and RPC are modeled around Chord's object lifecycle and SQLite store (`openStore`). |
| **Facets** (`defineFacet`) | One plugin folder contains per-host facet files (`server.ts`, `worker.ts`, `web.tsx`, `tui.ts`, `contract.ts`). Facets synchronously declare `host.serve(...)` and `self.contribute(Registry, ...)`. | All facets share a single programming model and build pipeline. |
| **`esbuild` Hot-Reload** (`@earendil-works/chord/plugins`, `/surfaces`) | Watches plugin repos, bundles facets on demand with `esbuild` (`buildFacet`), and rolls out new code revisions host-by-host without restarting the server (`webSurface` serves dynamically built plugin scripts to browsers). | Requires optional peer dep `esbuild` (native binary, **not installed** in Omatelier) and on-disk `npm install` for plugin dependencies. |
| **Workers** (`@earendil-works/chord/workers`) | `createWorkers` spawns forked Node child processes per addressable `hostKind` on demand, stops idle workers, communicates over `ipcLink` (and `webSocketLink` to browsers). | Assumes Node runtime (`child_process.fork` + worker entry scripts); worker is crash-isolated, not OS-sandboxed by default. |
| **Delta & Watch** (`@earendil-works/chord/delta`, `/watch`) | Transactional immutable JSON tracker (`track`, `applyImmutable`, `PendingOps` folding up to 10,000 ops before collapsing to `[["r", value]]`) + `WatchHandle<T>` / `NativeWatchHandle<T>` reactive stream primitives. | **Zero external peer deps.** Pure JS, portable across Node, Bun, and browsers, already installed. |

### 2.2 Tradeoffs & Friction Analysis for Omatelier

| Dimension | Assessment for Omatelier | Verdict |
| --- | --- | --- |
| **1. Security Isolation for Untrusted Plugins** | Chord's plugin model is designed for *trusted app features* (first-party or trusted agent-authored plugins inside a single-owner Pi Roam workspace). Its `web.tsx` facets execute in the **same browser origin and DOM** (full access to Host HTTP endpoints, cookies, localStorage, and workbench UI), and `server.ts` facets run in-process on the server. While `worker.ts` isolates crashes via `child_process.fork`, it does **not** enforce OS filesystem/network sandboxing or least-privilege capability manifests out of the box. | **Mismatch** for Omatelier's third-party Registry + Defense-in-Depth security posture (`os-sandbox.md`). |
| **2. Bun Single-File Sidecar & Desktop Packaging** | Omatelier ships as `Omatelier.app` embedding a single ~26 MB Bun-compiled `oma` binary (`scripts/build-distribution.mjs`) with **zero assumption of system Node or `esbuild`**. Chord's `/plugins` and `/surfaces` require native `esbuild` at runtime to compile plugin `web.tsx`/`server.ts` facets and Node `child_process.fork` for `/workers`. | **High friction**; breaks the zero-dependency single-binary desktop contract. |
| **3. Architecture Rewrite Tax** | Adopting Chord's `createHost` + `createHttp` + `webSurface` + `openStore` would require replacing Fastify routes/SSE, Vite-bundled React UI, `preferences.json`, and existing Pi Durable projections. | **Unjustified churn** for a single-user local-first desktop workbench. |
| **4. Delta & Watch Subpaths** | `@earendil-works/chord/delta` + `@earendil-works/chord/watch` directly address our documented future SSE scaling bottleneck ([DECISIONS.md](DECISIONS.md#2026-12-01--用-sse-快照实现重连)) with zero packaging cost and native alignment with `@earendil-works/pi-durable` watches. | **High-value surgical adoption** (Option B). |

**Bottom Line on Chord**: Do **not** rewrite Omatelier's Host/WebUI onto Chord's full Facet/`esbuild` runtime today. Keep using Chord's portable primitives (`/context`, `/json`, `/sqlite`, and selectively `/delta` + `/watch`), while designing Omatelier's plugin architecture around explicit **capability manifests + OS-sandboxed workers + strict-CSP iframe Canvas Apps**.

---

## 3. Target Unified Plugin Contract (`omatelier.plugin.json` v1)

### 3.1 Manifest Specification

Every installable plugin (whether local directory, Git/tarball archive, or Registry package) is described by a single root manifest `omatelier.plugin.json` (schema v1). All capability blocks are optional and composable within one package.

```json
{
  "$schema": "https://omatelier.dev/schemas/plugin.v1.json",
  "schemaVersion": 1,
  "id": "acme.sqlite-inspector",
  "name": "SQLite Inspector",
  "version": "1.0.0",
  "description": "Inspect workspace SQLite databases with safe read-only queries and an interactive table viewer.",
  "author": "Acme Labs",
  "license": "MIT",
  "homepage": "https://github.com/acme/omatelier-sqlite-inspector",
  "engines": {
    "omatelier": ">=0.11.0"
  },
  "runtime": {
    "kind": "worker-stdio",
    "entry": "dist/worker.mjs",
    "timeoutMs": 30000
  },
  "capabilities": {
    "tools": [
      {
        "name": "inspect_sqlite_schema",
        "description": "List tables and column schemas in a workspace SQLite file.",
        "deferred": true,
        "inputSchema": {
          "type": "object",
          "properties": { "dbPath": { "type": "string" } },
          "required": ["dbPath"]
        }
      }
    ],
    "hooks": [
      {
        "event": "after_tool",
        "filter": { "tools": ["bash", "write"] },
        "mode": "observe"
      }
    ],
    "commands": [
      {
        "name": "sqlite-schema",
        "description": "Summarize the schema of a SQLite file in the current workspace.",
        "argumentHint": "<path/to/db.sqlite>",
        "handler": "commands/schema"
      }
    ],
    "skills": [
      {
        "name": "sqlite-query-patterns",
        "path": "skills/sqlite-query-patterns/SKILL.md"
      }
    ],
    "mcp": [
      {
        "name": "sqlite-ro",
        "transport": "stdio",
        "command": "uvx",
        "args": ["mcp-server-sqlite", "--db-path", "${WORKSPACE_DB_PATH}"],
        "requiredEnv": ["WORKSPACE_DB_PATH"]
      }
    ],
    "canvasApps": [
      {
        "id": "schema-viewer",
        "title": "SQLite Explorer",
        "slot": "inspector.tab",
        "entry": "ui/index.html",
        "preferredHeight": 480,
        "permissions": ["theme.read", "plugin.rpc", "session.read-metadata"]
      }
    ]
  },
  "permissions": {
    "fs": {
      "read": ["$workspace"],
      "write": []
    },
    "network": {
      "allow": false,
      "domains": []
    },
    "subprocess": {
      "allow": false,
      "binaries": []
    },
    "secrets": {
      "env": [],
      "vaultKeys": []
    },
    "session": {
      "readMessages": false,
      "appendCustomEntry": true,
      "invokeTools": []
    }
  }
}
```

### 3.2 Capability Contracts

1. **`tools`**: Tool names are automatically namespaced (`<pluginShortId>__<toolName>` or explicit verified `snake_case` `verb_noun`) and support Pi Durable's `deferred: true` flag to avoid prompt schema bloat.
2. **`hooks`**: Explicit subscription to bounded Pi Durable lifecycle points (`before_tool`, `after_tool`, `before_request`, `after_response`, `before_compact`). Hooks declare `mode: "observe" | "transform" | "gate"` — `observe` hooks run asynchronously with no mutation privileges; `gate` / `transform` hooks require explicit user permission approval and strict timeouts (fail-open or fail-closed per hook policy).
3. **`commands`**: Either static prompt templates (`prompt`) or RPC-backed handlers (`handler`) invoked via `/` in the Composer; registered into `apps/server/commands.ts` with plugin provenance.
4. **`skills`**: Relative paths to bundled `SKILL.md` files (≤50 KB, realpath-contained within the plugin root), surfaced automatically to `list_skills` / `load_skill` when the plugin is enabled for a Profile.
5. **`mcp`**: Declarative MCP server presets (following #160's placeholder-only rule — `${ENV_VAR}`, never plaintext secrets), optionally wrapped by `SandboxManager` for `stdio` servers.
6. **`canvasApps`**: Pre-built static HTML/JS/CSS assets bundled inside the plugin directory (`ui/`), rendered inside sandboxed iframes at well-defined workbench slots:
   - `inspector.tab` — Right-hand conversation drawer tab (alongside Files / Git / Trace)
   - `artifact.renderer` — Custom interactive renderer for matching MIME types / extensions in Library & Chat previews
   - `tool.card` — Custom visual card for the plugin's own tool output in the transcript
   - `sidebar.panel` — Dedicated plugin control surface in the workspace shell

### 3.3 Trust Boundaries & Enforcement Architecture

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ ZONE 0: TRUSTED HOST CORE (Omatelier Process)                                │
│  • Fastify HTTP/SSE + Pi Durable Runtime + SQLite (sessions.sqlite)          │
│  • PreferenceStore (preferences.json: BYOK API keys, OAuth, policies)        │
│  • SandboxManager (macOS Seatbelt / Linux bwrap) + Permission Broker         │
│  • NEVER executes untrusted third-party JS/TS in-process                     │
└───────────────────┬───────────────────────────────────────┬──────────────────┘
                    │ JSON-RPC 2.0 over stdio / IPC         │ HTTPS/Loopback +
                    │ (schema-validated, timeout-bounded)   │ postMessage Bridge
                    ▼                                       ▼
┌────────────────────────────────────────┐  ┌──────────────────────────────────┐
│ ZONE 1: ISOLATED BACKEND WORKER        │  │ ZONE 2: SANDBOXED CANVAS IFRAME  │
│  • Out-of-process subprocess wrapped   │  │  • Opaque origin (sandbox=       │
│    in SandboxManager (Seatbelt/bwrap)  │  │    "allow-scripts" ONLY — NO     │
│  • FS policy derived from manifest     │  │    allow-same-origin, NO top     │
│    permissions.fs ($workspace only;    │  │    navigation, NO cookies/LS)    │
│    PI_DATA_DIR & $HOME always hidden)  │  │  • Strict CSP: default-src 'self'│
│  • network: off -> --unshare-net /     │  │    connect-src 'none'            │
│    (deny network-outbound)             │  │  • Communicates ONLY via typed   │
│  • Scrubbed env; only approved secrets │  │    MessageChannel RPC:           │
│    injected per-call via Host broker   │  │    - theme tokens (CSS vars)     │
│  • Crash / OOM / hang kills worker     │  │    - invokePluginTool(name,args) │
│    without affecting Host or sessions  │  │    - readScopedSessionView()     │
└────────────────────────────────────────┘  └──────────────────────────────────┘
```

**Non-Negotiable Security Invariants**:

- **Zero Host Data Access**: `PI_DATA_DIR` (`preferences.json`, `sessions.sqlite`, `memories/`) is **never** mountable or readable by Zone 1 or Zone 2, regardless of manifest declarations.
- **Permission Elevation Requires Re-Approval**: Upgrading a plugin whose `permissions` block expands (e.g., `network.allow: false → true` or adding `fs.write`) pauses auto-activation and presents a structured permission diff in the UI.
- **Explicit Per-Profile Mounting**: Consistent with #107 (MCP) and #156 (Tools), installing a plugin adds it to the catalog; Profiles must explicitly enable a plugin before its tools, hooks, or Canvas apps activate in a session.
- **Fail-Closed OS Sandboxing**: On platforms where `SandboxManager` is unavailable (`win32` or misconfigured Linux userns), Zone 1 plugins requesting `fs`/`subprocess` either refuse to start (default fail-closed) or require an explicit per-plugin user acknowledgement for unsandboxed execution — never silent degradation.

---

## 4. Decision Matrix & Phased Migration Plan

### 4.1 Architectural Decision Matrix

| Evaluation Criterion | Status Quo (Cordis + In-Process Bridge) | **Option A: Lightweight Slot Registry + Canvas Iframes + Sandboxed Workers** *(Recommended)* | **Option B: Option A + Selective `chord/delta` & `chord/watch`** *(Incremental Enhancement)* | Option C: Full `@earendil-works/chord` v2 Rewrite |
| --- | --- | --- | --- | --- |
| **Security Isolation (Backend)** | ❌ In-process Host root trust | ✅ OS-sandboxed subprocess/worker (`Seatbelt` / `bwrap`) + permission manifest | ✅ Same as Option A | ⚠️ Process-forked worker, no OS sandbox or permission manifest by default |
| **Security Isolation (UI)** | ❌ Build-time only; no third-party UI | ✅ Strict-CSP opaque-origin iframe Canvas Apps + `postMessage` RPC | ✅ Same as Option A | ❌ Same-origin DOM injection (`web.tsx` facets) |
| **Bun Single-File Sidecar Compatibility** | ⚠️ Fragile (embeds `jiti/dist/babel.cjs`) | ✅ Native (pre-built JS/HTML plugin assets; Bun/Node worker binary; zero `esbuild` runtime dep) | ✅ Native (`chord/delta` & `chord/watch` have 0 peer deps) | ❌ Requires runtime `esbuild` + Node worker fork |
| **Engineering Churn & Risk** | — | **Low–Medium** (incremental, preserves Fastify + React + Pi Durable) | **Low–Medium** (+ isolated SSE transport upgrade) | **Very High** (rewrites server, web entry, store, RPC) |
| **Frontend Bundle Cleanup** | Carries unused `@deepseek-ai/cordis` | Removes `@deepseek-ai/cordis` (~50-line typed `SlotRegistry`) | Same as Option A | Replaces Vite React entry with `chord/web` + `chord/surfaces` |
| **Backward Compatibility (Pi Extensions & Skills)** | Native | ✅ 100% preserved via legacy adapter + opt-in sandboxed bridge | ✅ Same as Option A | ⚠️ Requires rewriting extensions into Chord facets |
| **Live Hot-Reload / Multi-Host Sync** | Manual reload (`POST /api/extensions/reload`) | Subprocess restart on plugin update (sub-second, stateless) | + Structural JSON delta patches over SSE | Full multi-host live rollout without restart |

**Decision**:
- **Adopt Option A** immediately as the architectural target for Omatelier v0.11–v0.12.
- **Layer Option B (`@earendil-works/chord/delta` + `/watch`)** orthogonally once SSE snapshot telemetry indicates full-snapshot serialization is a measurable bottleneck, and re-evaluate Chord's Worker/Facet runtime **only in v1.x** if remote multi-device workspaces or live-editable agent-built app modules become a core product goal.

### 4.2 Phased Migration Plan

| Phase | Scope & Deliverables | Backward Compatibility & Exit Criteria |
| --- | --- | --- |
| **Phase 0: Frontend Slot Simplification** *(1 PR, zero UX change)* | Replace `@deepseek-ai/cordis` in `apps/web/src/plugins.tsx` and `apps/web/src/builtins.tsx` with a self-contained ~50-line typed `SlotRegistry` backed by `useSyncExternalStore` (keeping the exact 16 `Slots` types, `<Slot>` API, and `developer-tools` `localStorage` key). Remove `@deepseek-ai/cordis` from `package.json`. | Zero visual or behavioral regressions; all Playwright UI, i18n, and layout tests pass unchanged. |
| **Phase 1: Manifest & Unified Loader (`omatelier.plugin.json` v1)** | Define TypeScript & JSON Schema types in `packages/protocol/index.ts`. Add a unified `PluginManager` that parses `omatelier.plugin.json` and synthesizes virtual manifests for legacy Pi Extensions (`package.json#pi.extensions`), Skills (`SKILL.md`), and MCP entries so the Plugins UI and `resource-registry.ts` share one model. | Existing `~/.pi/agent/extensions`, `~/.pi/agent/npm`, `SKILL.md`, and `mcp.json` continue loading with zero user migration. |
| **Phase 2: Zone 1 Out-of-Process Sandboxed Worker Runtime** | Implement JSON-RPC 2.0 stdio worker host + `oma --plugin-worker` (reusing the embedded Bun sidecar runtime, zero external Node required!). Wrap worker execution with `SandboxManager` (`macos-seatbelt` / `linux-bwrap`) configured from manifest `permissions`. Route new v1 plugins exclusively to Zone 1; offer an opt-in "Legacy in-process compatibility mode" toggle (default off for newly installed untrusted packages) for Pi Extensions that rely on non-serializable in-process globals. | Unsandboxed in-process execution is flagged with an explicit badge; crash/OOM in a worker degrades gracefully to a tool error without crashing Host; `SandboxManager` blocks `PI_DATA_DIR` reads from worker tests. |
| **Phase 3: Zone 2 Sandboxed Canvas Apps (`canvasApps`)** | Serve plugin `ui/` static assets via an isolated Host route with strict `Content-Security-Policy` headers and render inside `<iframe sandbox="allow-scripts">`. Implement typed `MessageChannel` RPC bridge syncing Omatelier CSS theme tokens (`--bg`, `--ink`, `--accent`, dark/light) and mediating permission-checked `invokePluginTool` / `readSessionMetadata` calls. Ship one reference first-party Canvas App (e.g., CSV/JSON/SQLite Inspector or Mermaid Interactive Viewer). | Canvas iframe verified incapable of reading parent DOM, `localStorage`, cookies, or unapproved Host APIs; theme & palette switching updates Canvas live. |
| **Phase 4 (Optional / Option B): Incremental SSE via `chord/delta`** | Measure SSE snapshot payload size/frequency on long sessions (>100 turns). If >50 KB/frame or >10% CPU serialization overhead, adopt `@earendil-works/chord/delta` (`track` + `applyImmutable`) to stream structural delta frames over SSE with automatic full-snapshot fallback on sequence gap. | Transparent reconnection semantics preserved; measurable bandwidth reduction in long-session benchmark. |

### 4.3 Backward Compatibility Guarantees

- **Pi Extensions (`~/.pi/agent/extensions`, `npm:` packages, `<workspace>/.pi/extensions`)**: Continue to be discovered by `packages/pi-adapter/pi-extension-discovery.ts` and bridged by `pi-extension-bridge.ts`. In Phase 2, pure tool/command/hook extensions without raw Host dependencies migrate transparently into the Zone 1 worker shim; extensions requiring legacy in-process behavior display a clear trust indicator and require explicit user opt-in.
- **Skills (`SKILL.md`) & Slash Commands**: Standalone `SKILL.md` directories (`~/.agents/skills`, `~/.pi/agent/skills`, `<workspace>/.agents/skills`) and user-defined custom slash commands remain first-class lightweight primitives — users never need to write an `omatelier.plugin.json` just to share a Markdown skill or prompt command.
- **MCP Servers**: Standalone `mcp.json` and `preferences.json#mcp` continue working identically; future `stdio` MCP servers can opt into `SandboxManager` wrapping using the same Zone 1 profile policy.
- **Resource Registry (`registry/*.json`)**: Existing 6 resource kinds remain valid; a 7th unified `plugin` kind (or v1 bundle payload) can be added additively without breaking existing custom registries.

### 4.4 Explicit Non-Goals

- **No in-app plugin IDE or runtime `esbuild` bundler**: Plugin authors build TypeScript/UI assets ahead of time (or ship plain ESM/HTML); Omatelier's desktop sidecar will not bundle `esbuild` or run arbitrary `postinstall` scripts (`--ignore-scripts` remains mandatory).
- **No arbitrary main-DOM React injection from third-party plugins**: Third-party UI runs exclusively inside Zone 2 strict-CSP iframes (`canvasApps`), never by injecting foreign React components into Omatelier's main window tree.
- **No multi-tenant SaaS plugin marketplace or remote cloud execution**: Omatelier remains local-first and single-user; plugins execute locally under the user's explicit permission grants and OS sandbox policy.
- **No replacing Pi Durable**: Pi Durable remains the sole durable execution, tool scheduling, compaction, and conversation persistence engine.
