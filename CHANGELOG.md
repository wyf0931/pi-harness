# Changelog

All notable changes to **ohmyagent** (`pi-harness`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Sidebar footer color-mode quick switch (Light / Dark / System) synced with Settings → Appearance (#101).
- English and Simplified Chinese UI with a Language setting in Settings → General; English is the default and missing translations fall back to English (#102). See `docs/i18n.md`.
- SemVer 2.0.0 release management system (`scripts/release.mjs`, `docs/RELEASE.md`) with pre-release channels (`-rc.N`, `-beta.N`, `-alpha.N`), `oma update --pre`, `SHA256SUMS.txt` checksums, and one-line installer (`scripts/install.sh`).
- Decoupled CI (`.github/workflows/ci.yml`) and tag-driven Release (`.github/workflows/release.yml`) workflows enforcing `tag === v${package.json.version}`.
- Markdown rendering for extensionless Library deliverables with YAML frontmatter preview.
- Agent Profile optional persistent Memory (#84, F45): per-profile Memory toggle with `deferred` (`search_tools` on-demand discovery, zero upfront schema bloat) and `direct` modes, pluggable `local` (Markdown + `MEMORY.md` + SQLite FTS5 BM25/CJK index) and `mem0` (Mem0 REST API v1 / OpenMemory) backends, strict cross-profile isolation, `Settings → Memory` backend configuration & explorer, and per-profile Memory management overlay.
- Full-lifecycle Agent Evaluations (#92, #91, #94, #95, #96, #97, #98; F46/F47): top-level `Evaluations` sidebar panel (`Datasets`, `Runs`, `Compare`, `Graders`), deterministic/trajectory/outcome/LLM-as-a-Judge graders (independent Chat Judge Model + F34 Decision Model fallback), one-click Trace & reply feedback import, HuggingFace Datasets Hub browser & curated benchmark templates (GSM8K, HumanEval, BFCL, GAIA) with JSONL/CSV import & export, persistent isolated batch & matrix runs with `pass@k`/`pass^k`/P50/P95 metrics, token/cost/concurrency budget guardrails, `temp_copy` / `git_worktree` workspace isolation, human review override & Judge agreement calibration, read-only Baseline & side-by-side Run Compare with comparability checks & Pairwise Judge, and Harness² Propose–Probe–Compose recursive optimization with Reflection Log.
- Agent-as-Tool dynamic subagent delegation (#90): unified Pi Durable owned child-conversation layer shared with Teams (`packages/pi-adapter/delegation.ts`), built-in `list_agents` and `delegate_agent` tools with parallel per-turn execution, recursion guard, crash-safe `replay: 'safe'` recovery, Trace subagent expansion & token aggregation, parent Library/Chat files attribution, and `Delegation` group in Profile Tools.
- Autonomous-first Guardrails (#99): four-stage Pi Durable hook engine (`ToolTask.beforeTool`, `ToolTask.afterTool`, `GenerationTask.afterTools`, `GenerationTask.onYield`) with `autonomous` (default), `audit`, and `strict` presets protecting against destructive host commands, sensitive host credential paths, external secret exfiltration, tool-output credential leakage/prompt injection, doom loops (auto-steer + tripwire termination), and final-answer secret leaks (autonomous self-heal), persisted as `guardrail` steps in Trace and configurable in `Settings → Conversation → Guardrails`.
- Open Tracing export & OpenTelemetry OTLP/HTTP integration (#93): read-only redacted JSONL/JSON trace export (`GET /api/sessions/:id/trace/export` and Trace panel `Export` button), enhanced standalone secret prefix redaction (`sk-`/`ghp_`/`AKIA`/PEM/`Bearer`), and non-blocking `@earendil-works/pi-telemetry` OTLP/HTTP exporter configurable via `Settings → General → OpenTelemetry (OTLP) export` or `OTEL_EXPORTER_OTLP_*` environment variables, plus user manual (`docs/guardrails-and-observability-guide.md`).

### Fixed

- Add workspace dialog UX cleanup (removed redundant folder-creation checkbox, unified control heights and folder preview).

## [0.2.0] - 2026-12-15

### Added

- Sidebar footer color-mode quick switch (Light / Dark / System) synced with Settings → Appearance (#101).
- English and Simplified Chinese UI with a Language setting in Settings → General; English is the default and missing translations fall back to English (#102). See `docs/i18n.md`.
- **Bun Single-File Standalone CLI (`oma webui`) (#80)**: Compiled single executable (~26 MB compressed) embedding Fastify Host, Pi Durable, `bun:sqlite` storage adapter (100% file-compatible with Node `node:sqlite`), Vite WebUI assets with `ETag`/`304`, CodeMode QuickJS WASM worker thread, and native `Bun.plugin` shims for community Pi Extensions.
- **Quick-Start WebUI Launch**: `oma webui` (and shorthand `oma`) binds to loopback, prints the accessible URL, and opens the default browser automatically (`--port`, `--host`, `--no-open`, `--open`, `--data-dir`, `--verbose`, `install`, `update`, `uninstall`).
- **Profile & Workspace UX**: Grouped Profile `Tools` by capability (#87), workspace-decoupled `Skills` / `Extensions` tabs with auto-discovered workspace resources, connection-grouped `MCP` tab, unified `SelectMenu` order on New Chat (#82), and tilted sidebar pin icon (#83).

### Changed

- Replaced the transitional bundled Node 22 + `node_modules` distribution archive with the Bun single-file standalone CLI binary (60% smaller archive, faster startup).

### Fixed

- Replaced daisyUI focus outline on the model search input with the shared accent border.

## [0.1.12] - 2026-12-08

### Added

- Sidebar footer color-mode quick switch (Light / Dark / System) synced with Settings → Appearance (#101).
- English and Simplified Chinese UI with a Language setting in Settings → General; English is the default and missing translations fall back to English (#102). See `docs/i18n.md`.
- Community Pi Extension discovery, Pi Durable compatibility bridge, and Profile-level authorization (F41).
- Hide/show visibility toggles for `Plugins → Skills` and `Plugins → Extensions` (F42).
- Configurable LLM transient retry with exponential backoff and optional per-request timeout (F40).
- Pluggable color theme registry with DeepSeek Harness, Meta, and Pinterest themes (#74, F39).
- Inline session title editing, hover action menu, and sidebar running/unread-completion indicators (#66, #67).
- `Plugins → MCP servers` edit and delete actions (#64, F37) and Profile/Workspace decoupling (#62, F36).
- Upgraded `@earendil-works/*` Pi Durable packages to `1.8.0` and unified built-in tool naming (`verb_noun`, #72).

## [0.1.8] - 2026-12-04

### Added

- Sidebar footer color-mode quick switch (Light / Dark / System) synced with Settings → Appearance (#101).
- English and Simplified Chinese UI with a Language setting in Settings → General; English is the default and missing translations fall back to English (#102). See `docs/i18n.md`.
- CodeMode auxiliary image generation and decision models (#59, #60, F33, F34).
- Configurable tool round limits for chat and teams (#61, F35) and collapsible turn process traces (#57, F31).
- Unified React tab styling, Conversation & Models settings tabs, and workspace folder picker styling.

## [0.1.6] - 2026-12-03

### Added

- Sidebar footer color-mode quick switch (Light / Dark / System) synced with Settings → Appearance (#101).
- English and Simplified Chinese UI with a Language setting in Settings → General; English is the default and missing translations fall back to English (#102). See `docs/i18n.md`.
- Initial standalone macOS arm64 distribution archive, CLI installer, and self-updater (#54, F29).
- Mermaid diagram preview with zoom/copy (#56, F30), chat file uploads and Library previews/downloads (#42–#44, #55).

[Unreleased]: https://github.com/wyf0931/pi-harness/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/wyf0931/pi-harness/compare/v0.1.12...v0.2.0
[0.1.12]: https://github.com/wyf0931/pi-harness/compare/v0.1.8...v0.1.12
[0.1.8]: https://github.com/wyf0931/pi-harness/compare/v0.1.6...v0.1.8
[0.1.6]: https://github.com/wyf0931/pi-harness/releases/tag/v0.1.6
