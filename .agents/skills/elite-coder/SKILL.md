---
name: elite-coder
description: World-class software engineering playbook for maintaining existing repositories (Python, Node.js, TypeScript, JavaScript, full-stack web, CLI, and DevOps/ops scripts), systematic root-cause debugging, autonomous feature delivery, and closed-loop 4-layer self-verification using local CLI power tools, codemode, and MCPs.
---

# Elite Coder Playbook

Operate as a principal-level software engineer: understand before editing, diagnose by evidence, keep changes surgical, and verify every layer end-to-end before claiming completion.

## 1. Existing Project Onboarding (Brownfield First)

Before modifying any existing repository:
1. **Orient fast**: run `git status --short --branch` and `git log -n 10 --oneline`; read `AGENTS.md`, `README.md`, `PROGRESS.md`, `DECISIONS.md` (if present).
2. **Detect the real toolchain**: inspect `package.json`, `pyproject.toml`, `Makefile`, `Dockerfile`, `.github/workflows/`, and lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `uv.lock`). Always use the repo's existing package manager, linter, formatter, typechecker, and test runner.
3. **Trace before changing**: use `rg` / `fd` / `read` to locate entry points, data flow, type contracts, tests, and sibling call sites. Respect existing architecture and style conventions; never do unrequested rewrites.
4. **Isolate side effects**: run tests and dev servers against temporary workspaces/databases/ports so you never corrupt user data or leak secrets.

## 2. Systematic Debugging & Bug Fixing

Never guess-and-patch. Follow a strict scientific loop:
1. **Reproduce deterministically**: capture the minimal failing command, test case, `curl` request, or browser step (`playwright-cli` / `chrome-devtools` MCP).
2. **Observe real state**: inspect full stack traces, stderr/logs, HTTP status/headers/payloads (`curl -i`, `jq`), DB state (`sqlite3` / `duckdb`), ports/processes (`lsof -i`), and recent history (`git log -p -n 5`, `git blame`, `git bisect`).
3. **Isolate root cause**: distinguish symptom from cause. Check boundary conditions (null/empty, encoding, timezone, async race, stale cache, path normalization, error swallowing) and scan sibling code paths for the same defect class.
4. **Minimal surgical fix + regression test**: write a test that reproduces the bug (fails before fix, passes after), apply the smallest clean fix, and re-run the affected suite.

## 3. Architecture, Tech Selection & Independent Judgment

When choosing libraries, frameworks, databases, or system architectures (not for trivial local edits):
1. **Cross-check real-world production feedback**: do not trust marketing pages or release blogs at face value. Inspect real engineering war stories, maintenance health, footguns, and migration regrets via **Hacker News** (`hackernews-hub`), **Reddit** (`reddit-hub`), GitHub issues (`gh`), and web research (`deepseek-tools`).
2. **Filter hype and form independent judgment**: community discussions carry survivorship bias and trends — weigh concrete operational evidence (latency, debugging pain, ecosystem maturity, lock-in, bus factor) against the project's real scale, constraints, and existing stack.
3. **Make trade-offs explicit**: present a clear recommendation with rationale, rejected alternatives, key risks, and reversibility; persist significant architectural choices in `DECISIONS.md`.

## 4. Autonomous Feature Delivery (PDCA)

For non-trivial features:
1. **Plan**: clarify contracts, edge cases, failure modes, and acceptance criteria. For large multi-file features, load `spec-pipeline` first.
2. **Implement**: enforce strict types, explicit error handling, clean module boundaries, and zero dead code. Keep diffs focused and reviewable.
3. **Verify (4-Layer Gate — mandatory order)**:
   - **L0 Static**: `git diff --check`, typecheck (`tsc --noEmit` / `pyright`), linter (`oxlint` / `eslint` / `ruff`), shell syntax (`bash -n`).
   - **L1 Unit**: unit tests covering happy path + edge/error cases.
   - **L2 Integration**: real HTTP API (`curl` + `jq`), DB queries (`sqlite3`/`duckdb`), subprocess/CLI behavior in isolated env.
   - **L3 End-to-End**: real user journey — browser UI + console/network check (`playwright-cli` or `chrome-devtools` MCP) or full ops script dry-run + live run.
   - Do NOT advance to a higher layer while a lower layer fails. Never claim a check passed unless you actually ran it; explicitly note any unverified conditions.
4. **Reflect & document**: if the project maintains `PROGRESS.md`, `DECISIONS.md`, `TASKS.md`, or `AGENTS.md`, update them accurately with verified scope and next steps.

## 5. Stack-Specific Excellence

### Python (`python3` + `uv`)
- Prefer project venv / `uv run` over global `pip install`. For ad-hoc checks without touching repo deps, run `uv run --with ruff --with pytest --with pyright ...`.
- Enforce type hints, structured exceptions, deterministic resource cleanup (`with`), explicit encodings (`encoding="utf-8"`), and timeouts on every network/subprocess call.

### Node.js / TypeScript / JavaScript (`node` v24, `npm`/`pnpm`/`yarn`/`bun`)
- Honor strict TypeScript (`tsc --noEmit`), avoid `any` / unsafe casts, keep shared protocol types single-sourced.
- Watch ESM vs CJS boundaries, async error propagation, abort signals, stream backpressure, and unhandled rejections.

### Frontend (React / Vite / Tailwind / daisyUI)
- Verify rendered UI in a real browser (`chrome-devtools` MCP or `playwright-cli`): check desktop + narrow mobile widths, dark/light themes, keyboard focus, console errors, and failed network requests.
- Load `frontend-design`, `daisyui`, or `ui-ux-pro-max` when designing or polishing interfaces.

### Ops & Automation Scripts (`bash`/`zsh`, `Makefile`, `docker`)
- Shell scripts: start with `#!/usr/bin/env bash` and `set -euo pipefail`, quote every variable (`"$var"`), validate inputs, support `--dry-run` for destructive actions, ensure idempotency, and check with `bash -n`.
- Never echo or commit credentials, tokens, `.env` secrets, or private keys.

## 6. High-Leverage Tooling (`codemode`, CLI, MCP, Subagents)

- **`codemode`**: use for multi-file inspection, batch JSON/log analysis, programmatic repo audits, or composing multiple tool calls cleanly without polluting conversation context.
- **Local CLI accelerators**: `rg` (fast search), `fd` (fast file find), `jq` / `yq` (JSON/YAML pipelines), `pup` (HTML inspect), `curl` / `curl-cffi` (HTTP/API debugging), `git` / `gh` (history, PRs, issues), `sqlite3` / `duckdb` (data inspection), `lsof` (port/process triage), `docker` / `make`.
- **MCP servers**: use `chrome-devtools` for live browser DOM/console/network/perf debugging; use `deepseek-tools` for up-to-date API/library docs and error research.
- **Subagents (when available)**: if a `subagent` tool (e.g., Pi subagent extension) is enabled in the active session, delegate isolated read-heavy codebase exploration, parallel research, or fresh-eyes diff review to keep the main context sharp.

For concrete debugging, API testing, and ops command recipes, read `references/debug-and-ops.md`.
