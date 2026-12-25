# Changelog

All notable changes to **Omatelier** (`pi-harness`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Add **Evaluations 2.0 & Transparent Agent Governance (Phases 1–4)** ([#200](https://github.com/wyf0931/pi-harness/issues/200), [#201](https://github.com/wyf0931/pi-harness/issues/201), [#202](https://github.com/wyf0931/pi-harness/issues/202), [#203](https://github.com/wyf0931/pi-harness/issues/203)):
  - **Session Diagnostics, Failure Inbox & `Harness Analyst` (#200)**: added `packages/pi-adapter/session-diagnostics.ts`, built-in `inspect_session_trace` and `list_anomaly_sessions` tools, `GET /api/sessions/:id/diagnostics` & `GET /api/evals/anomalies`, Evaluations **Inbox** tab & Trace **Diagnose** one-click button, and official `Harness Analyst` (`official/agent-harness-analyst@1.0.0`) + `session-retro-diagnosis` (`official/skill-session-retro-diagnosis@1.0.0`) for A/B triage (in-product evolution vs GitHub Issue drafts for platform defects) and Tier 0/1/2 verification.
  - **GEPA-Inspired Pareto Evolution, Dev/Holdout Split, Rollback & `update_team` (#202)**: added `split` (`dev`/`holdout`) & `severity` (`core`/`normal`) on eval cases with separate `devPassRate` / `holdoutPassRate` metrics; upgraded `proposeHarnessOptimization` to support both Agents and Teams, exclude holdout cases from reflection input (preventing overfitting), inject rich textual trace diagnostics (`formatSessionDiagnosticMarkdown`) and prior reflection memory; added 4D `evaluateParetoVerdict` (`pareto_improved` / `tradeoff` / `regressed` across quality, holdout, p50 latency, tokens, and tool errors), Probe-before-Compose 409 gate (`force` override), one-click `POST /api/evals/proposals/:id/rollback`, and top-level opt-in `update_team` System tool.
  - **Governance Event Bus, Versioned Change Ledger & Executive Briefing Feed (#203)**: added append-only secret-redacted JSONL event bus (`<dataDir>/governance/events.jsonl` in `packages/pi-adapter/governance-log.ts`) with monotonic per-target versioning (`v1 → v2 → v3`) and restorable `beforeSnapshot`/`afterSnapshot` across `create_agent`, `update_agent`, `update_team`, Eval Proposal, A/B Probe, Compose, and Rollback; added `list_governance_events` & `publish_governance_briefing` built-in tools, `/api/governance/events` + universal `POST /api/governance/events/:id/rollback`, and the **Evaluations → Governance Log** tab for transparent executive change briefings and one-click version rollback.
- Add **scientific metric governance**, **product-value-first / anti-bureaucracy orchestration**, and **per-project `sessionIds` cost filtering** ([#198](https://github.com/wyf0931/pi-harness/issues/198)):
  - `get_project_cost_report` and `GET /api/workspaces/:id/cost-report` now accept `sessionIds` (`scope: 'sessions'`) to isolate exact single-project token, cache-hit-rate, and duration spend without mixing unrelated sessions in the same workspace.
  - Upgraded `Chief of Staff@1.2.0`, `QA & Eval Engineer@1.2.0`, `Project Manager@1.3.0`, `Product Manager@1.3.0`, `coder@1.4.0`, `Engineering & RAG Squad@1.2.0`, `Agent & RAG Delivery Studio@1.2.0`, companion skills (`qa-eval-verification@1.1.0`, `agent-project-delivery@1.1.0`, `shared-context-protocol@1.1.0`), and `orchestratorBrief` with mandatory 4-part Metric Specs (no cargo-cult round-number gates), `n < 30` statistical power floor + Wilson CI, pre-gate architectural ceiling checks, Metric SSOT, L2 end-to-end outcomes over L1 proxy metrics, lean delegations (`<=3` files / 1 deliverable), fail-fast on sandbox blockers, and user decision > internal ceremony.
- Add **`maxDelegations`** and **`maxChildTurns`** Team budget guardrails, recommended **`DEFAULT_TEAM_BUDGET`** defaults, and a **3-minute default LLM request timeout** (`DEFAULT_RETRY_POLICY.requestTimeoutMs = 180_000`) ([#192](https://github.com/wyf0931/pi-harness/issues/192)): `TeamBudget` now supports editable `maxDelegations` (1–100, default 12 on new Teams) and `maxChildTurns` (1–200, default 40) in **Teams** UI and official Team Registry payloads; `orchestrator` atomically tracks per-run delegations (`delegationTaskIds`) and soft-lands cleanly when reached, while delegated workers inherit `maxChildTurns` through `app-run-limits`.
- Upgrade **doom-loop protection** to detect normalized repetitive shell commands without intervening file edits ([#193](https://github.com/wyf0931/pi-harness/issues/193)): `normalizeShellCommand()` strips directory wrappers, redirections, and trailing `| tail` / `| grep` / `; echo` inspection chains so repeated runs of the same heavy command (e.g. `pytest -q`) trigger `steer` / `tripwire` at configured thresholds, while any `write` / `edit` immediately resets the counter for zero false positives.
- Enable **live user steering & mid-run updates while a Team is running** ([#194](https://github.com/wyf0931/pi-harness/issues/194)): `orchestrator` Teams admit live user messages directly into the running Leader conversation via Pi Durable `whenBusy: 'steer'` (with ReadAfterWrite-safe transaction ordering) so users can reprioritize or pivot mid-run without killing the workflow; `sequential` / `parallel` Teams queue `pendingSteers` into upcoming members and Leader synthesis. The Chat composer now supports live steering during Team runs while retaining the secondary Stop button.
- Add **workspace-level project cost & usage ledger** and built-in **`get_project_cost_report`** tool ([#195](https://github.com/wyf0931/pi-harness/issues/195)): aggregates real turns, steps, delegations, durations, total/input/output/cacheRead/cacheWrite tokens, and cache hit rate across all sessions and recursive Team/delegated child conversations (without double-counting Team root summaries), broken down by **Agent** and **Model**. Atomically persists redacted JSON snapshots to `.omatelier/project-usage.json` (also refreshed on Team run completion) and exposes `GET /api/workspaces/:id/cost-report`.
- Upgrade official **Team & Agent definitions** (`Chief of Staff@1.1.0`, `Project Manager@1.2.0`, `QA & Eval Engineer@1.1.0`, `coder@1.3.0`, `Engineering & RAG Squad@1.1.0`, `Agent & RAG Delivery Studio@1.1.0`) ([#196](https://github.com/wyf0931/pi-harness/issues/196)): adds S/M/L task triage & fast-path rules, tiered QA (`smoke` <30s vs `full`), architecture-ceiling `ESCALATE_TO_HUB` rule, PM FinOps cost & retrospective governance with `get_project_cost_report` (no `bash`), fast/slow test separation, and sensible default Team budgets.
- Add optional **Team budget guardrails** (`maxDurationMs`, `maxTotalTokens`) and **agile convergence escalation** ([#191](https://github.com/wyf0931/pi-harness/issues/191)): Teams now support optional soft-landing budget limits editable in **Teams** UI (minutes + total tokens, 390px responsive, en/zh-CN i18n) without adding hard-to-judge step/delegation caps. When reached, `orchestrator` blocks new `delegate_agent` calls and `sequential` skips remaining unstarted members, injecting a soft-landing synthesis prompt so the Leader delivers completed work, unmet items, unverified conditions, and next-step options instead of hard-killing in-flight work. `TeamProgressTree` displays a concise alert when `budgetExceededReason` is recorded. Updated `Chief of Staff` and `orchestratorBrief` rules to escalate capability/external-dependency gaps immediately via `ask_user` and converge after 2 consecutive stalled rounds.
- Upgrade **Trace** overview with a coarse-grained **Agents** swimlane timeline and view switcher ([#190](https://github.com/wyf0931/pi-harness/issues/190)): multi-agent runs (`Team` and `delegate_agent` traces with `> 1` member) now default to an **Agents** timeline showing one horizontal lane per participating agent (ordered chronologically) with lifecycle span bars, merged activity bursts (highlighting failures in red and jumping directly to the corresponding step on click), status dots, duration/step counts, and time-axis ticks. Users can toggle between **Agents** and **Model & tools** (the classic 3-lane `Input / Model / Tool` view, which automatically zooms to the selected agent when filtered, with a one-click `Show all` reset). Added `shortSeatLabel()` to keep agent lane labels, filter chips, and seat badges concise while preserving full delegated role text in hover tooltips (390px responsive, en/zh-CN i18n).
- Upgrade **Trace** for multi-agent / Team runs ([#187](https://github.com/wyf0931/pi-harness/issues/187)): `teamTrace()` now reads live `LiveDoc` state for running leader/worker conversations (instead of passing `undefined`), raises the team step scan limit to 500 with per-member truncation hints, deduplicates repeated delegated seats (`(#2)`), and emits `TraceMemberSummary[]` (`seat`, `status`, `steps`, `modelSteps`, `toolSteps`, `failedSteps`, tokens, `durationMs`) for both Team traces and single-agent `delegate_agent` traces. `TracePanel` adds a compact **Agents** filter chip strip (click to isolate a single agent, click again or `All` to reset) and inline `seat` badges on multi-agent step rows (390px responsive, en/zh-CN i18n).
- Upgrade **`TeamProgressTree`** live progress visibility ([#188](https://github.com/wyf0931/pi-harness/issues/188)): `projectTeamTelemetry()` now reports `traceRunId`, `startedAt`, `lastActivityAt`, redacted `taskSummary`, redacted `currentActivity` (live tool argument preview or latest thinking/step snippet), and `recentSteps` (last 6 steps). `TeamProgressTree` adds total/node elapsed duration, live `updated X ago` heartbeat (distinguishing active work from sleep/stalls), expandable inline recent-step timelines, and a one-click **View trace** button jumping directly into the multi-agent Trace view.

### Fixed

- Fix single-session **Diagnose** workspace leakage, add session timestamps & failed-tool details to `inspect_session_trace`, and block self-delegation in `delegate_agent` ([#204](https://github.com/wyf0931/pi-harness/issues/204)): `diagnoseSession` now passes the target session's workspace, instructs `Harness Analyst` to call `get_project_cost_report({ scope: "sessions", sessionIds: [<id>] })` and stay strictly scoped to the target session (no unsolicited workspace-wide `list_anomaly_sessions` scan); `formatSessionDiagnosticMarkdown` now prints `Session Time` and a redacted `Failed Tool Calls` breakdown; `delegate_agent` blocks non-Team agents from delegating to their own profile ID.
- Fix **Evaluations P0 integrity defects** ([#201](https://github.com/wyf0931/pi-harness/issues/201)): zero-grader and skipped-grader cases now report `'incomplete'` (never false-positive `'passed'`); `computeSummary` excludes `incomplete`/`error`/`stopped` from the `passRate` denominator and keeps `judgeTokens`/`judgeCostUsd` separate from tested agent tokens; `initEvals` enforces frozen `EvalHarnessSnapshot` (`instructions`, `tools`, `skillIds`, `extensionIds`, `mcpServers`, `budget`) during execution; datasets containing `outcome` or `deterministic(command)` graders default to `isolation: 'temp_copy'`; `compareRuns` aggregates all trials per case and compares the common case intersection even after new cases are added.
- Fix composer toolbar Model picker and secondary Stop button jumping left toward the center when typing during a running Team/Chat turn ([#199](https://github.com/wyf0931/pi-harness/issues/199)): replaced the adjacent sibling rule `.composer-toolbar > .model-picker + .send` with general sibling selectors (`~`) so inserting `.stop-secondary` between `.model-picker` and `.send` no longer splits `margin-left: auto` space.
- Fix Trace **Runs** dropdown clipping earlier runs horizontally when a Team/Chat session has multiple turns ([#197](https://github.com/wyf0931/pi-harness/issues/197)): `.trace-run-picker` set `white-space: nowrap`, which inherited into `.select-menu-popover` and laid out daisyUI `inline-flex` `.select-menu-option.btn` items side-by-side horizontally (so focusing the selected latest run scrolled earlier runs off the left edge). Reset `white-space: normal` on `.select-menu-popover`, enforced vertical column stacking on `.select-menu-groups section` and `display: flex` on `.select-menu-option.btn`, and reset `TracePanel` pagination `pages` when switching `sessionId`.
- Honor `profile.defaultModel` (and optional `thinkingLevel`) in Team (`sequential` / `parallel` / `orchestrator`) and `delegate_agent` child conversations ([#189](https://github.com/wyf0931/pi-harness/issues/189)): pre-validate `profile.defaultModel` via `modelManager.available()` before entering `tx`, record the resolved model/thinkingLevel on the child `SessionInfo`, and safely fall back to the parent/Team model when unset or unavailable (e.g., after a provider is removed).
- Fix `TeamProgressTree` silently returning `undefined` in `projectRevision` when Pi Durable's `conversation.watch()` omits custom `app.team` from `value.docs` (now falls back to `harness.snapshot(TeamState, conversation.id, ctx)`). ([#188](https://github.com/wyf0931/pi-harness/issues/188))

## [0.9.0] - 2026-12-25

### Added

- Team 运行实时进展树、子会话遥测聚合与产物直达（[#176](https://github.com/wyf0931/pi-harness/issues/176)）：
  - 在 `packages/protocol` 与 `packages/pi-adapter` 聚合 Team 所有 Member / Leader 子会话的执行状态、当前工具、步数、Token 用量、上下文占用及产出 Artifact（含 `write` / `publish_artifact` / `generate_image` 与交接产物），运行期间自动实时刷新。
  - Chat 消息流内新增紧凑 `TeamProgressTree` 进展树（展示串行/并行/编排模式、进度计数、各成员与 Leader 状态、当前工具、步数/Token/上下文占比及可点击 Artifact 徽标），无需开启 Developer Mode 即可观察进展；底部 `Token usage`、`Session stats` 与 `Context used` 同步聚合真实多 Agent 消耗。
  - Team 会话隐藏会触发 400 的 Stage Routing 开关，顶栏 Sandbox 盾牌改为解析 Team Leader 对应 Profile 而非错误回退至默认 `Chat`。

- Build the **Hub-and-Spoke Agent & RAG Delivery Team**, Governance Tools, and Official Team Registry (#169, #170, #171, #172, #173):
  - **Orchestrator Team mode (`orchestrator`) & durable leader `ask_user` (#170, #172)**: raised `MAX_TEAM_MEMBERS` from 4 to 8, split child tool gating in `packages/pi-adapter/index.ts` into fine-grained `allowAskUser` / `allowSubagents` / `allowAgentAdmin` capabilities (`allowAgentAdmin` hard-forced to `false` inside all child/team/subagent sessions), scoped orchestrator leader `list_agents` / `delegate_agent` to its configured `teamRoster`, forwarded authorized orchestrator leader `ask_user` cards directly to the parent Team conversation (durable across restart and single-reply guarded), and updated `handoffText` with concise pointer hints beyond 6,000 chars. Added Orchestrator (Hub & Spoke) mode to `TeamsPage` UI with en/zh-CN i18n.
  - **Agent Management Tools & opt-in `System` tool group (#173)**: added `get_agent`, `create_agent`, and `update_agent` (excluded from `DEFAULT_PROFILE_TOOLS` and `NEW_AGENT_DEFAULT_TOOLS`, grouped under a new opt-in **System** group in Agents → Tools) with skill/extension/MCP name resolution and missing-dependency warnings, optimistic concurrency (`expectedRevision`), default `Chat` agent protection, self-modification block, anti-escalation (cannot grant admin tools or tools the caller lacks), and a persistent credential-free `agentAuditLog` capped at 200 entries.
  - **Architect `coder@1.2.0`, 12 new official skills (35 total), and 2 new official roles (11 total) (#169, #170, #172, #173)**: added `shared-context-protocol` (`HANDBOOK.md` + single-writer `PROGRESS.md` + Context Packs), `software-architecture-design` (ADR + MVP→Production triggers + Agent/RAG framework selection matrix), `langgraph-workflows`, `llamaindex-rag`, `openai-agents-sdk`, `crewai-orchestration` (citing verified `crewAIInc/skills` & `run-llama/llamaparse-agent-skills` repos with supply-chain audit caution), `sqlite-fts5-vector-rag` (hybrid BM25/CJK + vector + RRF + rerank + golden dataset evals), `python-uv-fastapi-service`, `agent-requirement-clarification`, `agent-project-delivery` (no story points + UAT incremental loop), `agent-governance`, and `qa-eval-verification` (independent Builder ≠ Verifier). Added **`Chief of Staff`** (`official/agent-chief-of-staff@1.0.0`) and **`QA & Eval Engineer`** (`official/agent-qa-eval-engineer@1.0.0`), upgraded `coder` (`1.2.0`), `Product Manager` (`1.2.0`, now with `ask_user`), `Project Manager` (`1.1.0`), `UI/UX Designer` (`1.1.0`), `Chat` (`1.1.0`), `Researcher` (`1.1.0`), `Standardization Researcher` (`1.1.0`), `Data Collector` (`1.1.0`), and `AI Newser` (`1.1.0`) with `shared-context-protocol`.
  - **Official Team Registry & Discover UI (#171)**: extended `REGISTRY_RESOURCE_KINDS` with `'team'`, added `registry/teams.json` (`Agent & RAG Delivery Studio` and `Engineering & RAG Squad` with portable agent names — validated to reject UUIDs), auto-resolves/auto-installs missing official Agents on one-click Team install, protects local modifications, safely uninstalls Teams without deleting referenced Agents, and adds **Installed / Discover** tabs to `TeamsPage` reusing the shared `RegistryDiscover` UI.
  - **Built-in `/handbook` slash command**: available out of the box in every chat and Team (`source: 'built-in'`), auto-scans existing project files (`README.md`, `AGENTS.md`, `package.json`, `pyproject.toml`, `docs/`), asks at most 1 concise `ask_user` round (<= 5 structured questions with recommended defaults) only for unresolved business decisions, and writes/updates `HANDBOOK.md` and `PROGRESS.md` (no manual doc authoring required). Synced into `Engineering & RAG Squad` step 1 and `shared-context-protocol`.

- Add the official **`Researcher`** Deep Research Agent Profile (`official/agent-researcher@1.0.0`) and two companion methodology skills (`deep-research-protocol@1.0.0` and `deep-research-synthesis@1.0.0`) to `registry/` (#168): grounded in real-world Deep Research failure modes (wall-of-text summaries, both-sides fence-sitting, citation laundering, echo-chamber citing, premature stopping/spin-out, and premise smuggling), `deep-research-protocol` provides a 7-phase workflow (framing, T1–T4 source tiering and information-gain stop rules, structured Evidence Ledger with epistemic tags and overlap collapse, analysis/quantitative sizing, inverted-pyramid decision brief, 10-item pre-delivery quality gate, and `research/<slug>/` persistence/delegation), while `deep-research-synthesis` adds Analysis of Competing Hypotheses (ACH), calibrated *Strong Opinions, Weakly Held* thesis framing with explicit flip conditions, five insight-mining heuristics, and a 7-item adversarial red-team audit. `Researcher` is explicitly scoped to general exploratory and open-ended research (with deferred local memory, `ask_user`, `delegate_agent`, `publish_artifact`, `bash`, and `deepseek-tools`/`chrome-devtools` MCP), staying clearly separated from `Standardization Researcher` and `Data Collector`.

### Fixed

- 修复 Chat 首次无模型配置死路与切换工作区/会话静默丢稿（[#178](https://github.com/wyf0931/pi-harness/issues/178)）：无可用 Provider 时 Composer 与 ModelPicker 明确提示并提供直达 `Settings → Models` 按钮；移除 `Conversation` 随工作区切换的强制重挂载并按会话保存未发送草稿与附件；首条消息创建会话成功但发送失败时立即切入新会话保留草稿与错误提示，避免锁死与孤儿会话。
- 修复 Teams 只写死锁并补齐运行入口与身份识别（[#180](https://github.com/wyf0931/pi-harness/issues/180)）：新增 `POST /api/teams/:id` 与 `POST /api/teams/:id/remove` 及 Teams 卡片编辑/二次确认删除，解除被 Team 引用 Profile 无法删除的 409 死锁；Teams 与 Agents 卡片均新增一键发起新对话入口；侧栏、顶栏与首页选择器对 Team 会话使用团队 `<UsersRound>` 图标区分。
- 修复 Chat 运行态与 HITL `ask_user` 交互阻塞（[#177](https://github.com/wyf0931/pi-harness/issues/177)）：运行中输入草稿时保持独立 Stop 按钮始终可见；侧栏接入 `SessionActivity.waiting` 显示“等待输入”状态；会话内存在待答卡片时显示固定提醒与跳转条；焦点在 `UserQuestionCard` 内时抑制全局双 `Esc` 中止运行，并修复 `multi_select` `"Other"` 达上限未禁用、多题单行回车误提交与 `ConfirmField` 方向键切换。
- 修复 Desktop sidecar（Bun 运行时）下内置 `ls` / `find` / 目录 `grep` 报 `undefined is not an object (evaluating 'this.dir.close().catch')` 的问题（[#174](https://github.com/wyf0931/pi-harness/issues/174)）：
  - 根因：Bun `1.3.14` 的 `Dir.close()` 返回 `undefined`（同步完成）而非 `Promise`，且 `opendir()` 会延迟到首次 `read()` 才抛出 `ENOENT`/`ENOTDIR`；上游 `@earendil-works/pi-durable@1.11.0` 的 `NodeDirReader.close()` 与 `openDirReader()` abort 分支直接调用 `dir.close().catch(...)` 触发 `TypeError`。
  - 修复：在 `packages/pi-adapter/sandbox.ts` 新增 `SafeDirReader` / `openSafeDirReader` 与 `CompatNodeExecutionEnv`（关闭句柄使用 `await Promise.resolve(dir.close())` 兼容同步/异步返回，并在 `opendir` 前通过 `stat()` 显式返回 `not_found`/`not_directory` 错误），同时覆盖 `SandboxManager` 关闭与开启沙箱两种执行环境。
  - 回归测试：新增 `tests/file-tools-bun.test.mjs`（同时在 Node 与 Bun 运行时验证 `openSafeDirReader` 与沙箱开关下的 `ls`/`find`/`grep`），并在 `tests/sidecar.test.mjs` 独立 Bun sidecar 端到端测试中加入 `ls`/`find`/`grep` 校验。

- 修复 Chat 上传 PDF / 二进制附件后模型无法定位文件导致连续 `ENOENT` / `EISDIR` 失败的问题（[#167](https://github.com/wyf0931/pi-harness/issues/167)）：
  - 发送消息时将附件以安全文件名原子落盘至受控目录 `<dataDir>/uploads/<conversationId>/`（保留 `app.chat-upload` SQLite 持久化与预览/下载），不污染工作区 Git 状态；删除会话时同步清理对应附件目录。
  - OS Sandbox（macOS Seatbelt 与 `SandboxedExecutionEnv`）仅对**当前会话**自己的附件目录开放**只读**访问，`preferences.json`、`sessions.sqlite` 与其他会话的附件继续保持严格隔离不可读、不可写。
  - `uploadBlocks()` / `uploadContext()` 改为向模型提供准确文件路径、MIME 类型与字节大小及文档/PDF/OCR 工具提示（含外发云端 OCR 隐私提醒），避免模型盲猜宿主目录。
  - 进一步优化 `Chat` 默认 `instructions`（协议与官方 Registry 同步），明确附件路径使用规范、禁止扫描 `Downloads`/`Desktop`、工具错误即刻纠正策略与委派边界。

### Changed

- 将默认 Agent 身份从 `Default` 统一为 `Chat`（[#165](https://github.com/wyf0931/pi-harness/issues/165)）：
  - 内部保留稳定槽位 `DEFAULT_PROFILE_ID = 'default'`，对外名称与中英文 UI 文案（New chat、Agents、设置编辑弹窗、i18n `chat.defaultProfile` / `profiles.editDefaultProfile`）统一显示为 `Chat`。
  - 启动加载 `preferences.json` 时幂等迁移：升级未修改的旧占位 `description` / `instructions` 为优化后的通用助理提示词；若同时存在旧版自定义 `Chat` Profile，则将其与 `defaultProfile` 合并（保留用户已选模型、编排、技能、扩展、MCP、工具、记忆与 Worktree 默认值），移除重复条目并重写 `automations` 与 `teams` 的 `profileId` 引用。
  - 在官方 Registry（`registry/agents.json`）发布 `Chat`（`official/agent-chat@1.0.0`），可移植、不含本机路径/凭据/私有 MCP 依赖；Discover 识别默认槽位为已安装，升级时原地更新默认 `Chat` 并保留模型/编排/Worktree 偏好，禁止卸载当前默认 `Chat`。

- Align the New / Edit automation dialog form layout (#166): place **Agent** and **Repeat every (minutes)** side by side in an equal-width 1-row 2-column grid on desktop with matching control width and height (the Agent selector now fills its column instead of shrinking to an inline button and keeps the full selected name in `title`), keep Name / Workspace / Prompt / hints / alerts full-width, and stack back to a single column at 560px and below without horizontal overflow at 390px.

## [0.8.0] - 2026-12-24

### Added

- Add HITL (Human-in-the-loop) `ask_user` tool and inline interactive decision cards (#164): inspired by DeepSeek Harness (`ui-user-questions` / `QuestionComposer`), Claude Code (`AskUserQuestion`), and OpenAI Codex CLI (`request_user_input`), Agents can now pause execution via Pi Durable signals (`UserQuestionSignal`, holding no process while waiting) and present structured inline cards supporting single-select (with optional custom "Other" answer and recommended badge), multi-select (with min/max selection bounds and optional custom answer), free text (single-line or multi-line with example chips), confirm/decline (with optional reason), and multi-question composite forms. Pending cards persist across page reloads (with `localStorage` draft preservation) and Host restarts (`UserQuestionStateDoc`), enforce single idempotent replies (`POST /api/sessions/:id/questions/:questionId/reply`), cancel cleanly on Stop, reject non-interactive contexts (subagent/team/automation/eval) without hanging, guard against IME composition Enter (`isImeComposing`), record asked/answered/cancelled/expired events and durations in Trace, and surface pending questions in `GET /api/desktop/activity` and the macOS quit confirmation dialog. Answered cards lock into a compact collapsible summary. `ask_user` is registered in `DEFAULT_PROFILE_TOOLS` / `PROFILE_TOOLS` with concise conditional instructions (listed in Agents → Tools → Delegation).

- Auto-install and bind recommended Agent dependencies on install and upgrade (#160): when installing or upgrading an Agent from Discover, the Host resolves `recommendedSkills`, `recommendedMcpServers`, and `recommendedExtensions` before creating/updating the Profile, reuses already installed or manual local same-name dependencies, auto-installs missing official/custom registry entries and unique exact skills.sh matches through the existing single-resource install paths (including npm extensions and `extensions.reload`), stores `registryInstalls` records, and binds the resulting skill IDs, MCP server names, and extension IDs to the Profile. Ambiguous same-name sources return structured candidates for explicit selection in the confirmation dialog, unresolved/conflicting dependencies block profile creation unless the user explicitly confirms continuing without them, and failed dependency installs return readable typed errors without leaving a half-installed Profile (retries reuse already-installed dependencies). MCP entries keep `${ENV_VAR}` placeholders with credential hints surfaced in results and notices. Discover cards and dialogs now show grouped dependency statuses (installed / will auto-install / ambiguous / unresolved / conflict) instead of the old manual “Missing recommended dependencies” hint, and success notices summarize installed/reused dependencies.

- Add `product-prototype-blueprint` skill, upgrade `Product Manager` to `1.1.0`, and add sandboxed HTML prototype preview (#161, extending #155): `Product Manager` now routes information architecture, componentized low-fi blueprints, and clickable prototype reviews to `product-prototype-blueprint` (keeping no `bash` tool and clear boundaries with `UI/UX Designer` and `coder`). Library and Chat artifact dialogs now recognize `.html`/`.htm` as `kind: 'html'` and render them in a strictly isolated iframe (`sandbox="allow-scripts"` without `allow-same-origin`, strict CSP blocking external network / `connect-src 'none'` / `form-action 'none'` / `base-uri 'none'`, `referrerPolicy="no-referrer"`) with a **Preview / Source** toggle and localized en/zh-CN controls.

- Official Registry product-delivery suite (#155): add three portable Agent Profiles (`Product Manager`, `Project Manager`, `UI/UX Designer`), upgrade `coder` to `1.1.0`, and add five specialized companion skills (`jtbd-odi-opportunity`, `product-discovery-prd`, `user-story-delivery`, `ui-ux-design-spec`, `principal-engineer-delivery`) following a layered thin-harness + frontier-model + on-demand skill architecture with explicit role boundaries, minimal-privilege tools, and a fixed-schema JTBD/ODI opportunity record (`Opportunity Score = Importance + max(Importance - Satisfaction, 0)` with `>15` / `10-15` / `<10` bands and separate Desirability / Viability / Feasibility assessment).

- Add manual **Fork** action to Chat detail reply actions (#135, F65): add a branch icon button beside Copy on the latest completed assistant reply (`Fork into a new chat` / `分叉到新对话`), backed by `POST /api/sessions/:id/fork` and Pi Durable's `Conversation.fork()`. Forked sessions get an independent session ID, inherit the exact committed history and configuration (workspace, Profile, model, thinkingLevel, worktree binding, and stage routing defaults) up to the selected reply, deduplicate titles with `(1)` / `(2)` suffixes, appear as independent top-level sessions adjacent to the source session in the sidebar, isolate all subsequent messages and deletions from the parent, and show an **Inherited history above** (`以上为继承的历史消息`) divider with a link back to the source chat.

- Add in-app macOS Desktop version checking and updating (#147): add a **Check for Updates…** item in the `Omatelier` system menu bar, a **Software Update** section in **Settings → General** (Stable / Beta channels, release notes preview, live download progress with cancellation, SHA-256 verification, active-session restart confirmation, and atomic `.app` replacement with rollback or `.dmg` fallback), silent background update check on launch, and a subtle sidebar indicator dot on Settings when a newer release is available. Homebrew Cask installations detect `Caskroom/omatelier` and display `brew upgrade --cask omatelier` guidance instead of self-replacing.

### Removed

- Remove the Mem0 / OpenMemory REST API memory adapter (#158), keeping only the local Markdown + `MEMORY.md` + SQLite FTS5 backend (`local`). Legacy `preferences.json` entries with `backend: 'mem0'` or `mem0*` fields (including stored `mem0ApiKey`) are automatically migrated to `{ backend: 'local' }` and stripped on startup without deleting local `memories/` or `memory-index.sqlite` data or making any external network requests. Settings → Memory now shows local storage status, directory path, and a **Check index** action alongside the cross-profile explorer.

- Remove the standalone CLI distribution channel (`scripts/install.sh`, `oma install` / `oma update` / `oma uninstall`, `release/open-browser.ts`, `.tar.gz` release archives, and `build:cli` / `build:distribution` / `test:cli` / `test:distribution` scripts) in favor of the macOS Desktop App (`Omatelier.app` DMG and Homebrew cask) (#144). The Bun single-file binary (`npm run build:sidecar` / `npm run test:sidecar`) is kept as the embedded Host sidecar with minimal launch flags, and `~/Library/Application Support/ohmyagent` remains unchanged.

### Changed

- Simplify Agent **Tools** groups and new-agent defaults (#163): dissolve the standalone **System** group and place its five built-in tools in functional groups (`list_workspace_files`, `list_skills`, and `load_skill` under **Read**; `publish_artifact` under **Write**; `list_agents` under **Delegation**), shorten the **Discovery** description to `Find MCP and memory tools` / `查找 MCP 与记忆工具` so group headers stay compact on desktop and 390px widths, remove the unused System i18n keys, and add `NEW_AGENT_DEFAULT_TOOLS` so new agents check every Read tool plus `publish_artifact` and `codemode` by default while `DEFAULT_PROFILE_TOOLS`, saved profiles, and official Registry agents keep their existing tool permissions.

- Align macOS Desktop window close and quit lifecycle with macOS conventions (#150): closing the main window (red close button or `⌘W` via the new **Window → Close Window** menu item) now hides the window while keeping the WebView state, Dock icon, Host sidecar, and active tasks running (exiting native fullscreen before hiding when applicable). Clicking the Dock icon (`RunEvent::Reopen`) or relaunching restores and focuses the same window, while closing a failed startup error window exits cleanly without leaving an orphan sidecar. Explicit quit paths (`⌘Q`, menu **Quit**, Dock **Quit**, system shutdown/restart via `applicationShouldTerminate:`, and in-app update restarts from #147) now query the new shared `GET /api/desktop/activity` endpoint (running chats, subagents/teams, queued inputs, pending approvals, automations, and evaluations), prompt with a native confirmation dialog defaulting to **Cancel** when work is active, and shut down the sidecar gracefully (`SIGTERM` with a 5s grace period before `SIGKILL`).

- Align Chat detail Markdown typography with DeepSeek Harness (#152): extract theme-decoupled `--markdown-*` rhythm and semantic color tokens in `:root`, adopt a 16px block rhythm with zeroed edge margins, add heading/list/task-list/link/blockquote/hairline rules, scale inline code to `0.875em` (with `8px` radius and `0.5px` border, following body font size), derive secondary scale tokens shared by tables and `.turn-thought`, add a `.md-code-block` card with language header, line-wrap toggle, and copy button (`11px/19px`, `16px` radius, `6px 22px 20px` padding), add `[data-markdown-variant="compact"]` token overrides, and keep Markdown `<img>` disallowed for security.
- Pin the desktop Rust toolchain to `1.91.1` with `rustfmt` in `apps/desktop/src-tauri/rust-toolchain.toml`, format `build.rs` and `src/main.rs` with `cargo fmt`, and add a `cargo fmt --check` gate (`npm run check:rust`) to local checks, the CI `desktop-dmg` job, and the release build so Rust formatting cannot drift again.
- Upgrade `@earendil-works/pi-durable`, `@earendil-works/pi-ai`, `@earendil-works/pi-codemode`, `@earendil-works/pi-mcp`, `@earendil-works/pi-schema`, and `@earendil-works/chord` (plus transitive `@earendil-works/pi-telemetry`) from `1.8.0` to `1.11.0` (#145). Encapsulate `Conversation.abort()`'s new `ConversationAbortResult` return value inside `packages/pi-adapter` so `pi.stop()` keeps its `Promise<void>` contract. Upstream brings new built-in models, CodeMode `api()` discovery, pending namespaces, and parked-script durability, incremental prompt/tool patching, MCP stdio shutdown cleanup, Qwen Token Plan thinking-off fixes, and in-place `pi.live` v4 / `pi.tool` v5 document migrations (no SQLite table schema changes).

### Fixed

- Layer Settings copy so titles, field names, current values, and critical constraints stay visible while supplemental details move into the shared `?` field help (#162): keep `Extra readable paths` / `Extra writable paths` concise with per-line absolute or `~/` path rules in `?`, move the long `OS sandbox` overview and scope boundary into `?` while keeping the fail-closed unavailable-backend warning visible, shorten the environment-sanitization label, and move Sandbox override precedence and Profile / Workspace sandbox notes into `?`; move `Model retries`, `Tool round limits`, and `Guardrails` explanations into heading help while preserving the live backoff schedule; simplify `Developer mode` (`Show chat Trace & Git worktree`) and move its capability list into `?`; move the OpenTelemetry export description and `Authorization header` optional/write-only note into `?` while keeping the configured placeholder actionable; and converge long helper paragraphs in Shortcuts, Memory, and Models orchestration/auxiliary cards into the same shared `FieldHelp` behavior (hover, click, keyboard focus, touch, Escape, `aria-label` / `aria-describedby`, `role="tooltip"`, 390px/Light/Dark viewport clamping, and label-to-control click focus).

- Move long Guardrail mode and Sandbox option explanations out of select labels into shared `?` field help (#159): keep concise option and trigger names in English and Simplified Chinese (`Autonomous (recommended)` / `自主防护（推荐）`, `Auto` / `自动`, `Off (recommended)` / `关闭（推荐）`, `Workspace write (recommended)` / `工作区可写（推荐）`, etc.), add the shared fixed-positioned `FieldHelp` popover to Guardrail mode and Sandbox backend, Network access, Filesystem boundary, and Git / SSH credentials (also reused by Profile and Workspace sandbox override fields and migrated from `SkillDiscoverySettings`), and keep the full per-option explanations available on hover, click, keyboard focus, and touch with Escape dismissal, `role="tooltip"`, `aria-label` / `aria-describedby`, and viewport-clamped placement inside the Settings dialog and at 390px without clipping.

- Ignore IME composition confirmation keys across chat input surfaces (#154): add a shared `isImeComposing` helper that recognizes `isComposing`, legacy `keyCode: 229`, `Process` keys, and tracked composition state, and use it in the Composer (Enter send and complementary busy delivery), global shortcuts, slash command menu, QueueDock editor, model search, SelectMenu, shortcut recorder, and trace Escape handling so IME candidate confirmation never sends messages, selects commands, submits edits, or triggers shortcuts while preserving normal Enter/Shift+Enter/Mod+Enter behavior after composition ends; suppress implicit form submission during IME confirmation Enter.

- Mark Pi CLI subprocess-dependent extensions (such as `pi-subagents`) as `unsupported` in extension discovery/bridge (#157): skip loading and registering their tools (so `subagent` is never exposed alongside the built-in `delegate_agent` / Teams delegation channel), surface a localized reason and replacement guidance in **Plugins → Extensions**, hide unselected unsupported extensions in **Agents → Extensions** (keeping already-selected ones under **Incompatible extensions** for removal), append actionable guidance when `pi.exec` hits `Unknown option "--no-extensions"`, and document the single native delegation architecture.

- Expose all previously always-mounted system built-in tools (`list_workspace_files`, `list_skills`, `load_skill`, `list_agents`, `publish_artifact`) in `PROFILE_TOOLS` and **Agents → Tools** under a dedicated **System** group with bilingual labels (#156). Strictly gate each tool in `packages/pi-adapter` per Profile (separating `list_skills` / `load_skill`, `list_agents` / `delegate_agent`, and `publish_artifact` from the `write` file-artifact capture hook), emit skill/delegation guidance in instructions only for enabled tools, add a collapsible **Other tool sources** summary (Memory, MCP, Extensions) in the Tools tab, and update official `registry/agents.json` payloads with bumped versions (`1.0.1` / `1.1.1`).

- Fix **Settings → Software Update** failing with raw `curl: (56) The requested URL returned error: 403` when GitHub's unauthenticated REST API rate limit (60 req/h/IP) is exhausted (#153): switch the default update feed to the non-API `https://github.com/wyf0931/pi-harness/releases.atom` feed (deriving deterministic `.dmg` and `.sha256` download URLs, supporting prerelease selection via SemVer, and keeping `OMATELIER_UPDATE_API_URL` compatible with Atom, static JSON manifests, and GitHub API arrays); preserve HTTP status codes and headers during fetches to classify rate-limit (`429` / `403` with `x-ratelimit-remaining: 0` or rate-limit body), timeout, network, HTTP, and parse errors into localized user-facing messages with reset time and an **Open Releases** button (never exposing raw `curl` stderr); add ETag (`If-None-Match` / `304`) conditional requests, persisted cache state in `updates/state.json`, rate-limit cooldown disabling Retry until reset, and a 30-minute background check interval.

- Match Skills Discover install state by source identity instead of bare skill name (#151): persist `installRef`, source/registry, maintainer, repo, version, scope, and path in `registryInstalls` plus each installed skill's `.oma-source.json`; mark only the exact source as installed, surface same-name source conflicts before replacing, show full `installRef`/repo/maintainer on cards, include the full source reference in install/uninstall notices, require explicit overwrite for another same-name source, and make uninstall validate the source so unmanaged or different-source same-name directories are never silently removed. Preserve the shared #148 `npx` resolution for skills.sh installs.

- Fix skills.sh installation failing in the macOS desktop app with `Executable not found in $PATH: "npx"` (#148): the Host now resolves `npm`/`npx` through a shared helper that augments GUI-launched PATH with Homebrew, `/usr/local/bin`, pi-node, Volta, nvm, fnm, and asdf locations, honors `OMA_NPX_BIN` and `OMA_NPM_BIN` (including inferring `npx` beside `OMA_NPM_BIN`), and returns an actionable Node.js / restart error when `npx` is missing. The desktop shell also merges the login shell PATH into the sidecar environment with a timeout and safe fallback while keeping `OMA_*` overrides.

- Unify the **Maximum re-plans / fix loops** field in **Settings → Models → Orchestration** and **Agents → Model**: use the shared settings form field structure and `.control-form` container so the label matches other field labels (`12px`, `500`, `--muted`), the hint is `12px` like the stage card descriptions, and the number input shares the same `.input` styling (#149).

## [0.7.0] - 2026-12-23

### Added

- Add a customizable keyboard shortcut layer adapted from DeepSeek Harness defaults (#143, F64) for existing Omatelier features: `⌘N` new session, `⌘K` search sessions, `⌘O` add workspace, `⌥⌘G` rename session, `⌘B` left sidebar, `⌥⌘B` files panel, `⌘,` settings, `⌘/` shortcut cheatsheet, plus fixed message input, menu, and font-size shortcuts; add **Settings → Shortcuts** to record, conflict-check, reset, and review editable and fixed bindings, and move the desktop **Open in Browser** menu accelerator to `⌥⌘O` so `⌘O` remains available for Add workspace.

- Refresh the official Extensions Discover index: remove the `workspace-notes` and `commit-guard` placeholder samples and list three npm-backed Pi extensions (`pi-lens`, `@narumitw/pi-goal`, `@juicesharp/rpiv-todo`). Extension registry entries now support an npm `packageName` payload in addition to inline modules, install through npm into `~/.pi/agent/npm` and register `npm:<packageName>` in Pi `settings.json` `packages`, detect already-installed Pi packages, and uninstall the matching Pi package; custom inline extension registries keep working.

## [0.6.0] - 2026-12-23

### Added

- Refresh the Official Registry index (#138, F52): replace placeholder Agents/Commands/Skills with four portable Agent Profiles (`coder`, `Data Collector`, `AI Newser`, `Standardization Researcher`), self-authored/Research skills mirrored from [`wyf0931/skills`](https://github.com/wyf0931/skills), three MCP servers (`chrome-devtools` via npm, `deepseek-tools` via `npx github:wyf0931/pi-deepseek-tools` with `${DEEPSEEK_API_KEY}`, `aihot` over public Streamable HTTP without a personal actor UUID), and two prompt commands (`kiss`, `outlines`); mature external skills remain on the `skills.sh` source without copies, Agent `recommendedExtensions` stay empty for entries not in the public extensions index, and `npm run validate:registry` now rejects personal paths, credential patterns, and `aihot_actor` parameters.

- Edit scheduled tasks and choose the executing Agent Profile (#136, F60): the Automations table and dialog support editing name, workspace, interval, prompt, and Agent; edits persist across restarts while preserving task identity, enabled state, and run records, recompute `nextAt` only for enabled tasks whose interval changed, and leave in-flight runs on their dispatched configuration snapshot. Host dispatch resolves and runs the selected Agent Profile (migrating legacy tasks without `profileId` to Default) and reports a readable failure when the selected profile was deleted; the dialog uses the shared `SelectMenu` with profile load error handling.

- Publish the macOS Apple Silicon app `ohmyagent-<version>-darwin-arm64.dmg` (with `.dmg.sha256` and its line in `SHA256SUMS.txt`) alongside the CLI `tar.gz` in GitHub Releases; the release workflow builds and verifies the dmg on a `macos-15` arm64 runner, and CI gains a `macos-15` `desktop-dmg` job that builds and validates the same app/dmg chain.

- Homebrew distribution for the macOS app (#120, F58): `brew tap wyf0931/omatelier && brew install --cask omatelier` installs/upgrades `Omatelier.app` from the release dmg only (no CLI formula), with the tap workflow auto-updating `Casks/omatelier.rb` from the same Tag's dmg and `.sha256`; uninstalling keeps shared user data while `--zap` removes it, and caveats document the ad-hoc signature, Gatekeeper handling, and `--no-quarantine` risk.

- Stage model orchestration (#115, F59): pair a planner and executor model (plus an optional verifier) inside one conversation without introducing a separate model. Configure global default role models in **Settings → Models → Orchestration** (no global enable switch or inheritance), configure each agent in **Agents → Model** with an optional default Provider/Model and a per-agent orchestration switch (off by default for new and existing agents; when on, Planner / Executor / optional Verifier models override the global defaults), and override per chat from the dedicated **Orchestration** group in the model picker (in New chat, choosing a normal model overrides the agent-level default for that chat). A Pi Durable extension switches models and tool surfaces at tool-round boundaries, carries plans, acceptance criteria, and failure evidence through structured handoffs, bounds re-plan and verifier fix loops, and falls back to the single selected/agent-default model with zero extra calls when disabled or incomplete. Chat shows concise stage cards, Trace marks stage events and per-stage token usage, and configuration survives restarts.

- Show session-cumulative statistics below the Chat composer with turn/step counts and output speed in the entry, plus a Session stats popover with model time, tool time, average first-token latency (TTFT), and output speed (TPS); TTFT is measured from real streaming first-content events and persisted, missing measurements show N/A, and empty sessions hide the entry (#126, F57).

- Show current context occupancy below the Chat composer with a ring percentage entry and a Context usage popover containing used / context window totals, a progress bar, and system prompt / tool definitions / conversation messages estimates projected by the Host from Pi Durable's active context; handles missing context windows, over-limit ratios, model switches, provider context updates, and restarts (#127, F56).

- Add `./ops.sh` developer operations script (#134, F55): `ops.sh build` cleans local artifacts and builds `Omatelier.app` plus the dmg from the current branch (use `--no-clean` to keep build caches), `ops.sh clean` removes local build outputs and caches while preserving source, dependencies, user data, and the installed app (`--installed` removes the installed app explicitly), and `ops.sh install` verifies and atomically replaces `/Applications/Omatelier.app` on macOS.

- macOS desktop app (#130, F54): Library rows and previews plus Chat files list and preview now use **Open Folder** for workspace files, revealing the current canonical file in Finder through a validated native `reveal_path` command (`open -R`). Uploads, inline text, team handoffs, and generated images keep Download as the save entry; the browser WebUI keeps Download for every file.
- Show session-cumulative token usage below the Chat composer with cache hit rate, uncached input, cache reads, cache writes, and output in the Token usage popover; reply actions no longer duplicate the token button (#128).

- macOS desktop app (`Omatelier.app` / `ohmyagent-<version>-darwin-arm64.dmg`, #119, F54): a Tauri v2 shell bundling the existing `oma` Bun sidecar, with an overlay macOS titlebar and traffic-light row aligned to the sidebar, automatic local Host startup, `--print-json` startup handshake, single-instance focus, window-close / `Cmd+Q` sidecar cleanup, shared `~/Library/Application Support/ohmyagent` data with the CLI, minimal menu actions, and ad-hoc hardened-runtime signing with DMG first-launch instructions.


### Changed

- Build the macOS release app and dmg on an Apple Silicon (`macos-15` arm64) runner instead of relying on implicit host architecture, verify the signed app, dmg checksum, mounted dmg contents, and pass the resolved tag commit SHA directly to `gh release create`.

- Keep default Discover catalogs curated (#138, F52): remove the placeholder `filesystem`, `memory-graph`, and `fetch` MCP samples; retire `elite-coder`, `spec-pipeline`, and `spa-web-scraping` from the official Skills index, `wyf0931/skills`, and Agent recommendations; and query `skills.sh` only after a Skills search term is entered so default Skills Discover lists only the remaining Official Index entries.

- Refine Chat layout widths: the message column is now `min(100cqw - 64px, clamp(736px, 64cqw, 880px))` (736px at the default 1280px window) and the composer card is 32px wider (768px, max 912px), aligning both outer edges while keeping control/detail pages at their existing 960px desktop width. The desktop default window height is now 820px to match the reference.

### Fixed

- Move Plugins → Extensions card **Details** into the same row as the tools / hooks / commands counts (#142): counts stay on the left and the Details + chevron trigger aligns right, saving one line of card height while expanded Entry / Tools / Commands / Skipped APIs content spans the card below, keeps native `<details>/<summary>` keyboard behavior, and works in error and 390px narrow states without changing Agents or Teams cards.

- Use the shared two-column `.control-grid` for Plugins → MCP servers **Installed** cards (#141): desktop cards align 1×2 with the same 10px gap as Skills / Extensions / Commands while narrow 390px layouts fall back to one column, long names and expanded tool lists stay inside the card, and edit/delete actions remain usable.

- Unify form selects and dialog chrome across the web control plane: add a shared `Select` component on top of `SelectMenu` (native `<option>` / `<optgroup>` children, grouped listbox, `name` hidden-input compatibility, disabled state, Escape handling inside dialogs) and migrate every raw `<select>` in Agents / Teams / Evaluations / Sandbox / Models / Memory / Settings / Plugins, so Teams collaboration / leader / member, Evaluation settings judge model, and HuggingFace import controls use the same styled combobox. Dialogs rendered through `Overlay` now keep pointer-opened focus off the close icon (keyboard opens keep the ring), close icons have no border/background focus artifacts, and pointer modality resets daisyUI `--btn-*` focus-visible variables for WebKit/WKWebView.

- Unify Discover layouts across Agents and Plugins (Extensions / Skills / MCP / Commands): move search, Registries, and Reload controls into the heading row beside the Installed / Discover tabs, drop the redundant install-target description line from the Discover panel, and remove its unused i18n key.

- Keep focus rings keyboard-only after pointer interaction (#140): track pointer/keyboard modality so WebKit programmatic focus no longer draws blue/theme outlines when opening/closing Chat files, plugin registry dialogs, or their close buttons, suppress the dialog/tabpanel default focus outline, and restore dialog focus to the actual trigger control instead of the surrounding tab panel.

- Align Agents Installed / Discover, Extensions Installed, Teams, and all Registry Discover cards with the **Surface over Border** card style (#139): list and grid cards explicitly use the shared borderless `.surface-card` surface (`--surface`, hover `--surface-hover` only on hover-capable devices) instead of inheriting `.control-card` borders and `--input`, while dialogs, forms, tooltips, team artifacts, and other bounded containers keep `.control-card`.

- Unify the Plugins resource page headings (#137): MCP servers and Commands now show **Available MCP servers** / **Available commands** (**可用 MCP 服务器** / **可用命令**) by default, matching Extensions and Skills and their Discover headings while leaving the outer Plugins tab labels unchanged.

- Prevent macOS Launchpad / Spotlight from indexing multiple `Omatelier.app` copies (#132): `npm run build:desktop` writes `.metadata_never_index` markers into `dist` and the Tauri `target` directory and removes the intermediate Tauri bundle after producing the signed app; `./ops.sh clean` / `./ops.sh build` also remove stale `dist/release` and Tauri release bundle copies from all registered git worktrees and unregister those copies from LaunchServices while preserving `/Applications/Omatelier.app`, source, dependencies, and user data.

- Restyle Markdown tables in Chat replies, Library and Chat files previews, and team artifacts after the DeepSeek Harness table scheme (#131): rule-only 0.5px hairlines, secondary 13/22px typography that follows the content font size, 10×16px cells with flush first/last columns, tabular numbers, empty-cell em dash placeholders, non-breaking inline code, fill/wide column dispatch with blockquote fallback, scrollable wide tables with a right-edge fade, discoverable 5px scrollbars, keyboard-focusable regions with theme focus rings, safe row hover, accessible header scopes/labels, and print rules.

- Replace the Trace page's native run `<select>` with the shared `SelectMenu` popover (icon, truncated label, listbox options, Escape to close, and a fallback label when the selected run is on another page) so Trace run switching matches the workspace, Agent Profile, worktree, and Library pickers. (#133)

- Format Chat detail reply timestamps in 24-hour time: same-day replies show only `HH:mm`, while other local days show the localized date plus `HH:mm` without AM/PM or `at`, refreshing when the page crosses local midnight (#129).

- Align the macOS traffic lights, the desktop sidebar controls, and the 50px topbar/control headers on one horizontal center line; keep the open-sidebar collapse button on the right, and drop the collapsed-sidebar traffic-light gap in native fullscreen.

- Unify sidebar interactive items (panel links, Settings, Workspace rows, expanded session rows, and color-mode quick switch) on the theme `--ink` text color so hover only changes the background, while group headings and empty states stay muted (#122).

- Restore macOS editing shortcuts (`Cmd+V`, `Cmd+C`, `Cmd+X`, `Cmd+A`, `Cmd+Z`, redo) in the desktop app by adding the standard native **Edit** submenu with Undo / Redo / Cut / Copy / Paste / Select All roles while keeping the existing Omatelier menu items and `Cmd+Shift+C` Copy Local URL accelerator (#123).

- Load locally installed Pi extensions in the standalone CLI and macOS desktop app: resolve npm package `exports` and transitive dependencies inside the compiled Bun runtime, expand the headless Pi TUI / Coding Agent shims (`SettingsList`, `DynamicBorder`, `getCapabilities`, etc.), and grant the hardened-runtime sidecar the JIT entitlement so `SharedArrayBuffer` works for extensions such as `pi-lens`.

- Remove the browser-like rubber-band overscroll in the macOS desktop WebView on both axes by disabling WKWebView rubber-banding and applying `overscroll-behavior: none`, and suppress macOS's persistent-UI restore prompt when relaunching after an abrupt exit.

- Keep the Chat model picker open and selectable in WebKit / WKWebView when clicking a model option; previously the search input blurred with a null `relatedTarget` and closed the popover before the option click ran (#119).

- Select Agent Profile (and every other shared `SelectMenu`, such as the workspace picker) by click in WebKit / WKWebView: the focused option blurred with a null `relatedTarget` on pointer down, so the popover unmounted before the option click ran and nothing changed (#121).

## [0.5.0] - 2026-12-21

### Added

- Select reasoning effort via a discrete slider inside the Chat model picker, use Pi’s default effort levels for custom models, persist the level per session, and record requested and provider effort in Trace (#118).

### Fixed

- Keep chat content centered and header controls visible with long session titles and an expanded sidebar.

## [0.4.1] - 2026-12-18

### Changed

- Give the New chat page a conversational welcome in English and Simplified Chinese.

### Fixed

- Keep the sidebar logo at 24 × 24 and the New chat logo at 32 × 32 even when their CSS is missing.

## [0.4.0] - 2026-12-16

### Added

- Unified Extension Registry (#108, F52): standalone [`registry/`](registry/README.md) directory maintaining official JSON indexes for `skills`, `commands`, `mcp-servers`, `extensions`, and `agents` (statically embedded into the standalone `oma` CLI and validated via `npm run validate:registry`); shared Host registry engine (`apps/server/resource-registry.ts`) with SemVer version tracking, SHA-256 local-modification detection, safe install/upgrade/uninstall, custom HTTP(S) JSON registries with non-blocking warnings, and mandatory review-before-install UI (`Discover` views in `Plugins → Extensions / Skills / MCP servers / Commands` and `Profiles`).
- Per-turn immutable `<runtime_context>` temporal injection across Chat, Scheduled Automations, Team members/leaders, and `delegate_agent` subagents (#88, F51): provides accurate ISO-8601 local date/time, UTC offset, weekday, and IANA time zone (with `UTC` fallback) to all Agent Profiles without requiring `bash`, `process.env` access, or tool-surface bloat, while keeping system prompts and historical turns byte-identical for KV/Prompt Cache stability and stripping the tag cleanly from UI transcripts, auto-titles, and queue previews.
- Git worktree parallel development for coding sessions (#86, F50): shared `packages/pi-adapter/git-worktree.ts` primitives, per-session managed/existing worktree binding persisted across restarts with strict missing-path protection (never silently falling back to the main working tree) and dirty-change cleanup guard, per-Profile `Default Git worktree` option (`Profiles → Basic`), worktree-aware macOS Seatbelt `.git` common-dir carve-out + configurable `Git / SSH credentials` sandbox policy (`off` / `ssh-agent` / `host`, with live `ssh-agent` readiness status), and Cordis-backed **Developer mode** hot-toggle (`Settings → General`) mounting Chat Trace, New Chat worktree picker, Topbar branch badge, and right-drawer **Git** panel (branch/path/status, changed files, recent commits, host-side branch push with `main`/`master` confirmation, and safe worktree cleanup).
- Filter Library deliverables by workspace and keep the filter, search, and page in the URL (#114).

- Image and Decision tabs now share the custom provider editor and model import flow with Chat. Image and Decision show only providers with models of the corresponding type, with the add action above the provider list (#112).
- Custom Provider model list fetching (`Fetch models`) and per-model input capability configuration (`Text only` / `Text + Image`) in Settings → Models (#106): supports OpenAI-compatible `GET /models`, Anthropic `GET /v1/models` (with cursor pagination), and custom same-origin `modelsPath` overrides; populates only API-returned fields while marking unprovided fields and inferred input capabilities for explicit user confirmation; prevents duplicate additions and preserves existing configs on auth/network/format errors; enforces declared `input` capabilities for chat image attachments across OpenAI and Anthropic protocols.
- Sidebar footer color-mode quick switch (Light / Dark / System) synced with Settings → Appearance (#101).
- English and Simplified Chinese UI with a Language setting in Settings → General; English is the default and missing translations fall back to English (#102). See `docs/i18n.md`.
- Pluggable OS-level Sandbox execution environment (#85, F48) with initial zero-dependency **macOS Seatbelt (`macos-seatbelt`)** backend (`packages/pi-adapter/sandbox.ts`), enforcing kernel-level write/read/network isolation for `bash` and strict canonical workspace boundaries for built-in file tools (`read`/`write`/`edit`/`ls`/`find`/`grep`), host `PI_DATA_DIR` & cross-workspace protection, secret env stripping, fail-closed error handling when unavailable, contextual configuration via Sidebar workspace `…` → `Workspace settings`, `Profiles → New/Edit → Sandbox` tab, and sparse overrides in `Settings → Sandbox` with live self-test (`POST /api/settings/sandbox/test`), subtle active chat shield indicator, and full English / 简体中文 i18n (#109). Linux/Windows and Gondolin/OpenShell backends are tracked in #104 and #105.

### Changed

- Renamed the app to Omatelier and replaced the π placeholder with an original logo and adaptive favicon (#2). Existing commands, install paths and user data are unchanged.
- Plugins → MCP servers is now a configuration catalog. Select servers explicitly in Agents → MCP, including for the default agent. Legacy global connections no longer grant tools (#107).

- Simplified Memory settings with a shorter Save memory button and inline connection feedback for Mem0 and OpenMemory.

### Fixed

- Markdown inline code follows the surrounding text size, uses a theme-aware background, and wraps long identifiers (#116).

- Show the provider name in the chat reply usage popover.

- Use one removal flow for built-in and custom providers. Removing a provider clears credentials saved in the app and prevents it from returning as the startup default.
- 自定义提示词和技能命令可随聊天附件一起发送，重启后保留命令与附件（#69）。
- Kept Add memory compact and aligned the Memory filters with the search field.

## [0.3.0] - 2026-12-15

### Added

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

- **Bun Single-File Standalone CLI (`oma webui`) (#80)**: Compiled single executable (~26 MB compressed) embedding Fastify Host, Pi Durable, `bun:sqlite` storage adapter (100% file-compatible with Node `node:sqlite`), Vite WebUI assets with `ETag`/`304`, CodeMode QuickJS WASM worker thread, and native `Bun.plugin` shims for community Pi Extensions.
- **Quick-Start WebUI Launch**: `oma webui` (and shorthand `oma`) binds to loopback, prints the accessible URL, and opens the default browser automatically (`--port`, `--host`, `--no-open`, `--open`, `--data-dir`, `--verbose`, `install`, `update`, `uninstall`).
- **Profile & Workspace UX**: Grouped Profile `Tools` by capability (#87), workspace-decoupled `Skills` / `Extensions` tabs with auto-discovered workspace resources, connection-grouped `MCP` tab, unified `SelectMenu` order on New Chat (#82), and tilted sidebar pin icon (#83).

### Changed

- Replaced the transitional bundled Node 22 + `node_modules` distribution archive with the Bun single-file standalone CLI binary (60% smaller archive, faster startup).

### Fixed

- Replaced daisyUI focus outline on the model search input with the shared accent border.

## [0.1.12] - 2026-12-08

### Added

- Community Pi Extension discovery, Pi Durable compatibility bridge, and Profile-level authorization (F41).
- Hide/show visibility toggles for `Plugins → Skills` and `Plugins → Extensions` (F42).
- Configurable LLM transient retry with exponential backoff and optional per-request timeout (F40).
- Pluggable color theme registry with DeepSeek Harness, Meta, and Pinterest themes (#74, F39).
- Inline session title editing, hover action menu, and sidebar running/unread-completion indicators (#66, #67).
- `Plugins → MCP servers` edit and delete actions (#64, F37) and Profile/Workspace decoupling (#62, F36).
- Upgraded `@earendil-works/*` Pi Durable packages to `1.8.0` and unified built-in tool naming (`verb_noun`, #72).

## [0.1.8] - 2026-12-04

### Added

- CodeMode auxiliary image generation and decision models (#59, #60, F33, F34).
- Configurable tool round limits for chat and teams (#61, F35) and collapsible turn process traces (#57, F31).
- Unified React tab styling, Conversation & Models settings tabs, and workspace folder picker styling.

## [0.1.6] - 2026-12-03

### Added

- Initial standalone macOS arm64 distribution archive, CLI installer, and self-updater (#54, F29).
- Mermaid diagram preview with zoom/copy (#56, F30), chat file uploads and Library previews/downloads (#42–#44, #55).

[Unreleased]: https://github.com/wyf0931/pi-harness/compare/v0.9.0...HEAD
[0.9.0]: https://github.com/wyf0931/pi-harness/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/wyf0931/pi-harness/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/wyf0931/pi-harness/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/wyf0931/pi-harness/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/wyf0931/pi-harness/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/wyf0931/pi-harness/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/wyf0931/pi-harness/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/wyf0931/pi-harness/compare/v0.1.30...v0.3.0
[0.2.0]: https://github.com/wyf0931/pi-harness/compare/v0.1.12...v0.2.0
[0.1.12]: https://github.com/wyf0931/pi-harness/compare/v0.1.8...v0.1.12
[0.1.8]: https://github.com/wyf0931/pi-harness/compare/v0.1.6...v0.1.8
[0.1.6]: https://github.com/wyf0931/pi-harness/releases/tag/v0.1.6
