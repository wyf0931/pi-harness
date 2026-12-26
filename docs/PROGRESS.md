## 2026-12-26 · #209 修复点击外部 HTTP/HTTPS 链接在应用内跳转导致页面被劫持（统一交系统浏览器打开）

任务分支 `fix-209-external-links-browser`（`b69cb5a`）已以 `git merge --no-ff` 合入本地 `develop`（`edc62a4`）。

- **Tauri 桌面壳底层拦截（纵深防御）**：[apps/desktop/src-tauri/src/main.rs](file:///Users/scott/orca/projects/pi-harness/apps/desktop/src-tauri/src/main.rs) 新增 `is_allowed_app_navigation()`、`is_external_web_url()`、`open_in_system_browser()` 与 `open_external_url` 命令，并在主窗口 `WebviewWindowBuilder` 挂载 `.on_navigation` 与 `.on_new_window`：仅放行应用内部 scheme 与当前 sidecar 同源地址，其余所有 `http://` / `https://` / `mailto:` 外链（含第三方网站与其他本地端口如 `http://127.0.0.1:8024`）一律拦截 WebView 跳转并交给系统默认浏览器（`/usr/bin/open`），同时拒绝 `file://`、`javascript:` 等非安全协议。
- **Web 前端兜底与浏览器体验**：[external-links.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/external-links.ts)、[desktop.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/desktop.ts)、[MarkdownContent.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/MarkdownContent.tsx) 与 [main.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/main.tsx) 为 Markdown 外链自动添加 `target="_blank" rel="noopener noreferrer"`，并安装全局点击拦截器：桌面端直调 `open_external_url`，普通浏览器确保新标签页打开不覆盖当前对话。

验证：`apps/desktop/src-tauri` 通过 `cargo fmt --check` 与 `cargo test`（11/11，含 `guards_app_navigation_and_external_web_urls`）；`develop` 通过 `npm run check`、`npm run check:rust`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、[external-links.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/external-links.test.mjs)（Chrome 验证外部 GitHub 链接与不同本地端口均调用 `open_external_url` 且主页面 URL 不变）与 `git diff --check`。未验证条件：因改动涉及 Tauri Rust 桌面壳，本轮已跑 Rust 单测但按用户自行打包习惯未执行 `npm run build:desktop` 打包新 `.app`/`.dmg`（用户重新打包安装桌面应用后生效；普通浏览器模式立即生效）。

## 2026-12-26 · #208 收口编码/测试/采集角色的 `publish_artifact` 权限并新增文件库类型筛选

任务分支 `refactor-208-artifact-signal-noise`（`164de8f`）已以 `git merge --no-ff` 合入本地 `develop`。

- **权限最小化与去噪**：由于普通 `write` 落盘的工作区文件已自动支持 `TeamProgressTree`、`Chat files → Output` 与 `Library` 实时预览，从 [registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json) 与本机 `preferences.json` 的 **`coder`**、**`QA & Eval Engineer`**、**`Data Collector`** 移除冗余的 `publish_artifact`（保留在 `Chat` / `Researcher` / `Standardization Researcher` / `AI Newser` / `Product Manager` / `Project Manager` / `UI/UX Designer` / `Chief of Staff` / `Harness Analyst` 等报告/决策类角色上），避免编码与测试场景重复输出文本交付物浪费 Token。
- **Library 按类型一键降噪筛选**：[ArtifactsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ArtifactsPage.tsx)、[styles.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles.css)、[en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts) 与 [zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts) 新增无边框类型筛选胶囊（**全部 / 报告与文档 / 代码 / 图片**，持久化于 `?libraryKind=`），可在编程项目中一键屏蔽 `.py`/`.ts`/`test_*` 代码文件，专注查看报告与决策文档。

验证：`develop` 复跑 `npm run validate:registry`、`npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、[team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs)（4/4）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`。

## 2026-12-26 · #207 修复 Orchestrator 子 Agent 文件缺失且点击进度卡文件直达预览

任务分支 `fix-207-team-file-preview`（`7567e3b`）已以 `git merge --no-ff` 合入本地 `develop`（`8604535`）。

- **根因（不需要 `publish_artifact` — 普通 `write` 落盘文件本就支持本地预览）**：
  1. [packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) 的 `artifactSession()` 仅向上追溯 1 层 `parent` 且拒绝 `internal: true` 的父会话，导致 2 层深度的 Orchestrator 子 Agent（`worker → leader(internal) → team root`）全部返回 `undefined`，其文件在 `Chat files`（显示 `Output 0`）、`Library` 与预览接口中全部不可见；
  2. `chatFiles()` 仅扫描第 1 层 `ownerTaskId` 子会话，未递归遍历 Leader 委派的子会话（含在途 `LiveDoc.tools`）；
  3. [TeamProgressTree.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamProgressTree.tsx) 点击文件胶囊时未传目标文件给 [App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx) / [ChatFiles.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ChatFiles.tsx)，抽屉停留在 `Input` 未自动切到 `Output` 打开预览。
- **修复**：`artifactSession()` 沿 `parent` 链上溯至非 internal 根会话；`chatFiles()` BFS 递归扫描全部后代子会话（持久化 + 在途）；点击 `TeamProgressTree` 文件胶囊透传 `requestedFile` 自动切至 `Files → Output` 并直达实时预览。

验证：`develop` 复跑 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、[team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs)（4/4，含 Chrome 点击普通 `write` 写入的 `METRIC_DECISION.md` 直达内容预览与 Library 校验）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`，重启本地服务或构建新包后即可 UAT。

## 2026-12-26 · #206 Team 进度卡片实时展示运行中的委派子 Agent

任务分支 `fix-206-live-delegated-progress`（`eda5171`）已以 `git merge --no-ff` 合入本地 `develop`（`8f01c52`）。

- **根因**：[packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) 的 `projectTeamTelemetry()` 在 `orchestrator` 模式下仅扫描 `leaderEntries` 中已落盘的 `toolResult`（`delegationDetailsFrom`），忽略了运行中写入 `LiveDoc.tools` / `LiveDoc.nestedTools` 的在途委派子会话；导致子 Agent（例如并行跑的两个 `coder`）在跑完前完全不可见，且顶部 `updated X ago` 心跳与总 Token 统计滞后。
- **修复**：同步读取 `leaderLive.tools` / `leaderLive.nestedTools` 的 `delegationDetailsOf(slot.details)`，在途子 Agent 立即以 `status: 'running'`（旋转进度图标，无勾选完成标记）展示在进度卡片下方并实时刷新当前工具、任务摘要、步数、Token 与心跳；同时将 `aggregatedUsage` / `aggregatedStats` 延后至汇总全部委派子会话后计算。

验证：`develop` 复跑 `npm run check`、`npm run lint`（0 warnings / 0 errors）、[team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs)（3/3，含在途 worker 阻塞验证实时出现 `status='running'` 再放行转 `done`）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`，重启本地服务或构建新包后即可视觉 UAT。

## 2026-12-26 · #205 修复 Team 进度卡片显示旧消息与方角样式，以及 Trace Agents 泳道多色无边框升级

任务分支 `fix-205-team-progress-trace-ui`（`08d480a`）已以 `git merge --no-ff` 合入本地 `develop`（`7a49f2c`）。

- **Team 进度卡片始终展示本轮当前请求 / 最新插话**：在 [team.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/team.ts) 新增 `extractTeamTaskSummary()` 并在 [pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) 调用，优先提取最新 `[User live update while team is running]`，否则提取 `User request:` 或 `Assigned task:` 正文，彻底跳过前置的 `Recent conversation:` 旧上下文摘要。
- **修复进度卡片方角与失效 CSS Token（统一圆角无边框设计）**：[styles.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles.css) 此前对 `.team-progress-tree` / `.team-progress-details` / `.team-progress-artifact` / `.composer-status-action` 误用了未定义的 `--r-md`/`--r-sm`/`--fg` 及 daisyUI 线宽变量 `--border: 1px`，导致退化为 `0px` 方角与异常边框；已全部替换为项目统一令牌（`--radius-box` / `--radius-field` / `999px`、`--ink`、`--line`）并改为无边框柔和表面。
- **Trace `Agents` 视图多色系无边框泳道**：[TraceOverview.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TraceOverview.tsx)、[TracePanel.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TracePanel.tsx) 与 [styles.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles.css) 为 6 组独立高辨识色系（钴蓝/翡翠绿/暖琥珀/紫罗兰/玫红/青蓝）建立顶部成员 Chip 与泳道的统一色彩映射，移除 `.trace-agent-span` / `.trace-member-chip` / `.trace-seat-badge` 边框改为圆角无边框背景填充，且运行态保留各 Agent 专属色系不再被主题 `--accent` 覆盖成单一红色。

验证：`develop` 复跑 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、[team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs)（2/2，含 Chrome 实测圆角/无边框/多色系/Turn 2 摘要断言）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`，重启本地服务或构建新包后即可直接视觉 UAT。

## 2026-12-26 · #204 隔离单会话 Diagnose 复盘、补齐诊断时间与失败工具明细并拦截自委派

任务分支 `fix-204-diagnose-isolation`（`81809da`）已以 `git merge --no-ff` 合入本地 `develop`。

- **单会话严格隔离与跨工作区修复**：[App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx)、[EvaluationsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/EvaluationsPage.tsx)、[plugins.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/plugins.tsx) 为 `diagnoseSession` 增加 `targetWorkspaceId` 并生成严格单会话指令（明确要求 `get_project_cost_report({ scope: "sessions", sessionIds: [<id>] })`、禁止擅自调用 `list_anomaly_sessions` 扫全工作区、核对会话时间戳）；同步更新 [agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json) 与本机 `preferences.json` 的 `Harness Analyst` 指令。
- **`inspect_session_trace` 补齐时间与失败明细**：[protocol/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/protocol/index.ts) 与 [session-diagnostics.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/session-diagnostics.ts) 新增脱敏 `failedTools` 列表，并在 Markdown 报告头部打印 `Session Time`（避免把历史旧会话当当前活 Bug）与 `## Failed Tool Calls` 明细。
- **防自委派护栏**：[delegation.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/delegation.ts) 与 [pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) 拦截非 Team 场景下 Agent 通过 `delegate_agent` 委派给自身 Profile。

验证：`develop` 复跑 `npm run validate:registry`、`npm run check`、`npm run lint`、`npm run build`、`tests/session-diagnostics.test.mjs`（2/2）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`，待用户在重启后的 `develop` 服务或新构建中实测单会话 Diagnose。

## 2026-12-26 · #200–#203 Evaluations 2.0：自动化会话复盘、评测诚实度修复、GEPA 帕累托进化与治理事件总线

四个阶段按独立分支与 worktree 依次完成开发与全量自测，均以 `git merge --no-ff` 合入本地 `develop`：

- **[#200](https://github.com/wyf0931/pi-harness/issues/200) Phase 1 — 会话诊断引擎、Failure Inbox 与 `Harness Analyst`**（提交 `fc9e6ab`，合入 `4fe71ae`）：
  - 新增 [session-diagnostics.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/session-diagnostics.ts) 与内置工具 `inspect_session_trace`、`list_anomaly_sessions`（Read 分组，opt-in），暴露 `GET /api/sessions/:id/diagnostics` 与 `GET /api/evals/anomalies`。
  - 在 [EvaluationsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/EvaluationsPage.tsx) 增加 **Inbox** 异常收件箱标签页（跨工作区扫描异常会话、一键跳 Trace 或一键唤起复盘），在 [TracePanel.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TracePanel.tsx) 增加 **Diagnose** 入口。
  - 在 [registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json) 与 [registry/skills.json](file:///Users/scott/orca/projects/pi-harness/registry/skills.json) 新增官方 **`Harness Analyst`** 与 **`session-retro-diagnosis`**（强制 A/B 二元分流与 Tier 0/1/2 分级验证），并同步安装至本机配置。
- **[#201](https://github.com/wyf0931/pi-harness/issues/201) Phase 2 — 评测内核 P0 诚实度修复**（提交 `5156899`，合入 `912e793`）：
  - 新增 `'incomplete'` 状态：0 评分器或含 `skipped` 评分器且无失败的用例不再误报 `'passed'`；`computeSummary` 分母仅计 `passed + failed`；裁判 Token/费用独立落入 `judgeTokens`/`judgeCostUsd` 不污染被测 Agent 消耗。
  - [host.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/host.ts) `initEvals` 执行时严格套用冻结 `EvalHarnessSnapshot`；含 `outcome` 或 `command` 评分器的数据集默认隔离为 `temp_copy`；`compareRuns` 聚合多 trial 全量通过率并按公共用例交集对比（新增用例不再破坏历史基线对比）。
- **[#202](https://github.com/wyf0931/pi-harness/issues/202) Phase 3 — GEPA 风格多目标 Pareto 进化、Dev/Holdout 分离、回滚与 `update_team`**（提交 `124a0f8`，合入 `89f9a17`）：
  - 用例新增 `split`（`dev`/`holdout`）与 `severity`（`core`/`normal`），运行汇总输出 `devPassRate`/`holdoutPassRate`；`proposeHarnessOptimization` 支持 Agent 与 Team 双目标、排除 holdout 防过拟合、自动注入 `formatSessionDiagnosticMarkdown` 富文本诊断与历史反思记忆。
  - 新增 4 维 `evaluateParetoVerdict`（质量 × holdout × p50 延迟 × Token × 工具错误），Probe 完成自动落盘判词；`compose` 强门禁拦截未 Probe 或 `regressed` 提案（409，除非显式 `force: true`）；新增 `POST /api/evals/proposals/:id/rollback` 一键回滚与顶层 opt-in `update_team` System 工具。
- **[#203](https://github.com/wyf0931/pi-harness/issues/203) Phase 4 — Governance Event Bus、版本快照账本与高管简报信息板**（提交 `c7d43f4`，合入 `ef71a77`）：
  - 新增 [governance-log.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/governance-log.ts)（`<dataDir>/governance/events.jsonl`，内置密钥脱敏、按目标单调递增版本 `v1 → v2 → v3` 与完整 `beforeSnapshot`/`afterSnapshot`），自动监听 `create_agent` / `update_agent` / `update_team` / Proposal / Probe / Compose / Rollback 并写入公共事件总线。
  - 新增 `list_governance_events` 与 `publish_governance_briefing` 内置工具（授予 `Harness Analyst`、`Chief of Staff`、`Project Manager`，并同步本机 `preferences.json`）、`/api/governance/events` 与通用版本回滚端点 `POST /api/governance/events/:id/rollback`。
  - 新增 [EvalGovernanceTab.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/EvalGovernanceTab.tsx)（**Evaluations → Governance Log / 治理日志**）：展示结构化高管简报卡片（背景、问题、改进、改前/预期/实测、风险与后续计划）、可展开前后版本快照与任意版本一键回滚。

验证：`develop`（`ef71a77`）复跑 `npm run validate:registry`（36 skills / 2 commands / 3 mcp / 3 extensions / 12 agents / 2 teams）、`npm run check`、`npm run lint`（0 warnings / 0 errors，229 files）、`npm run build`、`git diff --check`，以及 `tests/governance-event-bus.test.mjs`、`tests/evals-gepa-pareto.test.mjs`、`tests/evals-p0-integrity.test.mjs`、`tests/evaluations-lifecycle.test.mjs`、`tests/evaluations.test.mjs`、`tests/session-diagnostics.test.mjs`、`tests/profile-tools-groups.test.mjs`、`tests/profile-system-tools.test.mjs`、`tests/i18n.test.mjs`（**28/28 全部通过**，含 Chrome 端到端 Inbox、Diagnose、Compare、Governance Log 回滚交互验证）。

未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；尚未用真实云端模型对真实长会话实跑 `Harness Analyst` 完整闭环与自动发布简报（所有自动化端到端测试均基于可控本地 mock / 真实 SQLite + Pi Durable + Chrome 运行）。请重启本地服务或构建新包后在 `develop` 做人工 UAT。

## 2026-12-25 · #199 修复运行中输入草稿时 Composer 模型选择器左移偏移

任务分支 `fix-199-composer-toolbar-align`（`39ff133`）已以 `git merge --no-ff` 合入本地 `develop`。

- **根因**：[styles.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles.css#L254-L260) 此前仅用相邻兄弟选择器 `.composer-toolbar > .model-picker + .send { margin-left: 0; }`；在运行态输入草稿时 `.stop-secondary` 插入到 `.model-picker` 与 `.send` 之间，导致 `+` 规则失效、两个 `margin-left: auto` 平分剩余空间，把模型选择器与停止按钮推到工具栏中间。
- **修复**：改用通用兄弟选择器（`~`）统一对齐 `.model-picker`、`.stop-secondary` 与 `.send`，并在 [tests/team-live-steer.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-live-steer.test.mjs#L166-L176) 增加三控件紧邻右对齐的 Chrome 几何间距断言。

验证：`develop` 复跑 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`tests/team-live-steer.test.mjs`（1/1）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`，待用户在 `develop` / 新构建中做视觉 UAT。

## 2026-12-25 · #198 科学指标治理、产品价值优先与反官僚升级 + `sessionIds` 单项目成本分账

任务分支 `feat-198-metric-governance-finops`（`a1ef255`）已以 `git merge --no-ff` 合入本地 `develop`。

- **单项目精准 FinOps 分账**：[packages/protocol/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/protocol/index.ts)、[packages/pi-adapter/project-cost.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/project-cost.ts)、[packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) 与 [apps/server/host.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/host.ts) 为 `get_project_cost_report` 工具与 `GET /api/workspaces/:id/cost-report` 新增可选 `sessionIds`（`scope: 'sessions'`），彻底解决同一工作区内多项目/杂项会话混账问题；在 [tests/project-cost-report.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/project-cost-report.test.mjs) 补齐回归测试。
- **Agent / Skill / Team 全面沉淀**：升级 [registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json)（`Chief of Staff@1.2.0`、`QA & Eval Engineer@1.2.0`、`Project Manager@1.3.0`、`Product Manager@1.3.0`、`coder@1.4.0`）、[registry/skills.json](file:///Users/scott/orca/projects/pi-harness/registry/skills.json)（`qa-eval-verification@1.1.0`、`agent-project-delivery@1.1.0`、`shared-context-protocol@1.1.0`）、[registry/teams.json](file:///Users/scott/orca/projects/pi-harness/registry/teams.json)（`Engineering & RAG Squad@1.2.0`、`Agent & RAG Delivery Studio@1.2.0`）以及 [packages/pi-adapter/team.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/team.ts) `orchestratorBrief`：
  - **指标身份证（Metric Spec）**：禁止拍脑袋设整数门禁；所有阈值须明示端到端产品价值映射、推导来源（误差预算倒推 / 基线+Headroom / 核实后的同口径行业参考 / 相对回归）、样本量与统计功效（`n < 30` 严禁硬门禁，附 Wilson 95% CI）、Metric SSOT（全仓唯一计算源）；无实测数据标 `[Hypothesis / 待校准]`，未联网核实的行业量级不得当硬依据。
  - **产品价值高于局部代理指标 & 天花板前置探测**：L2 端到端结果 + 安全护栏为主判据，L1 单步指标降级为诊断/宽召回指标；立门禁前先测架构天花板（k-sweep），超上限立即标记 `ARCHITECTURE_CEILING` 升级。
  - **反官僚 & 委派瘦身 & Fail-Fast**：用户拍板 > 内部流程条款（禁止形式主义签字/改一行版本号委派）；单次委派聚焦 ≤3 文件/1 产出；沙箱/环境限制首次即 `UNVERIFIED` 停试。
- **本机配置同步**：已备份并同步升级 `~/Library/Application Support/ohmyagent/preferences.json` 中 5 个核心 Agent 与 2 个 Team。

验证：任务分支通过 `npm run validate:registry`、`npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`tests/project-cost-report.test.mjs`、`tests/team-registry.test.mjs`、`tests/team-budget.test.mjs`（5/5）与 `git diff --check`；合入 `develop` 后复跑 `npm run validate:registry`、`npm run check`、`npm run lint`、`tests/project-cost-report.test.mjs`（1/1）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`，待用户在重启后的 `develop` 服务或新构建中实跑 UAT。

## 2026-12-25 · #197 修复多轮 Trace `Runs` 下拉框仅显示最新一轮（横向溢出隐藏早期轮次）

任务分支 `fix-trace-runs-dropdown`（`431359c`）已以 `git merge --no-ff` 合入本地 `develop`。

- **根因**：[styles.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles.css#L1657) 中 `.trace-run-picker` 设置了 `white-space: nowrap`，向下继承进 `SelectMenu` 弹层；daisyUI 的 `.btn` 默认为 `display: inline-flex` 且 `.select-menu-groups section` 无纵向布局，导致 `#1`、`#2` 等选项被横向排在同一行，打开菜单自动 `focus()` 最新选中项 `#2` 时触发 `.select-menu-groups` 横向滚动，把 `#1` 完全挤出左侧可视区。
- **修复**：
  - [styles.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles.css#L235-L240)：为 `.select-menu-popover` 重置 `white-space: normal`，为 `.select-menu-groups` 增加 `overflow-x: hidden`，为 `.select-menu-groups section` 增加 `display: flex; flex-direction: column;`，并将 `.select-menu-option.btn` 改为 `display: flex`。
  - [TracePanel.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TracePanel.tsx#L110-L112)：切换 `sessionId` 时重置分页游标 `pages`，避免跨会话残留 `before`。
  - [tests/team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs#L229-L269)：新增多轮 Team Trace Chrome 几何坐标回归测试，验证 `#1`/`#2` 纵向堆叠、同列对齐、零横向滚动且点击 `#1` 可正常切回 Turn 1。

验证：`develop` 复跑 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`tests/team-trace-and-progress.test.mjs`（1/1）与 `git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:desktop`，待用户在 `develop` / 新构建中做视觉 UAT。

## 2026-12-25 · #192–#196 Team 极致提速与可控性升级（委派/轮次硬护栏、默认超时、重复命令防空转、运行期实时插话、项目级成本账本与 Agent/Team 升级）

按本地民法典 Agentic RAG Team 复盘结果，逐项立项并在独立分支/worktree 开发与自测后，已全部以 `git merge --no-ff` 合入本地 `develop`：

- **[#192](https://github.com/wyf0931/pi-harness/issues/192) Team 委派/轮次硬约束与默认 LLM 超时**（分支 `feat-192-team-budget-caps` `304263c`，合入 `22199f1`）：
  - `DEFAULT_RETRY_POLICY.requestTimeoutMs` 默认改为 `180_000`（3 分钟，消除单次生成 7–15 分钟无限挂起，Settings 仍可修改或清空）。
  - `TeamBudget` 新增可编辑 `maxDelegations`（1–100，新建 Team 默认 `12`）与 `maxChildTurns`（1–200，新建 Team 默认 `40`），同步导出 `DEFAULT_TEAM_BUDGET`、透传至官方 Team Registry 与 `TeamsPage` 弹窗（中英文 i18n + 390px 安全）；`orchestrator` 通过 `TeamState.active.delegationTaskIds` 原子幂等计数并在触顶时软着陆，子代理通过 `app-run-limits` 强制执行 `maxChildTurns`。
- **[#193](https://github.com/wyf0931/pi-harness/issues/193) Doom-loop 识别归一化重复 Shell 命令**（分支 `feat-193-shell-doom-loop` `e9f7324`，合入 `754c152`）：
  - [packages/pi-adapter/guardrails.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/guardrails.ts) 新增 `normalizeShellCommand()`，剥离前置 `cd`/`mkdir -p` 与尾部 `| grep`/`| tail`/重定向等过滤片段；无 `write`/`edit` 介入而重复执行同一重型命令达阈值时自动注入 `steer` / 触发 `tripwire`，一旦发生文件修改立即重置计数（零误报）。
- **[#194](https://github.com/wyf0931/pi-harness/issues/194) Team 运行期支持用户实时插话（Live Steer）**（分支 `feat-194-team-live-steer` `b8b48a6`，合入 `50eec21`）：
  - `TeamState.active` 记录 `leaderConversationId` 与 `pendingSteers`；运行中发送消息不再返回 `409`，`orchestrator` 模式在遵守 Pi Durable `ReadAfterWrite` 约束的前提下直接向运行中的 Leader 会话 `admit(..., { whenBusy: 'steer' })` 实时纠偏，`sequential`/`parallel` 模式则把最新指示注入后续成员与 Leader 汇总；前端 [App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx) 放开 Team 运行期实时 steer 并保留独立 Stop 按钮。
- **[#195](https://github.com/wyf0931/pi-harness/issues/195) 项目/工作区级成本账本与 `get_project_cost_report` 工具**（分支 `feat-195-project-cost-ledger` `c56b554`，合入 `99ed005`）：
  - 新增 [packages/pi-adapter/project-cost.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/project-cost.ts)，精确聚合工作区或单会话下全部顶层与递归子会话（跳过 Team 根会话重复镜像摘要，避免双计）的 Turns / Steps / Delegations / Model & Tool 耗时 / Total·Input·Output·CacheRead·CacheWrite / 缓存命中率，按 **Agent 角色**与 **Model** 分组输出，并原子落盘脱敏账本 `.omatelier/project-usage.json`（Team 运行结束亦自动刷新）。
  - 注册内置工具 `get_project_cost_report`（`PROFILE_TOOLS` → Read 分组，opt-in）与 `GET /api/workspaces/:id/cost-report`。
- **[#196](https://github.com/wyf0931/pi-harness/issues/196) 官方与本机 Team/Agent 全面升级**（分支 `feat-196-agent-team-upgrades` `138c503`，合入 `762d915`）：
  - 升级 `registry/agents.json` 与 `registry/teams.json`（`Chief of Staff@1.1.0`、`Project Manager@1.2.0`、`QA & Eval Engineer@1.1.0`、`coder@1.3.0`、`Engineering & RAG Squad@1.1.0`、`Agent & RAG Delivery Studio@1.1.0`）：加入 S/M/L 任务分级快路径、QA Smoke（<30s）与 Full 分档、架构上限 `ESCALATE_TO_HUB` 升级规则、PM 去除 `bash` 并授予 `get_project_cost_report` 承担 FinOps 成本汇报与效率复盘、coder 快慢测试分离与输出落盘复用、官方 Team 补齐默认 `budget` 并在 `scripts/validate-registry.mjs` 增加校验。
  - 同步优化本机 `~/Library/Application Support/ohmyagent/preferences.json`（已备份原文件）：升级 4 个核心 Agent 提示词/工具/合理 `thinkingLevel`（PM 移除 `bash`/`codemode` 并赋予 `get_project_cost_report`）、将两个本地 Team 预算从 `100M tokens / 60m` 收敛为合理上限（`20m / 2M tok / 10 del / 35 turns` 与 `30m / 4M tok / 16 del / 40 turns`），并开启 `retryPolicy.requestTimeoutMs = 180000`。

验证：`develop`（`762d915`）全套通过 `npm run validate:registry`（skills 35 / commands 2 / mcp 3 / extensions 3 / agents 11 / teams 2）、`npm run check`、`npm run lint`（0 warnings / 0 errors，222 files）、`npm run build`、`git diff --check`，以及 `tests/team-budget.test.mjs`、`tests/retry-policy.test.mjs`、`tests/guardrails-and-trace-export.test.mjs`、`tests/team-live-steer.test.mjs`、`tests/project-cost-report.test.mjs`、`tests/profile-tools-groups.test.mjs`、`tests/team-registry.test.mjs`、`tests/i18n.test.mjs`（**25/25 全部通过**）。

未验证条件：尚未在真实模型下于本地运行重启后的 `develop` 服务或重新打包的桌面 `Omatelier.app` 中对 #192–#196 做人工 UAT（按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；注意本机正在运行的旧桌面 App 需重启并切换到新代码构建后才能加载新增的 `get_project_cost_report` 工具与实时 steer 能力）。

## 2026-12-25 · #191 Team 预算护栏（仅 `maxDurationMs` / `maxTotalTokens`）与敏捷收敛规则

任务分支 `wyf0931/agent-team`（提交 `5c55c52`，先 `ff-only` 同步 `develop` `edb8d4f`）已以 `git merge --no-ff` 合入本地 `develop`（`effc89d`）。

- **范围收敛（按用户拍板）**：仅保留用户可直接判断合理性的 **`maxDurationMs`**（UI 以分钟输入）与 **`maxTotalTokens`**（含缓存读取，与 Trace/Usage 口径一致）；**不添加** `maxChildSteps` 与 `maxDelegations`。
- **协议与软着陆执行**：
  - [packages/protocol/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/protocol/index.ts)：新增 `TeamBudget`，挂载到 `TeamInput` / `AgentTeam`，并在 `TeamProgress` 补充可选 `totalTokens`、`budget` 与 `budgetExceededReason`。
  - [packages/pi-adapter/team.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/team.ts)：`TeamConfiguration` 透传 `budget`，`TeamState.active` 记录 `startedAt` 与 `budgetExceededReason`，`TeamRunEntry` 记录终止原因；提供 `normalizeTeamBudget` / `evaluateTeamBudget` / `summarizeTeamBudget` / `teamBudgetSoftLandingMessage`；`sequential` 模式在下一成员启动前校验预算，超限跳过剩余未启动成员并交由 Leader 软着陆汇总；`parallel` 模式在成员结束后评估并写入汇总提示。
  - [packages/pi-adapter/delegation.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/delegation.ts) 与 [packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts)：`orchestrator` Leader 调用新的 `delegate_agent` 前统计 Leader 与所有已委派子会话累计 Token 及运行耗时，触达上限后拦截新委派并返回软着陆收尾指令（不粗暴 kill 运行中工作），并持久化 `budgetExceededReason`。
- **UI、校验与收敛规则**：
  - [apps/server/teams.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/teams.ts) 与 [apps/server/host.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/host.ts)：校验并清理空 `budget`，建会话与评测解析均透传 `budget`。
  - [apps/web/src/TeamsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamsPage.tsx) 与 [apps/web/src/TeamProgressTree.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamProgressTree.tsx)：Team 表单新增可选「最长耗时（分钟）」与「最大总 Token」字段（含清空移除），卡片显示预算摘要，超限后在进度树显示简洁提醒；补齐 `en` / `zh-CN` i18n 与 `390px` 响应式布局。
  - [registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json)：更新 `Chief of Staff` 指令（与 `orchestratorBrief` 对齐），加入「能力/外部依赖缺口立即 `ask_user`」「连续 2 轮无明显提升（`Δ < 0.02`）强制收敛」「收到预算耗尽立即收尾交付」规则。
- **测试**：新增 `tests/team-budget.test.mjs`（1/1，覆盖 `orchestrator` 拦截第 2 次委派、`sequential` 跳过未启动成员、软着陆汇总与 `budgetExceededReason`、`TeamProgressTree` 提示、`Teams` UI 保存/清空及 `390px` 无溢出）；同步 `CHANGELOG.md`。

验证：任务分支通过 `npm run validate:registry`、`npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`tests/team-budget.test.mjs`、`tests/team-orchestrator.test.mjs`、`tests/team-trace-and-progress.test.mjs` 与 `tests/i18n.test.mjs`（12/12）；合入后 `develop`（`effc89d`）复跑 `npm run validate:registry`、`npm run check`、`npm run lint`、`git diff --check`、`npm run build`、`tests/team-budget.test.mjs` 与 `tests/team-orchestrator.test.mjs`（2/2）。

未验证条件：尚未用真实长跑 Team（如 `Engineering & RAG Squad`）在桌面 `Omatelier.app` 中对 `maxDurationMs` / `maxTotalTokens` 软着陆与 `Chief of Staff` 主动 `ask_user` 收敛做人工 UAT；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`。注意已创建的旧会话使用创建时的 `TeamState.team` 快照，新预算配置需新建 Team 会话后生效。

## 2026-12-25 · #190 Trace 智能体级泳道时间轴与视图切换（`Agents` / `Model & tools`）

任务分支 `wyf0931/agent-team`（提交 `2673625`，先 `ff-only` 同步 `develop` `8d7f311`）已以 `git merge --no-ff` 合入本地 `develop`（`c5dc7b9`）。

- **概览升级**：在 [TraceOverview.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TraceOverview.tsx) 新增视图切换入口（**Agents / 智能体** vs **Model & tools / 模型与工具**）。多智能体运行（`members.length > 1`）默认展示 **Agents** 泳道视图：每个参与智能体独立占据一条水平时间轴泳道（按首次活动时间排序，Leader 优先），展示生命周期区间（`.trace-agent-span`，运行中自动延伸至当前活跃边界以区分等待与执行）、合并后的粗粒度活动块（`.trace-agent-burst`，失败标红且可点击直跳对应步骤）、状态点、耗时/步数与时间轴刻度；点击泳道可联动筛选下方 `Timeline` 表格并高亮该智能体。切换至 **Model & tools** 时，若已筛选某个智能体，则自动缩放聚焦该智能体的三泳道（`Input / Model / Tool`）并提供一键 `Show all`。单智能体运行保持原有三泳道视图。
- **标签收敛与响应**：抽取 `shortSeatLabel()` 并在 [TracePanel.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TracePanel.tsx) 的筛选芯片、泳道与行内 `seat` 徽标复用（保留 `(#N)` 序号，完整委派角色描述保留在 `title`）；补齐 [styles.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles.css)（含 `390px` 窄屏堆叠与主题令牌）及 `en` / `zh-CN` i18n；同步 `CHANGELOG.md`。
- **测试**：扩展 `tests/team-trace-and-progress.test.mjs` 覆盖默认 `Agents` 泳道、合并活动块、点击泳道筛选、切换 `Model & tools` 单智能体聚焦、`Show all` 重置及 `390px` 双视图无横向溢出。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`tests/i18n.test.mjs`（9/9）、`tests/trace.test.mjs` 中不依赖 Qwen 的合成 UI 用例（1/1；另外 2 项需 `qwen-token-plan-cn` 凭据）与 `tests/team-trace-and-progress.test.mjs`（1/1）；合入后 `develop`（`c5dc7b9`）复跑 `npm run check`、`npm run lint`、`git diff --check`、`npm run build`、`tests/i18n.test.mjs` 与 `tests/team-trace-and-progress.test.mjs`（10/10）。

未验证条件：
- GitHub issue 已补提：[#190](https://github.com/wyf0931/pi-harness/issues/190)。
- 尚未在真实运行中的 `Engineering & RAG Squad` 桌面 `Omatelier.app` 窗口中做人工视觉 UAT；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；`tests/trace.test.mjs` 中 2 项依赖真实 `qwen-token-plan-cn` 凭据的测试未配置凭据故未通过。

## 2026-12-25 · #189 Team 与 `delegate_agent` 子会话尊重 `profile.defaultModel`（不可用回退父模型）

任务分支 `wyf0931/agent-team`（提交 `70ba66d`，先 `ff-only` 同步 `develop` `06bcdfc`）已以 `git merge --no-ff` 合入本地 `develop`（`8a54318`）。

- **根因与修复**：此前 `configureChild`（`packages/pi-adapter/index.ts`）一律透传 `work.input.model` / `parentAgent.model`，忽略目标 Agent Profile 上配置的 `defaultModel`（仅顶层新建单 Agent 对话生效）。本次在 `packages/pi-adapter/delegation.ts`、`team.ts` 与 `index.ts` 中于进入 `tx` 前通过 `modelManager.available()` 预校验 `profile.defaultModel`，可用时优先使用（含可选 `thinkingLevel`）并写入子 `SessionInfo`；未配置、已移除或缺少凭据时安全回退父对话/Team 当前模型。按用户要求**未修改** `TeamProgressTree` UI。
- **测试**：新增 `tests/child-default-model.test.mjs`（1/1，覆盖 `orchestrator` Leader 与 Worker 各自模型、移除 Provider 后安全回退父模型、`sequential` 成员自定义模型与未配置回退）；同步 `CHANGELOG.md`。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`tests/child-default-model.test.mjs`、`tests/team-orchestrator.test.mjs`、`tests/agent-delegation.test.mjs` 与 `tests/team-trace-and-progress.test.mjs`（5/5）；合入后 `develop`（`8a54318`）通过 `npm run check`、`npm run lint`、`git diff --check` 及 `tests/child-default-model.test.mjs`、`tests/team-orchestrator.test.mjs`、`tests/agent-delegation.test.mjs`（4/4）。

未验证条件：尚未用真实多 Provider 凭据在桌面 `Omatelier.app` 中做不同角色分流到不同 Provider 的人工 UAT；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`。

## 2026-12-25 · #187 多 Agent Trace 视图与 #188 `TeamProgressTree` 实时进展升级（含 `#176` `TeamState` 隐藏缺陷修复）

任务分支 `wyf0931/agent-team`（提交 `fb22d64`，先 `ff-only` 同步 `develop` `3c62214` / `v0.9.0`）已以 `git merge --no-ff` 合入本地 `develop`（`6d4784c`）。

- **多 Agent Trace（[#187](https://github.com/wyf0931/pi-harness/issues/187)）**：`packages/protocol/index.ts` 新增 `TraceMemberSummary` 与 `TracePage.selected.members`；`packages/pi-adapter/trace.ts` 修复 `teamTrace()` 固定传 `undefined` 丢失运行中子会话 `LiveDoc` 的缺陷，提升团队步骤扫描上限至 `500`（并按成员标注 `truncated`），对重复委派角色追加 `(#2)` 去重，同时在 Team Trace 与单 Agent `delegate_agent` Trace 中聚合各成员 `steps / modelSteps / toolSteps / failedSteps / totalTokens / durationMs`。`apps/web/src/TracePanel.tsx` 新增 **Agents** 筛选条（点击筛选单个成员，再点或点 `All` 恢复）与行内 `seat` 标签，支持 390px 响应式与中英文 i18n。
- **`TeamProgressTree` 实时细节（[#188](https://github.com/wyf0931/pi-harness/issues/188)）**：`projectTeamTelemetry()` 补齐 `traceRunId`、`startedAt`、`lastActivityAt`、脱敏 `taskSummary`、脱敏 `currentActivity`（工具参数预览或最新思考/步骤摘要）与最近 6 条 `recentSteps`；`apps/web/src/TeamProgressTree.tsx` 新增总耗时/单节点耗时、运行中 `updated X ago` 活跃心跳（直观区分活跃推进与休眠/停滞）、点击展开节点最近步骤时间线，以及头部一键 **View trace** 按钮直达对应多 Agent Trace（`apps/web/src/App.tsx` 接入 `chooseTrace`）。
- **关键根因修复（`#176`）**：`packages/pi-adapter/index.ts` 的 `projectRevision()` 此前只读 `value.docs['app.team']`，但 Pi Durable `conversation.watch()` 并不自动包含自定义 doc，导致 `teamProgress` 静默返回 `undefined`；改为回退 `await harness.snapshot(TeamState, conversation.id, ctx)` 后彻底恢复。
- **测试与文档**：新增 `tests/team-trace-and-progress.test.mjs`（1/1，覆盖多 Agent `members`、`seat` 筛选、展开最近步骤、`View trace` 跳转与 390px）；同步 `CHANGELOG.md` 与中英文 i18n。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`tests/team-trace-and-progress.test.mjs`、`tests/ux-p0-and-team-progress.test.mjs`、`tests/i18n.test.mjs`、`tests/team-orchestrator.test.mjs`、`tests/agent-delegation.test.mjs`（15/15）；合入后 `develop`（`6d4784c`）通过 `npm run check`、`npm run lint`、`git diff --check`、`npm run build` 及 `tests/team-trace-and-progress.test.mjs`、`tests/ux-p0-and-team-progress.test.mjs`（3/3）。

未验证条件：尚未用真实运行中的 `Engineering & RAG Squad`（含休眠恢复后的实时 `updated X ago` 心跳）在桌面 `Omatelier.app` 窗口中做人工视觉 UAT；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`（注意你当前本地运行的 `/Applications/Omatelier.app` 仍是旧打包版本，需重新打包或在 `develop` 本地 Web 服务中体验）。

## 2026-12-25 · #175 审查立项 + 修复 P0（#178 / #180 / #177）与 Team 实时进展/遥测/产物（#176）

任务分支 `wyf0931/ux-ui-chat-teams-agents-issue-antigravity-codex`（提交 `90836aa`，同步 `develop` 合并提交 `ffebb74`）已以 `git merge --no-ff` 合入本地 `develop`（`cbcb53e`）。

- **#175 UX/UI 审查与立项**：完成桌面 1440×900 / 390×844、Light/Dark、中英文真机走查与全量代码审计，向 #175 输出完整审查报告并创建 #176–#186（含 Settings → Usage 统计页 #186），本次优先完成全部 3 个 P0（#178 / #180 / #177）与 #176，其余暂缓。
- **#178 Chat 无模型引导与草稿保留**：无可用模型时 Composer 与 `ModelPicker` 展示 `chat.composerNoModelPlaceholder` 及直达 `Settings → Models` 按钮；移除 `Conversation` 随工作区重挂载并按会话持久保存草稿与附件；首条消息建会话成功但发送失败时立即切入新会话保留草稿与错误提示，避免锁死与孤儿空会话。
- **#180 Teams 编辑/删除与运行入口/身份识别**：新增 `POST /api/teams/:id` 与 `POST /api/teams/:id/remove`（兼容 `develop` 的 `teams.save`/`teams.remove` 及 Team Discover 标签页），Teams 卡片新增发起对话、编辑与二次确认删除（解除被引用 Profile 删除 409 死锁）；Agents 卡片新增一键发起对话；侧栏、顶栏与首页选择器对 Team 会话统一使用 `<UsersRound>` 图标。
- **#177 运行态 Stop 与 HITL `ask_user` 交互修复**：运行中输入草稿时在发送键旁保留独立 Stop 按钮；侧栏接入 `SessionActivity.waiting` 展示“等待输入”状态；会话内存在待答卡片时显示固定提醒与跳转条并更新占位提示；焦点在 `UserQuestionCard` 内时抑制全局双 `Esc` 误杀运行；修复 `multi_select` `"Other"` 达上限未禁用、多题单行回车提前提交与 `ConfirmField` 方向键导航。
- **#176 Team 实时进展 Tree、子会话遥测聚合与 Artifact 直达**：`packages/protocol` 与 `packages/pi-adapter` 聚合 `sequential` / `parallel` / `orchestrator` 三种模式下所有 Member / Leader（及编排委派子会话）的实时状态、当前工具、步数、Token 用量、上下文占用与产物（含 `write` / `publish_artifact` / `generate_image` 与交接产物），运行期间 1.2s 轮询增量投影；新增 `TeamProgressTree` 进展树（含可点击 Artifact 徽标联动打开 Chat files 抽屉）；底部 `Token usage`、`Session stats` 与 `Context used` 同步显示聚合数据；Team 会话隐藏 Stage Routing 假开关并修正顶栏 Sandbox 盾牌指向 Leader Profile。同步 `CHANGELOG.md`。
- **测试**：新增 `tests/ux-p0-and-team-progress.test.mjs`（2/2，覆盖 Team 编辑/删除解除 Profile 409 死锁、BYOK 无模型引导与跳转 Settings → Models、切换工作区草稿保留、Team 卡片一键发起对话与 UI 编辑/删除）。

验证：任务分支（同步 `develop` 后 `ffebb74`）通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，216 files）、`npm run build`、`git diff --check`、`tests/i18n.test.mjs`、`tests/user-questions.test.mjs`、`tests/sidebar-running-status.test.mjs`、`tests/ux-p0-and-team-progress.test.mjs` 与 `tests/resource-registry.test.mjs`（26/26）；合入后 `develop`（`cbcb53e`）复跑 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与核心回归套件（17/17）。

未验证条件：本机未配置真实 Qwen 凭据，未执行依赖真实模型的 Team 端到端实跑（如 `Engineering & RAG Squad` 真实运行期 Tree 刷新与底部遥测联动）；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；`develop` 上桌面 App 人工 UAT 待确认。

## 2026-12-25 · 内置 `/handbook` 对话式项目手册初始化命令

任务分支 `wyf0931/agent-team`（提交 `cba657f`，先 `ff-only` 同步 `develop` `4692118`）已以 `git merge --no-ff` 合入本地 `develop`（`1e26e3c`）。

- **内置命令（`apps/server/commands.ts`）**：新增 `source: 'built-in'` 的 `/handbook [project goal or focus]` 命令，开箱即用且不可被自定义命令覆盖（返回 409）。引导 Agent 先扫描工作区（`README.md`/`AGENTS.md`/`package.json`/`pyproject.toml`/`docs/` 与既有 `HANDBOOK.md`/`PROGRESS.md`），仅针对无法从仓库推断的关键业务边界发起 ≤1 轮 `ask_user`（≤5 题，带推荐默认；跳过项记为 `[Assumption]`），随后自动生成或增量更新 `HANDBOOK.md` 与单写入 `PROGRESS.md`（严禁写入密钥与私密路径）并返回 ≤200 字摘要。
- **团队与协议联动**：同步更新 `registry/teams.json`（`Engineering & RAG Squad` 第 1 步在缺少 `HANDBOOK.md` 时自动走 `/handbook` 流程）、`registry/skills.json`（`shared-context-protocol`）与 `CHANGELOG.md`。
- **测试**：新增 `tests/handbook-command.test.mjs`（1/1，覆盖内置注册、409 防覆盖、`/api/commands/run` 展开并写入 `HANDBOOK.md`、Chrome `SlashMenu` 自动补全 `/handbook`）。

验证：任务分支与合入后 `develop`（`1e26e3c`）均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run validate:registry`（skills 35 / commands 2 / mcp 3 / extensions 3 / agents 11 / teams 2）、`npm run build`（任务分支）、`git diff --check`、`tests/handbook-command.test.mjs`（1/1）与 `tests/team-registry.test.mjs`（2/2）。

未验证条件：未用真实模型端到端运行 `/handbook` + `ask_user` 多题卡片交互；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；`develop` 上人工 UAT 待确认。

## 2026-12-25 · #174 修复 Desktop sidecar（Bun 运行时）下 `ls` / `find` / `grep` 报 `this.dir.close().catch` TypeError

任务分支 `wyf0931/desktop-sidecar-ls-find-grep-bun-dir.close-undef`（提交 `497a002`）已以 `git merge --no-ff` 合入本地 `develop`（`7f54882`）。

- **根因**：实测 Bun `1.3.14` 中 `opendir()` 返回的 `Dir.close()` 同步完成并返回 `undefined`（非 `Promise`），且 `opendir()` 会延迟至首次 `read()` 才抛出 `ENOENT`/`ENOTDIR`；上游 `@earendil-works/pi-durable@1.11.0`（当前 npm 最新版）的 `NodeDirReader.close()` 与 `NodeExecutionEnv.openDirReader()` abort 分支直接调用 `dir.close().catch(() => undefined)`，导致 `ls`、`find` 与目录 `grep` 在关闭目录句柄时抛出 `undefined is not an object (evaluating 'this.dir.close().catch')`。
- **修复（`packages/pi-adapter/sandbox.ts`）**：新增 `SafeDirReader`、`openSafeDirReader` 与 `CompatNodeExecutionEnv`（覆写 `openDirReader`），不修改 `node_modules` 或全局对象；关闭句柄统一使用 `try { await Promise.resolve(dir.close()) } catch {}` 兼容 Node（`Promise`）与 Bun（同步 `undefined`），并在 `opendir` 前通过 `stat()` 显式返回 `not_found` / `not_directory` 错误，保持真实 I/O 错误不被吞掉；同时替换 `SandboxManager.createExecutionEnv` 沙箱关闭路径与 `SandboxedExecutionEnv` 内部 `inner` 两个 `NodeExecutionEnv` 实例，使沙箱开关双路径行为一致。同步 `CHANGELOG.md`。
- **回归测试**：新增 `tests/file-tools-bun.test.mjs`（同时在 Node 与 Bun 1.3.14 下验证 `openSafeDirReader` 契约/幂等关闭/错误映射，以及沙箱关闭与开启下的 `ls`/`find`/`grep` 覆盖非空、空目录、嵌套目录、符号链接、`.git`、`node_modules`）；扩展 `tests/sidecar.test.mjs` 在编译后的独立 Bun `oma` 二进制中实测调用 `ls`/`find`/`grep`。

验证：
- 任务分支：`npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`tests/file-tools-bun.test.mjs`（2/2，Node v24.23.0 + Bun 1.3.14）、`tests/os-sandbox.test.mjs`（4/4）、`OHMYAGENT_SKIP_WEB_BUILD=1 npm run build:sidecar`（Bun 1.3.14）与 `OHMYAGENT_TEST_PREBUILT=1 npm run test:sidecar`（1/1，含 `ls`/`find`/`grep` 端到端）全部通过。

未验证条件：
- 未重新打包并安装 `Omatelier.app`（`build:desktop` / `test:desktop`）做桌面窗口人工 UAT，待用户在 `develop` 确认。

## 2026-12-25 · #169–#173 Hub-and-Spoke Agent & RAG 交付团队、`Chief of Staff` 治理闭环与 Team Registry

任务分支 `wyf0931/agent-team`（提交 `98fe9b3`、`44cd350`、`59254fd`、`8775730` 与测试隔离修复 `6881c12`，基于已合入 `#168` 的 `develop` `769296c`）已以 `git merge --no-ff` 合入本地 `develop`（主合入 `fbdc2af`，测试隔离补丁 `1b0531d`）。

- **架构决策（已对照 Anthropic *Building Effective Agents* / *Worse Together*、Martin Fowler *Accidental Blackboard* 与生产级 RAG 评估共识）**：采用 **Hub-and-Spoke（总参 `Chief of Staff` + 隔离专家 Worker）+ 磁盘事实源（`HANDBOOK.md` + 单写入 `PROGRESS.md` + 产物文件指针）+ 独立 `QA & Eval Engineer`（Builder ≠ Verifier）**，替代扁平群聊、消息总线与自由竞争 Blackboard；护栏下沉到平台代码而非仅依赖提示词。
- **运行时与安全底座（`#170`、`#172`）**：`TEAM_MODES` 新增 `'orchestrator'`、`MAX_TEAM_MEMBERS` 提至 8；`packages/pi-adapter/index.ts` 将单一 `allowDelegation` 拆细为 `allowAskUser` / `allowSubagents` / `allowAgentAdmin`（子会话/Team/子代理恒强制 `allowAgentAdmin: false`）；`orchestrator` Leader 的 `list_agents`/`delegate_agent` 由平台强制限定在 `teamRoster` 内，且其 `ask_user` 卡片经 Pi Durable Signal 转发至父 Team 会话挂起/恢复；`handoffText` 超 6000 字符附文件指针提示；`TeamsPage` 支持 Orchestrator 模式与 8 成员上限（中英文 i18n）。
- **Agent 管理工具与 Opt-in `System` 分组（`#173`）**：`PROFILE_TOOLS` 新增 `get_agent`、`create_agent`、`update_agent`（**不进入** `DEFAULT_PROFILE_TOOLS` / `NEW_AGENT_DEFAULT_TOOLS`）；`apps/web/src/profile-tools.ts` 新增仅承载高权限管理工具的 **System** 分组；实现于 `packages/pi-adapter/agent-management.ts`，支持技能/扩展/MCP 名称解析与 warnings、`expectedRevision` 乐观并发、默认 `Chat` 保护、防自我修改、防提权（禁止模型授予管理权限或自身不具备的工具）与最多 200 条无凭据 `agentAuditLog`。
- **架构师级 `coder@1.2.0`、12 项新技能（共 35 项）与 2 个新官方角色（共 11 项）（`#169`、`#170`、`#172`、`#173`）**：新增 `shared-context-protocol`、`software-architecture-design`（含 LangGraph/LlamaIndex/OpenAI Agents SDK/CrewAI/SQLite FTS5/uv+FastAPI 决策矩阵与 MVP→生产触发器）、`langgraph-workflows`、`llamaindex-rag`、`openai-agents-sdk`、`crewai-orchestration`（注明已核实的官方仓库 `crewAIInc/skills`、`run-llama/llamaparse-agent-skills` 及公共目录供应链风险提示）、`sqlite-fts5-vector-rag`、`python-uv-fastapi-service`、`agent-requirement-clarification`、`agent-project-delivery`（无故事点敏捷 + UAT 增量闭环）、`agent-governance` 与 `qa-eval-verification`；新增官方 **`Chief of Staff`**（`official/agent-chief-of-staff@1.0.0`，无 `bash`）与 **`QA & Eval Engineer`**（`official/agent-qa-eval-engineer@1.0.0`，无管理/委派权限）；全量其余 9 个官方角色（含 `coder@1.2.0`、`Product Manager@1.2.0` 并补齐 `ask_user`、`Project Manager@1.1.0`、`UI/UX Designer@1.1.0`、`Chat@1.1.0`、`Researcher@1.1.0` 等）统一接入 `shared-context-protocol`。
- **官方 Team Registry 与 Discover UI（`#171`）**：`REGISTRY_RESOURCE_KINDS` 新增 `'team'`；新增 `registry/teams.json`（`Agent & RAG Delivery Studio`、`Engineering & RAG Squad`，均采用 `orchestrator` 模式与可移植角色名，`validate-registry.mjs` 拒绝 UUID）；`resource-registry.ts` 支持离线快速自动补装缺失官方 Agent 并映射本地 UUID、`hashPayload`/`formatPreview`、本地修改保护、安全卸载不删 Agent；`TeamsPage` 新增 **Installed / Discover** 标签页；顺手修复 `App.tsx` 的 `refresh()` 未刷新 `profiles`/`teams` 的真实 UX 缺陷。

验证：
- 静态与构建：`npm run validate:registry`（skills 35 / commands 2 / mcp 3 / extensions 3 / agents 11 / teams 2）、`npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check` 全部通过。
- 自动化测试：`tests/team-orchestrator.test.mjs`（1/1）、`tests/agent-delegation.test.mjs`（2/2）、`tests/user-questions.test.mjs`（4/4）、`tests/teams.test.mjs` Chrome 布局与 8 成员上限（1/1）、`tests/agent-management.test.mjs`（1/1）、`tests/profile-tools-groups.test.mjs` + `tests/profile-system-tools.test.mjs`（6/6）、`tests/i18n.test.mjs`（9/9）、`tests/team-registry.test.mjs`（2/2，API + Chrome Discover 390px）。合入 `develop` 后 `npm run verify:feature -- F52` 通过（`tests/resource-registry.test.mjs` 9/9，`F52 passing`；已隔离 `HOME` 避免污染真实 `~/.agents/skills/`）。
- 真实模型 E2E（SenseNova `sensenova-6.9-flash`，隔离临时 Host 与工作区）：
  - `Chief of Staff` 治理闭环（`#173`）**完整通过**：真实调用 `list_agents → create_agent("Citation Auditor", rev 1) → get_agent → update_agent(expectedRevision: 1 → rev 2) → delegate_agent` 核验 `example.txt` 精确文本。
  - `Engineering & RAG Squad` Orchestrator（`#169`–`#172`）在 240s 观察窗口内自主产出 `HANDBOOK.md`、`PROGRESS.md`、`USER_STORIES.md`（无故事点 `Given/When/Then`）、`rrf.mjs` 与 `rrf.test.mjs`；实跑 `node --test rrf.test.mjs` **24/24 通过（37ms）**。

未验证条件：
- `Engineering & RAG Squad` 真实模型 E2E 在 240s 观察窗口结束时仍在执行 `ARCHITECTURE.md` / `QA_REPORT.md` 后续轮次，完整长项目（含 `Agent & RAG Delivery Studio` 7 角色全阶段与 `ask_user` 交互及多轮 UAT 迭代）待在 `develop` 人工 UAT 验收；
- `tests/teams.test.mjs` 中两个历史 Qwen 文本协作测试未跑（本机未配置 Qwen 凭据）；
- 默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；
- 未改动用户真实的 `~/Library/Application Support/ohmyagent/preferences.json`（本地已有 `管理员` 等旧 Profile 未自动修改，UAT 时可从 Discover 安装/升级并按需决定去留）。

## 2026-12-24 · #168 通用 Deep Research Agent（`Researcher`）与双技能综合架构

任务分支 `wyf0931/deep-research-agent-researcher-profile-deep-rese`（提交 `43dbb81`，先 `ff-only` 同步 `develop` `0d8876c`）已以 `git merge --no-ff` 合入本地 `develop`（`a9384b2`）。

- **官方 Registry 新增两项互补技能（`registry/skills.json`，共 23 项）**：
  - `deep-research-protocol@1.0.0`（`wyf0931/skills/deep-research-protocol@1.0.0`）：覆盖 HN 社区与 DEFT/FINDER 常见失效模式对照、7 阶段端到端协议（Research Frame → T1–T4 来源分层与信息增益停止门禁 → 结构化证据账本与同源合并 → 分析与量化敏感性 → 倒金字塔决策简报 → 10 项交付前硬审计门禁 → `research/<slug>/` 持久化与并行委派），零重复既有 `research-*` 技能。
  - `deep-research-synthesis@1.0.0`（`wyf0931/skills/deep-research-synthesis@1.0.0`）：提供竞争假设矩阵（ACH，标明无区分度证据）、六要素 *Strong Opinions, Weakly Held* 观点卡片（含置信度分档、钢人反方与可观察推翻条件）、五类洞察挖掘启发式（异常点/激励瓶颈/二阶效应/基准率/费米敏感性）、7 项对抗性红队审查（含偷运前提/幸存者偏误/古德哈特/引文洗白）及反模式升级对照。
- **官方 Registry 新增 `Researcher`（`registry/agents.json`，共 9 项）**：`official/agent-researcher@1.0.0`，采用精炼 thin-harness 指令、16 项显式工具（含 `ask_user`、`publish_artifact`、`delegate_agent`、`list_agents`、`bash`、`codemode`、`search_tools`）、`memory: { enabled: true, mode: 'deferred' }`、16 项推荐技能（含 2 项新技能、5 项 `research-*`/`paper-paradigm`、4 项 hub 与 5 项提取/文档技能）与 `deepseek-tools` / `chrome-devtools` MCP，明确与 `Standardization Researcher`（标准化/CSSCI 学术写作）和 `Data Collector`（批量采集）分离；不含任何本机路径、凭据或硬件信息。
- **本地实时落地**：将 `deep-research-protocol` 与 `deep-research-synthesis` 安装至 `~/.agents/skills/`（附 `.oma-source.json`），并通过运行中 Host 的 `POST /api/profiles/9dbc0c42-2075-412b-99fd-40796a4d59af` 原地升级本地 `Researcher` Profile（保留原 ID、旧会话兼容、`@juicesharp/rpiv-todo` 与 `@narumitw/pi-goal` 扩展、`worktreeDefault`、`stageRouting` 与两项 MCP，移除已退役 `spa-web-scraping`，绑定全部 11 项本地已索引推荐技能）。
- **文档与测试**：同步 `registry/README.md`、`docs/DECISIONS.md` 与 `CHANGELOG.md`；`tests/resource-registry.test.mjs` 更新官方技能数（23）与 Agent 列表（9），并新增 `Official Deep Research suite` 契约与全流程测试（YAML frontmatter、7 阶段、T1–T4、认识标签、ACH、推翻条件、红队审查、自动安装依赖与 MCP 占位、与 `Standardization Researcher`/`Chat` 共存、重启持久化与隔离卸载）。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run validate:registry`（skills 23 / agents 9）、`git diff --check`、`npm run build`、`tests/resource-registry.test.mjs` 与 `tests/i18n.test.mjs`（18/18）；合入后的 `develop`（`a9384b2`）通过 `npm run check`、`npm run lint`、`npm run validate:registry`、`git diff --check` 与 `npm run verify:feature -- F52`（9/9，F52 `passing`）。真实模型端到端验收：在隔离临时工作区与数据目录使用 `sensenova-6.9-flash` 驱动新安装的 `Researcher` 分析 6 份存在矛盾、含回声室转引与并发写尖刺的本地 dossier，完整产出 8,396 字 `research/storage-migration/report.md` 并通过 `publish_artifact` 发布至 Library，自动化 rubric 10/10 通过（识别 `E4→E3→E2` 同源回声室、认识标签、ACH 矩阵、Low/Base/High 敏感性、钢人反方、置信度分级与明确推翻条件，拒绝全量迁移并给出受控冷层试点建议）。

未验证条件：本机 `~/.agents/skills/` 下既有 `research-discovery` / `research-proposition` / `paper-paradigm` / `research-evidence` / `research-execution` 为指向外部目录的软链接，当前运行时技能扫描未将其纳入 `/api/skills`（保持用户既有软链接未改动），故本地 `Researcher` 当前绑定 11/16 项技能（含两项新技能）；真实联网多轮 Deep Research（依赖在线 `deepseek-tools` 检索与多轮 `delegate_agent`）、其他 Provider 推理质量对比及外部 `wyf0931/skills` 仓库镜像同步尚未验证；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`（运行中 `Omatelier.app` 的内置 Discover 官方索引需待后续重新打包后包含新条目）；人工 UAT 待在 `develop` 确认。

## 2026-12-24 · #166 Automations 弹窗 Agent 与 Repeat every 1 行 2 列布局

任务分支 `wyf0931/new-edit-automation-agent-repeat-every-1-2`（提交 `db89289`，同步 `develop` 合并提交 `f72b155`）已以 `git merge --no-ff` 合入本地 `develop`（`2722f47`，解决 `CHANGELOG.md` 与 `tests/automation-edit.test.mjs` 中与 `develop` 新条目/`Chat` 默认 Agent 命名的冲突）。

- **两列布局与控件对齐**：`apps/web/src/LibraryPages.tsx` 的 `AutomationDialog` 将 Agent 与 Repeat every (minutes) 包入 `.automation-schedule-fields` 行容器，桌面 `repeat(2, minmax(0, 1fr))` 等宽并排、gap `10px 12px`，Name / Workspace / Prompt / hint / 错误与 `DialogActions` 仍保持整行；Agent 选择器复用 `.select-control` 约定撑满列宽，触发器高度/圆角/背景与 `.input` 一致，`SelectMenu` 触发器新增当前标签 `title` 并在长名称下省略不挤压图标；Repeat 改为一致的 `control-form-field` 标签结构（保留可点击 label、`min/max/step` 与 60 默认值），`profileId` 状态与创建/保存 payload 不变；`@media (max-width: 560px)` 回退单列，390px 无横向溢出。
- **测试与文档**：`tests/automation-edit.test.mjs` 新增 `assertScheduleLayout` 校验桌面同一水平行、两列等宽填满、Agent 触发器与 Repeat 输入同高同宽、390px 堆叠单列、Agent `title` 随选择更新、Profile 加载错误位于两列行下方；同步更新 `docs/features.md` F60 行为描述、`docs/DESIGN.md` 与 `CHANGELOG.md`。

验证：任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`OMA_SKIP_BUILD=1 node --test tests/automation-edit.test.mjs`（6/6，Chrome 与 WebKit）；同步 `develop` 后复跑 `npm run check`、`npm run lint`、`git diff --check`、`npm run build` 与 `tests/automation-edit.test.mjs`（6/6）；合入后的 `develop`（`2722f47`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F60`（6/6，F60 passing）。

未验证条件：`tests/automation-runs.test.mjs` 两个真实运行用例因本机未配置模型凭据/默认模型分别以 `model_error` / `no_model` 失败（未含本次改动的基线同样失败，非本次改动引入）；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`；真实 `Omatelier.app` 窗口中 Light/Dark 与中文窄屏视觉 UAT 待在 `develop` 确认。

## 2026-12-24 · #167 Chat 附件受控落盘、只读沙箱隔离与 `Chat` 指令优化

任务分支 `wyf0931/fix-167-chat-upload-paths`（提交 `e9b0463`）已以 `git merge --no-ff` 合入本地 `develop`（`94d121f`）。

- **根因判断与存储设计**：原实现中上传附件仅以 base64 存储在 SQLite `app.chat-upload` 中，磁盘上并不存在文件，导致 `uploadBlocks()` 输出 `(content unavailable to the model)`，模型反复猜测路径触发 `ENOENT` / `EISDIR`。本次没有把隐私附件（如简历 PDF）直接写入用户工作区污染 `git status`，而是原子落盘至受控目录 `<dataDir>/uploads/<conversationId>/<hash8>-<safeName>`（严格清洗文件名防止路径穿越、幂等复用、保留 `app.chat-upload` 预览/下载兼容性，删除会话时自动清理对应目录）。
- **只读单会话沙箱放行（`packages/pi-adapter/sandbox.ts`）**：`SandboxExecSpec` / `SandboxManager.createExecutionEnv` 新增可选 `uploadDir`，仅当规范路径严格位于 `<dataDir>/uploads/<单层会话目录>` 时在 macOS Seatbelt SBPL 与 `SandboxedExecutionEnv.checkPath` 中开放**只读**访问；写入该目录、读取其他会话附件与读取 `preferences.json` / `sessions.sqlite` 仍被内核与执行层双层阻断。
- **上下文提示与 `Chat` 指令协同优化（承接 #165）**：`uploadBlocks()` / `uploadContext()` 对二进制/PDF、文本（含 >8KB 截断）与图片均注入精确 `saved at:` 路径、MIME 与字节大小，并对 PDF 附带文档技能/本地解析/外发云端 OCR 隐私提示；同步打磨 `packages/protocol/index.ts` 与 `registry/agents.json` 中的 `Chat` 指令，明确禁止盲猜宿主目录（`Downloads`/`Desktop`）、要求读取工具错误后立即调整策略并保留诚实与委派规范。同步 `CHANGELOG.md`。
- **测试**：新增 `tests/chat-uploads-path.test.mjs`（3/3，覆盖文件名清洗、幂等落盘与 `uploadBlocks`/`uploadContext` 契约、以及 macOS Seatbelt 内核级只读隔离：本会话可读、不可写、跨会话与 `preferences.json` 不可读）。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run validate:registry`（agents 8）、`npm run build`、`git diff --check`、`tests/chat-uploads-path.test.mjs`（3/3）、`tests/os-sandbox.test.mjs`（4/4）与 `tests/resource-registry.test.mjs`（8/8）；合入后的 `develop`（`94d121f`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run validate:registry`。

未验证条件：本轮未新增 Settings 中“自定义附件存储目录 / 存入工作区”配置项（已向用户说明不污染工作区与防误提交的权衡，待确认是否作为后续需求）；未运行真实模型上传 PDF 端到端 UAT；未执行打包（`build:sidecar` / `build:desktop` / `test:desktop`）。

## 2026-12-24 · #165 默认 Agent 从 Default 改为 Chat、幂等迁移与发布官方 Registry

任务分支 `wyf0931/agent-default-chat-agent-chat-registry`（提交 `420e278`）已以 `git merge --no-ff` 合入本地 `develop`（`21e7cf9`）。

- **协议与身份统一**：内部保留稳定槽位 `DEFAULT_PROFILE_ID = 'default'`（兼容既有 SQLite 会话、`ProfileScope`、评测基线、自动化与 `/api/profiles/default`），将 `DEFAULT_AGENT_PROFILE.name` 改为 `'Chat'`，并新增优化后的可移植通用助理 `DEFAULT_CHAT_INSTRUCTIONS` 与 `description`；中英文 i18n（`chat.defaultProfile`、`profiles.editDefaultProfile`）统一显示为 `Chat` / `Edit Chat agent` / `编辑 Chat 智能体`；`manageProfiles` 与 Pi adapter `listProfiles()` 统一强制默认槽位对外名称为 `Chat`。
- **幂等合并迁移（`packages/pi-adapter/preferences.ts`）**：复用 #158 的 `openPreferences()` 原子清理模式。检测到旧占位文案时自动升级为新的 `Chat` 默认文案（保留用户已改写的自定义内容）；若 `profiles[]` 中存在同名旧自定义 `Chat` Profile，则将其 `skillIds`、`extensionIds`、`mcpServers`、`tools`、启用的 `memory`、`worktreeDefault`、`defaultModel` 与 `stageRouting` 合并进 `defaultProfile`，移除重复条目，并同步重写 `automations` 与 `teams` 中的 `profileId` 引用；再次启动无重复写入，完全幂等。
- **官方 Registry 发布（`registry/agents.json`）**：新增 `Chat` 条目（`official/agent-chat@1.0.0`，`maintainer: wyf0931`，不含本机路径、凭据或强制私有 MCP/技能依赖，包含 `ask_user`、`delegate_agent`、`search_tools` 等通用工具）；`apps/server/resource-registry.ts` 将默认 `Chat` 槽位识别为已安装，允许在无历史安装记录的情况下从 Discover 原地升级（保留模型、编排与 Worktree 偏好），并禁止卸载当前默认 `Chat`。同步 `registry/README.md`、`docs/DECISIONS.md` 与 `CHANGELOG.md`。
- **测试更新与新增**：`tests/profiles.test.mjs` 新增旧 `Default` + 自定义 `Chat` 幂等合并迁移测试（含 Automations/Teams 引用重写与自定义编辑保留）；`tests/resource-registry.test.mjs` 更新官方 Agent 数量为 8，并新增 `Chat` 原地升级与禁止卸载测试；同步更新 `tests/automation-edit.test.mjs`、`tests/stage-routing.test.mjs` 与 `tests/surface-cards.test.mjs` 中的 `Chat` 标签断言。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run validate:registry`（skills 21 / commands 2 / mcp-servers 3 / extensions 3 / agents 8）、`npm run build`、`git diff --check`、`tests/resource-registry.test.mjs`（8/8）、`tests/profiles.test.mjs` 迁移用例（1/1）、`tests/i18n.test.mjs`（9/9）、`tests/profile-tools-groups.test.mjs`（5/5）、`tests/profile-system-tools.test.mjs`（1/1）与 `tests/agent-delegation.test.mjs`（2/2）；合入后的 `develop`（`21e7cf9`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run validate:registry`。

未验证条件：本机未配置真实 Qwen 凭据（`tests/control.test.mjs` 在 `providers[0].configured === true` 处失败，属既有基线问题）；本轮未执行真实模型对新 `Chat` 提示词的端到端对话 UAT；未直接改动用户正在使用的 `~/Library/Application Support/ohmyagent/preferences.json`（已只读核对结构与迁移逻辑完全匹配，重启新版本 Host 时会自动合并并删除本地重复的 `Chat` 条目，同时保留 `aihot`、`deepseek-tools`、技能与模型配置）；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`。

## 2026-12-24 · #164 HITL `ask_user` 工具与对话内交互式决策卡片

任务分支 `wyf0931/hitl-human-in-the-loop-agent-ask-user-deepseek-h`（提交 `ef96bc8`）已以 `git merge --no-ff` 合入本地 `develop`（`de4e0ad`，解决与 `develop` 最新 6 分组工具布局在 `apps/web/src/profile-tools.ts` 与 `tests/profile-tools-groups.test.mjs` 的冲突，将 `ask_user` 归入 `Delegation` 分组并同步更新 `profiles.toolGroupDelegationDesc` 中英文文案）。

- **协议与耐久运行时**：`packages/protocol/index.ts` 新增 `USER_QUESTION_TYPES`、`UserQuestionItem`、`UserQuestionAnswer`、`UserQuestionMessage`、`UserQuestionReplyInput` / `Result`，扩展 `DesktopActivity`（`pendingQuestions` 与 `'question'` 条目）及 `SessionActivity.waiting`，并将 `ask_user` 加入 `DEFAULT_PROFILE_TOOLS` / `PROFILE_TOOLS`。新增 `packages/pi-adapter/user-questions.ts`，基于 Pi Durable `UserQuestionSignal` 挂起（等待期间不占用进程/定时器）与会话级 `UserQuestionStateDoc` 持久化待答/已答/已取消状态，支持 `single_select`（推荐标记与自定义“其他”回答）、`multi_select`（min/max 选择上限与自定义回答）、`text`（单行/多行与示例标签）、`confirm`（自定义按钮文案与可选理由）及最多 6 题复合表单。`cancel()` 在停止时取消待答问题；非交互上下文（子会话/Team/自动化/评测）显式报错返回而不挂起；`replyToUserQuestion` 实现幂等单次生效（重复/并发提交返回 409）。
- **投影、Trace、API 与桌面端**：`packages/pi-adapter/project.ts` 将 `UserQuestionEntry` 投影为对话流内联可见卡片（不折叠进 `TurnProcess`），`trace.ts` 记录 `asked` / `answered` / `cancelled` / `expired` 事件及耗时；`apps/server/host.ts` 新增 `POST /api/sessions/:id/questions/:questionId/reply` 并汇总 `pendingQuestions` 到 `GET /api/desktop/activity`；`apps/desktop/src-tauri/src/main.rs` 同步解析 `pendingQuestions` 并纳入退出确认提示。
- **前端组件与 i18n**：新增 `apps/web/src/UserQuestionCard.tsx` 与主题令牌样式（`.uq-*`），支持 `localStorage` 草稿持久化（刷新不丢稿）、`isImeComposing` 输入法防误提交、单选组方向键导航、必填与数量约束校验、跳过二次确认提示、已回答锁定折叠摘要、390px 无横向溢出及中英文 i18n；`apps/web/src/App.tsx` 与 `api.ts` 接入内联渲染与提交。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run check:rust`、`git diff --check`、`npm run build`、`tests/user-questions.test.mjs`（4/4，单测、Profile 门控、Host 重启持久化 + `desktopActivity` + 幂等 409、Chrome 全题型交互 + 草稿恢复 + IME 防护 + 390px）；合入后的 `develop` 通过 `npm run check`、`npm run lint`、`git diff --check`、`npm run build` 以及 `tests/profile-tools-groups.test.mjs`、`tests/user-questions.test.mjs`、`tests/i18n.test.mjs`（18/18）。

未验证条件：本轮未运行真实模型（如 `sensenova-6.9-flash`）端到端调用 `ask_user` 验收；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；真实桌面 App 窗口与人工 UAT 待在 `develop` 确认。

## 2026-12-24 · #162 Settings 文案信息分层与字段帮助收敛

任务分支 `wyf0931/settings-general-conversation-sandbox-fieldhelp`（修复提交 `4f81e31`，基于 `develop` `0378b30`）已以 `git merge --no-ff` 合入本地 `develop`（`b649b5f`）。

- **Sandbox**：`Extra readable paths` / `Extra writable paths` 标签去掉括号格式备注，新增共享 `FieldHelp` 解释每行一个绝对路径或 `~/` 路径及用途（主设置、Profile 与 Workspace 覆盖编辑区复用，使用 `htmlFor`/`id` 保证点击标签聚焦控件且 `?` 不误触发）；顶部 `OS sandbox` 保留短定位句并把工具列表、与 Guardrails 关系、fail-closed 细节和隔离范围迁入标题旁 `?`，`sandbox.unavailableWarning` 安全警告仍直接可见；环境变量脱敏标签缩短为 `Strip secret environment variables` / `剥离敏感环境变量` + `?`；例外覆盖标题与 Profile / Workspace 沙箱说明迁入 `?`。
- **Conversation**：`Model retries`、`Tool round limits` 与 `Guardrails` 长段说明迁入标题旁 `?`，保留实时计算的退避摘要与必要单位/数字提示，移除指向已删除段落的 `aria-describedby`。
- **General 及其他 Settings 分区**：`Developer mode` 开关标签精简为 `Show chat Trace & Git worktree`，能力列表迁入标题 `?`；`OpenTelemetry (OTLP) export` 长段说明迁入标题 `?`，`Authorization header` 标签去掉备注并新增 `?` 说明可选/仅写入，`Configured (leave blank to keep)` 保持可操作；Shortcuts、Memory 存储说明与 Models 编排/辅助模型卡片的长段补充说明一并收敛到同一 `FieldHelp`，全部中英文键保持完整含义。
- **测试与文档**：`tests/settings-field-help.test.mjs` 扩展覆盖 General / Conversation / Sandbox 简洁标签与 `?` 完整说明、可见长段不再渲染、标签点击聚焦控件、Profile / Workspace 复用、390px 浅色/深色视口定位、触屏开关与 Escape；`tests/i18n.test.mjs` 新增 #162 中英文标签与说明断言；同步 `docs/DESIGN.md` 与 `CHANGELOG.md`。

验证：任务分支（`4f81e31`）与合入后的 `develop`（`b649b5f`）通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；`npm run test:settings-help`（1/1）与 `OMA_SKIP_BUILD=1 node --test tests/i18n.test.mjs`（9/9）在任务分支与 `develop` 均通过；任务分支另通过 `OMA_SKIP_BUILD=1 node --test tests/os-sandbox.test.mjs tests/shortcuts.test.mjs tests/software-update.test.mjs tests/profile-workspace.test.mjs`（15/15）及 `tests/retry-policy.test.mjs` 的 Chrome Settings 用例。

未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`；真实 Omatelier.app 窗口的中英文视觉与人工 UAT 待在 `develop` 确认；既有基线 `tests/themes.test.mjs` 的 `meta Light select focus border` 断言与 `tests/retry-policy.test.mjs` 首个非 UI 用例在未含本次改动的 `develop` 基线上同样失败，`tests/default-workspace.test.mjs` 因本机未配置真实 Provider 凭据失败，`tests/turn-limits.test.mjs` 本地运行超时，均非本次改动引入，未作为本次验收证据。

## 2026-12-24 · #163 Agent Tools 分组优化与 New agent 默认工具

任务分支 `wyf0931/agent-tools-system-5-read-write-delegation-new-a`（提交 `1ca6bf9`，基于 `develop` `0378b30`）已以 `git merge --no-ff` 合入本地 `develop`（`db159c5`）。

- **分组与文案**：`apps/web/src/profile-tools.ts` 移除独立 `system` 分组与 `ProfileToolGroupId` 的 `'system'`，将 5 个内置工具归入功能分组（`list_workspace_files` / `list_skills` / `load_skill` 归入 **Read**，`publish_artifact` 归入 **Write**，`list_agents` 归入 **Delegation**），`PROFILE_TOOLS` 集合与权限逻辑不变；`apps/web/src/ProfilesPage.tsx` 移除 `toolGroupKeys.system`；中英文 i18n 删除 `profiles.toolGroupSystem` / `toolGroupSystemDesc`，缩短 **Discovery** 描述为 `Find MCP and memory tools` / `查找 MCP 与记忆工具`，并同步精简 Read / Write 描述。
- **New agent 默认值**：`packages/protocol/index.ts` 新增独立 `NEW_AGENT_DEFAULT_TOOLS`（`DEFAULT_PROFILE_TOOLS` + `codemode`），`ToolChoices` 默认勾选改用它，使新 Agent 默认包含 Read 全部工具、`publish_artifact` 与 `codemode`；`DEFAULT_PROFILE_TOOLS` 保持不含 `codemode`，Default Profile、未显式声明 `tools` 的回退、已保存 Profile 与官方 Registry Agent 的显式工具列表均不受影响。
- **测试与文档**：`tests/profile-tools-groups.test.mjs` 更新 6 分组/成员/描述断言，并扩展 Chrome E2E 校验 390px 分组描述不溢出、默认勾选与 `NEW_AGENT_DEFAULT_TOOLS` 一致、无 System 分组、跨组勾选与刷新/Host 重启持久化；`tests/profiles.test.mjs` 同步新建 Agent 保存的 `tools`（含 `codemode`）；同步 `docs/DESIGN.md` 与 `CHANGELOG.md`。

验证：任务分支与合入后的 `develop`（`db159c5`）通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run validate:registry`、`OMA_SKIP_BUILD=1 node --test tests/profile-tools-groups.test.mjs tests/profile-system-tools.test.mjs tests/i18n.test.mjs`（14/14）、`tests/resource-registry.test.mjs` 与 `tests/profile-memory.test.mjs`（11/11）；任务分支另跑 `tests/profiles.test.mjs`（1/2，首个 Pi Durable 用例通过，第二个 `Chrome creates a scoped profile and real Qwen loads its selected skill` 在实际断言 `specialist.tools` 之后因本机无真实 Qwen 凭据发送按钮禁用超时，属于既有未验证条件）。

未验证条件：未使用真实模型验证新 Agent 对话；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`；真实 Omatelier.app 窗口中 Agents → Tools 分组视觉与人工 UAT 待在 `develop` 确认。

## 2026-12-24 · #160 Discover 安装/升级 Agent 自动安装并绑定推荐依赖（F66）

任务分支 `wyf0931/discover-agent-skills-mcp-extensions-missing-rec`（提交 `9bc005b`，基于 `develop` `e4f12ab`）已以 `git merge --no-ff` 合入本地 `develop`（`b0af315`）。

- **协议与解析结果**：`packages/protocol/index.ts` 新增 `RegistryAgentDependency` / `RegistryDependencyCandidate` / `RegistryDependencyOutcome` / `RegistryAgentDependencySummary` / `RegistryDependencySelection` 与 `RegistryCatalogEntry.dependencies`、`RegistryInstallRequest/UpgradeRequest.allowUnresolvedDependencies` / `dependencySelections`、`RegistryInstallResult.dependencies`，保留旧 `missingDependencies` 字符串数组兼容；`apps/server/control.ts` 同步校验新请求字段。
- **自动安装与绑定**：`apps/server/resource-registry.ts` 在 Agent `applyWrite`（install 与 upgrade 两条路径）创建/更新 Profile 前解析 `recommendedSkills` / `recommendedMcpServers` / `recommendedExtensions`：复用已安装或手动放置的无来源元数据同名本地 Skill（保留原目录），缺失依赖按官方索引优先、自定义源其次、skills.sh 唯一精确同名匹配（多个同名来源返回结构化候选需显式选择）解析，并复用单资源安装逻辑（官方 payload、skills.sh `npx`、MCP 占位配置、npm Extension 与 `extensions.reload`）写入 `registryInstalls` 后绑定到 Profile 保留既有自定义绑定；未解析/歧义/同名不同来源冲突默认阻止创建 Profile（不静默覆盖，返回可读错误），用户显式确认 `allowUnresolvedDependencies` 后才跳过并在结果/警告中列出；单个依赖安装失败不创建半成品 Profile，重试幂等复用已成功依赖；MCP 仅保存 `${ENV_VAR}` 占位并在结果与警告中汇总 `requiredEnv`（不保存明文凭据）。
- **Discover UI 与 i18n**：`apps/web/src/RegistryDiscover.tsx` 卡片改为正向展示推荐依赖数量与需确认数量；确认弹窗按 Skills / MCP servers / Extensions 分组展示已安装、将自动安装（含来源）、歧义候选选择（共享 `Select`）、无法解析/冲突原因与凭据提示，未解析或未选择歧义来源时需勾选显式继续；成功 notice 汇总安装/复用的 skills / MCP / extensions 数量、仍需填写的凭据变量与被跳过的依赖。中英文 i18n 与 `.registry-dependency-*` 390px 样式同步，移除旧 `Missing recommended dependencies` 文案。
- **测试与文档**：`tests/resource-registry.test.mjs` 更新既有 Agent 安装用例并新增完整一键安装用例（Product Manager 官方 + 自定义源 Skills 与 deepseek-tools MCP 自动安装/绑定/重启持久化/Catalog 状态、Project Manager 幂等复用、fixture Agent 自动安装 npm Extension、skills.sh 同名歧义选择、未解析阻断与显式继续、本地手动同名 Skill 保留、同名不同来源冲突不覆盖、依赖失败中止后重试复用、升级补装并绑定）；`tests/skills-discover.test.mjs` 新增 Chrome Agents Discover 用例覆盖歧义选择、notice 汇总、凭据提示、中文与 390px；`tests/surface-cards.test.mjs` 更新 Agent 安装依赖弹窗与 notice 断言；新增功能项 `F66` 与 `scripts/verify-feature.mjs` 映射；同步 `docs/DESIGN.md`、`CHANGELOG.md` 与 `docs/features.md`。

验证：任务分支（`9bc005b`）通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`npm run validate:registry`（skills 21 / agents 7）与 `node --test tests/resource-registry.test.mjs tests/skill-registry.test.mjs tests/i18n.test.mjs tests/skills-discover.test.mjs tests/surface-cards.test.mjs`（27/27）；`develop`（`b0af315`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F66 F52`（各 7/7，F66 与 F52 passing）。

未验证条件：`tests/profiles.test.mjs` 中依赖真实 Qwen 凭据的用例仍因本机未配置凭据在发送按钮禁用处超时（既有基线问题，非本次改动断言）；未使用真实 skills.sh 在线服务与真实 `npm install` 网络下载（自动化使用本地 fixtures：fake npx、fake npm、本地 skills.sh / custom registry 服务）；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`；真实 `Omatelier.app` 窗口中 Discover 安装/升级与 390px 人工视觉 UAT 待确认。

## 2026-12-24 · #161 Product Manager 原型设计 Skill（`product-prototype-blueprint`）与沙箱 HTML 原型预览（承接 #155）

任务分支 `wyf0931/registry-agent-profiles-ui-ux-coder-skills-jtbd`（提交 `502d5fd`，先 `ff-only` 同步 `develop` `77f5e41`）已以 `git merge --no-ff` 合入本地 `develop`（`07a2281`）。

- **官方 Skill `product-prototype-blueprint`（`registry/skills.json`，共 21 项）**：涵盖输入锚定与既有 `docs/DESIGN.md` / 语义令牌复用、信息架构与信息分层（`prototypes/<slug>/BLUEPRINT.md`）、组件化蓝图（「精修蓝图」理念，1:1 映射 daisyUI / Tailwind CSS / lucide / 共享 React 控件）、自包含可点击低保真原型（`prototypes/<slug>/index.html`，零外部 CDN/网络、禁 `Lorem ipsum`、覆盖全状态与键盘/390px）、评审导览与反馈记录模板（`Blocker|Major|Minor` / `Adopt|Defer|Reject`）以及驳回标准，明确概念原型 ≠ 正式设计规范 / 生产代码。
- **Product Manager 升级至 `1.1.0`（`registry/agents.json`）**：`recommendedSkills` 加入 `product-prototype-blueprint`（共 6 项），`tags` 新增 `prototype` / `information-architecture`，`instructions` 新增技能路由与与 `UI/UX Designer` / `coder` 的交接边界，保持无 `bash` 最小权限。同步 `registry/README.md` 与 `CHANGELOG.md`。
- **沙箱 HTML 原型预览**：`packages/protocol/index.ts` 为 `ArtifactKind` 新增 `'html'`；`packages/pi-adapter/artifacts.ts` 将 `.html`/`.htm` 识别为 `{ kind: 'html', mime: 'text/html' }`，`packages/pi-adapter/index.ts` 对无后缀 HTML 下载回退 `.html`；`apps/web/src/ArtifactContents.tsx` 新增 `HtmlArtifact`（**Preview / Source** 切换 + `sandbox="allow-scripts"` 无 `allow-same-origin` + `referrerPolicy="no-referrer"` + 剥离作者自带 CSP 后在 `<head>`/`<!doctype>` 注入严格 CSP `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`）；`apps/web/src/ChatFiles.tsx`、`styles.css` 与中英文 i18n 同步。
- **测试覆盖**：新增 `tests/artifact-html-preview.test.mjs`（2/2，覆盖 `.html`/`.htm` 分类与 Chrome Library 沙箱预览：点击交互、`storage`/`parent`/`network` 全阻断、作者宽松 CSP 被剥离、Source/Preview 切换、390px 无溢出）；更新 `tests/resource-registry.test.mjs` 官方 Skill 数（21）、PM `1.1.0` 推荐依赖与 `product-prototype-blueprint` 契约校验。

验证：任务分支通过 `npm run validate:registry`（skills 21 / agents 7）、`npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`tests/artifact-html-preview.test.mjs`（2/2）、`tests/resource-registry.test.mjs`（6/6）、`tests/artifact-markdown-preview.test.mjs`（2/2）与 `tests/i18n.test.mjs`（8/8）。`develop`（`07a2281`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F52`（6/6，F52 passing）。

未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；未执行本次新增 `product-prototype-blueprint` 的真实模型端到端生成与外部 `wyf0931/skills` 镜像同步；真实 `Omatelier.app` 窗口中 Library / Chat 预览与人工视觉 UAT 待确认。

## 2026-12-24 · #159 Settings Guardrail mode 与 Sandbox 下拉选项简洁化并抽取共享 `?` 字段帮助

任务分支 `wyf0931/settings-guardrail-mode-sandbox-select`（提交 `12c22c0`）已以 `git merge --no-ff` 合入本地 `develop`（`bb97b27`）。

- **共享字段帮助组件**：在 `apps/web/src/control-ui.tsx` 新增 `FieldHelp`（`?` 图标按钮 + `role="tooltip"`，支持鼠标悬停、点击切换/固定、键盘聚焦、触屏点击与 Esc 关闭，带 `aria-label` / `aria-describedby`），采用 `position: fixed` 并按视口边界钳制、滚动/缩放/尺寸变化时重算位置，避免被 Settings 弹窗滚动容器裁切或在 390px 窄屏溢出；`apps/web/src/SkillDiscoverySettings.tsx` 的 `DirectorySwitch` 迁移到同一组件，移除旧的 `skill-directory-help*` / `skill-directory-tooltip*` 实现与样式。
- **选项文案简洁化（中英文同步）**：`settings.guardrailAutonomous` / `guardrailAudit` / `guardrailStrict` 收敛为 `Autonomous (recommended)` / `Audit only` / `Strict` 与 `自主防护（推荐）` / `仅审计` / `严格模式`；Sandbox 四个字段选项收敛为 `Auto` / `macOS Seatbelt`、`Off (recommended)` / `On`、`Workspace write (recommended)` / `Workspace strict`、`Blocked (strictest)` / `SSH agent (recommended)` / `Host Git / GH CLI` 及对应中文，不再把整段备注写入 `<option>` 与触发器。
- **完整说明与复用范围**：Guardrail mode 旁新增帮助提示逐条说明三种模式语义；Sandbox `Sandbox backend`、`Network access`、`Filesystem boundary`、`Git / SSH credentials` 旁新增帮助提示完整保留原后端可用性/fail-closed、网络阻断（含环回）、文件系统边界（含严格模式 `$HOME` 与宿主 `/tmp`）及 Git/SSH 凭据语义；Profile 与 Workspace 的 Sandbox 覆盖编辑区复用同一组字段标签与帮助入口。
- **测试与文档**：新增 `tests/settings-field-help.test.mjs`（`npm run test:settings-help`，Chrome 覆盖中英文简洁选项/触发器、四个 Sandbox 字段与 Guardrail 的悬停/聚焦/点击/Esc/aria/触屏交互、390px 视口内提示不溢出、保存与重载持久化、Profile/Workspace 覆盖区复用）；扩展 `tests/i18n.test.mjs` 断言简洁选项与完整帮助语义；调整 `tests/os-sandbox.test.mjs` 与 `tests/git-worktree.test.mjs` 使用精确 `combobox` 定位避免与 `?` 按钮模糊匹配；同步 `docs/DESIGN.md` 与 `CHANGELOG.md`。

验证：任务分支与合入后的 `develop`（`bb97b27`）均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`；`develop` 通过 `node --test tests/settings-field-help.test.mjs tests/i18n.test.mjs tests/os-sandbox.test.mjs`（13/13）。任务分支另通过 `tests/ui-consistency.test.mjs`（2/2）、`tests/guardrails-and-trace-export.test.mjs`（2/2）、`tests/git-worktree.test.mjs`（3/3）与 `tests/skill-discovery.test.mjs` 的 `?` 帮助提示用例（1/1）。

未验证条件：`tests/skill-discovery.test.mjs` 首个现有 E2E 在点击 Plugins → Skills 后等待 `explain-fixture` 标题超时（浏览器默认使用新建 Default workspace，未选中 fixture 首工作区；`/api/skills?workspace=<first>` 已返回该技能，与本次改动无关）；真实 Omatelier.app 窗口内中文/英文视觉与人工 UAT 待确认；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`。

## 2026-12-24 · #158 清理 Memory 的 Mem0 / OpenMemory REST 适配，仅保留 Local 本地记忆方案

任务分支 `wyf0931/memory-mem0-openmemory-rest-local`（提交 `c05c35f`）已以 `git merge --no-ff` 合入本地 `develop`（`a05d4ea`）。

- **协议、偏好迁移与沙箱**：`packages/protocol/index.ts` 将 `MEMORY_BACKENDS` 收敛为 `['local']` 并移除 `MemoryBackendSettings` / `MemoryBackendSettingsInput` 中的全部 `mem0*` 与 `clearMem0ApiKey` 字段；`packages/pi-adapter/preferences.ts` 删除 `StoredMemorySettings` 的 `mem0*` 字段，并在 `openPreferences()` 加载旧版 `preferences.json` 时自动将 `backend: 'mem0'` 或含遗留字段的 `memory` 对象清洗为 `{ backend: 'local' }` 并原子重写（清除明文 `mem0ApiKey`，不触碰本地 `memories/` 与 `memory-index.sqlite`）；`packages/pi-adapter/sandbox.ts` 移除 `/^MEM0_API_KEY$/i`。
- **后端与服务端**：`packages/pi-adapter/memory.ts` 移除 `Mem0MemoryBackend`、REST 请求/响应解析、`validateMem0BaseUrl`、超时钳制与连接探测逻辑，完整保留 `LocalMarkdownMemoryBackend`（Markdown + `MEMORY.md` + SQLite FTS5 BM25/CJK 混合检索）、四工具（`search_memory` / `read_memory` / `save_memory` / `delete_memory`）、`deferred` / `direct` 模式与严格 Profile 隔离；`apps/server/control.ts` 精简 `memorySettingsInput` schema，`/api/memory/test` 转为本地存储健康检查与索引同步。
- **前端 UI、样式与 i18n**：`apps/web/src/MemoryPanel.tsx` 移除 Mem0/OpenMemory 选项、Endpoint/User ID/Timeout/API Key/清除密钥表单，改为展示本地存储卡片、存储目录、`Check index` / `检查索引` 刷新自检按钮与跨 Profile 浏览器；`apps/web/src/ProfilesPage.tsx` 简化 Summary 显示；`apps/web/src/i18n/en.ts`、`zh-CN.ts` 与 `apps/web/src/styles.css` 清理对应废弃文案与样式。
- **文档与测试**：重写 `docs/memory-architecture.md` 为 Local-only 架构；更新 `docs/DECISIONS.md`（保留历史决策并新增 2026-12-24 决策）、`docs/features.md`（F45）、`docs/openai-agents-sdk-audit.md` / `.csv` 与 `CHANGELOG.md`；`tests/profile-memory.test.mjs` 移除 Mock Mem0 服务与适配器用例，新增旧配置迁移断言（零外部请求、无明文密钥泄漏、本地数据保留）并更新 Chrome E2E；同步更新 `tests/i18n.test.mjs` 中文标题断言。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`tests/profile-memory.test.mjs`（4/4）、`tests/ui-consistency.test.mjs`（2/2）与 `tests/i18n.test.mjs`（7/7）；`develop`（`a05d4ea`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F45`（4/4，F45 `passing`）。

未验证条件：真实旧版用户 `preferences.json`（含历史 Mem0 配置与本地记忆文件）在 Omatelier.app 桌面端升级启动的人工 UAT 待确认；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`。

## 2026-12-24 · #154 IME 组合确认 Enter 不再误发送/误提交（对齐 DeepSeek Harness）

任务分支 `wyf0931/enter-deepseek-harness-ime-iscomposing-keycode-2`（修复提交 `f1a8ab0`，同步 `develop` 合并提交 `b2accbd`）已以 `git merge --no-ff` 合入本地 `develop`（`9654a1a`）。

- **共享 IME 识别**：新增 `apps/web/src/keyboard.ts` 的 `isImeComposing(event)`，兼容原生与 React `KeyboardEvent`，识别 `isComposing`、遗留 `keyCode: 229`（以无弃用告警的字段读取替代直接访问）、`key === 'Process'` 与按输入目标跟踪的 `compositionstart`/`compositionend` 状态；`installImeCompositionTracking()` 在 `main.tsx` 安装，并在 WebKit 于 `compositionend` 后立即送达确认 Enter 的同一事件循环内兜底（仅针对真实浏览器事件），同时拦截 IME 确认 Enter 触发的隐式表单提交。
- **输入入口统一拦截**：`App.tsx` Composer（Enter 发送、忙时 Mod/Ctrl+Enter 互补投递、Shift+Enter 换行保持原行为）、全局快捷键与双击 Esc 停止、标题内联编辑、会话标签导航；`SlashMenu.tsx`（Enter 选择、Escape、上下方向键）；`QueueDock.tsx` 编辑 textarea；`ModelPicker.tsx` 搜索与 Escape；`SelectMenu.tsx`；`ShortcutsSettings.tsx` 录制与 `shortcuts.ts` 的 `matchesShortcut` / `eventToShortcutBinding`；`TracePanel.tsx` Escape。组合期间直接返回且不调用 `preventDefault()`，不触发消息 POST、slash 命令选择、队列编辑保存或快捷键录制。
- **自动化回归**：新增 `tests/ime.test.mjs`（`npm run test:ime`，4/4）覆盖 `isImeComposing` 原生/React 事件形态、Chrome Composer 的 `compositionstart + Enter (isComposing:true)` 与 `compositionend + Enter (isComposing:false, keyCode:229)`、composition 状态跟踪兜底、草稿保留与随后普通 Enter 发送、Shift+Enter 换行回归、ModelPicker 搜索与 composer 表单不隐式提交、SlashMenu Enter/Escape/方向键、SelectMenu Escape、QueueDock 编辑不提交（composing Enter 与 keyCode 229）及随后普通 Enter 保存、ShortcutsSettings 录制忽略 IME，以及 Playwright WebKit Composer 回归；`CHANGELOG.md` 同步。

验证：任务分支与合入后的 `develop`（`9654a1a`）通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；任务分支与 `develop` 均通过 `npm run test:ime`（4/4，Chrome + WebKit）、`npm run test:shortcuts`（2/2）与 `npm run test:ui-consistency`（2/2）。

未验证条件：真实 macOS 中文/五笔等系统 IME 在 Omatelier.app / WKWebView 中的人工 UAT 待确认（自动化以 Playwright Chrome 与 WebKit 合成事件覆盖）；`npm run test:slash` 与 `npm run test:queue-dock` 在本机无已配置真实模型环境下因基线 `model_error` 未跑到对应断言，本次回归由新增 IME 专项测试覆盖；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；`develop` 工作区既有 `docs/features.md` 未提交改动保持未纳入本次提交。

## 2026-12-24 · #156 Agents Tools 标签页显式化系统内置工具并新增独立 System 分组

任务分支 `wyf0931/agents-tools-list_workspace_files-list_skills-lo`（提交 `8092bb0`，基于 `develop` `85e1370`）已以 `git merge --no-ff` 合入本地 `develop`（`0c2c5f3`，解决 `CHANGELOG.md` 与 `docs/DESIGN.md` 同 #157 的并行文档冲突）。

- **协议与注册表**：`packages/protocol/index.ts` 将 `list_workspace_files`、`list_skills`、`load_skill`、`list_agents`、`publish_artifact` 纳入 `DEFAULT_PROFILE_TOOLS` 与 `PROFILE_TOOLS`（`apps/server/profiles.ts` 的 `z.enum(PROFILE_TOOLS)` 自动放行校验与持久化）。
- **适配层严格授权**：`packages/pi-adapter/index.ts` 与 `packages/pi-adapter/delegation.ts` 不再静默挂载 `inspect` / `profile-skills` / `artifact-library` / 整包 `profile-delegation`，拆分为独立单工具扩展（`profile-tool-list_skills`、`profile-tool-load_skill`、`profile-tool-list_agents`、`profile-tool-delegate_agent`、`profile-tool-publish_artifact`）并按 Profile `tools` 逐项授权；`team-file-artifacts` 仅保留 `write` 后自动捕获文件产物 hook；子会话/Team（`allowDelegation: false`）继续同时禁用 `list_agents` 与 `delegate_agent`；`instructionsFor()` 仅在对应工具实际启用时追加使用说明；`summarizeProfile()` 同步过滤 `list_agents`。
- **UI 分组与透明化**：`apps/web/src/profile-tools.ts`、`apps/web/src/ProfilesPage.tsx` 与中英文 i18n 新增独立的 **System / 系统** 分组（保持既有 6 组与 `.profile-tool-group` 卡片样式一致），提供 5 个工具的中英文可读标签，更新 `profiles.toolsHint`，并在 Tools 标签页底部复用可折叠的 `.profile-extension-secondary` 样式展示「其他工具来源」（Memory / MCP / Extensions）。
- **官方 Registry**：`registry/agents.json` 全部 7 个官方 Agent 补齐其所需的系统内置工具并递增版本号（`1.0.1` / `coder` `1.1.1`）。同步更新 `docs/DESIGN.md` 与 `CHANGELOG.md`。
- **测试**：新增 `tests/profile-system-tools.test.mjs` 覆盖 8 种最小权限与单工具组合及 `instructions` 严格对齐；更新 `tests/profile-tools-groups.test.mjs`（分组单测 + Chrome E2E 含 390px 与重启持久化）、`tests/profile-workspace.test.mjs`、`tests/profiles.test.mjs` 与 `tests/resource-registry.test.mjs`。

验证：任务分支与 `develop`（`0c2c5f3`）均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run validate:registry`（agents 7）、`npm run build`、`git diff --check`，以及 `node --test tests/profile-system-tools.test.mjs tests/profile-tools-groups.test.mjs tests/resource-registry.test.mjs`（12/12）；任务分支另外通过 `tests/agent-delegation.test.mjs`（2/2）与 `tests/profile-workspace.test.mjs`（2/2）。

未验证条件：`tests/profiles.test.mjs` 的 `Chrome creates a scoped profile and real Qwen loads its selected skill` 在无真实 Qwen 凭据环境下因发送按钮禁用超时（已通过前面的 `specialist.tools` 断言）；按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`；真实 App 人工 UAT 待在 `develop` 确认。

## 2026-12-24 · #157 Subagent 理念梳理与 Pi CLI 子进程扩展不兼容标记（F41）

任务分支 `wyf0931/pi-subagents-omatelier-pi-cli-oma-sidecar-delega`（提交 `8160c7a`，先 ff-only 同步 `develop` `85e1370`）已以 `git merge --no-ff` 合入本地 `develop`（`62d8545`）。

- **理念与实现梳理**：确认 Omatelier 原生委派体系（`list_agents` + `delegate_agent` 与 **Teams**）底层已共享同一个 `runChildConversation()` 原语、Pi Durable `ownership: { kind: 'task', taskId }` 子会话生命周期、`runtime-context` 注入与 Trace 投影，无内部重复实现；`registry/agents.json` 中 `coder` 的旧 `subagent` 描述已在 `develop`（`#155`）清理为 `delegate_agent`。唯一冗余/冲突来自社区 npm 扩展 `pi-subagents`（依赖 Pi CLI `--no-extensions` / `--mode rpc` 子进程参数，与 `oma` sidecar Host 不兼容）。
- **协议与桥接层**：`packages/protocol/index.ts` 为 `PiExtensionCompatibility` 新增 `'unsupported'`；`packages/pi-adapter/pi-extension-bridge.ts` 在加载扩展前识别已知包（`pi-subagents`）与入口包含 `--no-extensions` + `--mode rpc` / `--no-session` 的通用 Pi CLI 子进程扩展，直接返回 `compatibility: 'unsupported'`、`tools: []` 与替代指引，不导入模块、不注册工具；提取 `isExtensionLoadable()` 消除三处重复条件；`runSubprocess` 在 `stderr` 命中 `Unknown option "--no-extensions"` 时追加可读诊断与 `delegate_agent` / Teams 指引。
- **UI 与文案**：`apps/web/src/ExtensionsPage.tsx` 展示本地化的 `Unsupported` / `不支持` 与替代说明（`data-compatibility="unsupported"`），不再标为 Compatible；`apps/web/src/profile-tools.ts` 与 `apps/web/src/ProfilesPage.tsx` 在 Agents → Extensions 中隐藏未勾选的 `unsupported` 扩展，仅对已勾选项归入 `Incompatible extensions` 并标注 `Unsupported` / `不支持` 以便取消勾选。中英文 i18n（`extensions.unsupported`、`extensions.unsupportedReason`）、`docs/DECISIONS.md`、`docs/DESIGN.md` 与 `CHANGELOG.md` 同步。
- **测试**：`tests/pi-extensions.test.mjs` 新增隔离 `pi-subagents` 包与通用 Pi CLI 子进程扩展夹具、Chrome 卡片与 Profile 编辑器断言，本地扩展回归将 `pi-subagents` 改为断言 `unsupported` / `tools: []` 并保留 `pi-lens`、`@narumitw/pi-goal`、`@juicesharp/rpiv-todo` 正常加载；`tests/profile-tools-groups.test.mjs` 覆盖 `unsupported` 分组。

验证：任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:pi-extensions`（3/3，含本机 `~/.pi/agent` 实际 `pi-subagents` 检测）、`node --test tests/profile-tools-groups.test.mjs`（5/5）、`npm run test:i18n`（7/7）与 `node --test tests/agent-delegation.test.mjs`（2/2）；`develop`（`62d8545`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F41`（3/3，F41 passing）。

未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`；未修改用户本机 `~/.pi/agent`（UAT 时可手动移除 `npm:pi-subagents` 后刷新 Extensions）；真实 Omatelier.app 窗口视觉与人工 UAT 待确认。

## 2026-12-24 · #155 官方 Registry 产品交付角色套件（PM / Project Manager / UI·UX Designer + coder v1.1.0）及 5 个专业化 Skills

任务分支 `wyf0931/registry-agent-profiles-ui-ux-coder-skills-jtbd`（提交 `9d4e3f8`）已以 `git merge --no-ff` 合入本地 `develop`（`06e0263`）。

- **分层设计（Less is More：轻 Harness + 大模型 + 专业化 Skill）**：不向系统提示词堆砌大模型已明确掌握的教科书常识或冗长工具清单；Agent Profile `instructions` 保持高信号精炼（角色品味、硬性约束、四角色边界与交接契约、按需技能路由），将精确公式、固定输出 Schema、阈值校准与验收门禁下沉至按需加载的 `SKILL.md`。
- **官方 Agent Profiles（`registry/agents.json`，共 7 项）**：新增 `Product Manager`（`official/agent-product-manager@1.0.0`）、`Project Manager`（`official/agent-project-manager@1.0.0`）、`UI/UX Designer`（`official/agent-ui-ux-designer@1.0.0`），并升级 `coder` 至 `1.1.0`（`official/agent-coder@1.1.0`）；四角色形成明确交付链路（PM → Project Manager → UI/UX Designer → coder），工具按最小权限配置（PM / Project Manager / UI/UX Designer 不默认授予 `bash`），无个人路径/凭据/本机硬件信息。
- **官方专业化 Skills（`registry/skills.json`，共 20 项）**：新增 `jtbd-odi-opportunity`（固定 11 列机会记录表 + 16 键 JSONL 契约、`Opportunity Score = Importance + max(Importance - Satisfaction, 0)`、`>15 / 10–15 / <10` 分档、校准样例 `I=9,S=2→16 / I=8,S=3→13 / I=6,S=7→6`、三圈独立评估与 `[Assumption]` 标注）、`product-discovery-prd`、`user-story-delivery`（INVEST + Given/When/Then + RAID + 持续状态账本）、`ui-ux-design-spec`（基于既有设计系统与语义令牌的完整状态矩阵、键盘无障碍与 390px 规范）与 `principal-engineer-delivery`（一键端到端交付与四层自验门禁）。同步更新 `registry/README.md` 与 `CHANGELOG.md`。
- **测试覆盖**：`tests/resource-registry.test.mjs` 更新官方 7 个 Agent / 20 个 Skill 数量、最小权限与推荐依赖校验，新增产品交付套件专项用例（5 Skill 与 4 角色安装、ODI 公式与分档契约断言、`coder@1.0.0 → 1.1.0` 升级检测、Host 重启持久化与独立卸载）。

验证：任务分支通过 `npm run validate:registry`（skills 20 / commands 2 / mcp 3 / extensions 3 / agents 7）、`npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:resource-registry`（5/5）、`node --test tests/skill-registry.test.mjs`（1/1）、`npm run test:i18n`（7/7）与 `npm run test:cli`（2/2）；使用真实模型 `sensenova-6.9-flash` 在隔离临时 Host 与工作区完成 PM → Project Manager → UI/UX Designer → coder 全链路端到端验证（PM 正确输出 11 列机会表、16/13/6 校准与三圈/假设标注；Project Manager 产出 INVEST User Story + 10 条 Given/When/Then AC + RAID + 诚实 `At Risk` 状态；UI/UX Designer 先读 `docs/DESIGN.md` 后产出零硬编码色值令牌规范、完整状态矩阵、键盘流与 390px 验收清单；coder 实现 `odi.mjs` 并运行 `odi.test.mjs` 9/9 通过且诚实汇报未验证条件）。`develop`（`06e0263`）通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F52`（6/6，F52 passing）。

未验证条件：真实用户场景访谈校准、`wyf0931/skills` 外部镜像仓库的同步推送（本次仅更新本仓库官方 `registry/` 索引，未修改仓库外路径）、真实 Omatelier.app 窗口中 Agents / Skills Discover 卡片预览与人工视觉 UAT 待确认；本次未重新构建/安装桌面 App 与 dmg。

## 2026-12-24 · #153 Settings → Software Update 非限流更新源与 403 错误分类

任务分支 `wyf0931/settings-software-update-403-github-api-60-ip`（修复提交 `f923be2`）已以 `git merge --no-ff` 合入本地 `develop`（`5c7a938`）。

- **非限流默认更新源**：`apps/desktop/src-tauri/src/updater.rs` 将默认更新源从消耗 GitHub REST API 额度的 `api.github.com/.../releases?per_page=15` 切换为 `https://github.com/wyf0931/pi-harness/releases.atom`（不计入 60 次/小时/IP API 限流），按 SemVer 区分稳定/预发布渠道并推导对应架构 `.dmg` 与 `.sha256` 下载地址，解码 Atom XML 实体并转换 HTML release notes 为纯文本；`OMATELIER_UPDATE_API_URL` 保留兼容 Atom XML、静态 JSON 清单与 GitHub Releases JSON 数组。
- **HTTP 响应与错误分类**：移除丢弃响应头与 body 的 `curl -f`，改为保留 HTTP 状态码与最终响应头（忽略代理 `200 Connection established` 与重定向头块）；新增 `errorCode`（`rate_limit` / `network` / `timeout` / `http` / `parse` / `download`）与 `retryAfterAt`（优先 `x-ratelimit-reset`，其次 `retry-after`），429 或 403 限流均返回可操作的限流提示，不再向设置页透传 `curl: (56) ...` 原文。
- **缓存与节流**：支持 `If-None-Match` / `304 Not Modified` 条件请求与持久化缓存 `updates/state.json`；启动后台检查改走 `check_for_updates_if_due`（30 分钟间隔），限流冷却期内后台与手动检查均不再请求远端。
- **前端提示与按钮**：`apps/web/src/SoftwareUpdateSettings.tsx`、`desktop.ts` 与中英文 i18n 按 `errorCode` 展示本地化错误（含限流重置时间），错误态提供 **Open Releases / 打开 Releases** 入口并在限流冷却期内禁用 Retry。

验证：任务分支通过 `cargo test`（10/10，含 7 项 updater 单测：SemVer、渠道选择、SHA-256、Atom XML 解析与 HTML 解码、静态 JSON 清单、重定向头块解析、403/429 限流与超时/网络错误分类）、`cargo fmt --check`、`npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`tests/software-update.test.mjs`（1/1）与 `tests/i18n.test.mjs`（7/7）；`develop`（`5c7a938`）通过 `npm run check`、`npm run lint`、`git diff --check`、`npm run check:rust`、`npm run build` 与 `tests/software-update.test.mjs`（1/1）。

未验证条件：未重新构建/安装桌面 App 与 dmg（按仓库默认约定）；真实 Omatelier.app 窗口中点击检查更新（线上 `releases.atom`）与 403 限流冷却提示的人工 UAT 待确认；未在真实限流窗口下实测桌面端 E2E 完整下载/校验/重启升级链路。

## 2026-12-24 · #151 Skills Discover 按来源 installRef 匹配并区分同名技能

任务分支 `wyf0931/skills-discover-uninstall-installref`（修复提交 `033106f`，同步 `develop` 解决 `CHANGELOG.md` / `apps/server/resource-registry.ts` / `apps/server/skill-registry.ts` / `tests/skill-registry.test.mjs` 冲突提交 `4e45f8b`）已以 `git merge --no-ff` 合入本地 `develop`（`6d29950`）。

- **安装来源持久化**：Skills 安装（content 与 skills.sh npx 两条路径）在 `registryInstalls` 与技能目录 `.oma-source.json` 记录 `installRef`、`sourceId`/`sourceName`/`sourceKind`、`maintainer`、`repo`、`version`、`scope`、路径与时间；`packages/protocol/index.ts` 相应扩展 `InstalledRegistryRecord`、`RegistryCatalogEntry`（`repo`、`sameNameConflict`）、`SkillCatalogEntry`、`SkillInstallRequest` 与 `RegistryUninstallRequest`。
- **按来源匹配与安全卸载**：`apps/server/skill-registry.ts` 以规范化 `installRef` 匹配，官方/自定义索引按稳定 `sourceKind + sourceId + name` identity 兼容版本变化；裸名称不再命中。`apps/server/resource-registry.ts` 汇总目录元数据与安装记录，只把精确来源条目标为 `installed`，其余同名条目展示本地/来源冲突信息；无元数据的手动本地同名技能不命中任何远程来源；`uninstall` 携带并校验 `installRef`/source，拒绝删除不同来源或未知来源目录。另一个同名不同来源技能默认返回 409 明确冲突，必须显式 `overwrite` 才替换并更新元数据，`Uninstall` 仅清理对应记录与目录。旧 `/api/skills/registry` 端点同步改为走统一注册表逻辑。
- **卡片与提示**：`apps/web/src/RegistryDiscover.tsx` 卡片突出展示 `repo`（如 `janestreet/agent_skills`）与维护者，完整可换行显示 `installRef`（不再省略号截断）；安装/卸载提示使用完整 `installRef`；同名冲突卡片与安装确认弹窗给出明确来源/路径说明并强制勾选替换确认；卸载确认显示对应来源；中英文 i18n 与 390px 布局同步（`apps/web/src/styles.css`）。`apps/server/skills.ts` 发现结果补充目录路径供读取元数据；skills.sh 继续复用 #148 的共享 `npx` 解析（含 `OMA_NPX_BIN` / PATH 增强）。

验证：任务分支与 `develop`（`6d29950`）通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；`npm run test:skill-registry`（7/7，覆盖官方/自定义/冲突/同名来源匹配/无元数据本地目录/卸载来源校验/npx PATH），`npm run test:resource-registry`（5/5，新增同名 skills.sh 安装、Host 重启持久化、409 冲突提示、跨来源卸载拒绝、显式替换与仅删除匹配来源 API 用例），`npm run test:skills-discover`（1/1，Chrome 覆盖 6 个同名/different-name 卡片来源展示、仅精确条目 Uninstall、完整 installRef 不截断、刷新持久化、冲突替换确认、卸载来源提示、中英文切换与 390px 无溢出）；任务分支另通过 `npm run test:i18n`（7/7）、`npm run test:surface-cards`（3/3）与合并后 `npm run test:sidecar`（1/1）。

未验证条件：真实 Omatelier.app 窗口中 Skills Discover 页面的视觉与人工 UAT 待确认；本次未重新构建/安装桌面 App 与 dmg；未使用真实 skills.sh 在线服务与真实 `npx skills add` 网络下载（自动化使用本地 fixtures：假 `npx` 创建技能目录 + 本地 skills.sh 搜索服务）；未运行依赖真实模型的测试。

## 2026-12-24 · #150 macOS 关闭主窗口隐藏后台与显式退出确认

任务分支 `wyf0931/macos-host-q-quit`（功能提交 `926d45a`，同步 `develop` 解决 `apps/server/host.ts` 单行 import 冲突提交 `578869e`）已以 `git merge --no-ff` 合入本地 `develop`（`c33622a`）。

- **Host 活跃任务接口**：`packages/protocol/index.ts` 新增 `DesktopActivityItemKind` / `DesktopActivityItem` / `DesktopActivity`。`packages/pi-adapter/index.ts` 新增 `desktopActivity()`（读取 Pi Durable 实时 `TaskGraph` 区分可见会话与内部子代理/委派，扫描可见会话 `InboxDoc` 统计排队/steering 输入，汇总 `evalManager.activeRuns()`），`packages/pi-adapter/evals.ts` 暴露 `activeRuns()`，`apps/server/automations.ts` 暴露 `activeRuns()`，`apps/server/host.ts` 新增 `GET /api/desktop/activity`（`Cache-Control: no-store`，`pendingApprovals` 预留为 `0`）。无新增持久化。
- **macOS 桌面壳（Rust）**：`apps/desktop/src-tauri/src/main.rs` 拦截主窗口 `WindowEvent::CloseRequested`（`starting`/`ready` 阶段 `api.prevent_close()` + `hide_main_window()`，原生全屏时先退出全屏再隐藏并用 `hide_token` 防竞态；`error` 阶段直接退出并清理 sidecar）。新增 **Window** 子菜单（`Close Window` `CmdOrCtrl+W` 与 `Minimize`），`RunEvent::Reopen` 与 single-instance 回调复用 `show_main_window()` 恢复同一窗口并激活应用。所有显式退出入口（`⌘Q` / 菜单 Quit / `quit_app` / Dock Quit 及系统关机重启经 `class_addMethod` 注册 `applicationShouldTerminate:` / `RunEvent::ExitRequested`）与 #147 `install_update` 重启前统一查询 `GET /api/desktop/activity`；有活跃任务时弹出原生 `NSAlert`（**Cancel** 默认，**Quit** / **Restart & Update** 为 destructive 按钮，带 `confirming_exit` 防重入），取消后保持窗口与任务继续，空闲或确认后将 `SHUTDOWN_GRACE` 提至 5 秒执行 `SIGTERM` → 超时 `SIGKILL` 优雅停服；外部 `SIGTERM`/`SIGINT` 直接优雅停服不弹模态框。同步 `apps/desktop/README.md`、`docs/DESIGN.md`、`CHANGELOG.md` 与 `tests/desktop.test.mjs`。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warning / 0 error）、`npm run build`、`npm run check:rust`、`git diff --check`、`npm run build:desktop`（完整 Bun sidecar + Tauri v2 release + ad-hoc 签名 + dmg，首次因 macOS `hdiutil` 资源忙失败后重跑成功）、`cargo test`（6/6，含新增 `decide_close_action` / `parse_http_json_body` / `parse_desktop_activity` / `format_confirm_prompt` 单测）、`npm run test:sidecar`（1/1）、`tests/software-update.test.mjs`（1/1）及 `OHMYAGENT_TEST_PREBUILT=1 npm run test:desktop` 中的 11/12 项（handshake、Spotlight 排除、bundle/签名/dmg、menu、lifecycle 静态契约、`GET /api/desktop/activity` 空闲/运行中会话/排队输入/运行中自动化、login PATH、fullscreen 能力、reveal_path、rustfmt、WebKit smoke）；同步 `develop` 后重跑 `check`、`lint`、`build`、`check:rust`、`build:sidecar` 与 `GET /api/desktop/activity`（1/1）全部通过。`develop`（`c33622a`）通过 `npm run check`、`npm run lint`、`npm run check:rust` 与 `git diff --check`。

未验证条件：`tests/desktop.test.mjs` 的 `Omatelier.app shares sidecar data...`（含二次启动保留 sidecar PID 与启动失败无孤儿 sidecar 断言）因本机已有运行中的 `/Applications/Omatelier.app`（pid 99896）占用 single-instance 锁而超时，未中断用户正在运行的应用；未在真实 `Omatelier.app` 中人工 UAT 红色 × / `⌘W` 关闭隐藏、全屏退出再隐藏、Dock 点击恢复、活跃任务 `⌘Q` / Dock Quit 弹窗 Cancel 与确认退出以及更新重启前确认。

## 2026-12-24 · #135 Chat detail actions 增加手动 Fork 分叉会话（F65）

任务分支 `wyf0931/chat-detail-actions-fork-deepseek-harness` 提交 `bef2cc0` 已以 `git merge --no-ff` 合入本地 `develop`（`bf931a8`）。

- **协议与后端**：`packages/protocol/index.ts` 新增 `SessionForkSource`、`SessionForkInput` 与 `Session.forkedFrom`。`packages/pi-adapter/index.ts` 新增 `SessionForkError`、`nextForkTitle`（兼容 ASCII `(1)` 与全角 `（1）` 递增去重并限制 120 字符）、`collectConversationEntriesAscending`（使 forked 会话统计包含继承历史）以及 `fork(conversation, messageId)`：校验会话状态（拒绝已删除/内部委派/评测/Team/自动化/运行中）与可见的 completed assistant 锚点，调用 Pi Durable `conversation.fork(atEntryId, ...)` 在同一事务中创建独立普通会话，完整继承截至锚点的历史消息、`workspace`、`Profile`、`model`/`modelChoice`、`thinkingLevel`、`worktree`（共享原路径）、`ProfileScope` 与编排默认配置（重置运行时状态），记录 `forkedFrom` 元数据；`apps/server/host.ts` 新增 `POST /api/sessions/:id/fork` 并映射 `SessionForkError` 状态码。
- **前端与 i18n**：`apps/web/src/ReplyActions.tsx` 在复制按钮旁新增 `GitBranch` 分叉图标按钮（`Fork into a new chat` / `分叉到新对话`），支持 loading 防重复点击、Team/非完成态禁用原因与 `role="alert"` 错误提示；`apps/web/src/App.tsx` 在 fork 成功后将新会话置于源会话相邻位置并自动切换打开，在子会话继承历史与新消息之间渲染 `.fork-divider`（分支图标 + `Inherited history above` / `以上为继承的历史消息` + 可点击跳回源会话的来源链接）；同步 `apps/web/src/api.ts`、`plugins.tsx`、`styles.css`、`i18n/en.ts`、`i18n/zh-CN.ts`、`CHANGELOG.md`、`docs/features.md`（F65）与 `scripts/verify-feature.mjs`。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warning / 0 error）、`npm run build`、`git diff --check`、`tests/session-fork.test.mjs`（3/3，覆盖标题递增、API 错误路径、两次分叉与跨级分叉、上下文继承、双向对话隔离、重启持久化、删除隔离，以及 Chrome E2E 按钮/自动跳转/侧栏独立项/分隔行/继续对话/源会话回跳/中英文/390px）、`tests/i18n.test.mjs`（7/7）与 `tests/session-rename-actions.test.mjs`（2/2）。`develop`（`bf931a8`）通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F65`（3/3，已写入 `passing` 证据）。

未验证条件：未重新打包桌面 App/dmg（按约定普通功能任务默认不打包）；未运行 WebKit/WKWebView 与真实模型 Provider 的端到端 fork 验收，待用户在 `develop` 进行人工 UAT 确认。

## 2026-12-24 · #147 macOS Desktop 应用内版本检查与更新

任务分支 `wyf0931/macos-desktop-pi-durable-engine-cordis` 提交 `2d4c02f` 已以 `git merge --no-ff` 合入本地 `develop`（`0b2824c`）。

- **桌面壳（Rust）**：新增 `apps/desktop/src-tauri/src/updater.rs`（零额外 Cargo 依赖，复用系统 `curl` / `shasum` / `hdiutil` / `ditto`），支持 SemVer 2.0.0 比较、Stable / Beta 渠道切换、GitHub Releases API 检查、`darwin-arm64.dmg` / `darwin-x64.dmg` 资产与 `.sha256` / `SHA256SUMS.txt` 匹配、可取消的后台下载与实时字节进度、SHA-256 校验（失败删除文件且禁止安装）、Homebrew Cask 检测（`/Applications/Omatelier.app` 且存在 `Caskroom/omatelier`），以及可写 `.app` 原子替换（含失败回滚与重启）或打开 `.dmg` 降级。在 `Omatelier` 系统菜单栏新增 `Check for Updates…`，启动就绪后 4 秒静默后台检查；在 `build.rs`、`capabilities/remote-drag.json` 与 `main.rs` 注册 `update_status` / `check_for_updates` / `download_update` / `cancel_update_download` / `install_update` / `set_update_channel` / `open_update_url`。
- **Web UI**：新增 `apps/web/src/SoftwareUpdateSettings.tsx`（接入 **Settings → General**，仅桌面端显示，复用 `.control-card.surface-card` 与共享 `Select`）、扩展 `apps/web/src/desktop.ts` 状态订阅与事件桥接、在侧栏 Settings 按钮上显示可用更新提示点（`.sidebar-update-dot`），安装重启前检查当前运行中会话并弹出确认警告，补齐中英文 i18n 文案与 `CHANGELOG.md`。
- **关于 Pi Durable 插件化**：按 issue 结论当前不将 Pi Durable engine 做成 Cordis plugin，应用本体升级通过整体替换 `.app` + 优雅重启完成。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warning / 0 error）、`npm run check:rust`、`npm run build`、`git diff --check`、`npm run build:desktop`（完整 Bun sidecar + Tauri v2 release + ad-hoc 签名）、`cargo test`（3/3）、`tests/i18n.test.mjs`（7/7）、`tests/software-update.test.mjs`（1/1）与 `OHMYAGENT_TEST_PREBUILT=1` 桌面测试（bundle layout、menu、reveal_path、rustfmt、WebKit smoke 5/5）。`develop`（`0b2824c`）通过 `npm run check`、`npm run lint`、`npm run check:rust`、`npm run build`、`git diff --check`、`tests/i18n.test.mjs`（7/7）与 `tests/software-update.test.mjs`（1/1）。

未验证条件：`tests/desktop.test.mjs` 的单实例用例因本机已有运行中的 `/Applications/Omatelier.app`（pid 99896）未中断用户应用而超时（其余 8 项在更新 capability 断言后全部通过）；真实 GitHub Releases 线上新版本端到端下载、SHA-256 校验与 `/Applications/Omatelier.app` 原地替换重启待下次发版后人工 UAT 验证。

## 2026-12-24 · #152 对齐 DeepSeek Harness Chat detail Markdown 排版与主题解耦令牌

任务分支 `wyf0931/deepseek-harness-chat-detail-markdown-markdown` 提交 `5c5d1e4` 已以 `git merge --no-ff` 合入本地 `develop`（`cc0286c`，仅解决 `CHANGELOG.md` `## [Unreleased]` 冲突）。

- 在 `:root` 抽取主题解耦的 `--markdown-*` 语义排版/节奏/颜色令牌（不向 `:root[data-palette]` 添加非色板属性，保持 19-token 主题 schema 校验通过），并抽取共享次级字号/行高派生令牌 `--content-font-size-secondary` / `--content-font-delta-secondary` / `--code-font-delta` 供表格与 `.turn-thought` 复用。
- 对齐正文与块级排版：16px 统一块间距（文档首尾归零）、h1–h3（21/30、19/28、18/26，700，32/16）与 h4–h6（正文大小，600，16/16，紧接列表收紧为 8px）、列表（缩进 18px、项间 6px、嵌套 4px、项内段落 8px）与 GFM 任务列表、链接（默认无下划线、500、hover/focus-visible 3px 偏移点状下划线）、引用块（2px 左竖线、14px 左内边距）、分隔线（0.5px、上下 32px）、行内代码（0.875em 跟随正文、8px 圆角、0.5px 描边、`display: inline` + `box-decoration-break: clone` 保持长路径换行与单行行高 24px），以及 `[data-markdown-variant="compact"]` 紧凑变体令牌覆写。出于本地优先安全考虑，Markdown 继续禁用 `<img>`（`disallowedElements={['img']}`）。
- 新增 `apps/web/src/MarkdownCodeBlock.tsx` 与中英文文案（`chat.copyCode`、`chat.codeCopied`、`chat.wrapCode`、`chat.unwrapCode`），并接入 `MarkdownContent`、`AssistantMarkdown`、`ArtifactContents`：非空 fenced 代码块渲染为 `.md-code-block` 卡片（16px 圆角、0.5px 描边、语言标签、自动换行开关与复制按钮，`pre` 默认 11px/19px 随代码字号平移，内边距 `6px 22px 20px`）。`.reply-actions` 调整为 `margin-block-start: 12px; margin-inline-start: -8px` 使首图标与正文左边缘视觉对齐。
- 更新 `tests/typography.test.mjs`、`tests/artifact-markdown-preview.test.mjs`、`docs/DESIGN.md` 与 `CHANGELOG.md`。

验证：
- 任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`npm run validate:themes`（3 个主题 × 19 tokens × 5 contrast rules），以及 `tests/typography.test.mjs`（修复测试夹具中普通列表与任务列表被 CommonMark 合并为同一个 `<ul>` 后通过）、`tests/markdown-table.test.mjs`、`tests/artifact-markdown-preview.test.mjs`、`tests/i18n.test.mjs`、`tests/turn-process.test.mjs`、`tests/mermaid.test.mjs`（15/15）。
- `develop`（`cc0286c`）通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`npm run validate:themes` 与上述 6 个测试文件（15/15）。

已知既有问题（与本任务无关，未修改）：`tests/themes.test.mjs:98` 在点击 Light/Dark 后断言 `meta Light select focus border should match --accent` 失败（实际 `rgba(0, 0, 0, 0)`，因 `SelectMenu.tsx` 使用 `btn btn-ghost select-menu-trigger`，被 `:root[data-input-modality="pointer"] .btn-ghost:is(:focus, :focus-visible) { border-color: transparent }` 覆盖），已在任务分支与 `develop` 复现。

未验证条件：未重新构建/安装桌面 App 与 dmg（按优化后流程默认不打包）；真实 Omatelier.app 窗口人工视觉 UAT 与 Safari/WebKit 字体渲染差异待确认。

## 2026-12-24 · 优化验证流程：去重构建、静默输出、默认不打包

任务分支 `chore/optimize-verification-workflow` 提交 `8fb3565` 已以 `git merge --no-ff` 合入本地 `develop`（`0a057ac`）。

- 新增 `scripts/build-web.mjs` 并接入 `package.json` 的 `"build"`：默认使用 `vite build --logLevel warn` 去除大段 chunk 列表噪声（保留警告与错误）；设置 `OMA_SKIP_BUILD=1` 且 `dist/web/index.html` 已存在时直接跳过重复构建。
- 升级 `scripts/verify-feature.mjs` 支持一次传入多个功能 ID（`npm run verify:feature -- <ID1> <ID2>`）：提前校验全部 ID 与台账一致，多 ID 时先执行一次共享 `npm run build`，随后透传 `OMA_SKIP_BUILD=1` 串行跑完所有检查并原子写回 `docs/features.md`；完全兼容单 ID 调用。
- 更新 `AGENTS.md` 与 `docs/git-workflow.md`：明确**默认不打包**（普通功能/缺陷任务完成自测并合入本地 `develop` 即结束，不执行 `build:sidecar` / `build:desktop` / `test:sidecar` / `test:desktop`；仅涉及打包/分发/桌面壳/sidecar/构建链路的任务才按需打包）；收紧任务分支与 `develop` 无冲突合入后的测试范围，只跑直接受影响的测试与核心验证器。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`（静默输出）、`OMA_SKIP_BUILD=1 npm run build`（瞬时跳过）、`git diff --check`、`npm run test:homebrew`（3/3）与 `OMA_SKIP_BUILD=1 npm run test:release-system`（4/4）；`develop` 通过 `npm run check`、`npm run lint`、`git diff --check` 与批量 `npm run verify:feature -- F44 F58`（单次构建，F44 4/4、F58 3/3 全部 passing）。未执行桌面/sidecar 打包（按新规则跳过）。

## 2026-12-23 · #144 移除独立 CLI 分发通道，全面转向 macOS Desktop App

任务分支 `chore/remove-standalone-cli-144` 提交 `4fab825` 已以 `git merge --no-ff` 合入本地 `develop`（`c0700b8`）。

- 移除独立 CLI 分发与代码：删除 `scripts/install.sh`、`release/open-browser.ts`、`tests/distribution.test.mjs`；精简 `release/cli.ts`（372 行净减）为桌面壳内置 sidecar 最小入口，仅保留 `webui`、`--port`、`--host`、`--data-dir`、`--no-open`（兼容桌面壳）、`--verbose`、`--print-json`、`--version`、`--help`，`install`/`update`/`uninstall` 均返回 `Unknown command`。保留 `release/semver.ts` 供发版脚本与 workflow 使用。
- 构建、发布与脚本：`scripts/build-distribution.mjs` 仅编译 Bun 单文件 sidecar `dist/release/oma`，不再生成 `.tar.gz`/`.tar.gz.sha256`/tarball `SHA256SUMS.txt`；`package.json` 将 `build:cli` / `build:distribution` / `test:cli` / `test:distribution` 替换为 `build:sidecar` / `test:sidecar`；`scripts/build-desktop.mjs` 支持 `OHMYAGENT_SKIP_SIDECAR_BUILD`（兼容旧环境变量 `OHMYAGENT_SKIP_CLI_BUILD`）并更新 dmg `READ ME.txt`；`.github/workflows/release.yml` 与 `scripts/release.mjs` 仅产出并上传 `.dmg`、`.dmg.sha256`、`SHA256SUMS.txt`（保留 `#146` Rust 工具链固定与 `npm run check:rust`）；`scripts/update-homebrew-cask.mjs` 移除 caveats 中的 `oma CLI` 描述；`scripts/verify-feature.mjs` 移除 `F29` 并将 `F43` 切换为 `test:sidecar`。
- 测试与核心文档：`tests/cli.test.mjs` 重命名为 `tests/sidecar.test.mjs` 并增加 `install`/`update`/`uninstall` 被拒绝断言；`tests/release-system.test.mjs` 移除 `install.sh` 用例（4/4）；`tests/homebrew.test.mjs` 更新 cask caveats 与无 `.tar.gz` workflow 断言（3/3）；`tests/desktop.test.mjs` 更新测试标题。清理 `README.md`、`AGENTS.md`、`apps/desktop/README.md`、`docs/BOOTSTRAP.md`、`docs/RELEASE.md`、`docs/DECISIONS.md`、`docs/distribution-research.md`、`docs/guardrails-and-observability-guide.md`、`docs/features.md`（F29 标为 `paused` 并更新 F43/F44/F54 描述）与 `CHANGELOG.md`（`### Removed`），数据目录 `~/Library/Application Support/ohmyagent` 保持不变。

验证：
- 静态与审查：任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`；全仓 `grep` 审计无面向用户的 `install.sh` / `oma update` / 独立 CLI 安装指引。
- 任务分支回归：`npm run test:sidecar`（1/1）、`npm run test:release-system`（4/4）、`npm run test:homebrew`（3/3）、`npm run test:ops`（3/3）、`npm run build:desktop`、`OHMYAGENT_TEST_PREBUILT=1 npm run test:desktop`（10/10，含 `#146` Rust 工具链/rustfmt 门禁、单实例、硬签名、sidecar `SharedArrayBuffer`、dmg 校验和/挂载、WebKit 冒烟）；已执行 `./ops.sh clean`。
- `develop` 串行功能验收：`F43`（1/1）、`F44`（4/4）、`F58`（3/3）、`F54`（10/10，重新完整构建 App/dmg）全部 passing，并执行 `./ops.sh clean`。

未验证条件：未重新安装 `/Applications/Omatelier.app`（`test:desktop` 单实例测试后需手动或由用户重新打开）；未实际推送运行 GitHub Actions 远端 release workflow（dmg-only 发布）或执行线上 `brew install --cask omatelier` / `brew upgrade --cask omatelier`；人工视觉 UAT 待确认。

## 2026-12-23 · #146 桌面 Rust 壳 rustfmt 门禁与工具链固定

任务分支 `wyf0931/chore-desktop-rust-shell-rustfmt-build.rs-main.r` 提交 `3937497`（合入前两次同步 `develop`，合并提交 `ee8d651` / `f9b18d5` / `a5c0067`）已以 `git merge --no-ff` 合入本地 `develop`（`5cce470`）。

- 新增 `apps/desktop/src-tauri/rust-toolchain.toml` 固定 Rust `1.91.1` 与 `rustfmt` 组件；`cargo fmt` 统一 `build.rs` 与 `src/main.rs` 格式（仅格式改动）。
- 新增本地脚本 `npm run check:rust`（`cd apps/desktop/src-tauri && cargo fmt --check`）；`.github/workflows/ci.yml` 的 `desktop-dmg` job 与 `.github/workflows/release.yml` 均把 `dtolnay/rust-toolchain` 固定到 `toolchain: '1.91.1'` + `components: rustfmt`，并在构建前执行 `npm run check:rust`。
- `tests/desktop.test.mjs` 新增回归用例校验工具链固定、CI/release 门禁与本地脚本，并在本机有 `cargo` 时实际执行 `cargo fmt --check`；同步 `docs/BOOTSTRAP.md`、`apps/desktop/README.md` 与 `CHANGELOG.md`。

验证：任务分支与合入后的 `develop`（`5cce470`）通过 `npm run check:rust`、`npm run check`、`npm run lint`、`npm run build`、`git diff --check`；同步 `develop` 前的任务分支通过 `npm run build:desktop`、`OHMYAGENT_TEST_PREBUILT=1 npm run test:desktop`（9/9，含桌面布局/菜单/签名/dmg/WebKit 冒烟）与 `OHMYAGENT_TEST_PREBUILT=1 npm run test:cli`（2/2）。合入最新 `develop` 后重新打包因本机残留 dmg 挂载点（`hdiutil: couldn't unmount`）中止，按用户要求不再重复打包。

未验证条件：GitHub Actions 远端 `desktop-dmg` / release workflow 上新增的 `cargo fmt --check` 门禁尚未实际推送运行；合入最新 `develop` 后未重新运行完整 `npm run test:desktop` 打包链，桌面 App / dmg 的实际构建与人工 UAT 待用户确认。

## 2026-12-23 · #148 macOS App skills.sh 安装找不到 npx（GUI 启动 Host 的 PATH 问题）

任务分支 `wyf0931/desktop-app-skills.sh-gui-host-npx-executable-no` 提交 `736ceba`（合入前同步最新 `develop` `d6aeddf` 并解决 `CHANGELOG.md` 冲突，合并提交 `66183c9`）已以 `git merge --no-ff` 合入本地 `develop`（`92e39fe`）。

- 共享外部可执行文件解析：新增 `apps/server/executables.ts` 的 `resolveExternalExecutable()`，保留原 PATH 顺序并去重补充 `/opt/homebrew/bin`、`/usr/local/bin`、`~/.local/share/pi-node/current/bin`、`~/.volta/bin`、`~/.nvm/current/bin` 与 `~/.nvm/versions/node/*/bin`、fnm（`~/.local/share/fnm`、`~/.fnm`、macOS Application Support、`FNM_DIR`）及 asdf shims（含 `ASDF_DATA_DIR`）；支持 `OMA_NPM_BIN` 与 `OMA_NPX_BIN` 覆盖，并在 `OMA_NPM_BIN` 同目录存在可执行 `npx` 时自动推导。`apps/server/skill-registry.ts` 的 `npx --yes skills add ...` 改用该助手注入 command 与 env；`apps/server/resource-registry.ts` 的 npm 调用复用同一 PATH/覆盖解析。
- 可操作错误：`npx`/`npm` 缺失时返回说明需要 Node.js、设置 `OMA_NPX_BIN`（或 `OMA_NPM_BIN`）/`OMA_NPM_BIN` 并重启 Omatelier 后重试的错误，不再直接暴露 `Executable not found in $PATH`；其他 `npx skills add` 失败附带截断后的上游 stderr/stdout 摘要。
- 桌面壳 PATH 兜底：`apps/desktop/src-tauri/src/main.rs` 的 `spawn_sidecar()` 通过 `/bin/zsh -lc` 解析登录 shell PATH（3 秒超时、stdout 用 `__OMA_LOGIN_PATH__` 标记隔离、stderr 丢弃、失败/超时回退原 PATH），与原 PATH 去重合并后注入 sidecar，保留 `OMA_*` 覆盖且不 `env_clear()`。
- 测试与文档：`tests/skill-registry.test.mjs` 新增/扩展覆盖 PATH 补全与去重、仅系统 PATH + 隔离 HOME 下 nvm `npx` 成功写入 `~/.agents/skills/socratic-tutor/SKILL.md`、`OMA_NPX_BIN` 覆盖、`OMA_NPM_BIN` 同目录派生、缺失时可操作错误（共 5/5）；`tests/desktop.test.mjs` 新增登录 shell PATH 兜底的静态断言；同步 `CHANGELOG.md` 与 `apps/desktop/README.md`。

验证：任务分支（同步 `develop` `d6aeddf` 前）通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`node --test tests/skill-registry.test.mjs`（5/5）、`npm run test:resource-registry`（4/4）、`npm run test:cli`（2/2，Bun 单文件产物）、`npm run test:desktop`（9/9，含 Rust sidecar 构建、单实例、签名、dmg 与 WebKit 冒烟）。`develop`（`92e39fe`）通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`tests/skill-registry.test.mjs`（5/5）、`npm run test:resource-registry`（4/4）与 `npm run test:cli`（2/2）。`npm run test:skill-discovery` 在本次改动前的基线 `develop`（`4831509`）与本次分支均在首条用例等待 Plugins → Skills 的 `explain-fixture` 标题处超时失败，与本次改动无关，未修改该用例；`develop` 上 `npm run test:desktop` 在用户要求无需打包后中止，未重新安装 `/Applications/Omatelier.app`。

未验证条件：真实 Omatelier.app 重启后从 Finder 路径启动并从 Plugins → Skills → Discover 安装 skills.sh 技能的人工 UAT 待用户确认；未用真实 `npx skills add` 访问 skills.sh 网络（自动化使用隔离 HOME 下的 fake npx）；`npm run test:skill-discovery` 的既有基线失败待单独处理；工作区 `apps/desktop/src-tauri` 的既有 `cargo fmt --check` 差异（`build.rs` 与 `reveal_path` 既有格式）未纳入本次改动。

## 2026-12-23 · #145 升级 Pi Durable 及 @earendil-works/* 依赖（1.8.0 → 1.11.0）

任务分支 `wyf0931/pi-durable-earendil-works-1.8.0-1.11.0` 提交 `cb6490c`（合入前同步最新 `develop` `b28c479` 并解决 `CHANGELOG.md` 冲突，合并提交 `787a0e8`）已以 `git merge --no-ff` 合入本地 `develop`（`0ce6d5a`）。

- 依赖升级：`package.json` 与 `package-lock.json` 将 `@earendil-works/chord`、`@earendil-works/pi-ai`、`@earendil-works/pi-codemode`、`@earendil-works/pi-durable`、`@earendil-works/pi-mcp`、`@earendil-works/pi-schema`（及传递依赖 `@earendil-works/pi-telemetry`）由 `1.8.0` 升级到 `1.11.0`；`@earendil-works/pi-images` 保持 `0.1.1`，`package.json` 项目版本号保持 `0.7.0`。
- 上游变更与适配：`packages/durable` 唯一 breaking change 为 `Conversation.abort()` / `ConversationHandle.abort()` 返回值从 `void` 改为 `ConversationAbortResult`（`{ withdrawn }`）。`packages/pi-adapter/index.ts` 将 `stop()` 改为 `async stop(...): Promise<void> { await conversation.abort(ctx) }`，保持适配器对外返回契约。`pi.live` 升级至 v4（`retry` 增加 `from`）、`pi.tool` 升级至 v5（pending namespaces / `subject`），均由 Pi Durable 自动原地迁移；`packages/durable/src/storage` 在 v1.8.0..v1.11.0 间无变更，SQLite 表结构不变。同期引入的新模型、CodeMode `api()` 发现 / pending namespaces / parked-script 持久化、增量 prompt/tool 补丁、MCP stdio 关闭清理与 Qwen Token Plan thinking-off 修复已记入 `CHANGELOG.md`。

验证：
- 静态与构建：任务分支与 `develop`（`npm ci` 后）均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`；全部 20 个 `@earendil-works/*` 子路径导出解析正常。
- SQLite 1.8.0 → 1.11.0 向后兼容（隔离临时目录，未触碰 `~/Library/Application Support/ohmyagent/`）：在 1.8.0 `develop` Host 创建会话并完成 `list_workspace_files` 工具调用与回复后，用 1.11.0 Host 原地打开同一 `sessions.sqlite`，验证会话列表、历史、Trace 与 SSE 快照完整，续发新一轮对话并重启 1.11.0 Host 确认持久化（`SQLITE_COMPAT_OK`）。
- 回归与端到端：任务分支通过 `test:agent-delegation`（2/2）、`test:guardrails-trace`（2/2）、`test:resource-registry`（4/4）、`test:git-worktree`（3/3）、`test:stage-routing`（2/2，含合入 `#149` 后复跑）、`test:session-stats`（5/5）、`test:context-usage`（3/3）、`test:pi-extensions`（3/3）、`test:turn-process`（2/2）、`test:mcp-edit-delete`（2/2）、`test:os-sandbox`（4/4）、`test:profile-memory`（4/4）、`test:custom-provider-models`（5/5）、`test:automation-edit`（6/6）、`test:session-files`（2/2）、`test:evaluations`（2/2）、`test:evaluations-lifecycle`（3/3）、`token-usage`（3/3）、`i18n`（7/7）、`shortcuts`（2/2）、`surface-cards`（3/3）、`plugins-card-layout`（2/2）、`ui-consistency`（2/2）、`slash-projection`（2/2）、`profile-workspace`（3/3）、`catalog-visibility`（2/2）、`sidebar-running-status`（2/2）、`tests/trace.test.mjs` 确定性用例（1/1）、`test:cli`（2/2，Bun 单文件产物 2184 modules）、`npm run build:desktop` 与 `tests/desktop.test.mjs`（8/8，含单实例、硬签名、sidecar `SharedArrayBuffer`、dmg 校验和/挂载、WebKit 冒烟）；已执行 `./ops.sh clean`。
- 真实模型（实际模型：SenseNova `sensenova-6.9-flash`，`PI_TEST_MODEL=sensenova-6.9-flash`）：`tests/profile-tools.test.mjs`（3/3，含文件工具边界、CodeMode SIGKILL 恢复不重放已完成子调用、MCP `search_tools` 延迟发现与隔离）、`tests/runtime-time-context.test.mjs`（3/3）、`tests/thinking-level.test.mjs`（3/3，1 条 DeepSeek-only 跳过）。
- `develop` 串行功能验收（14 项全部 passing）：`F31`（2/2）、`F32`（2/2）、`F37`（2/2）、`F41`（3/3）、`F43`（2/2）、`F45`（4/4）、`F46`（2/2）、`F48`（4/4）、`F50`（3/3）、`F52`（4/4）、`F56`（3/3）、`F57`（5/5）、`F59`（2/2）、`F60`（6/6）。

未验证条件：真实用户数据目录 `~/Library/Application Support/ohmyagent/` 迁移与 Omatelier.app / 浏览器人工视觉 UAT 待确认；未重新安装 `/Applications/Omatelier.app`（`tests/desktop.test.mjs` 运行期间因单实例检测退出了用户原本运行的 App，结束时已尝试恢复打开）；依赖 Qwen 凭据的用例未覆盖（`tests/durable.test.mjs` 及 `teams`/`artifacts`/`trace`/`queue-dock` 中 Qwen 用例因 `qwen-token-plan-cn` 未配置失败）；既有 `<runtime_context>` mock 断言问题保留未改动（`tests/retry-policy.test.mjs:128`、`tests/turn-limits.test.mjs` 45s 超时、`tests/auxiliary-models.test.mjs:35` `JSON.parse`）。

## 2026-12-23 · #149 Orchestration「Maximum re-plans / fix loops」表单字段样式统一

任务分支 `wyf0931/settings-models-orchestration-maximum-re-plans-f` 提交 `e552050` 已以 `git merge --no-ff` 合入本地 `develop`（`b28c479`）。

- `apps/web/src/StageRoutingFields.tsx` 抽出共享 `StageMaxReplansField`，统一使用 `.control-form-field` + `.control-form-label` 字段结构并保留 `<label>` 点击聚焦与 `aria-label`；`ModelsPage.tsx` 的 `StageRoutingForm` 为 `<form>` 补上 `control-form`，与 `ProfilesPage.tsx` 的 Agents → Model（Routing）编辑弹窗共同复用该字段。
- `styles.css` 将 `.stage-max-replans-field .control-muted` 提示文案设为 `12px` / `font-weight: 400`，与 stage 角色卡片说明一致；标签继承 `.control-form-field` 的 `12px` / `500` / `--muted`，数字输入框在 `.control-form` 下使用统一 `.input` 样式；`.stage-routing-form` 保留 `12px` 间距。
- `tests/stage-routing.test.mjs` 在 Settings → Models → Orchestration 与 Agents → Model 两处断言标签/提示计算样式与参考字段一致、输入框圆角/边框/字号/高度一致（各自上下文背景符合 `--canvas` / 同一表单 `.input`）、点击标签聚焦输入框、390px 窄屏无横向溢出；同步 `CHANGELOG.md`。

验证：任务分支与 `develop` 均通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run test:stage-routing`（2/2）；`develop` 通过 `npm run verify:feature -- F59`（2/2）。

未验证条件：真实 Omatelier.app / 浏览器中 Settings → Models → Orchestration 与 Agents → Model 的中英文、Light/Dark 与 Meta / Pinterest / Apple 主题人工视觉 UAT 待确认；本次未重新构建桌面 App / dmg，未运行依赖真实模型的测试。

## 2026-12-23 · 快捷键绑定与 Settings → Shortcuts 管理页（#143 / F64）

任务分支 `feat/shortcuts-settings` 提交 `797064f` 已以 `git merge --no-ff` 合入本地 `develop`（`b858738`）。

- 参考 DeepSeek Harness 0.3.0-rc.4 macOS 桌面默认键位，按现有功能拟定并实现快捷键绑定清单（见 `docs/shortcuts.md`）：
  - 可编辑：新会话 `⌘N`、搜索会话 `⌘K`、添加工作区 `⌘O`、重命名会话 `⌥⌘G`、展开／收起左侧栏 `⌘B`、展开／收起文件面板 `⌥⌘B`、打开设置 `⌘,`、快捷键速查 `⌘/`（打开 Settings → Shortcuts）。
  - 固定只读：消息发送 `Enter`、换行 `Shift+Enter`、互补 Queue／Steer `⌘Enter`（`⌃Enter` 也可）、`/` 命令菜单、500 ms 内双按 `Esc` 停止生成、增大字号 `⌘=`／`⇧⌘=`、减小字号 `⌘-`、菜单 `↑`/`↓`/`Enter`/`Esc`。
  - 未实现功能（分叉/归档会话、已读未读、工作区文件树、浏览器、终端、分栏、面板全屏、刷新、关闭窗口、在本地打开、`@` 引用菜单、审批）未列入。
- 新增 `apps/web/src/shortcuts.ts` 快捷键注册表、Mac/非 Mac 键位格式化与匹配（按 `event.code` 兼容 `Option` 组合键）、冲突与修饰键校验、localStorage `ohmyagent.shortcuts` 持久化与重置；`App`、`SidebarPanels`、`Conversation`、`SlashMenu` 接入实际行为，Composer 支持 `⌘/⌃Enter` 互补投递与双 `Esc` 停止生成。
- 新增 `apps/web/src/ShortcutsSettings.tsx` 与 Settings “Shortcuts” tab：按分类展示可编辑与固定绑定、录制新组合键、显示 Modified/Fixed 标记、单项/全部重置、冲突提示与窄屏布局；同步 en / zh-CN 文案与 `styles.css`。
- 桌面壳 **Open in Browser** 菜单快捷键改为 `CmdOrCtrl+Alt+O`（`⌥⌘O`），避免与添加工作区 `⌘O` 冲突；同步 `tests/desktop.test.mjs`。
- 登记 F64（issue #143）与 `npm run test:shortcuts`；新增 `tests/shortcuts.test.mjs` 覆盖键位定义/格式化、Settings Shortcuts 展示与跳过项、冲突校验、录制、持久化、重置、实际快捷键（搜索/添加工作区/设置/速查/重命名/文件面板/新会话/字号/左侧栏）、互补 Queue/Steer 与双 Esc 停止、390px 布局；同步 `CHANGELOG.md`、`docs/features.md`、`docs/shortcuts.md`。

验证：任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:shortcuts`（2/2）、`npm run test:i18n`（7/7）、`npm run test:ui-consistency`（2/2）、`npm run test:cli`（2/2）与 `npm run test:desktop`（8/8，含 Tauri 重新构建、dmg、桌面菜单与 WebKit 冒烟）；`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F64`（2/2）。

未验证条件：真实 Omatelier.app 窗口（需重新构建/安装 App 与 dmg）中的快捷键手感、Option 组合键实际键盘布局与人工视觉 UAT 待确认；Web 与 Windows/Linux 平台键位映射仅由单测与 Playwright Control 组合覆盖，未在真实 Windows/Linux 浏览器验证；快捷键设置仅持久化于浏览器 localStorage，未做跨设备同步；未重新构建/安装 `/Applications/Omatelier.app`；develop 工作区 `apps/desktop/src-tauri/src/main.rs` 既有 rustfmt 未提交改动保留未纳入提交。

## 2026-12-23 · Extensions Discover 迁移到可安装 npm Pi 包

任务分支 `wyf0931/extension-discover` 提交 `e7a2eef` 已以 `git merge --no-ff` 合入本地 `develop`（`ebc31f0`）。

- `registry/extensions.json` 删除占位样例 `workspace-notes`、`commit-guard`，改为 `pi-lens@4.7.0`、`@narumitw/pi-goal@0.58.4`、`@juicesharp/rpiv-todo@2.16.0` 三个 npm Pi 包条目；`installRef` 为 `npm:<package>@<version>`，payload 为 `{ "packageName": ..., "version": ... }`。
- `packages/protocol` 扩展 `ExtensionRegistryPayload` 支持内联模块与 npm 包两种形状，`InstalledRegistryRecord` 记录 `packageName`；`apps/server/resource-registry.ts` 通过 npm 安装到 `~/.pi/agent/npm` 并将 `npm:<packageName>` 写入 Pi `settings.json` `packages`，支持按 `packageName` 识别已安装 Pi 包、卸载时调用 `npm uninstall` 并移除 settings 登记、npm 包版本的本机改动检测与冲突/升级记录；自定义索引的内联扩展安装/卸载保持兼容。新增 `OMA_NPM_BIN` 覆盖与常见 npm 路径回退，并在预览中显示 npm 包与登记目的地。
- `scripts/validate-registry.mjs` 与 `registry/README.md` 校验/记录 npm 扩展 payload；`tests/resource-registry.test.mjs` 用隔离 `PI_CODING_AGENT_DIR` 与假 npm 覆盖三个官方包安装、settings 登记、Pi 包发现、重复安装 409、卸载与 npm 调用，并新增自定义内联扩展安装/卸载回归；`tests/surface-cards.test.mjs` 改用本地 workspace 扩展作为 Installed 卡片 fixture，继续覆盖 Discover 卡片视觉。同步 `CHANGELOG.md`、`docs/features.md`（F52）与 `registry/README.md`。

验证：任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:resource-registry`（4/4）、`npm run test:surface-cards`（3/3）与 `npm run test:cli`（2/2，Bun 单文件产物）；另在隔离临时 `PI_CODING_AGENT_DIR` 中用真实 npm 安装并卸载 `@narumitw/pi-goal@0.58.4`，验证 settings `packages` 写入与 Pi 包加载。`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run verify:feature -- F52`（4/4）与 `npm run test:surface-cards`（3/3）。

未验证条件：真实 Omatelier.app / 浏览器中 Discover 三个扩展卡片的预览、安装确认与人工 UAT 待确认；真实 npm 安装仅验证了 `@narumitw/pi-goal`（`pi-lens` 与 `@juicesharp/rpiv-todo` 走同一路径，测试由假 npm 覆盖）；未重新构建/安装桌面 App 与 dmg，未运行依赖真实模型的测试；工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交。

## 2026-12-22 · #115 UAT 反馈：编排配置改为智能体级，移除全局开关与继承（F59）

确认原实现问题：此前 Settings → Models → Orchestration 存在全局 `enabled` 开关，Profile 使用 `inherit` 模式（默认智能体也继承），因此打开全局开关后 Default 智能体、新建智能体及使用 Default 的定时任务都会隐式进入编排。按 UAT 要求改为智能体级：

- **Settings → Models → Orchestration**：只保存全局默认角色模型（Planner / Executor / 可选 Verifier）与推理深度、最大重规划/修复次数；移除全局 on/off 开关与状态；仅作为智能体预填与未指定角色时的回退默认。新增 `stageRouting` 默认值校验（需 Planner + Executor，模型来自显式添加/默认 Provider）。
- **Agents → 编辑/新建 → Model（原 Routing）**：支持设置智能体默认 Provider + Model（`defaultModel`，新会话未显式选模型且编排关闭时使用，回退全局默认）；提供默认关闭的「为此智能体启用编排」开关：off 时显示默认 Provider/Model 选择；on 时显示该智能体的 Planner / Executor / 可选 Verifier 与最大重规划次数（首次开启自动预填全局默认），保存后覆盖全局编排默认。新建与 Default 智能体默认 off，旧 `inherit`/`off` 迁移为 off、旧 `custom` 保留 on；默认 Provider 的角色模型不可用时 API 400。
- **New chat / Chat**：模型弹层 Orchestration 分组与 Provider 模型共用滚动区；新建对话默认采用所选智能体的编排开关，选择任一普通模型仅覆盖该对话并退出编排；已有会话仍可按对话启停，关闭后回退智能体/会话默认模型。全局默认编排不再影响未开启编排的智能体或定时任务。
- 同步 `docs/DESIGN.md`、`docs/DECISIONS.md`、`CHANGELOG.md`、`docs/features.md` 与中英文文案；`tests/stage-routing.test.mjs` 与 `tests/auxiliary-models.test.mjs` 更新。

任务分支 `feat/orchestration-per-agent` 提交 `9d4c5ee` 已以 `git merge --no-ff` 合入本地 `develop`（`570acaa`）。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:stage-routing`（2/2，覆盖 Default/新建智能体默认关闭、智能体默认模型、显式模型覆盖、智能体覆盖全局角色、verify 显式关闭、全局角色回退、replan/verify 预算、重启持久化，以及 Settings 无开关、Agent Model 标签页默认模型与编排开关、New chat 选择普通模型退出编排、共享滚动区）、`npm run test:i18n`（7/7）、`node --test tests/agent-delegation.test.mjs tests/runtime-time-context.test.mjs`（4 通过 / 1 真实模型跳过）与 `npm run test:cli`（2/2，Bun 单文件产物）；`develop` 通过 `npm run verify:feature -- F59`（2/2）。未验证条件：真实 Omatelier.app 窗口中的 Model 标签页、默认 Provider/Model 选择与已有用户旧数据迁移后的交互待人工 UAT；未重新构建桌面 App/dmg；未使用真实 Provider 做端到端分阶段成本对比。

## 2026-12-22 · GitHub Release 增加 macOS Apple Silicon dmg

任务分支 `wyf0931/release-dmg-arm64` 提交 `369cc76` 已以 `git merge --no-ff` 合入本地 `develop`（`8fd531a`）。

- `.github/workflows/release.yml`：在 `macos-15`（Apple Silicon arm64）runner 上显式构建并验证 `ohmyagent-<version>-darwin-arm64.dmg`：断言 `uname -s` 为 Darwin 且 `uname -m` 为 arm64，检查 dmg 与 `.dmg.sha256` 存在、校验 SHA-256、执行 `hdiutil verify` 与 `desktop bundle layout` 测试；Publish job 同时上传 `tar.gz`、`.tar.gz.sha256`、`dmg`、`.dmg.sha256` 与 `SHA256SUMS.txt`，并将 tag 解析后的 commit SHA 通过 build outputs 传给 `gh release create --target`（避免 0.3.0/0.4.0 曾出现的 tag 作为 target_commitish 失败）。稳定版发布后继续派发 Homebrew tap。
- `.github/workflows/ci.yml`：新增 `desktop-dmg` job（`runs-on: macos-15`），每次 push/PR 构建 `Omatelier.app` 与 dmg 并执行相同的 arm64 / checksum / `hdiutil verify` / `desktop bundle layout` 验证。
- `scripts/build-desktop.mjs`：生成 dmg `.sha256` 的同时把 dmg 校验和写入 `SHA256SUMS.txt`（保留已有 tar.gz 校验和并去重）。
- 测试与文档：`tests/desktop.test.mjs` 校验 `SHA256SUMS.txt` 包含 dmg 行；`tests/homebrew.test.mjs` 校验 release/CI 的 arm64 dmg 构建与验证步骤；README、docs/RELEASE.md、docs/BOOTSTRAP.md、AGENTS.md 与 CHANGELOG.md 同步说明 GitHub Release 的 Apple Silicon dmg 产物与 CI 守护。

验证：任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:homebrew`（3/3）、`npm run test:release-system`（5/5）、`npm run build:desktop`（本机 arm64 构建 app 与 dmg）、`OHMYAGENT_TEST_PREBUILT=1 npm run test:desktop`（8/8）、`OHMYAGENT_TEST_PREBUILT=1 npm run test:cli`（2/2）与 `npm run test:distribution`（1/1）；`develop` 通过 `npm run verify:feature -- F58`（3/3）与 `npm run verify:feature -- F54`（8/8，含本轮新增的 dmg 校验和断言）。本机生成 dmg 的 SHA-256 校验与 `hdiutil verify` 均通过，`SHA256SUMS.txt` 同时包含 tar.gz 与 dmg 行。

未验证条件：GitHub Actions 远端 `macos-15` arm64 runner 上的 release workflow 与新增 `desktop-dmg` CI job 尚未实际推送运行；既有 `v0.5.0` Release 仍只有 tar.gz 资产，需下一次按新 workflow 发版后验证线上 dmg 资产、cask 自动更新与 `brew install --cask`。未改动/重装 `/Applications/Omatelier.app`（验证 F54 时为避免单实例冲突临时退出并已重新打开用户应用）；工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交。

## 2026-12-22 · #141 / #142 Plugins 卡片布局统一

任务分支 `wyf0931/plugins-mcp-servers-installed-plugins-1-2` 提交 `bf9e05f` 已同步 `develop`（`42b9eba`）并以 `git merge --no-ff` 合入本地 `develop`（`f984900`），同一分支修复两项 Plugins 布局问题。

#141：`apps/web/src/McpPage.tsx` 的 Installed 列表改为在 `.control-grid` 内渲染 MCP 卡片，与 Skills / Extensions / Commands 共享 620px 断点与 10px gap 的两列网格；`apps/web/src/styles.css` 为 `.mcp-card` 增加 `min-width: 0`，并让 `.mcp-tool-list` 的标签在长工具名下可换行、不撑破列宽；hint、错误、空态与添加/编辑/删除/Reload 仍位于网格外或保持原行为。

#142：`apps/web/src/ExtensionsPage.tsx` 将 Extensions 卡片的 tools / hooks / commands 统计移入原生 `<details>` 的 `<summary>`，统计在左、Details + chevron 在右，通过 `.extension-details-summary` / `.extension-counts` / `.extension-details-toggle` 仅作用于 Extensions 卡片；`extension.error` 时错误仍单独显示且 Details 触发入口保留，展开后详情在卡片内占满宽度，键盘 Tab/Enter/Space 与 chevron 旋转保持原生行为，Agents / Teams 等复用 `.profile-details` 的卡片不受影响；顺带为 Show hidden 开关补 `aria-checked`。

验证：新增 `tests/plugins-card-layout.test.mjs`（`npm run test:plugins-layout`）覆盖 MCP Installed 2 列计算样式与 10px gap、长名称/展开工具列表不溢出、编辑入口可用、390px 单列无横向溢出；Extensions 统计与 Details 同行/两端对齐、0 commands、键盘 Enter/Space、展开详情占满宽度、错误态不重叠、390px 窄屏、三种 palette 与 Light/Dark 对齐以及 Agents 详情保持 inline。任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:plugins-layout`（2/2）、`npm run test:mcp-edit-delete`（2/2）、`npm run test:catalog-visibility`（2/2）、`npm run test:pi-extensions`（3/3）与 `npm run test:surface-cards`（3/3）；`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F62` / `F63`（各 2/2）。

未验证条件：真实 Omatelier.app 窗口中的最终视觉与人工 UAT 待确认；本次未重新构建/安装桌面 App 与 dmg；工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交。

## 2026-12-22 · 表单 Select 与 Dialog 焦点/关闭图标统一

按 UI/UX 反馈统一原生下拉框与弹窗样式：`SelectMenu.tsx` 新增共享 `Select` 组件（基于同一 `SelectMenu` 弹层，接受原生 `<option>` / `<optgroup>` 写法并支持 disabled、分组、`aria-required`、`name` 隐藏 input 保留 FormData 提交、`data-value` 状态与 `size` 变体），`SelectMenu` 支持无图标触发、禁用项跳过与弹层内 Escape 阻止关闭外层 dialog。所有原生 `<select>` 已迁移：Teams（协作模式 / Leader profile / Member profile）、Evaluations（Evaluation settings 默认 Judge 模型、HF/文件导入、Case 与 Run 对话框）、Sandbox / Models / Memory / Profiles / Settings / Plugins / Appearance / Save to eval / Stage routing（含 develop 新增的 `SingleModelField`）。CSS 新增 `.select-control` 统一表单字段浅底、圆角、高度、hover 与聚焦边框，表单内 40px / `sm` 32px / `xs` 28px 对齐输入框；`SingleModelField` 的标签同步改为 `control-form-field`。

Dialog 统一通过 `Overlay`：指针打开时焦点落在 dialog 表面（键盘打开保持关闭按钮主题色焦点环，兼容 #140 回归），关闭按钮明确无边框/背景，指针模态统一复位 daisyUI `.btn:focus-visible` 的 `--btn-bg` / `--btn-border` / `--btn-shadow` / `isolation` 与 ghost 背景/边框/阴影，覆盖 WebKit/WKWebView 的 `:focus-visible` 残留。`tests/ui-consistency.test.mjs` 新增静态 guard（`apps/web/src` 不得出现原生 `<select>`，控制弹窗只由 `Overlay`/`ChatFiles` 渲染）与 Chrome 断言（Teams / Eval settings / HF import 焦点、关闭按钮无边框无轮廓、自定义 Select 高度与选项交互）。已有 Playwright 测试的 `selectOption` 调用改为共享 `chooseOption` helper（支持 `data-value` 与选项可见名），覆盖 Teams / Evaluations / Sandbox / Models / Settings / Automations / Memory 等测试。

任务分支 `wyf0931/fixbug-ui` 提交 `1ec9f88` 已以 `git merge --no-ff` 合入本地 `develop`（`81508bb`，解决与 develop 新 Orchestration 默认模型/Profile Model tab 的冲突，保留新交互并迁移其原生 select；`ops.sh clean` 后重新 `npm run build`）。任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`tests/ui-consistency.test.mjs`（2/2）、`tests/automation-edit.test.mjs`（6/6）、`tests/i18n.test.mjs`（7/7）、`tests/themes.test.mjs`（1/1）、`tests/custom-provider-models.test.mjs`（5/5）、`tests/os-sandbox.test.mjs`（4/4）、`tests/mcp-edit-delete.test.mjs`（2/2）、`tests/profile-memory.test.mjs` Chrome（1/1）、`tests/teams.test.mjs` 第二用例（1/1）、`tests/stage-routing.test.mjs` 第二用例（1/1）、`tests/browser.test.mjs` pointer focus（1/1）与 Chrome command management（1/1），并完成 WebKit 指针打开 Teams 弹窗检查（activeElement=dialog、关闭按钮 outline/border 无残留）。`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`tests/ui-consistency.test.mjs`（2/2）与 `tests/stage-routing.test.mjs` 第二用例（1/1）。

未验证条件：真实浏览器 / Omatelier.app（需重建 App/dmg）中五类页面全量视觉与人工 UAT 待确认；本次未运行需要真实模型或完整桌面打包链的用例；既有基线失败保留（`tests/skill-discovery.test.mjs` 缺 workspace skill heading、`tests/default-workspace.test.mjs` Qwen provider 未配置、`tests/busy-input.test.mjs` model_error、`tests/turn-limits.test.mjs` 45s timeout、`tests/auxiliary-models.test.mjs` JSON parse、`tests/browser.test.mjs` 部分旧文案/导航用例），未作为本次门禁。develop 工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交改动仍保留未纳入提交。

## 2026-12-22 · Discover 工具栏与 Tab 同行统一

按 UI/UX 反馈统一 Agents 与 Plugins（Extensions / Skills / MCP / Commands）的 Discover 布局：`RegistryDiscover` 拆出 `useRegistryDiscover` 状态 hook、`RegistryDiscoverToolbar` 工具栏与内容区组件，五类页面在 Discover 视图把搜索框、Registries 与 Reload 按钮组放入与 Installed / Discover 标签页同一行的 `.control-heading` 右侧（与 Installed 视图操作区对齐）；移除 Discover 面板中多余的 `Install target: …` 描述行、对应 `.registry-discover-bar` / `.registry-discover-dest` 样式及 `skills.installTarget` 中英文 i18n 键，`catalog.installDestination` 协议字段保留。任务分支 `wyf0931/fixbug-ui` 提交 `466d0f1` 已以 `git merge --no-ff` 合入本地 `develop`（`3e58491`）。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`tests/i18n.test.mjs`（7/7）与 Chrome `Chrome Registry Discover supports source management plus install, upgrade, and uninstall`（1/1）。

未验证条件：真实浏览器 / Omatelier.app 中五类 Discover 视图的视觉对齐与人工 UAT 待确认；本次未重新构建/安装桌面 App 与 dmg，未运行依赖真实模型的测试；develop 工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交改动仍保留未纳入提交。

## 2026-12-22 · #115 UAT 反馈：编排分组与 Provider 模型共用弹层滚动区（F59）

按 UAT 截图反馈，模型弹层内 `Orchestration` 分组原先位于独立滚动区外，模型较多时弹层超出版面顶部导致编排开关与角色信息被裁切、无法查看和切回。现将 `Orchestration` 分组移入与 Provider 模型列表共用的 `.model-groups` 滚动容器（`max-height: min(300px, 39dvh)`），标题行开关与 `Planner / Executor / Verifier` 角色行随同一滚动条滚动，可随时回到顶部查看或再次切换；保留开启编排时普通模型不显示选中态、选择普通模型退出编排及切换期间弹层不关闭的交互。`tests/stage-routing.test.mjs` 增加共享滚动容器与 `overflow-y: auto` 断言，`docs/DESIGN.md` 同步。任务分支 `fix/orchestration-picker-shared-scroll` 提交 `a69bd45` 已以 `git merge --no-ff` 合入本地 `develop`（`047be3e`）；`develop` 通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F59`（2/2）。未验证条件：真实 Omatelier.app 窗口中大量模型下的滚动手感与视觉待人工 UAT；未重新构建桌面 App/dmg。

## 2026-12-22 · #138 默认 Discover 目录清理（F52 续）

任务分支 `wyf0931/registry-agent-commands-agents-research-skills-m` 提交 `ce845a8` 已同步 `develop`（`7565703`）并以 `git merge --no-ff` 合入本地 `develop`（`d160cf3`）。MCP 官方索引删除旧占位 `filesystem`、`memory-graph`、`fetch`，仅保留 `chrome-devtools`、`deepseek-tools`、`aihot`；Skills 官方索引删除 `elite-coder`、`spec-pipeline`、`spa-web-scraping`，保留 15 个自研/Research Skill；`registry/agents.json` 同步从 `coder` / `Data Collector` 的 `recommendedSkills` 与 instructions 中移除上述已下线 Skill；`wyf0931/skills` 提交 `012044b` / `aed2074` 已推送，删除这三个 Skill 及 `engineering/` 目录、同步移除 `data-collector` 中残留引用，README/AGENTS/校验与安装脚本改为 `data/`、`research/` 两类，15 skills / 0 errors、安装测试 4/4 通过。`apps/server/skill-registry.ts` 的 `fetchSkillsSh()` 改为仅在输入非空搜索词时请求 `skills.sh`，空查询直接返回空列表，因此默认 Skills Discover 不再展示 `skills.sh` 的 20 个 `agent` 模糊搜索结果（包括 `microsoft-foundry`、`azure-aigateway`、`vercel-composition-patterns`、`ui-taste`、`supabase-postgres-best-practices`、`web-design-guidelines`、`find-skills`、`vercel-react-best-practices`、`writing-for-agents`、`lark-vc-agent`、`google-agents-cli-*`、`agent-browser` 等）；用户输入搜索词后外部 Skill 搜索仍可用。`registry/README.md` 与 `CHANGELOG.md` 同步。

验证：`tests/resource-registry.test.mjs` 更新为旧 MCP/Skill 不存在断言、3 个 MCP 与 15 个官方 Skill 安装/卸载、Agent 推荐依赖计数与退役 Skill 移除断言，并新增 `Skills Discover: empty query shows only official skills and queries skills.sh only after search` 用例（本地 fixture 验证空查询 0 次请求、只有 official，搜索后请求一次且携带 `q`/`limit=20`）；`tests/skill-registry.test.mjs` 同样覆盖空查询不请求 skills.sh、搜索返回 skills-sh 条目。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run validate:registry`（skills 15 / commands 2 / mcp 3 / extensions 2 / agents 4）、`npm run test:resource-registry`（3/3）、`node --test tests/skill-registry.test.mjs`（1/1）、`npm run test:cli`（2/2）与 `npm run test:i18n`（7/7，任务分支）；`develop` 通过 `npm run verify:feature -- F52`（3/3）。

未验证条件：真实 Omatelier.app / 浏览器 Plugins Skills Discover 页面默认无外部卡片与输入搜索词后展示 skills.sh 的人工 UAT 待确认；外部 Skill 仍可在显式搜索时从 skills.sh 获取，未在本地索引中建永久黑名单；本次未重新构建/安装桌面 App 与 dmg，develop 工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交。

## 2026-12-22 · #140 Chat files 与 Plugins 注册表弹窗焦点环统一

任务分支 `wyf0931/chat-detail-chat-files-focus-ring`（修复提交 `44bcbac`，测试稳定提交 `d59df79`，期间同步 `develop` `7291dd6`）已以 `git merge --no-ff` 合入本地 `develop`（`1bc49dd`）。新增 `apps/web/src/input-modality.ts` 在捕获阶段记录 pointer/keyboard 输入模态与指针激活控件，并在 `main.tsx` 安装；`styles.css` 在指针模态下抑制 `:focus-visible` 轮廓，重置 `.chat-files` / `.control-dialog` 与 `[role="tabpanel"]` 的默认焦点轮廓（键盘 Tab 仍保留 2px 主题色焦点环），`control-ui.tsx` 的 `Overlay` 关闭时优先把焦点还给真实触发按钮（WebKit 点击不聚焦按钮，原逻辑会聚焦祖先 tabpanel，导致关闭 Registries 弹窗后出现蓝色默认焦点线），`ChatFiles` 打开/关闭与预览返回保持原有焦点语义。

验证：新增 `tests/browser.test.mjs` 用例覆盖 Plugins Skills → Discover → Registries 弹窗（指针打开/关闭 close icon 无 outline，关闭后焦点回到 Registries 而非 tabpanel；键盘 Enter/Escape 保留主题色焦点环）、Chat files（指针打开 `aria-expanded` 为 `--hover`、无边框/焦点环；指针关闭恢复默认；键盘 Enter/Escape 焦点环与 Escape 返回开关；Meta / Pinterest / Apple 三套 palette 与 390px 窄屏断言）；`tests/desktop.test.mjs` WebKit smoke 增加 Chat files 指针/键盘与 Plugins Registries 弹窗的 WebKit 断言。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；`develop` 通过新 Chrome 用例（1/1）、`tests/session-files.test.mjs`（2/2）、`tests/themes.test.mjs`（1/1）与 `npm run build:cli` 后 `OHMYAGENT_TEST_PREBUILT=1` WebKit smoke（1/1）。

未验证条件：真实 Omatelier.app 窗口与人工视觉确认（Light/Dark × 三套 palette、390px）待人工 UAT；本次未重新构建 Tauri App 与 dmg，未运行需要真实模型或完整 `test:desktop` 打包链的用例；完整 `tests/browser.test.mjs` / `tests/profiles.test.mjs` / `tests/skill-discovery.test.mjs` 存在与本次无关的基线失败（Workspace SelectMenu 断言、`delegate_agent` 工具列表、Skills 列表缺少 workspace skill 等），未作为本次门禁。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-22 · #139 Agents / Extensions / Teams / Discover 卡片统一 Surface over Border（F61）

任务分支 `wyf0931/agents-installed-discover-plugins-tab-surface-ov` 提交 `6ab3d71` 已以 `git merge --no-ff` 合入本地 `develop`（`7a9edcb`）。`apps/web/src/styles.css` 拆出显式语义类 `.control-card.surface-card`（`border: 0`、`background: var(--surface)`、圆角 `--radius-box`，仅在 `@media (hover: hover)` 下 hover 切换 `--surface-hover`）；`.control-card` 继续作为弹窗、表单字段集、tooltip、team-artifact 与评测卡片等有边界容器。Agents Installed（`ProfilesPage`）、Extensions Installed（`ExtensionsPage`）、Teams（`TeamsPage`）与 Registry Discover 五类资源卡片（`RegistryDiscover`）统一改用 `control-card surface-card`；既有 Skills / MCP servers / Commands 列表卡片（`LibraryPages`、`McpPage`、`CommandsPage`）也迁移为共享 `.surface-card` 并移除各自隐式边框/背景覆盖。`docs/DESIGN.md`、`CHANGELOG.md`、`docs/features.md`（F61）、`scripts/verify-feature.mjs` 与 `package.json`（`test:surface-cards`）同步。

验证：新增 `tests/surface-cards.test.mjs`（3/3）在隔离 `PI_CODING_AGENT_DIR` 与临时 HOME 下用 Chrome 计算样式断言 Agents Installed / Discover、Extensions Installed / Discover、Teams、Skills / MCP / Commands Installed 及 Registry Discover 卡片均为 `border-width: 0px`、背景等于 `--surface` 且不等于 `--input`、圆角 `12px`、hover 变 `--surface-hover` 并复位；覆盖 Meta / Pinterest / Apple × Light / Dark 对比度与 hover、390px 无横向溢出与触屏 `(hover: hover)` false；同时回归 Agents 展开详情、编辑弹窗、记忆弹层、删除确认取消、Discover 来源开关与自定义命令源添加/移除、安装/升级/卸载以及 Agents Discover 安装/卸载。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；任务分支通过 `npm run test:resource-registry`（2/2）与 Chrome Plugins / Teams 专项回归（3/3、1/1）；`develop` 通过 `npm run verify:feature -- F61`（3/3）及同一组 Chrome Plugins / Teams 专项回归（3/3、1/1）。

未验证条件：真实 Omatelier.app 窗口与人工浏览器视觉确认（截图核对）待人工 UAT；本次未重新构建/安装桌面 App 与 dmg；未运行依赖真实模型的测试。develop 工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交。

## 2026-12-22 · #115 UAT 反馈：模型弹层编排入口改为 Orchestration 独立分组（F59）

按 UAT 建议调整 New chat / Chat Composer 模型弹层：`Stage routing` 更名为 **Orchestration / 编排**，作为独立分组放在模型列表上方，标题行承载本对话开关，下方以 `Planner: …`、`Executor: …`、可选 `Verifier: …` 角色前缀展示解析后的模型；开启编排后普通 Provider 模型行不再显示选中态（`aria-pressed=false`），触发器显示阶段徽章与 `Orchestration` 名称，选择任一普通模型仍自动退出编排。同步修复切换开关保存期间开关被禁用触发弹层失焦关闭的问题，使弹层在切换后保持打开并立即反映状态；中英文文案、`docs/DESIGN.md`、`CHANGELOG.md` 与 `tests/stage-routing.test.mjs` 同步。任务分支 `wyf0931/orchestration-picker-group` 提交 `6ea134e` 已以 `git merge --no-ff` 合入本地 `develop`（`4552e20`）；`develop` 通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F59`（2/2）。未验证条件：真实 Omatelier.app 窗口中的视觉与交互待人工 UAT；未重新构建桌面 App/dmg。

## 2026-12-22 · #138 Registry 公共索引整理（F52）

任务分支 `wyf0931/registry-agent-commands-agents-research-skills-m` 提交 `68c0e08` 已以 `git merge --no-ff` 合入本地 `develop`（`95a2a54`）。`registry/` 清理旧占位内容并同步真实使用资源：`agents.json` 移除 `Code Reviewer`、`Debug Investigator`、`Technical Writer`，新增脱敏后的 `Standardization Researcher`、`Data Collector`、`AI Newser`、`coder` 四个 Agent（保留行为与方法论，移除本机硬件/本地环境说明，`recommendedSkills` 覆盖自研与外部技能名，`recommendedMcpServers` 对应 3 个 MCP，`recommendedExtensions` 留空）；`skills.json` 移除旧 3 个占位 Skill，新增从 `wyf0931/skills` 同步的 18 个自研/Research Skill 完整 `SKILL.md`（`research-discovery`、`research-proposition`、`paper-paradigm`、`research-evidence`、`research-execution`、`style-distillation`、`cn-empirical-journal-style`、`sasq-journal-style`、`data-collector`、`youtube-collector`、`domain-ip-investigation`、`arxiv-hub`、`hackernews-hub`、`reddit-hub`、`wikipedia-hub`、`spa-web-scraping`、`elite-coder`、`spec-pipeline`），外部成熟 Skill 不复制、继续由 `skills.sh` 发现；`mcp-servers.json` 保留现有 3 条并新增 `chrome-devtools`（`npx -y chrome-devtools-mcp@latest`）、`deepseek-tools`（`npx -y github:wyf0931/pi-deepseek-tools`，仅声明 `DEEPSEEK_API_KEY` 占位）与 `aihot`（公开 `https://aihot.news/api/mcp`，无个人 actor UUID）；`commands.json` 移除旧 3 条并新增 `kiss`、`outlines`，`blog-editor` 未入库。`scripts/validate-registry.mjs` 新增个人路径、凭据模式与 `aihot_actor` 参数拒绝校验，`registry/README.md` 说明官方内容来源与脱敏要求。

外部公共仓库同步：`wyf0931/skills` 提交 `4c44b62` / `dec74d0` / `e430ae6`（已推送 `main`）清理旧 writing/adapt skills，按 `engineering/`、`data/`、`research/` 迁入上述 18 个自包含 Skill，补齐 `cn-empirical-journal-style` / `sasq-journal-style` 的 `references/fit.md` 并更新 `style.py` 生成模板，重写 README/README.zh-CN/AGENTS/NOTICE/validation、`scripts/check.py`（支持折叠/块标量 frontmatter）、`scripts/install.py` 与安装测试；`python3 scripts/check.py`（18 skills，0 errors）、`python3 -m unittest discover -s tests`（4/4）通过，`npx skills add https://github.com/wyf0931/skills --list` 实测发现全部 18 个 Skill。`wyf0931/pi-deepseek-tools` 提交 `6e7534f` 已推送并设为 public，移除 `private`、补充 `npx` 公共运行说明；实测 `npx -y github:wyf0931/pi-deepseek-tools` 可完成 MCP initialize 与 tools/list，`npx -y chrome-devtools-mcp@latest --version` 返回 `1.17.0`，`https://aihot.news/api/mcp` 无 actor 参数可完成 initialize。

测试与校验：`tests/resource-registry.test.mjs` 更新为旧条目不存在断言、18 个自研 Skill 与外部 Skill 不重复断言、新 MCP payload 脱敏/安装/默认不挂载 Profile、4 个 Agent 脱敏/推荐依赖/缺失依赖警告/安装可建会话与卸载，并使用隔离 `PI_CODING_AGENT_DIR` 避免读取本机真实 Pi 配置；`tests/skill-registry.test.mjs` 更新官方 Skill 断言；`npm run validate:registry` 通过（skills 18 / commands 2 / mcp 6 / extensions 2 / agents 4），registry 与 skills 仓库扫描无个人路径、密钥、Cookie、`aihot_actor` UUID 或个人 Chrome user-data-dir。任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:resource-registry`（2/2）、`node --test tests/skill-registry.test.mjs`（1/1）、`npm run test:i18n`（7/7）与 `npm run test:cli`（2/2）；`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`npm run validate:registry`、`npm run verify:feature -- F52`（2/2）、`npm run test:i18n`（7/7）与 `npm run test:cli`（2/2）；另在隔离 `PI_CODING_AGENT_DIR` 与临时数据目录逐个安装 4 个 Agent 并全部成功创建会话（Standardization Researcher 14 / Data Collector 17 / AI Newser 6 / coder 15 条缺失推荐依赖警告）。

未验证条件：真实 Omatelier.app / 浏览器 Plugins Discover 页面逐项点击安装 Agent、Skill、MCP 与 Command 的人工 UAT 待确认（本次以 API 测试、i18n/Chrome 标题回归与 CLI 单文件产物验证覆盖，未触达用户真实 `preferences.json`）；`chrome-devtools` 仅验证 npm 入口可执行，未启动真实浏览器会话；`deepseek-tools` 与 `aihot` 仅验证 MCP 握手/工具列表，未使用真实 API Key 调用在线 DeepSeek/AIHOT 工具；本次未重新构建/安装桌面 App 与 dmg，develop 工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交。

## 2026-12-22 · #136 定时任务编辑与指定 Agent（F60）

任务分支 `feat-automation-edit-agent` 提交 `59490db` 已同步最新 `develop`（`2fa2eb8`，期间因 F59 已被阶段模型编排占用，将本功能重编号为 F60）并以 `git merge --no-ff` 合入本地 `develop`（`5701694`）。协议扩展 `AutomationInput.profileId`、`AutomationRun.profileId` 与失败原因 `profile-unavailable`；`apps/server/automations.ts` 新增 `update`：保留任务 `id`、`enabled`、`lastSession`/`lastError` 与运行记录，仅启用任务在间隔变更时按当前时间重算 `nextAt`，未变更间隔或暂停任务保留原 `nextAt`，运行中的 Run 使用派发时配置快照且编辑不创建会话；启动时将缺少 `profileId` 的旧任务迁移为 Default；失败的调度将可读原因写入 `lastError`，下次成功运行清除。控制面 `POST /api/automations/:id` 新增 `update` command，创建/更新均校验 workspace 存在与 Profile 存在（缺失返回可读 400 `Profile not found.`），不存在任务返回 404。Host 调度改为按任务 `profileId` 解析并传给 `pi.create(workspace, profile, ...)`，Profile 被删除时返回 `profile-unavailable`，不再固定取 `profiles.list()[0]`。

前端 `AutomationsPage` 新增 Pencil 编辑入口与 Agent 列；新建/编辑共用 `AutomationDialog`，编辑标题使用 `automations.editTask`、预填当前值并以 Save 保存，Agent 字段复用共享 `SelectMenu` 并列出可用 Profiles，切换后列表即时更新并持久化；本地重新读取 Profile 列表（`cache: 'no-store'`），加载失败或无可用 Profile 时弹窗显示明确错误并禁用提交与 Agent 选择器；表单保留重复提交 busy 防护、Escape 焦点恢复到编辑按钮与 390px 布局。中英文新增 `automations.editTaskAria`、`automations.profilesLoadFailed`、`automations.noProfiles`、`run.reason.profile-unavailable`，`RunStatus` 同步失败原因文案。`CHANGELOG.md`、`docs/features.md`（F60）、`scripts/verify-feature.mjs` 与 `package.json`（`test:automation-edit`）同步。

验证：新增 `tests/automation-edit.test.mjs`（6/6）覆盖 API 编辑字段/保留 ID/启用状态/运行记录、`nextAt` 间隔重算与暂停/未改间隔保留、404/非法 workspace/profile/interval/prompt/name 校验不修改原任务、重启持久化、旧任务缺少 `profileId` 迁移与 Default 运行、指定 Profile 的 instructions/tools/会话关联、删除 Profile 后失败原因与 `lastError`、编辑进行中任务不打断且下一次使用新配置、Chrome 新建/编辑/Agent 选择/列展示/busy 防护/390px/键盘焦点/刷新持久化/Profile 加载失败禁用提交，以及 Playwright WebKit 创建与编辑回归；`tests/i18n.test.mjs` 补新文案断言，`tests/browser.test.mjs` 更新 Agent 列与编辑按钮断言。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；`develop` 通过 `npm run verify:feature -- F60`（6/6）、`npm run test:cli`（2/2）与 `npm run test:i18n`（7/7）。

未验证条件：真实 Omatelier.app 窗口视觉效果与真实 Provider 调度交互待人工 UAT；本次未重新构建/安装桌面 App 与 dmg；未运行依赖真实 Qwen 凭据的 `test:automation-runs` / `test:control` / `test:trace` 全部用例；既有 `tests/browser.test.mjs` 的 `Chrome opens control plugins...` 用例在本机于 Workspace `selectOption` 步骤失败（该断言不在本次修改范围，基线既有问题），本次自动化 UI 回归由新增 Chrome/WebKit 用例覆盖。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-22 · #115 分阶段模型编排：plan / execute / verify（F59）

调研结论与架构决策写入 `docs/DECISIONS.md`：Antigravity Orchestrator 是 harness 侧在同一会话内配对 planner 与 executor（执行搜索/编辑/构建/测试）并按任务阶段交接控制权的模型选择器选项，可在 Settings → Models → Orchestrator Settings 或模型选择器覆盖；Claude Code `opusplan` 同样在 plan mode 用 Opus、退出计划后切到 Sonnet，并支持子代理模型继承与 fallback chain；FrugalGPT / RouteLLM 等路由研究说明按阶段分配模型的价值与误判成本，因此本项目采用显式工具协议与有界回环而非额外阶段分类器。Pi Durable 的会话级 `AgentDoc`（model/thinkingLevel/modelTools/extensions 在工具轮边界生效）、`ToolControl.handoff` 上下文 reset 以及 `GenerationTask.afterRun` hook 足以原生实现该能力，无需新模型或改引擎。

实现：新增 `packages/pi-adapter/orchestrator.ts` 内置扩展 `stage-orchestration`（`app.stage-routing` 文档、`app.stage` 条目、`submit_plan` / `request_replan` / `submit_for_verification` / `request_fix` / `approve_result` 工具与阶段系统段落）：规划阶段只暴露只读工具 + `submit_plan`，执行阶段恢复完整 Profile 工具与 `request_replan`（配置验证时含 `submit_for_verification`），验证阶段只暴露只读工具 + `bash` + `approve_result` / `request_fix`；阶段切换通过 `<orchestrator_handoff>` reset 传递原请求、计划步骤/验收标准与升级或复核证据并附 `<runtime_context>`，内部 handoff 在投影中剥离，仅显示阶段卡片。`maxReplans`（0–10）共同约束重规划与验证修复循环；预算耗尽返回明确工具错误；未配置、缺角色、凭据不可用或禁用时回退单一模型且不挂载阶段工具、不增加调用；选择普通模型自动退出分阶段，Team/委派子会话不继承。全局配置写入 `preferences.json.stageRouting`，Profile 支持 `stageRouting` 继承/关闭/自定义（verify 可为 null 显式关闭），会话持久化阶段状态并在 `afterRun` 自动复位为 plan 以便下一轮或排队 follow-up 从规划开始。

UI：`Settings → Models → Orchestration` 配置规划/执行/可选验证模型、推理深度与最大重规划次数（仅列显式添加或默认 Provider 的模型）；`Agents → 编辑 → Routing` 支持继承/关闭/自定义角色与可选 verify 继承/关闭；Chat 模型弹层顶部显示阶段编排开关与 `规划模型 → 执行模型` 摘要，触发器显示当前阶段模型徽章；聊天显示可展开计划的阶段卡片；Trace 新增 `stage` 步骤（含 `stageAction`），模型/工具步骤带所属阶段并汇总 `stageUsage` Token。中英文 i18n、`docs/DESIGN.md`、`CHANGELOG.md`、`docs/features.md`（F58 被 Homebrew 占用后重编号为 F59）、`scripts/verify-feature.mjs` 与 `package.json`（`test:stage-routing`）同步。

验证：任务分支提交 `4765e7b`，合入前同步 `develop`（冲突解决并重编号 F59，`d380c85`），以 `git merge --no-ff` 合入本地 `develop`（`5b7306c`）。`tests/stage-routing.test.mjs`（2/2）使用受控 Provider 覆盖 planner/executor/verifier 请求顺序、各阶段工具白名单、handoff 内容与隐藏、replan 预算与耗尽错误、verify→fix→verify→approve、disabled 单模型零额外调用、Profile inherit/off/custom 与非法模型拒绝、会话 toggle 与选择普通模型退出、Trace 阶段步骤/阶段用量、Host 重启持久化，以及 Chrome 中 Settings 表单保存、Agent Routing 标签页保存、Chat 模型弹层开关/阶段徽章/阶段卡片与切回单模型。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F59`（2/2）；任务分支另通过 `npm run test:thinking-level`（2 通过 / 2 真实 Provider 跳过）、`npm run test:i18n`（6/6）、`npm run test:session-stats`（5/5）、`npm run test:context-usage`（3/3）、`node --test tests/guardrails-and-trace-export.test.mjs tests/agent-delegation.test.mjs tests/runtime-time-context.test.mjs`（6/7，1 条真实模型跳过）与 `npm run test:cli`（2/2，Bun 单文件产物）。

未验证条件：未使用真实 Provider 做端到端分阶段任务与分阶段/单模型成本对比（自动化使用受控 HTTP Provider 与固定 token 值），真实模型遵循 submit_plan/submit_for_verification 工具指令的稳定性待 UAT；未重新构建/安装桌面 App 与 dmg，真实 Omatelier.app 窗口视觉与交互待人工 UAT。并行运行浏览器测试时 `tests/profiles.test.mjs` 的 Chrome 启动出现本机 `code_sign_clone` 框架路径缺失的瞬时环境错误，未作为本次回归门禁；`tests/auxiliary-models.test.mjs` 既有辅助模型用例仍因旧 fixture 解析含运行时上下文的请求体在基线失败，另行记录。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-22 · #137 Plugins MCP / Commands 默认标题统一 Available / 可用 前缀

任务分支 `wyf0931/plugins-mcp-commands-available` 提交 `101831f` 已以 `git merge --no-ff` 合入本地 `develop`（`89f4817`）。`apps/web/src/i18n/en.ts` 与 `zh-CN.ts` 新增 `mcp.availableHeading`（`Available MCP servers` / `可用 MCP 服务器`）与 `commands.availableHeading`（`Available commands` / `可用命令`），`apps/web/src/McpPage.tsx` 与 `CommandsPage.tsx` 的 Installed 默认标题改用新 key；Discover 标题继续使用 `registry.discoverMcp` / `registry.discoverCommands`，外层 Plugins 子标签（`Extensions` / `Skills` / `MCP servers` / `Commands` 与 `扩展` / `技能` / `MCP 服务器` / `命令`）保持不变。四个资源页统一为默认 `可用…` / `Available …`、发现 `发现…` / `Discover …`。`docs/i18n.md` 记录标题前缀约定，`CHANGELOG.md` 同步 Fixed 条目。

`tests/i18n.test.mjs` 新增中英文标题与顶层子标签文案断言，并将 Chrome 语言切换回归扩展到 Plugins 四个资源页的中文与英文 Installed / Discover 标题及子标签断言；`tests/browser.test.mjs` 既有插件控制页断言同步更新为 `Available MCP servers` / `Available commands`。任务分支与 `develop` 均通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:i18n`（7/7）与 `node --test --test-name-pattern="Chrome Plugins" tests/catalog-visibility.test.mjs tests/mcp-edit-delete.test.mjs tests/pi-extensions.test.mjs`（3/3）。

未验证条件：真实 Omatelier.app 窗口中的中英文 Plugins 四页标题视觉待人工 UAT；`tests/browser.test.mjs` 中 `Chrome opens control plugins...` 用例在基线 `tests/browser.test.mjs:1383` 因现有 Workspace 控件已为 SelectMenu 按钮仍调用 `selectOption` 提前失败，未执行到本次更新的标题断言，四页双视图标题已由 `tests/i18n.test.mjs` 的 Chrome 回归直接覆盖。本次未重新构建/安装桌面 App 与 dmg；工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-22 · #120 README 收敛为 App 优先安装说明

提交 `77cda34` 已以 `git merge --no-ff` 合入本地 `develop`（`313228f`）：README 将 macOS App（Homebrew cask 与 dmg）置于快速开始首位，注明 Homebrew 仅发布 App cask、`v0.5.0` 尚无 dmg 资产，CLI 作为可选终端通道保留；产品原则与更新/卸载表同步为 App / CLI 分列，补充 `brew upgrade --cask`、`brew uninstall --cask` 与 `--zap` 清理共用数据说明。验证：`npm run test:homebrew`（3/3）与 `git diff --check` 通过；仅文档改动，未重跑浏览器/桌面验收。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交。

## 2026-12-22 · #120 Homebrew 仅发布 App cask（F58）

任务分支 `wyf0931/homebrew-tap-formula-cask-omatelier-app-cli-e` 提交 `0707795` 已以 `git merge --no-ff` 合入本地 `develop`（`60fb095`，期间先合入 `develop` `5437aa3` 解决 F57 占用冲突并将本功能重编号为 F58）。按“只发布 App、不发布 CLI”的口径，Homebrew tap `wyf0931/homebrew-omatelier` 仅提供 `Casks/omatelier.rb`（无 CLI formula），cask 引用同一 Tag Release 的 `ohmyagent-<version>-darwin-arm64.dmg` 与 `.dmg.sha256`，`depends_on arch: :arm64` / `:macos`，`brew uninstall --cask` 保留 `~/Library/Application Support/ohmyagent`，`--zap` 才清理 App 数据、缓存与日志，caveats 说明 ad-hoc 未公证、Gatekeeper 处理与 `--no-quarantine` 风险。

新增 `scripts/update-homebrew-cask.mjs`（可独立复制到 tap 仓库的 `scripts/update-homebrew-cask.mjs`）与 `tests/homebrew.test.mjs`（`npm run test:homebrew`）：渲染并校验 cask，从 GitHub Release 读取 dmg/`.sha256` 并校验 SHA-256 一致性，拒绝预发布与校验不一致，最新稳定版暂无 dmg 时安全跳过，支持 `--tag` / 离线 `--version --sha256`。`.github/workflows/release.yml` 在稳定版发布后通过 `HOMEBREW_TAP_TOKEN` 派发 `release-published` 到 tap；本地 `scripts/release.mjs --local-publish` 同步构建并上传 dmg/`.dmg.sha256` 后尝试派发。tap 仓库 `.github/workflows/update-cask.yml` 由 `repository_dispatch`、`workflow_dispatch` 与每小时定时触发自动提交 cask（初始 cask 提交 `6638638`，同步脚本修正 `1ea89d4`）。README、BOOTSTRAP、RELEASE、DECISIONS、AGENTS、apps/desktop/README 与 CHANGELOG 同步。

验证：任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:release-system`（5/5）、`npm run test:homebrew`（3/3）与 `npm run test:distribution`（1/1，Bun 单文件产物安装/升级/卸载全链路）；`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F58`（3/3，验证器已提交 F58 passing 证据）。tap 仓库生成 cask 通过 `ruby -c`、`brew style` 与 `brew audit --cask`；手动触发 tap workflow run `50850334483` 成功（当前最新稳定版 `v0.5.0` 尚未包含 dmg，按设计安全跳过）。

未验证条件：`v0.5.0` Release 早于 macOS App 产物、尚无公开 dmg 资产，因此真实 `brew install --cask omatelier` / `brew upgrade` / `brew uninstall --zap` 与 cask 内 URL 可用性待下一次包含 dmg 的稳定版 Release；tap 初始 cask 用本地验证 dmg 生成仅用于语法/audit 校验。`wyf0931/pi-harness` 尚未配置 `HOMEBREW_TAP_TOKEN`，release workflow 的立即派发路径未实际执行，但 tap 每小时定时兜底与手动 workflow 已运行成功。未重新构建/安装桌面 App 与 dmg。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-22 · #126 会话统计入口与弹层（F57）

任务分支 `wyf0931/token-ttft-tps` 提交 `2c482ef` 已以 `git merge --no-ff` 合入本地 `develop`（`d8a3c4d`）。协议新增 `SessionStats` 与 `Snapshot.stats`，口径为当前会话累计：轮次按用户消息、步数按模型响应（含辅助模型条目）与工具调用（含嵌套与 result-only，匹配 Trace 的 model/tool 步骤）、模型用时与工具调用用时分别汇总已持久化的 `durationMs`；TTFT 由 Host 包装 `Models.streamSimple` 监听真实流式首个内容事件测量并写入助手消息的 `firstTokenMs`，平均值仅覆盖有测量的响应；TPS 为有输出与模型时长记录的响应输出 token 总数除以对应模型响应总时长 / 1000。无测量值省略为 N/A 而非 0，空会话隐藏入口。Host 在会话 watch 中按最新 entry ID 缓存全量条目聚合结果，随新条目追加与重启保持一致。

前端新增 `apps/web/src/ChatSessionStats.tsx` 并注册到 `composer.stats`：入口带 Gauge 图标显示 `N 轮 M 步 · X tok/s`，点击打开 Session stats / 会话统计原生 popover，标题右侧显示轮次/步数，正文明确「当前会话累计」并展示模型用时、工具调用用时、首 token 平均（TTFT）与输出速度（TPS），中英文时间按秒/分秒/小时显示；hover 仅切换背景、焦点环与 390px 窄屏布局沿用共享统计触发器样式，空会话与缺少统计时不渲染入口。

验证：新增 `tests/session-stats.test.mjs`（5/5）覆盖纯聚合、未测量字段省略、真实流式首 token 测量、Host 多轮 + bash 工具 + Trace 用时/步数/TPS 一致性 + Host 重启恢复 + 空会话无统计，以及 Chrome 入口/弹层/中英文/键盘/Escape/点击外部/390px/hover 文字色/会话切换/刷新恢复/N/A；`tests/desktop.test.mjs` WebKit smoke 新增会话统计点击打开/关闭与文案断言，并补齐全屏页 `.topbar-title` 等待以消除既有竞态。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run verify:feature -- F57`（5/5）、`npm run test:i18n`（6/6）、`npm run test:context-usage`（3/3）、`npm run test:reply-actions`（token-usage 3/3 + Chrome reply actions 3/3）；`develop` 通过 `npm run test:cli`（2/2）与 `OHMYAGENT_TEST_PREBUILT=1 ... WebKit smoke`（1/1）。未验证条件：真实 Provider 流式首 token/TPS 数值与真实 Omatelier.app 窗口视觉/交互待人工 UAT；本次未重新构建桌面 App/dmg，未触碰工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动。

## 2026-12-21 · #132 macOS Launchpad/Spotlight 出现多个 Omatelier 应用（F54 / F55）

任务分支 `wyf0931/macos-launchpad-spotlight-omatelier` 提交 `ddc00c8` 已以 `git merge --no-ff` 合入本地 `develop`（`b04d53d`）。`scripts/build-desktop.mjs` 在构建前向 `dist/` 与 `apps/desktop/src-tauri/target/` 写入 `.metadata_never_index` 排除 Spotlight 索引，并在复制、重命名 sidecar 与签名 `dist/release/Omatelier.app` 后删除 Tauri 中间 `target/release/bundle/macos/Omatelier.app`，单个 worktree 只保留一份交付 `.app`。`scripts/ops.sh` 的 `clean` / `build` 除本工作树外清理所有已注册 git worktree 的历史 `dist/release` 与 Tauri release bundle，删除前用 `lsregister -u` 反注册副本并拒绝清理运行中的副本；`clean --installed` 同样先反注册已安装应用，保留 `/Applications/Omatelier.app`、源码、依赖与用户数据。`tests/ops.test.mjs` 新增跨 worktree 清理与重复执行幂等用例，`tests/desktop.test.mjs` 新增 Spotlight 标记与中间 Tauri bundle 已移除断言；README、`apps/desktop/README.md`、`docs/git-workflow.md`、`AGENTS.md`、`CHANGELOG.md` 与 `docs/features.md`（F55 行为与 F54/F55 证据）同步。

验证：任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；`develop` 通过 `npm run verify:feature -- F55`（7/7）与 `npm run verify:feature -- F54`（8/8）。在 `develop` 按 `./ops.sh clean && ./ops.sh build && ./ops.sh install` 重走流程：清理了任务 worktree 与旧 `projects/pi-harness` 历史构建副本，从 `develop` 构建并原子替换 `/Applications/Omatelier.app`，`codesign --verify --deep --strict` 通过；`mdfind "kMDItemCFBundleIdentifier == 'ai.ohmyagent.omatelier'"` 最终只返回 `/Applications/Omatelier.app`，重新执行 `npm run build:desktop`（`test:desktop`）后 `dist/release/Omatelier.app` 仍未被 Spotlight 返回，Tauri 中间 bundle 不存在。验证前退出了占用单实例/端口的旧构建进程（`/Users/scott/orca/projects/pi-harness/dist/release/Omatelier.app`）；未触碰用户数据目录与未提交源码（工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动保留未纳入提交）。本次另用 `lsregister -u` 反注册了除 `/Applications/Omatelier.app` 外的全部历史 Omatelier 记录（含已删除 worktree 与 dmg 测试挂载路径），复核 LaunchServices 仅剩已安装应用路径。未验证条件：真实 Launchpad 图标刷新与人工点击启动需人工 UAT；后续更早删除的 worktree 或 dmg 测试挂载遗留记录仍可用 `lsregister -u <path>` 手工清理，`ops.sh clean` 仅对本次实际清理的副本自动反注册。

## 2026-12-21 · #127 上下文用量入口与弹层（F56）

任务分支 `wyf0931/issue-127` 提交 `81a5145` 已以 `git merge --no-ff` 合入本地 `develop`（`b57d365`）。协议新增 `ContextUsage` 与 `Snapshot.contextUsage`：Host 在会话 watch 中读取 Pi Durable 活跃 `ContextView.messages`，用 Pi AI 的 `getCurrentSystemPrompt` / `getCurrentTools` 与文本、消息估算函数分别计算系统提示词、工具定义、对话消息，`totalTokens` 严格等于三项之和，并从当前会话模型读取正数 `contextWindow`（`ProviderSummary.models` 也暴露可选 `contextWindow` 供前端配置变更刷新）。模型切换、消息追加、Provider 上下文配置修改与 Host 重启均通过 SSE 投影/模型目录刷新；缺少上下文窗口时保留 `model` 与分解并省略 `contextWindow`。

前端新增 `apps/web/src/ChatContextUsage.tsx` 并注册到 `composer.stats`（Token 用量与上下文用量共享单个 `.chat-stats` 行）：入口以环形进度图标显示百分比（缺少窗口显示 `N/A`），原生 popover 展示 `Context used X%` / `上下文已用 X%`、紧凑格式 `~已用 / 窗口`、进度条与三项估算分解（带 `~` 与彩色标记）；超过 100% 显示实际百分比并钳制环形/进度条，无估算数据时隐藏入口，支持 Escape/点击外部关闭、键盘操作、中英文文案和 390px 不溢出。

验证：`tests/context-usage.test.mjs` 覆盖估算拆分与总和一致、工具/系统提示词补丁回放、Host 多轮消息增长、模型切换、Provider 上下文配置更新、Host 重启一致、Chrome 弹层交互与 390px 布局、缺少窗口 N/A、无投影隐藏与 120% 溢出处理。任务分支与 `develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run verify:feature -- F56`（3/3）与 `npm run test:reply-actions`（token-usage 3/3、Chrome reply actions 通过）、`npm run test:i18n`（6/6）；任务分支 `npm run test:cli`（2/2）通过，`develop` 重新构建 `dist/release/oma` 后通过 CLI 回归与 WebKit smoke（含底部上下文入口点击打开/关闭）。未验证条件：未重新构建/安装桌面 App 与 dmg，真实 Omatelier.app 窗口中的视觉与交互待人工 UAT；自动化使用受控 Provider 与估算值，未使用真实 Provider 验证线上上下文用量显示。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-21 · #131 Markdown 表格对齐 DeepSeek Harness 线框型编辑式方案（F02 / F07 / F26）

任务分支 `wyf0931/deepseek-harness-markdown-chat-detail-artifact` 提交 `d5200a7` 已以 `git merge --no-ff` 合入本地 `develop`（`74f1f7e`）。新增共享 `MarkdownContent` 与 `MarkdownTables`，Chat 回复（`AssistantMarkdown`）、Library / Chat files 预览（`ArtifactContents`）与 `team-artifact` 统一渲染：默认线框型无外框、无竖线、无表头底色与斑马纹，仅保留 `0.5px` 表头线（`--table-rule-head` 比表体 `--table-rule` 深一档，深色下自动减淡）与行线，三种 palette 与 Light/Dark 均由 `--table-*` 令牌派生；表体 `400 13px/22px`、表头 `500 13px/22px` 且随内容字号按 `min(size-1px, max(13px, size-2px))` 推导，单元格 `10px 16px`、首列左 0 / 末列右 0、`tabular-nums`、表头 `scope="col"`、空单元格 `—`、表内 code `0.875em` 且 `nowrap`。2 / 3 列与引用块内表格走 fill，≥4 列走 wide（`max-content` + 横向滚动容器 + `tabindex="0"` / `role="region"` / 表头派生 `aria-label` + 44px 右侧渐隐 + 5px 滚动条），行悬停仅背景与 6px 行端圆角、`focus-visible` 2px 品牌环、鼠标聚焦无环、打印解除裁切且行不跨页；≤640px 容器切换 8/12px 内边距并允许换行。`docs/DESIGN.md`、`CHANGELOG.md` 与 `package.json`（`test:markdown-table`）同步。

新增 `tests/markdown-table.test.mjs`（2/2）：覆盖 2/3/4/8 列 fill/wide 分流与引用块回落、字体/内边距/边框层级/首末列/对齐/空单元格/代码缩放/渐变与滚动、三种 palette × Light/Dark 对比、内容字号推导、hover 不引发布局跳动、键盘焦点环与方向键滚动、打印规则、选区纯文本、320/1449/1600 视口无页面横向溢出、Chat / Library / Chat files / team-artifact 四处宿主一致，以及真实 SSE 流式表格（分隔行到达后渲染、后续行追加保持同一表格 DOM）。`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run test:markdown-table`（2/2）；任务分支另通过 `npm run test:artifact-markdown`（2/2）、`npm run test:typography`（1/1）与 `npm run test:mermaid`（1/1）。未验证条件：真实 macOS App/Windows 浏览器人工视觉与 Light/Dark 截图核对待 UAT；面板型/卡片型形态与长表 60vh 吸顶按方案保留令牌暂未启用（避免双滚动条）；Chrome 计算样式会把声明的 `0.5px` 边框值取整为 `1px`，实际样式表仍声明 `.5px`。按用户要求未构建桌面应用；工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-21 · ops.sh 开发运维脚本（#134 / F55）

任务分支 `feat-ops-script` 提交 `a7ff014` 已以 `git merge --no-ff` 合入本地 `develop`（`1a6fe59`）。新增根目录 `./ops.sh` 入口与 `scripts/ops.sh`（POSIX sh），提供：

- `./ops.sh clean`：清理 `dist/`、`apps/desktop/src-tauri/{target,binaries,gen,permissions/autogenerated}` 与 `node_modules/.vite`，保留源码、`node_modules`、用户数据与已安装应用；`--installed` 才显式移除 `/Applications/Omatelier.app`，且应用运行中时拒绝执行。
- `./ops.sh build`：默认先执行 clean，打印当前分支与短 SHA（dirty 标记），再执行现有 `npm run build:desktop`；支持 `--no-clean` 与 `OPS_SKIP_CLEAN=1`。
- `./ops.sh install`：macOS 上将 `dist/release/Omatelier.app` 先 `ditto` 到 staging、移除 quarantine、`codesign --verify --deep --strict` 校验后原子替换 `/Applications/Omatelier.app`，校验失败时保留旧应用；缺失构建产物或应用运行中时返回可读错误；`--open` 安装后打开应用；`OPS_APPLICATIONS_DIR` 可覆盖应用目录供测试使用。

README、`apps/desktop/README.md`、`CHANGELOG.md`、`docs/features.md`（F55）与 `scripts/verify-feature.mjs` 同步。

验证：`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:ops`（6/6，隔离 fixture 覆盖 clean 保留/删除、`--installed` 运行中拒绝、build 默认清理/分支报告/`--no-clean`、install 签名校验失败保留旧应用、缺失构建与运行中拒绝、原子替换）与 `npm run verify:feature -- F55`（6/6）。在 `develop` 实际执行 `./ops.sh build`（先全量清理再从当前分支构建，产出 `dist/release/Omatelier.app` 与 dmg）及 `./ops.sh install` 替换 `/Applications/Omatelier.app`，并用 `codesign --verify --deep --strict` 复核通过。未验证条件：`./ops.sh clean --installed` 对真实系统应用目录的卸载与 `install --open` 的真实启动仅由隔离 fixture 覆盖、未在 `/Applications` 上触发；重装后 App 的人工 UAT 待确认。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-21 · Chat Trace 运行选择改为共享 SelectMenu（#133）

任务分支 `fix-trace-run-select` 提交 `cf75bed` 已以 `git merge --no-ff` 合入本地 `develop`（`280edee`）。`apps/web/src/TracePanel.tsx` 的运行选择由浏览器原生 `<select>` 改为应用共享 `SelectMenu`（`History` 图标、按钮触发、`role="listbox"` 弹层、Escape 关闭与主题令牌）；保留「当前选中的运行位于其他页」「本页暂无运行记录」作为触发按钮的 fallback label，不再渲染为可点击占位选项；`apps/web/src/styles.css` 将 `.trace-run-picker select` 替换为共享 SelectMenu 的宽度与弹层样式，`docs/DESIGN.md` 记录工具栏选择器统一复用共享 `SelectMenu` 的约定，`CHANGELOG.md` 同步 Fixed 条目。

`tests/trace.test.mjs` 的本地 fixture 用例改为通过 combobox 打开 listbox、读取带 `#` 的选项编号（此前 `parseInt` 对 `#` 前缀恒为 NaN，基线即失败）、断言 `aria-haspopup="listbox"` 且页面无原生 `select[aria-label="Select run"]`、Escape 关闭、选中最新运行 `aria-selected="true"`、分页后选项为 `[1, 2]` 并通过点击选项切换运行，以及重载后 fallback label 为 `Selected run from another page`。

`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与本地 fixture 用例（1/1）；重新构建 `dist/release/Omatelier.app` 与 dmg 并重装到 `/Applications/Omatelier.app`（`codesign --verify --deep --strict` 通过）。未验证条件：`npm run test:trace` 中依赖真实模型的 2 条用例未运行（本机未配置 `cc-switch-qianwenai-token-plan` 且未设置 `QWEN_TOKEN_PLAN_TEAM_CN_API_KEY`，测试默认模型解析为不可用的 `qwen-token-plan-cn`），因此未重跑 `verify:feature -- F10`；重装后 App 中 Trace 运行选择器的真实视觉与交互待人工 UAT。工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。

## 2026-12-21 · #130 macOS App Library 与 Chat files 改为 Open Folder（F07 / F32 / F54）

任务提交 `ea4a54f`（同步 `develop` 的 `c350ef3`）已以 `git merge --no-ff` 合入本地 `develop`（`2174d02`）。macOS 桌面 App 中 Library 列表/预览与 Chat files 列表/预览对工作区文件显示 **Open Folder / 打开所在文件夹**（`FolderOpen` 图标），不再触发浏览器下载；点击后由 Host 新增的 `GET /api/artifacts/:id/location` / `GET /api/sessions/:id/files/:file/location` 按产物/文件 ID 解析工作区或 worktree 内真实路径（复用 realpath、O_NOFOLLOW 同源边界，拒绝缺失文件、符号链接越界、上传和非磁盘条目），返回规范化 `{ root, path }`；前端调用桌面壳新增的 `reveal_path` 命令，Rust 侧再次 `canonicalize` 并校验绝对路径、工作区根目录、`starts_with` 与常规文件后固定执行 `/usr/bin/open -R`，不经过 shell/终端。为允许本地 WebUI 远程 IPC 调用自定义命令，`build.rs` 增加 Tauri `AppManifest` 声明四个应用命令，`capabilities/default.json` 显式放行本地启动页命令，`capabilities/remote-drag.json` 仅新增 `allow-reveal-path`（不新增宽泛文件系统或 shell 权限）；生成的 `permissions/autogenerated/` 已加入 `.gitignore`。上传（仅数据库）、具名文本、团队交接、生成图片与浏览器 WebUI 保留 Download 作为另存入口；文件缺失/越界返回可读 404 并在 UI `role="alert"` 展示。中英文文案（`common.openFolder`、`chat.filesOpenFolderCurrent`、`library.openFolderAria`、`library.previewUnavailable`）同步，DESIGN/DECISIONS/CHANGELOG/桌面 README/features 更新。

任务分支与 `develop` 均通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；`develop` 通过 `npm run verify:feature -- F54`（7/7，含 `reveal_path` 命令与 ACL/路径校验静态断言、WebKit 冒烟中上传保留 Download、Chat files 列表/预览与 Library 列表/预览触发 mock `reveal_path` 参数为规范 `{ root, path }`）与 `npm run verify:feature -- F32`（2/2，含 `locateArtifactFile` 工作区边界/穿越/符号链接/非文件单测与 Chrome 会话文件回归）；任务分支另通过 `npm run test:i18n`（6/6）与 `npm run test:cli`（2/2，Bun 单文件产物）。

未验证条件：真实 Omatelier.app 窗口中点击 Open Folder 是否在 Finder 中选中文件的最终人工体感待 UAT（自动化在 WebKit 中 mock `__TAURI_INTERNALS__.invoke`，Rust 侧经实际 Tauri 构建与 ACL 校验但未启动 Finder）；完整 `npm run test:artifacts` 因本机未配置 Qwen `qwen-token-plan-cn` 在基线 `model_error` 失败，F07 的新增 location 断言未在该用例中执行（同一路径校验由 F32 单测与 API 回归覆盖）。

## 2026-12-21 · #129 Chat detail 回复时间格式：当天仅显示 24 小时制时间（F20）

任务提交 `c1c0da0` 已以 `git merge --no-ff` 合入本地 `develop`（`0fc1749`）。实现期间 #128 已将 Token 用量从 `ReplyActions` 移至 `ChatTokenUsage`，任务分支先合入 `develop`（`d03ec52`）并保留时间改造，与 #128 无行为冲突。

- `apps/web/src/i18n/index.ts` 新增 `isSameLocalDay()` 与 `formatReplyTimestampForLocale(locale, value, now)`：按本地时区年月日判断当天，当天仅输出补零 `HH:mm`（24 小时制，如 `09:05`、`22:39`）；非当天输出 `Intl.DateTimeFormat(locale, { dateStyle: 'medium' })` 的本地化日期 + `HH:mm`（如 `Dec 20, 2026 22:39`、`2026年12月20日 22:39`），不产生 `at` / AM / PM；`useI18n()` 增加 `formatReplyTimestamp`。
- `apps/web/src/ReplyActions.tsx` 改用 `formatReplyTimestamp`，保留 `<time dateTime>` ISO 值与 `data-locale`；通过本地午夜定时器及 `visibilitychange` / `focus` 重新同步当前时刻，页面长时间打开跨过本地午夜后由仅时间切换为日期 + 时间。
- 回归：`tests/i18n.test.mjs` 覆盖中英文当天、昨天、跨月、跨年、`09:05` 补零与本地午夜边界（另在 `TZ=Asia/Shanghai` 下复跑通过）；`tests/browser.test.mjs` 新增 Chrome 回归，覆盖中英文当天/昨天/跨年、`datetime`/`data-locale`、无 AM/PM/at，以及 Playwright 时钟推进跨过本地午夜后的动态更新。`docs/i18n.md`、`docs/features.md`（F20）与 `CHANGELOG.md` 同步。

任务分支与 `develop` 均通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`；`develop` 通过 `npm run verify:feature -- F20`（`test:reply-actions` 的 token-usage 3/3 与 Chrome reply actions 3/3 全部通过，验证器记录最后 TAP 块 3/3）与 `npm run test:i18n`（6/6）。另用 Playwright WebKit 对同一回复时间快照验证中英文当天/昨天显示为 `22:39`、`Dec 20, 2026 09:05`、`2026年12月20日 09:05`。

未验证条件：真实 Omatelier.app WKWebView 窗口与用户实际会话的人工视觉 UAT 待确认（自动化使用 Chrome 与 Playwright WebKit/时钟，未触碰用户真实会话）；本次仅改 Web 前端与测试文档，未重新构建桌面 App。

## 2026-12-21 · #128 Token 用量入口补充 Database 图标（F20）

任务提交 `d5ee1f9` 已以 `git merge --no-ff` 合入本地 `develop`（`1ab1a15`）。按 UAT 反馈在 Chat Composer 下方 Token 用量入口前加入 lucide `Database` 桶形图标（13px、`aria-hidden`、与文字 5px 间距），图标继承 `--muted` 文字色，hover 仍只切换背景；同时对 `ChatTokenUsage` 弹层改用 `<section>` 语义并清理模板字符串拼接。`tests/browser.test.mjs` 受控 Provider 回归新增图标存在与 `aria-hidden` 断言。`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F20`（`test:reply-actions` 5 项全部通过）；真实 App 中的图标视觉仍待人工 UAT。

## 2026-12-21 · #128 Chat Token 用量统计：缓存命中率、缓存读取与未缓存输入（F20）

任务提交 `a7331e9` 已以 `git merge --no-ff` 合入本地 `develop`（`ba34b1c`）。核实 Pi 引擎已具备所需数据：Pi AI `Usage` 包含 `input/output/cacheRead/cacheWrite/totalTokens`，Pi Durable 在每个会话持久化 `pi.usage` 文档（按模型与工具累计），不需要改引擎或新增平行统计通路。

协议与投影：`packages/protocol/index.ts` 的 `ReplyUsage` 增加 `cacheRead`/`cacheWrite`，明确 `input` 为未缓存输入、`totalTokens = input + cacheRead + cacheWrite + output`，新增共享 `usageCacheHitRate()` 按 `cacheRead / (input + cacheRead + cacheWrite)` 计算命中率（无输入时返回 `undefined` 显示 N/A）；`Snapshot` 新增会话累计 `usage`。`packages/pi-adapter/trace.ts` 的 `modelUsage()` 读取缓存字段并对旧记录缺失字段回落为 `0`；`packages/pi-adapter/project.ts` 按轮累计缓存字段，并从 Pi Durable `pi.usage` 汇总会话累计（无文档时回落到条目投影），Provider/模型取最新助手消息。

界面：新增 `apps/web/src/ChatTokenUsage.tsx` 与 `composer.stats` 插槽，在 Chat Composer 下方居中显示会话累计紧凑 Token 与缓存命中率（如 `12.7M tok · 缓存命中 99%`），点击打开 `Token 用量` 原生 popover，展示总 Token、缓存命中率、未缓存输入、缓存读取、缓存写入（非 0 时）与输出，Provider/模型下移到次级信息区；`ReplyActions` 移除重复的 Token 按钮与 popover。中英文文案同步，hover 仅切换 `--hover` 背景且保持文字色，沿用原生 popover 的 Escape/点击外部关闭。

验证：新增 `tests/token-usage.test.mjs`（3/3，覆盖命中率公式、旧会话缺失缓存字段投影为 0、受控 Provider 含 cacheRead/cacheWrite 的两轮累计与 Host 重启恢复、无缓存 Provider 回落为 0）；更新 `tests/browser.test.mjs` 回复操作回归（2/2，受控 Provider 缓存命中率/未缓存输入/缓存读取/输出、中英文文案、自定义 Provider 名称、390px 弹层与页面无溢出、Turn limit 回放使用会话累计）；`npm run test:i18n`（5/5）；任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:cli`（2/2）与 `OHMYAGENT_TEST_PREBUILT=1 node --test --test-name-pattern="WebKit smoke" tests/desktop.test.mjs`（1/1，验证 WebKit 点击底部 Token 入口打开/关闭弹层）。`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F20`（命令通过；`test:reply-actions` 内 5 项全部通过，验证器记录最后一个 TAP 块 2/2）。

未验证条件：真实 Provider（Qwen/SenseNova 等）的线上缓存计费字段与 `cacheWrite` 数值待用户在 `develop` 实际会话人工 UAT；底部统计栏当前只迁移了 #128 Token 用量入口，#125 的会话统计 #126 与上下文用量 #127 仍未实现；WebKit 点击在 Playwright WebKit 验证，未在实际 Omatelier.app 窗口逐项人工确认。

## 2026-12-21 · 桌面交通灯与标题行垂直对齐（F54）

任务提交 `ec3df63` 已以 `git merge --no-ff` 合入本地 `develop`（`1512c20`）。按 UAT 反馈恢复展开态折叠按钮在侧栏右上角（`right: 4px`），不再左移；折叠态图标仍按窗口模式避让交通灯（`left: 88px`）、原生全屏时回到 `left: 13px`，但纵向统一与标题行居中在 `25px`。`apps/desktop/src-tauri/src/main.rs` 将 `traffic_light_position` 调整为 `LogicalPosition::new(16.0, 27.0)`，实测 macOS 交通灯中心从旧值 `15.75px` 移到 `24.75px`，与展开/折叠按钮中心 `25px` 对齐；`apps/web/src/styles.css` 将 `.topbar` 与 `.control-header` 内边距调为 `7px`、最小高度统一 `50px`，使带 Chat/Trace 标签的标题行也稳定居中在 `25px`，修复之前 56px 高导致标题偏低 3px 的问题。

`tests/desktop.test.mjs` 新增展开态按钮右侧位置与 4px 间距、折叠态按钮与标题中心 `25px` 对齐（窗口与全屏）、`traffic_light_position` 坐标断言。按用户要求清理历史旧构建：删除旧 `/Applications/Omatelier.app`、`dist/`、`apps/desktop/src-tauri/target/` 与 `binaries/` 后全新构建，并将 `dist/release/Omatelier.app` 重新安装到 `/Applications/Omatelier.app`（ad-hoc + Hardened Runtime 签名校验通过）。`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:cli`（2/2）与清理后全新构建的 `npm run verify:feature -- F54`（6/6）；实际启动临时窗口截图核对交通灯与折叠态按钮中心均为 `24.75px`。未验证条件：展开态真实会话标题行与窗口/全屏切换需用户在重装后的 App 中人工 UAT；工作区 `apps/desktop/src-tauri/src/main.rs` 既有未提交格式改动仍保留未纳入提交。注意：清理重装后 ad-hoc 签名 cdhash 变化会触发 macOS 重新确认 `kTCCServiceSystemPolicyAllFiles`（工作区位于 `~/Documents`、`~/Downloads`），首次启动需在系统弹窗点击允许，否则 Host sidecar 会阻塞在文件访问直至 30 秒启动超时。

## 2026-12-21 · 桌面侧栏折叠/展开按钮左侧对齐（F54）

任务提交 `73aae2e` 已以 `git merge --no-ff` 合入本地 `develop`（`20d992b`）。桌面壳注入脚本 `apps/desktop/ui/desktop-shell.js` 将侧栏展开时的折叠按钮从右上角移到交通灯同行左侧，并让侧栏折叠后的展开 / 新建按钮在原生全屏（macOS 隐藏交通灯）时回到浏览器布局的左侧 13px / 8px 偏移与顶栏 90px 左侧留白，不再保留 88px 交通灯 gap；窗口模式下继续避开交通灯（折叠按钮 x=88px、折叠后 shell-actions 88px / 顶栏 172px）。全屏状态通过新增的只读 `core:window:allow-is-fullscreen` 远程权限调用 `plugin:window|is_fullscreen` 查询，并在 `resize` / `visibilitychange` 时同步 `omatelier-desktop-fullscreen` 类。

`tests/desktop.test.mjs` 新增窗口模式展开态折叠按钮位置断言、全屏模拟（stub `__TAURI_INTERNALS__` 并触发 resize）下的展开/折叠对齐断言，以及远程 capability 权限与脚本调用检查。`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:cli`（2/2）与 `npm run verify:feature -- F54`（6/6），并重新构建 `dist/release/Omatelier.app` 与 dmg。未验证条件：真实 macOS 全屏/窗口切换下的真机视觉与交通灯悬停叠加需人工 UAT；工作区 `apps/desktop/src-tauri/src/main.rs` 的既有未提交格式改动未纳入本次提交。

## 2026-12-21 · #122 Sidebar 交互项悬停文字颜色统一（F02）

任务提交 `432ddaf` 已以 `git merge --no-ff` 合入本地 `develop`（`e956d6e`）。侧栏顶部菜单、Settings 入口、颜色模式快捷按钮、Workspace 文件夹行与展开后的 Session 行统一使用主题 `--ink` 文字色，图标跟随 `currentColor`；hover 只切换 `--hover` / `--selected` 背景，不再由 daisyUI `.btn:hover` 把文字从 `--muted` 跳到 `--ink`。工作区分组标题与空态说明继续保留 `--muted`。`apps/web/src/styles.css` 调整 `.session-item.btn` 默认/悬停文字色与 `.sidebar-color-mode.icon-button` 默认/悬停样式，并移除颜色模式按钮的文字 color 过渡；`docs/DESIGN.md` 同步记录该约定。

新增 `tests/browser.test.mjs` Chrome 回归，在 Meta / Pinterest / Apple 三套 palette 的 Light / Dark 下检查顶部菜单、Settings、三个颜色模式按钮、Workspace 行、普通与选中 Session 行的文字与图标颜色、选中态背景、hover 背景和 muted 分组标题；同时将既有侧栏 hover/focus 测试中的硬编码色值改为从主题令牌读取，以适配默认 Meta palette。

`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、新增与既有侧栏 Chrome 回归（2/2）、`npm run test:themes`（1/1）与 `npm run test:i18n`（5/5）。未验证条件：完整 F02 未复跑（含依赖真实 Qwen 凭据的旧用例）；真实 macOS App 窗口的人工 hover 与视觉 UAT 待确认。

## 2026-12-21 · Pi 扩展加载错误修复（F41 / F43 / F54）

任务提交 `f241f0a` 已合入本地 `develop`（`11b63d2`）。排查并修复本地已安装 Pi 扩展在 Plugins → Extensions 的加载错误：

- **编译后 Bun 运行时解析**：Bun 单文件产物对外部扩展的 npm 包解析忽略了 `package.json` 的 `exports`/`main` 与传递依赖，导致 `@narumitw/pi-goal`（`@narumitw/pi-tui-kit/terminal-document`）、`@narumitw/pi-statusline`、`pi-subagents`（`yaml`）报 `ResolveMessage`。改为在 Bun 运行时也通过 `jiti` 加载扩展，内嵌 Babel 文本（`with { type: 'text' }`）并提供虚拟 shim 模块，绕过 Bun standalone 解析限制；`build-distribution.mjs` 移除 `--external=jiti`。
- **Pi Agent 能力 shim 补齐**：headless `@earendil-works/pi-tui` / `@earendil-works/pi-coding-agent` shim 缺少扩展实际导入的命名导出（`SettingsList`、`getCapabilities`、`DynamicBorder`、`KeybindingsManager`、`Theme`、`getSelectListTheme`、`getSettingsListTheme` 等），在 Bun 严格命名导出检查下报错；已补齐常用 TUI/工具/主题 stub，保持 Node/jiti 与 Bun 行为一致。
- **桌面 App Hardened Runtime**：ad-hoc `--options runtime` 签名未包含 JIT 权限时 JavaScriptCore 中 `SharedArrayBuffer` 为 undefined，`pi-lens` 初始化失败。新增 `apps/desktop/src-tauri/entitlements.plist`（`com.apple.security.cs.allow-jit`），写入 `tauri.conf.json` 并在 `build-desktop.mjs` 最终 `codesign --deep` 中应用（同步覆盖 sidecar）。

`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run verify:feature -- F41`（3/3）与 `npm run verify:feature -- F43`（2/2，新增 package subpath exports、传递依赖与 shim 导出回归）；同时通过 `npm run test:release-system`（5/5）与 `npm run build:desktop`。桌面布局/签名/entitlement 断言及签名 sidecar 的 `SharedArrayBuffer` 扩展加载测试通过；以用户 `~/.pi/agent` 隔离副本验证 `@narumitw/pi-goal`、`@narumitw/pi-statusline`、`pi-lens`、`pi-subagents`、`profile` 与本地扩展全部无 error 加载。另修正 `tests/pi-extensions.test.mjs` 对带 `<runtime_context>` 注入提示的旧精确匹配断言。

未验证条件：`npm run test:desktop` 的 App 单实例用例因本机已有运行中的 Omatelier.app 占用 Tauri single-instance 而超时（其余 3/4 通过，包含新 entitlement 与 sidecar SAB 回归）；运行中的旧 App（`/Users/scott/orca/projects/pi-harness/dist/release/Omatelier.app`，PID 54786）需退出并重新构建/启动后才会加载新 sidecar 与 entitlements；未触碰用户真实会话。

# 项目进度

## 2026-12-21 · #123 macOS App Command+V 无法粘贴到 Chat 输入框（F54）

任务提交 `93d1628` 已以 `git merge --no-ff` 合入本地 `develop`（`32457c3`）。根因是桌面壳 `apps/desktop/src-tauri/src/main.rs` 的 `build_menu()` 仅设置自定义 `Omatelier` 子菜单，没有标准 `Edit` 子菜单和 `PredefinedMenuItem` 角色；macOS 上 WKWebView 的 `Command+C/V/X/A/Z` 依赖响应链中的 NSMenu key equivalents，缺失 Edit 菜单使原生粘贴等编辑动作不触发。修复在 `Omatelier` 菜单后新增原生 `Edit` 子菜单，使用 Tauri 2.12.3 的预定义角色 `undo` / `redo` / `cut` / `copy` / `paste` / `select_all`（系统快捷键分别为 `Cmd+Z`、`Cmd+Shift+Z`、`Cmd+X`、`Cmd+C`、`Cmd+V`、`Cmd+A`），保留 `Omatelier` 原有 Open in Browser、Reveal Data Folder、Copy Local URL (`Cmd+Shift+C`) 与 Quit 菜单项及快捷键，不新增 JS 模拟粘贴或 IPC。`tests/desktop.test.mjs` 新增菜单与快捷键回归，断言 Edit 子菜单角色顺序、与 `Cmd+Shift+C` 无冲突以及自定义菜单项/快捷键保持。

`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F54`（5/5，新增菜单断言；重新构建 `dist/release/Omatelier.app` 与 dmg，App 单实例/数据目录/签名及 WebKit 冒烟通过）。验证前已退出占用单实例 socket 的旧运行 App，未触碰用户真实会话数据。

未验证条件：自动化无法分发真实 NSMenu 快捷键，需在重新构建的 `dist/release/Omatelier.app` 中人工验收 Chat composer 与其他文本输入框的 `Command+V`（中文/英文/多行）、`Command+C`、`Command+X`、`Command+A`、`Command+Z` 与菜单栏 Edit 项；真实应用窗口内实际剪贴板粘贴行为待人工 UAT。待人工 UAT。

## 2026-12-21 · #121 macOS App Agent Profile 下拉点击无反应（F54）

任务提交 `7743234` 已以 `git merge --no-ff` 合入本地 `develop`（`2ab2b65`）。在 Playwright WebKit 中复现：新建聊天页 Chat Composer 上方的 Agent Profile 下拉可以打开，点击 `WebKit profile` 等非默认选项后按钮仍显示 `Default`，即选项点击未生效。根因与 #119 的模型弹层一致：WKWebView 点击按钮不会把焦点移到按钮上，`SelectMenu` 打开时脚本把焦点放在已选项（`[aria-selected="true"]`），`pointerdown` 让该选项以 `relatedTarget = null` 失焦，根的 `onBlur` 立即 `setOpen(false)` 卸载弹层，选项的 `click` 随之丢失；Chrome 会聚焦被点按钮，`relatedTarget` 仍在根内，因此不触发。点击已选中的默认项不会失焦，所以该路径看起来“偶尔可用”。

修复将 #119 在 `ModelPicker` 中内联的指针守卫抽为共享 Hook `apps/web/src/popover-guard.ts`（`usePointerBlurGuard`：弹层根 `pointerdown` 标记手势、`pointerup`/`pointercancel` 复位，`closes()` 判断是否应关闭），`ModelPicker` 与 `SelectMenu` 同时复用；`SelectMenu` 同时覆盖 Agent Profile、Workspace 选择器、Git 面板与 Library 页的所有下拉。回归在 `tests/desktop.test.mjs` 的 WebKit 冒烟中新增：通过 `/api/profiles` 创建第二个 Profile，在草稿页打开 Agent 下拉并点击非默认项，断言触发器切换为 `WebKit profile` 且弹层关闭。先在未修复代码上确认该断言超时失败，修复后通过。

`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `npm run verify:feature -- F54`（4/4，含新增 WebKit Agent Profile 选择断言）。未验证条件：真实 Omatelier.app 窗口中人工点击复验（自动化使用 Playwright WebKit，与 WKWebView 同引擎但非同一壳）；Workspace / Git / Library 下拉仅靠共享组件覆盖，未逐项在 WebKit 中点击回归。待人工 UAT。

## 2026-12-21 · #119 UAT 全屏双指滚动拉扯感（F54）

任务提交 `e62a2d6` 已合入本地 `develop`。确认并非滚动条样式问题：macOS WKWebView 默认启用弹性回弹（rubber-banding），全屏下双指上下/左右扫动在内容边界出现浏览器式橡皮筋拉伸，并可能触发内部滚动容器的 overscroll 链。修复分两层：`apps/desktop/src-tauri/src/main.rs` 在窗口创建后通过 `with_webview` 对 `WKWebView` 关闭前进/后退手势，并在运行时检测 `_setRubberBandingEnabled:` 选择器后关闭两轴橡皮筋回弹（私有 WebKit 行为，selector 不存在时安全跳过）；`apps/web/src/styles.css` 为 `html, body` 与 `.timeline`、`.sessions`、`.control-page`、`.trace-host`、`.chat-files-body`、`.settings-body` 等主滚动容器设置 `overscroll-behavior: none`。另修复排查中发现的启动阻塞：此前异常退出后 macOS 的 persistent UI restore 弹窗会在 `NSApplication run` 阶段阻塞 setup（无日志、无 sidecar），现在在 AppKit 启动前设置 `ApplePersistenceIgnoreState = true` 与 `NSQuitAlwaysKeepsWindows = false`。

`develop` 通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F54`（4/4，桌面壳、WebKit 冒烟与启动清理回归）。未验证条件：真实 MacBook 触控板全屏双指上下/左右滚动的体感需人工 UAT；`_setRubberBandingEnabled:` 为 WebKit 私有行为，未来 macOS 若移除该 selector 会退回 CSS 抑制。另：从 Finder 启动时若 macOS 因工作区位于 Documents/Downloads 弹出文件访问授权，属于 ad-hoc 重签后 TCC 重新确认，点击允许即可。

## 2026-12-21 · #119 UAT Chat 宽度与详情视图对齐（F02 / F54）

任务提交 `5883787` 已合入本地 `develop`（`870a78d`）。对照 DeepSeek Harness 尺寸参考完成 review：当前原实现聊天正文、输入卡与控制页共用 `--page-width` 960px，导致 1280 窗口下输入卡比 DeepSeek 的 712px 宽 248px、消息列比 680px 宽 280px；同时保留差异包括侧栏固定 280px（未做 264–420 拖拽与 1024 自动收起）、窗口最小宽 860（参考 520）、Chat 头部最小高 50（参考 76）、右侧 Chat files 固定停靠/960 以下浮层（参考 348 gutter 与 300–360 停靠）、未实现消息列拖拽宽度偏好。此次不逐一照抄，按 Codex / ChatGPT 类 768px 输入卡节奏微调：`apps/web/src/styles.css` 拆分 `--chat-column-width = min(100cqw - 64px, clamp(736px, 64cqw, 880px))` 与 `--composer-width = min(100cqw - 32px, chat + 32px)`，默认 1280 窗口（中栏 1000）消息列 736px、输入卡 768px（原 960px），1600 窗口为 844.8px / 876.8px，上限 880px / 912px；输入卡单侧比消息列宽 16px、两者外缘同在 800px / 944px 轴上对齐，用户气泡上限同步改为 `min(82%, chat × 0.702)`。控制页继续保留 `--page-width` 960px（与 DeepSeek Plugins/Scheduled tasks 一致并满足六列表格）；桌面默认窗口高度从 860 调为 820 对齐参考。同步更新 DESIGN、内容宽度调研与 CHANGELOG。

`develop` 通过 `npm run check`、`npm run lint`、`git diff --check`、`npm run test:cli`（2/2）、`npm run verify:feature -- F54`（4/4，WebKit 新增 736px/768px 断言）、`npm run verify:feature -- F53`（2/2；2 条真实模型用例按未显式启用跳过）；Chrome 聊天顶栏长名称回归 2/2 通过。完整 `tests/trace.test.mjs` 仍因本机未配置 Qwen `qwen-token-plan-cn` 在基线失败，未作为本次门禁；`tests/browser.test.mjs` 的完整宽度断言位于依赖真实 Qwen 的旧用例中，已更新为 1600 / 1280 / 390 的新公式值并用独立 Chrome/WebKit 测量核对。未验证条件：最新 App 真机窗口视觉与用户实际会话 UAT；未实现侧栏拖拽、窗口最小宽 520、消息列拖拽偏好与 Session panel 停靠策略。

## 2026-12-21 · #119 UAT 模型列表底部无法选择（F53 / F54）

任务提交 `84adb9c` 已合入本地 `develop`（`1c8302b`）。在 Playwright WebKit 中复现：打开模型弹层并滚动到底部点击 `glm-5-4` 后弹层关闭，但触发按钮仍停留在 `SenseNova 6.9 Flash`；`elementFromPoint` 检查目标按钮命中正常，排除 z-index/遮挡。根因是 WKWebView 点击按钮不会聚焦按钮，搜索输入触发 `blur` 时 `relatedTarget` 为 `null`，`ModelPicker` 的 `onBlur` 在选项 `click` 前执行 `setOpen(false)` 卸载弹层；Chrome 因按钮获得焦点未触发该问题。修复 `apps/web/src/ModelPicker.tsx`：指针在弹层内按下时抑制 blur 关闭，`pointerup`/`pointercancel` 后复位；同时补充 document 级 `Escape` 关闭处理，保证 WebKit 下选中模型后弹层保持打开以继续调整 Reasoning，且 Esc 可正常关闭。新增 WebKit 回归覆盖滚动到底部选择最后一个模型并保持弹层打开。

`develop` 通过 `npm run check`、`npm run lint`、`git diff --check`、`npm run test:cli`（2/2）、`npm run verify:feature -- F54`（4/4）与 `npm run verify:feature -- F53`（2/2；2 条真实模型用例按未显式启用跳过）。旧运行实例已退出清理，最新 App 已重新构建于 `dist/release/Omatelier.app`。未验证条件：用户真实数据下人工复验模型切换；WKWebView 中其他弹层的按钮点击未逐一回归。

## 2026-12-21 · #119 UAT 顶部标题栏对齐（F54）

任务提交 `d25509b` 已合入本地 `develop`（`5c5934f`）。按 DeepSeek Harness 的 macOS 窗口形态移除独立标准标题栏：Tauri 窗口改为 `TitleBarStyle::Overlay`、`hiddenTitle(true)`，交通灯位置设为逻辑坐标 `(16, 18)`；通过 `apps/desktop/ui/desktop-shell.js` 初始化脚本仅在本地 WebUI 注入桌面样式，为侧栏预留顶部安全区并将折叠按钮移到交通灯同一行，侧栏折叠时把操作按钮与顶栏/控制页标题右移避开交通灯，同时给侧栏、品牌行、顶栏与控制页头标记 `data-tauri-drag-region` 拖拽区域；新增最小远程 capability `remote-drag.json` 仅放行 `http://127.0.0.1:*` 的窗口拖拽/最大化 IPC，不暴露文件系统。未改动 `apps/web` 浏览器布局。

`develop` 通过 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F54`（4/4，`npm run test:desktop`）；WebKit 冒烟新增断言桌面注入脚本生效（侧栏 46px 顶部安全区、折叠按钮绝对定位、拖拽标记、折叠后 shell-actions `left: 88px`/`top: 9px` 与顶栏 `padding-left: 172px`），并生成 1280×860 桌面布局截图核对侧栏顶部留白与折叠按钮位置。未验证条件：真机窗口交通灯原生叠加位置与鼠标拖拽体验待人工 UAT；实际 App 窗口截图因本机屏幕录制权限未能自动采集。

## 2026-12-21 · 分发与桌面应用约定（AGENTS.md，文档）

`AGENTS.md` 新增「分发与桌面应用」小节，记录 #119 已落地后的实际形态：三条安装通道（CLI / macOS App / Homebrew）共用同一数据目录，资产命名 `ohmyagent-<version>-<platform>.tar.gz` 与 `.dmg` 是跨仓库契约，桌面壳限于 `apps/desktop/` 且只做包装，**禁止 App Sandbox**，升级与卸载保留用户数据。「接手」补充 `npm run test:desktop`（桌面壳）与 `npm run test:distribution`（分发产物/tap），「版本与发布」补充发布资产与 Homebrew tap 必须同源于同一 Tag。

已记录当前**无 Apple Developer ID**：默认 ad-hoc 签名 + Hardened Runtime，不发布公证版本，文档与 Release Notes 不得声称已公证；签名/公证入口（`APPLE_SIGNING_IDENTITY` 等）已在 `apps/desktop/README.md` 预留，取得 Developer ID 后改用并同步该节。仅文档变更，未改代码；已过 `npm run check` 与 `git diff --check`，未跑构建与功能验证器。

## 2026-12-21 · #119 macOS 桌面应用 Omatelier.app / .dmg（F54）

任务提交 `ac3080a`（测试超时修正 `baf5557`）已以 `git merge --no-ff` 合入本地 `develop`（`f13152a` / `a252d41`）。新增 `apps/desktop/` Tauri v2 桌面壳：`bundle.externalBin` 内置 Bun 单文件 `oma` sidecar，`bundle.targets` 为 `app`/`dmg`；`release/cli.ts` 增加 `oma webui --print-json` 启动握手（额外输出 `{"url":"http://127.0.0.1:<p>"}`）。壳优先选择 `4317`（占用时取系统空闲回环端口），以 `--no-open --host 127.0.0.1 --print-json` 启动 sidecar，解析 JSON 握手并通过 HTTP 200 探活后再导航并显示窗口；启动失败显示可读错误、日志路径与 **View Logs** 按钮。关闭窗口 / `Cmd+Q` / `SIGTERM` 走 `SIGTERM` → 3 秒等待 → `SIGKILL` 清理 sidecar；`tauri-plugin-single-instance` 聚焦已有窗口。菜单提供 Open in Browser、Reveal Data Folder、Copy Local URL、Quit Omatelier；不传 `--data-dir`，与 CLI 共用 `PI_DATA_DIR` 或 `~/Library/Application Support/ohmyagent`。图标由 `apps/web/public/omatelier.svg` 生成并提交 `.icns`/PNG；`scripts/build-desktop.mjs` 产出 `dist/release/Omatelier.app`（`Contents/MacOS/omatelier` + `Contents/MacOS/oma-aarch64-apple-darwin`）与 `dist/release/ohmyagent-<version>-darwin-arm64.dmg`（含 Applications 链接与首次打开说明，附带 `.sha256`），当前无 Developer ID，使用 ad-hoc 签名与 Hardened Runtime，不启用 App Sandbox。README、CHANGELOG、BOOTSTRAP、`apps/desktop/README.md` 与 release workflow（构建并上传 dmg 资产）同步更新。

`develop` 通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check`、`npm run test:cli`（2/2，Bun 单文件产物）与 `npm run verify:feature -- F54`（4/4，`npm run test:desktop`）：覆盖 `--print-json` 握手、App 冷启动创建数据目录、CLI 预写入会话与 App 共用默认数据目录、单实例聚焦不产生第二个 sidecar、退出后 sidecar 停止与端口释放及再次启动恢复、App 包结构与 ad-hoc Hardened Runtime 签名、dmg 挂载说明与校验和，以及 Playwright WebKit 冒烟（加载、附件上传、SSE 流式渲染、下载、localStorage）。另在 macOS 26.5.2 arm64 上用隔离 `HOME` 手动启动 `dist/release/Omatelier.app`，确认 4317 被占用时回退空闲端口、sidecar 正常启动、AppleScript 退出（与 `Cmd+Q` 同一退出路径）触发 sidecar 清理；`SIGTERM` 清理路径由自动化测试覆盖。

未验证条件：真机鼠标关闭窗口事件与 `Cmd+Q` 键盘操作待在 `develop` 人工 UAT；WKWebView 内真实模型会话、Trace、附件上传/下载与剪贴板权限未通过实际 App 窗口逐项验收（已由 Playwright WebKit 冒烟覆盖基础链路）；无 Developer ID，未执行 `notarytool` 公证/stapler，首次 Gatekeeper 右键打开或 `xattr -dr com.apple.quarantine` 流程未真机验证；`oma update` 仅更新 CLI，与 App 内置 sidecar 的版本分叉仅文档说明，未做真实双版本端到端验证；#120 Homebrew 依赖的 dmg 资产命名已产出为 `ohmyagent-<version>-darwin-arm64.dmg`，发布流水线中的 dmg 构建尚未在 GitHub Actions 实际运行。待人工 UAT。

## 2026-12-19 · #118 UAT effort 滑块重做（F53）

任务提交 `21565d7` 已合入本地 `develop`（`76be0a5`）。选模型弹层内增加离散推理深度滑块及可点选档位，选择模型后保持弹层打开，拖动实时预览、松手保存，键盘可切换。当前档位显示在模型按钮内。移除 Settings → Models 的推理深度 JSON 编辑及跳转入口，保留旧数据已声明的映射。未声明档位的自定义模型使用 Pi 的完整 off/minimal/low/medium/high/xhigh/max 枚举，off 通过 Pi 适配器保持原请求格式，非 off 档位由 Pi 发送对应 effort。已声明能力的模型仍按其合法档位选择。无 Composer 上方调整提示。

任务分支与 `develop` 均通过 check、lint、build、git diff --check 和 CLI（2/2）。`develop` 通过 `PI_TEST_THINKING_PROVIDER=deepseek PI_TEST_MODEL=sensenova-6.9-flash npm run verify:feature -- F53`（4/4），覆盖 390px 滑块拖动、键盘、切换模型、默认七档、off 不下发 effort、恢复和 Trace；真实 DeepSeek V4.1 Flash 内置 Low/Max、自定义 High、真实 SenseNova 6.9 Flash Low/High 均通过。真实测试使用临时 Host 数据目录；其他自定义模型的 Provider 具体接受范围未逐一实测。任务分支 21 条相关回归通过、1 条可选真实模型用例跳过；`develop` 18 条相关回归通过、1 条同样跳过。

确认用户 4317 开发 Host 无运行中会话后，以原工作目录、端口和 SQLite 数据目录重启。重启前后的已启用且已配置 Provider、默认模型一致。新 Host 的当前 SenseNova 6.9 Flash 提供七档，在隔离 Chrome 草稿中验证实际中文模型弹层的滑块从关闭拖到高档，无 Settings 弹窗及调整提示。未发送用户实际会话消息。待人工 UAT。


## 2026-12-19 · #118 UAT 推理深度入口（F53）

任务提交 `1a07440` 已合入本地 `develop`（`e3829cc`）。Composer 工具栏直接显示模型支持的推理深度选择器，模型切换后控件显示纠正后的合法等级，按用户要求移除 Composer 上方的等级调整提示。未声明档位的自定义模型显示「配置推理深度」，点击后打开 Settings → Models 中对应 Provider 的模型映射字段。保存映射后返回聊天，即可选择新声明的档位。修复窄屏下模型按钮和等级选择器挤压发送按钮的问题。

任务分支与 `develop` 均通过 check、lint、build、git diff --check；`develop` 通过 `PI_TEST_THINKING_PROVIDER=deepseek npm run verify:feature -- F53`（3/3），覆盖 390px 工具栏、模型切换和快捷配置、无调整提示、会话恢复、Trace 与真实 DeepSeek Low/Max。两分支的自定义 Provider、i18n、会话重命名 12 项均通过（合入后两条异常耗时超时用例单独重跑通过）。4317 Vite 实例已提供新 UI 代码。待人工 UAT。


## 2026-12-19 · #118 Chat 会话推理深度（F53）

任务提交 `0c39214` 已合入本地 `develop`（`a9e0f4b`）。Composer 模型选择器按模型 `thinkingLevelMap` 展示可用档位。新会话默认最低合法档位，Model 切换保留或纠正等级并提示，等距时优先较低档。Profile 使用会话级设置，Team 与委派子会话继承当前等级。自定义 Chat 模型可在 Settings → Models 的模型高级项填写推理深度映射。SessionInfo 与 Pi Durable Agent 配置在同一提交中更新，运行期间拒绝模型及等级变更。Trace 保留 Pi 记录的请求等级，并从真实请求 effort 字段补足 Provider 等级。

任务分支和 `develop` 均通过 check、lint、build、git diff --check、Bun 单文件 CLI（2/2）。`develop` 通过 `PI_TEST_THINKING_PROVIDER=deepseek npm run verify:feature -- F53`（3/3），覆盖 390px Chrome 的档位筛选、最近合法档纠正、提示、重启恢复、设置映射编辑和 Trace 参数展示，以及真实 DeepSeek V4.1 Flash（`deepseek-flash`）Low/Max 两档请求成功并记录实际 Provider effort。未修改真实用户会话，推理验证使用临时 Host 数据目录。

`develop` 的委派、运行时上下文、Guardrails/Trace、i18n 与会话重命名回归 13 项通过、1 项真实通用模型用例按未显式启用条件跳过。F49 自定义 Provider 浏览器/API 5/5 通过，其辅助模型旧用例在解析含运行时上下文的 JSON 输入时失败，同一异常在合入前 `3fde7b2` 复现。任务分支中 Pi 扩展工具作用域断言和 Trace 运行列表旧选择器超时也均在合入前基线复现。真实推理验证覆盖 DeepSeek，不同 Provider 的实际档位组合待扩展验证。待人工 UAT，现有开发 Host 需重启加载新 Host 代码。


## 2026-12-19 · 长会话标题导致顶部栏溢出和聊天内容偏移（F02）

任务提交 `1a29475` 已合入本地 `develop`（`6e63855`）。在 1280px Chrome 视口展开侧栏时复现长标题将会话容器撑出主面板的问题。允许会话容器按主面板收缩，顶部元信息按容器宽度省略，保留右侧操作按钮。聊天内容继续使用共享的 960px 最大宽度，并在主面板内居中。

任务分支和 `develop` 均通过 check、lint、build 和 git diff --check。新增 Chrome 回归在 1440/1280/1024/800/711px 视口切换侧栏，以及 390px 视口检查顶部按钮、输入区域居中和最大宽度；包含长标题、Profile、Workspace 名称与 Sandbox 标识。两分支均通过会话重命名回归（2/2）和 Git 顶栏/抽屉 Chrome 回归（1/1）。

`develop` 的 F02 全套 16 项中 5 项通过、10 项失败、1 项取消，较上一轮记录新增的布局回归通过，失败与取消数量相同。侧栏 hover 颜色断言另在本次合入前基线复现。其他失败涉及旧工作区选择器断言、Qwen 配置、模型选择和导航超时。已确认 4317 的 Vite 实例提供更新后的 CSS。待用户在实际 MacBook 窗口进行 UAT。


## 2026-12-17 · Logo 尺寸、首页文案与侧栏底部布局（F02 / F39）

任务分支 `fix-brand-logo-size` 已合入本地 `develop`（`7020cec`）。侧栏 Logo 在图片元素上声明 24 × 24 CSS px，新对话标题旁声明 32 × 32 CSS px。首页标题为「今天想做点什么？」和 “What shall we work on?”。

本地 `4317` 的 Vite 实例曾提供旧 CSS，其中侧栏底部用网格分两行，且缺少 Logo 尺寸规则。重新编译样式后，已在该实例的浅色、深色桌面及 390 px 中文深色视口确认设置与主题按钮同排。受控工作树也复现了 Logo 尺寸规则缺失时回退到 64 × 64 的问题，并验证修复后的尺寸。

任务分支和 `develop` 均通过 `npm run check`、`npm run lint`、`npm run build` 和 `git diff --check`。`develop` 的 i18n 测试 5/5 通过，F39 通过 1/1，覆盖主题切换、侧栏同排和设置同步。


F02 全套 15 项中 4 项通过、10 项失败、1 项取消，新增的 Logo 尺寸测试通过。9 项失败与合入前的完整基线一致，新增出现的 Add workspace 失败也在基线 `972f0c2` 的专项复跑中复现。遗留问题包括工作区选择器断言和本机缺少 Qwen 配置。本次未进行人工 UAT。

## 2026-12-17 · #116 Markdown 行内代码排版（F26）

聊天回复、团队交接和 Library Markdown 预览共用行内代码样式。行内代码跟随所在文字的字号，使用主题底色，并在标识符或路径过长时换行。代码块沿用独立的代码字号。用户气泡、工具日志和 Evaluations 原始输出继续按纯文本或预格式化文本显示。

已合入本地 `develop`（`aa5b8ed`）。任务分支和 `develop` 均通过 `npm run check`、`npm run lint`、`npm run build` 和 `git diff --check`。任务分支的排版、Library 预览、工具过程和 Evaluations 回归共 7 项通过。在 `develop` 复跑 `npm run verify:feature -- F26`（1/1），覆盖深浅色、中英文混排的字号与行高、375px 窄屏长路径、代码块独立缩放和设置持久化。待在 `develop` 人工 UAT。浏览器验收使用受控会话和模型测试数据。

## 2026-12-17 · #108 统一扩展注册中心：Skills / Commands / MCP servers / Extensions / Agents 官方索引与安装/升级/卸载（F52）

建立独立根目录 `registry/` 统一维护官方 JSON 索引，并将 Skills 的注册中心机制抽象为五类资源共用的注册中心引擎与双语前端发现体验：

- **独立官方索引目录与校验**（`registry/skills.json`、`registry/commands.json`、`registry/mcp-servers.json`、`registry/extensions.json`、`registry/agents.json`、`registry/README.md`、`scripts/validate-registry.mjs`）：统一信封格式（`schemaVersion` / `kind` / `entries`）与条目字段（`name` / `description` / `maintainer` / `version` / `installRef` / `payload`），通过 ES JSON import 静态打包进 Bun 单文件 `oma` 产物离线可用；新增 `npm run validate:registry`。
- **统一协议与服务端注册中心引擎**（`packages/protocol/index.ts`、`packages/pi-adapter/preferences.ts`、`apps/server/resource-registry.ts`、`apps/server/skill-registry.ts`、`apps/server/profiles.ts`、`apps/server/control.ts`、`apps/server/host.ts`）：
  - 新增 `/api/registry/:kind/{sources,catalog,install,upgrade,uninstall}` 与 `POST /api/profiles/:id/remove`，保留原 `/api/skills/registry*` 向后兼容。
  - 在 `preferences.json` 的 `registryInstalls` 记录版本与 SHA-256 `contentHash`；升级自动校验 SemVer 版本与本地改动，拒绝静默覆盖本地编辑（`409 locally_modified`）或静默降级（`409 installed_newer`）；MCP server 安装到全局目录且默认不自动挂载到任何 Profile（契合 #107）；自定义 HTTP(S) JSON 索引网络失败或条目损坏仅返回非阻塞 `warnings`，不影响已安装项。
  - Agents 直接复用 `Profiles` 作为落点（安装即创建用户级 `AgentProfile`，立即可用于新建会话、Team 与动态委派，自动绑定已安装的推荐 Skills/MCP/Extensions 并提示缺失依赖；卸载受 Team 引用保护，已有会话保持可读）。
- **共享前端发现与安装前确认界面**（`apps/web/src/RegistryDiscover.tsx`、`apps/web/src/LibraryPages.tsx`、`apps/web/src/CommandsPage.tsx`、`apps/web/src/McpPage.tsx`、`apps/web/src/ExtensionsPage.tsx`、`apps/web/src/ProfilesPage.tsx`、`apps/web/src/builtins.tsx`、`apps/web/src/control-api.ts`、`apps/web/src/i18n/{en,zh-CN}.ts`、`apps/web/src/styles.css`）：`Plugins` 四个标签页（Extensions / Skills / MCP servers / Commands）与 `Profiles` 统一提供 `Installed` / `Discover` 视图切换、自定义索引管理弹窗、安装/升级前强制来源/目标路径/安全提示/内容预览确认弹窗及完整 en/zh-CN 双语支持。
- **文档更新**：同步更新 [README.md](../README.md)、[CHANGELOG.md](../CHANGELOG.md)、[registry/README.md](../registry/README.md) 与 [功能清单](features.md)（F52）。

任务分支 `a8aef88` 已合入本地 `develop`（`15fccfb`）。为避开 #88 已登记的 F51，合入时将 #108 的验收编号定为 F52。Agent 安装直接创建用户级 Profile，沿用现有 Agents 页面和会话选择入口。

任务分支与 `develop` 均通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 和 Bun 单文件 CLI 测试（2/2）。`develop` 的 F52 通过（2/2），覆盖五类官方索引的安装与卸载、升级、本地修改保护、降级拒绝和自定义索引故障。语言、旧 Skills 注册中心与 MCP 管理回归通过（8/8）。Chrome 检查了五个 Discover 入口，并在 390px 宽度验证 Commands 的预览、取消、安装与卸载。Agents 入口验证了预览与取消。

额外回归中的旧 Command 管理用例在工作区选择器上失败，Pi Extensions 工具作用域用例在测试模型请求断言上失败。两项均在合入前的 `dff52e8` 复现。待人工 UAT。第三方 MCP 和 Extension 的实际运行及真实模型使用已安装 Agent 的体验未验证。

## 2026-12-17 · #88 免 Bash 日期、时间与时区上下文注入（F51）

任务提交 `f3452f2` 已以 `git merge --no-ff` 合入本地 `develop`（`f61cbe6`）：

- **最小权限 Per-Turn 不可变注入**（`packages/pi-adapter/runtime-context.ts`、`packages/pi-adapter/index.ts`、`packages/pi-adapter/delegation.ts`、`packages/pi-adapter/team.ts`）：新增 `buildRuntimeContextBlock`、`formatLocalIsoTimestamp`（whole-second UTC 算术计算偏移与 DST，非法/缺失时区回退 `UTC`）与无损剥离/编辑辅助函数。在每次用户消息（Chat / Automation）、`delegate_agent` 子代理与 Team 成员/Leader 任务提交尾部不可变注入 `<runtime_context>`（`Current local time: ISO-8601±offset (Weekday, IANA_TimeZone)`）；不修改 `PROFILE_TOOLS` 亦不新增 `get_current_time` 工具，不读取 `process.env` 或宿主路径/子进程，并保持系统提示词与历史轮次字节稳定以保护 Prompt / KV Cache。
- **前端与队列无损隔离**（`packages/pi-adapter/project.ts`、`packages/pi-adapter/index.ts`）：通过 `userTextOf` 与 `replaceQueuedUserText` 从 UI 聊天记录、自动标题、QueueDock 预览/编辑、Team 对话摘要与 Eval 抽样中干净剥离尾部 `<runtime_context>` 标签，同时为模型保留完整的待发送时间上下文。

在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check` 与 `npm run test:cli`（2/2，Bun 单文件 `oma` 产物）；在 `develop` 通过功能验证器 `npm run verify:feature -- F51`（2/2 通过，1 条真模型用例按无凭据条件跳过）并显式使用真实模型 SenseNova `sensenova-6.9-flash` 通过 `PI_TEST_MODEL=sensenova-6.9-flash npm run test:runtime-time-context`（3/3，验证禁用 `bash` 的 Profile 零工具调用准确返回当前本地日期、星期与 IANA 时区且前端用户消息纯净）。任务分支另通过 mock 回归集（`slash-projection` 2/2、`agent-delegation` 2/2、`guardrails-and-trace-export` 2/2、`evaluations` 2/2、`session-files` 1/1、`turn-process` 2/2、`teams` UI 1/1、`profiles` MCP 1/1）；原依赖 `qwen-token-plan-cn` 凭据的专项旧用例及 `profiles.test.mjs:179`（旧默认工具集断言未含 `delegate_agent`）在本机未配置 Qwen 环境下跳过/失败。未验证条件：真实跨午夜长时间运行、Anthropic/OpenAI 线上 KV-Cache 计费命中率观测及 WebUI 人工 UAT 待在 `develop` 验证。

## 2026-12-17 · Omatelier 品牌与 favicon（#2）

本地 develop 合入 `7f72a0d`。已替换侧栏、新对话、标签页、MCP 来源、CLI 显示名和 README，保留命令、安装及数据路径。见[品牌设计与预览](brand.md)。

任务分支和 develop 均通过 check、lint、build、git diff --check、i18n / profile-tools-groups / release-system（15 项）和 test:cli（2 项）。任务分支另通过 distribution 安装升级卸载测试。Chrome 已检查 Meta 和 Pinterest 明暗背景与 16/32 px 图标。develop 额外运行 durable 开发入口用例，标题和 Vite 入口通过，随后因未配置 Qwen 在 configured 断言失败。未验证真实模型、Safari 或商标可用性。待人工 UAT。

## 2026-12-17 · #86 Coder Git Worktree 并行开发、Sandbox Git 凭据策略、右侧 Git 面板与 Developer Mode（F50 / F48）

任务提交 `7fda0d4` 已以 `git merge --no-ff` 合入本地 `develop`（`fdf6f3c`）：

- **共享 Git Worktree 引擎与会话绑定**（`packages/pi-adapter/git-worktree.ts`、`packages/pi-adapter/eval-isolation.ts`、`packages/pi-adapter/index.ts`、`apps/server/host.ts`、`apps/server/profiles.ts`）：抽离共享 Git 原语并复用至 Eval 隔离；支持新建托管 worktree（`<PI_DATA_DIR>/worktrees/<workspaceId>/<slug>`）或挂载已有 worktree，重启后恢复绑定；检测分支已被占用返回 `409`；目录被外部移动/删除时拒绝静默回退主工作树；清理托管 worktree 及删除会话时保护未提交改动与未推送提交（已有 worktree 永不自动删除）；Profile 新增 `worktreeDefault`（`off` / `new`）。
- **OS Sandbox 编码友好增强**（`packages/pi-adapter/sandbox.ts`、`packages/protocol/index.ts`、`apps/web/src/SandboxSettings.tsx`）：自动解析并放行 worktree 关联的 `git-common-dir`（仅 `.git` 元数据目录，主工作树源码与 `PI_DATA_DIR` 状态文件保持内核级隔离）；新增全局及 Workspace/Profile 级 `gitCredentials` 策略（`off` / `ssh-agent` 只读 `known_hosts`+`config`+`*.pub` 且不暴露私钥 / `host` 只读 `~/.ssh` 与 `gh`），并在 Sandbox 状态与自检中实时诊断宿主 `ssh-agent` 密钥加载情况。
- **Cordis 开发者模式热开关与右侧 Git 抽屉**（`apps/web/src/GitPanel.tsx`、`apps/web/src/ChatFiles.tsx`、`apps/web/src/App.tsx`、`apps/web/src/SidebarPanels.tsx`、`apps/web/src/builtins.tsx`、`apps/web/src/plugins.tsx`、`apps/web/src/i18n/`）：基于 Cordis `developer-tools` 插件将 Chat Trace、新建对话 Worktree 选择器、顶栏分支标识与右侧抽屉 `Git` 标签页（模式/分支/基线/Ahead-Behind/路径复制、改动文件、最近提交、宿主侧推送含 `main`/`master` 二次确认与安全清理）统一纳入 **Developer mode** 热开关，支持关闭切换精简普通模式与完整 en/zh-CN 双语。

在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`；任务分支通过 `npm run test:cli`（2/2，Bun 单文件 `oma` 产物）、`tests/i18n.test.mjs`（5/5）、`tests/pi-extensions.test.mjs`（3/3）与 `tests/session-files.test.mjs`（1/1）；在 `develop` 串行通过功能验证器 `npm run verify:feature -- F50`（3/3，覆盖 Seatbelt worktree `.git` 隔离与主仓库防护、双 Coder 并行修改同名文件互不覆盖、分支冲突 409、宿主侧推送与 `main` 守卫、Host 重启恢复、缺失目录拒回退、脏 worktree 保护，以及 Chrome Desktop/`390px` 与 Developer mode 热切换）与 `npm run verify:feature -- F48`（4/4）。未验证条件：连接真实 GitHub SSH 远端（需宿主已执行 `ssh-add --apple-use-keychain` 或启用 `host` 模式）及真实大模型自主编码并推送的端到端体验待在 `develop` 进行人工 UAT。

## 2026-12-16 · 聊天用量显示服务商名称（F20）

任务提交 `5e9acd2` 已合入本地 develop（`538479a`）。打开回复用量浮层时根据模型配置显示服务商名称。找不到配置或查询失败时显示原始 ID，便于识别历史回复。

任务分支与 develop 均通过 check、lint、build 和 git diff --check。F20 浏览器验收 2/2，通过自定义服务商名称及删除后回退测试，并使用真实 Qwen 验证用量和反馈。待人工 UAT。

## 2026-12-16 · #114 Library 工作区筛选（F07）

任务提交 `a534e24` 已合入本地 develop（`be0d9ad`）。Library 可按工作区筛选交付物，并叠加关键词搜索。切换筛选回到第一页，刷新保留筛选、搜索和分页，失效的工作区链接回退到全部工作区并显示提示。

任务分支与 develop 均通过 check、lint、build 和 git diff --check。F07 验收 3/3，通过 390 像素宽的 Chrome 布局与筛选回归，并用真实 Qwen 验证交付物生成、预览、下载和来源跳转。待在 develop 进行人工 UAT。

## 2026-12-16 · BYOK 文档与交接

已合入本地 develop（`cc9175a`）。AGENTS、项目参考、启动和设计文档统一指向 BYOK 决策，明确 DeepSeek Harness 的参考范围。任务分支通过 check、lint、build，合入后验证文档链接及 diff。仅修改文档，沿用上一轮服务商回归结果。

## 2026-12-16 · 统一服务商移除与 BYOK 凭据清理（#111）

已合入本地 `develop`（`fa21617`）。内置与自定义服务商使用同一确认框和移除入口，清除本应用保存的凭据及关联选择。内置服务商仍可主动重新添加，显式移除后不会被启动默认配置重新启用。移除仅影响本应用，外部环境变量及其他工具的凭据由其原有来源管理。

任务分支及 develop 均通过 check、lint、构建、git diff --check、Bun CLI（2/2）和模型专项回归。develop 的 F49 验收通过。Chrome 覆盖 DeepSeek 和自定义服务商的统一确认及重启后的凭据清理。独立 Host 回归覆盖以 DeepSeek 启动、移除、重启和重新添加。实时 OpenRouter 调用未运行。

## 2026-12-16 · #112 按模型类型筛选辅助服务商

已合入本地 `develop`（`c92451d`）。图像与决策只展示含对应类型模型的服务商卡片，添加入口置于列表上方，并可在表单中复用已有服务商。任务分支与 develop 通过 check、lint、构建及模型回归，F49 在 develop 验收通过。Chrome 验证了图文对话服务商隐藏、入口顺序和已保存凭据复用。实时 OpenRouter 调用未运行。

## 2026-12-16 · #107 MCP 目录与智能体授权（F37）

已合入本地 `develop`（`6dd8d6d`）。MCP 目录保留来源、范围、工具信息及编辑、删除、重载，移除全局连接控制。智能体仅获得明确选中的服务，旧全局开关不授权。通用真实模型测试选项和命令见 [启动与验收](BOOTSTRAP.md#真实模型测试)。

任务分支与 `develop` 均通过 check、lint、build、git diff --check 和 test:cli（2/2）。任务分支 MCP、智能体与工作区回归 14/14；SenseNova 6.9 Flash 工具测试 3/3，6.8 Flash Lite 通过 MCP 延迟发现与越权拒绝测试。`develop` 通过 F37（2/2）及 6.9 Flash 同项 MCP 复测。Qwen 专项及 Chrome 加载技能完整流程未通过验收；工作区级 MCP 隔离另见 #7。待人工 UAT。

## 2026-12-16 · #112 自定义生图与决策模型（F49）

已合入本地 `develop`（`06482b6`）。三个标签页共用服务商编辑器、凭据和拉取流程，按当前标签页导入模型。同名且规范化地址相同的服务商需通过编辑复用。生图使用 OpenRouter Chat Images，决策使用 TypeSafe System One。移除模型或服务商时清理关联选择。

任务分支与 develop 均通过 check、lint、build、git diff --check、test:cli（2/2）和模型回归（7/7）。develop 上 F49 验证通过，覆盖 Chrome 拉取与保存、跨标签复用密钥、重启恢复、模型类型隔离、删除清理及本地测试端点的鉴权与调用。未运行两项真实 OpenRouter 调用，待人工 UAT。

## 2026-12-16 · #69 Slash 命令携带附件（F21）

任务提交 `dd63800` 已合入本地 develop（`eeda965`）。提示词和技能命令复用聊天附件校验与模型输入。命令信息随上传记录保存，编辑队列中的展开文本后保留附件并显示新文本。

任务分支与 develop 均通过 check、lint、build、git diff --check、Slash 浏览器测试及 slash-projection、session-files 回归。任务分支 test:cli 通过 2/2。develop 的 F21 验收通过，临时配置使用本机 Qwen qwen4-35b-a3b，模型按自定义命令返回了仅存在于附件中的短语。另验证技能命令气泡、重启后读取输入文件及队列编辑（本地测试端点）。未单独验证团队会话和技能的真实模型回复，待人工 UAT。

## 2026-12-15 · #85 & #109 OS Sandbox 情境配置入口升级（Workspace / Agent / Settings 稀疏覆盖）与全量中英文 i18n（F48）

围绕「全局基线在 Settings、情境配置回对象、例外稀疏收敛」优化 OS Sandbox 配置交互，并完成 #109 沙箱全量中英文 i18n：

- **细粒度覆盖 API（单一事实来源）**（`apps/server/host.ts`、`apps/web/src/api.ts`）：新增 `POST /api/settings/sandbox/workspace/:id` 与 `POST /api/settings/sandbox/profile/:id`（传入 `override: null` 即清除覆盖恢复继承），统一读写 `preferences.json` 的 `sandboxPolicy`，三处配置入口实时联动不分裂。
- **三入口协同与会话状态透明**（`apps/web/src/SidebarPanels.tsx`、`apps/web/src/ProfilesPage.tsx`、`apps/web/src/SandboxSettings.tsx`、`apps/web/src/App.tsx`、`apps/web/src/styles.css`）：
  - **Sidebar 工作区 `…` 菜单 → `Workspace settings` 弹窗**：顶部展示继承的全局基线，就地配置该工作区的沙箱开关、文件系统边界、网络访问与额外读写路径，支持一键 `Reset to default`。
  - **Agents 新建/编辑弹窗 → `Sandbox` 标签页**：与 `Memory` 标签页对齐，支持创建/编辑任意智能体时就地配置覆盖策略；存在自定义覆盖时在卡片元信息行轻展示摘要（继承默认时不增加视觉噪音）。
  - **`Settings → Sandbox` 稀疏例外清单**：移除全量平铺工作区与智能体列表，改为仅展示偏离全局默认的 `Overrides (N)`（无例外时单行引导 + `+ Add override` 下拉添加，有例外时带来源徽标与一键恢复继承），兼顾全局安全审计总览与界面克制。
  - **聊天顶栏轻盾牌提示**：当前会话有效沙箱策略为开启时，在顶栏工作区旁展示轻量盾牌图标与悬停策略/不可用提示。
- **#109 全量中英文 i18n（`en` / `zh-CN`）**（`apps/web/src/i18n/en.ts`、`apps/web/src/i18n/zh-CN.ts`、`apps/web/src/SandboxSettings.tsx`）：覆盖沙箱标题、说明、状态徽章（就绪/不可用）、后端探针错误详情、策略选项、例外覆盖、在线自检各项检查名称与结果、Workspace/Agent 弹窗及聊天顶栏提示，切换语言即时生效无需刷新。

已以 `git merge --no-ff` 合入本地 `develop`（`27326df`）并推送远端。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在 `develop` 通过 `npm run verify:feature -- F48`（4/4，覆盖稀疏例外、Sidebar `Workspace settings`、Agents `Sandbox` 标签页、中英文实时切换无刷新、中文自检清单、后端不可用中英文状态与 `390px` 零溢出）、`tests/i18n.test.mjs`（5/5）及 `npm run test:cli`（2/2）。未验证条件：待在 `develop` 进行人工 UAT。

## 2026-12-15 · #102 UAT 优化：评测页全量 i18n、Sidebar 术语升级（Agents / 文件库）与 Trace 布局修复

- **评测页全量 i18n（含所有标签页与弹窗）**：补全 `apps/web/src/EvaluationsPage.tsx`、`EvalGradersTab.tsx`、`EvalCompareTab.tsx`、`EvalImportDialogs.tsx` 与 `apps/web/src/i18n/{en,zh-CN}.ts`，覆盖数据集、运行记录、对比（含 Pairwise Judge 与 Harness² 提案）、评分器预设，以及新建/编辑数据集、用例与 4 类评分器、反馈导入、发起运行、矩阵实验、HuggingFace Hub、JSONL/CSV、评测设置、只读追踪与删除确认等全部弹窗。
- **Sidebar 菜单与术语对齐**：将 `Profiles` 升级为 `Agents`（英文）/ `智能体`（中文），同步更新页内标题、按钮、弹窗提示与关联 E2E 测试；中文 `Library` 由「产出库」调整为更直观的「文件库」（内部统一为「对话文件 / 文件」）；插件页「斜杠命令」标签与页内标题统一简化为「命令」。
- **Trace 布局、状态文案与系统原生中文字体栈**：为 `apps/web/src/styles.css` 中 `.trace-run-picker` 增加 `white-space: nowrap` 与 `flex` 约束，修复「运行记录」四字折行；将状态徽章「已成功」统一简化为「成功」（与「失败」对齐）；通过 Tailwind v4 `@theme` 与 `:root` 统一系统原生 CJK 字体栈（macOS 优先 `SF Pro Text` + `PingFang SC` / `Hiragino Sans GB`，Windows 回退 `Segoe UI` + `Microsoft YaHei`，Linux 回退 `Noto Sans CJK SC` / `Source Han Sans SC`）、等宽字体 `--font-mono` 及 `-webkit-font-smoothing: antialiased`。

已以 `git merge --no-ff` 合入本地 `develop`（`f98aeec`、字体优化 `b690f55`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在 `develop` 跑通 `tests/i18n.test.mjs`（5/5，新增评测页 4 标签与核心弹窗、`智能体`、`文件库`、`插件 → 命令` 断言）、`tests/evaluations.test.mjs`（2/2）与 `tests/evaluations-lifecycle.test.mjs`（3/3），并经 Chrome DevTools MCP 实机截图核验。未验证条件：待在 `develop` 进行人工 UAT 终验。

## 2026-12-15 · #106 Models 设置：自定义 Provider 拉取模型列表与模型输入能力（text / image）

- **自定义 Provider 拉取模型列表**（`packages/protocol/index.ts`、`packages/pi-adapter/models.ts`、`apps/server/control.ts`、`apps/web/src/ModelsPage.tsx`、`apps/web/src/control-api.ts`）：新增 `POST /api/models/custom-provider/fetch-models`，覆盖 OpenAI 兼容 `GET /models`、Anthropic `GET /v1/models`（自动附带 `anthropic-version` 并支持 `has_more`/`last_id` 分页）以及 `Advanced settings` 下的同源自定义 `modelsPath`（拒绝跨源 URL、查询串与凭据）；编辑已有自定义 Provider 时由 Host 直接复用已保存凭据与请求头且不向前端泄露明文。严格仅自动填充接口真实返回的字段（`id`、显式名称/上下文窗口/最大输出），接口未提供的字段保持为空并标注 `Needs confirmation / 待确认`（绝不写入猜测值）；对接口元数据或模型 ID 推断出的输入能力仅作建议展示，必须经用户显式确认后才可保存；已存在模型自动禁用防重复添加，鉴权失败、网络失败、HTTP 异常与未知返回格式均给出明确提示且不破坏已有配置。
- **模型输入类型（`text` / `text + image`）与对话图片附件生效**（`packages/pi-adapter/models.ts`、`packages/pi-adapter/chat-uploads.ts`、`packages/pi-adapter/index.ts`、`docs/DECISIONS.md`）：为自定义模型配置增加 `Input type`（`Text only` / `Text + Image`），持久化映射至 Pi 模型定义 `input: ["text"] | ["text", "image"]`；更新聊天上传管线为图片附件写入 Pi 原生 `{ type: "image", data, mimeType }` 块，由 Pi AI `transformMessages` 按当前模型 `model.input` 统一决定透传图片或降级省略（未声明图片的模型不接收图片）。同时在 [docs/DECISIONS.md](DECISIONS.md) 明确记录本期不暴露 `inputLimits.images.resize` 的工程取舍（当前 `MAX_CHAT_FILE_BYTES = 512 KiB` 且 `CodingTools` 未接入 `pi-images` 缩放器，继续沿用 Pi Durable 默认限制）。同步补齐中英文 i18n（`apps/web/src/i18n/{en,zh-CN}.ts`）与测试（`tests/custom-provider-models.test.mjs`），并修复 `tests/browser.test.mjs` 中等待已删除旧标题的竞态。

已以 `git merge --no-ff` 合入本地 `develop`（`2932033`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在 `develop` 跑通 `tests/custom-provider-models.test.mjs`（3/3，覆盖 OpenAI/Anthropic/自定义路径/分页/不猜测未提供字段/鉴权与格式及网络错误/凭据不泄露、重启后 OpenAI 与 Anthropic 实际聊天按 `input` 声明透传或省略图片附件，以及 Chrome 拉取勾选/待确认拦截/采纳推断/防重复/错误不破坏配置/重启持久化与 `390px` 零横向溢出）、`tests/session-files.test.mjs`（1/1）、`tests/i18n.test.mjs`（5/5）、`tests/browser.test.mjs` 自定义 Provider 用例（1/1）与 `npm run test:cli`（2/2，Bun 单文件 `oma` 产物编译与运行）。未验证条件：连接公网真实第三方自定义 Provider（如 OpenAI / Anthropic / OpenRouter / 自建 vLLM / LiteLLM）拉取模型列表与真实视觉模型识图对话待在 `develop` 进行人工 UAT。

## 2026-12-15 · #101 Sidebar 底部颜色模式快捷切换 & #102 WebUI 多语言（English / 简体中文）

- **#101（Sidebar 底部颜色模式快捷切换）**：将 `apps/web/src/Appearance.tsx` 的外观偏好升级为共享响应式存储（`useSyncExternalStore` + `storage` 事件 + 单例 `matchMedia('(prefers-color-scheme: dark)')` 监听），并在 `SidebarPanels.tsx` 底部 `Settings` 右侧新增三图标切换组（`Light` / `Dark` / `System`，含当前状态高亮、动态反映系统明暗的 tooltip、键盘操作与 Light/Dark 对比度适配），与 `Settings → Appearance` 实时双向同步且互不覆盖其他偏好。
- **#102（i18n 多语言支持）**：新增零外部依赖、类型安全的 `apps/web/src/i18n/`（`index.ts`、`en.ts`、`zh-CN.ts`），默认 English，缺失或空翻译自动回退 English，支持参数插值、单复数规则及 `Intl` 日期/时间/数字/货币格式；在 `Settings → General` 增加独立存储的 `Language` 配置（`ohmyagent.locale`，与 `ohmyagent.appearance` 相互独立，即时切换无需刷新并同步 `<html lang>`）。覆盖 Sidebar、New Chat、Chat detail（含 Trace、Chat files、Mermaid、QueueDock、ReplyActions）、Profiles、Teams、Plugins（Extensions / Skills / MCP servers / Commands）、Library、Automations 与 Settings（General / Conversation / Models / Skills / Memory / Sandbox 导航），并补充维护与扩展文档 [docs/i18n.md](i18n.md)。

已以 `git merge --no-ff` 合入本地 `develop`（`292679e`，UAT 样式微调移除侧栏颜色模式切换组多层边框改为纯 `--selected` 色阶底色合入 `d1c3ccd`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在任务分支与 `develop` 跑通新增 `npm run test:i18n`（5/5，覆盖词典键与占位符一致性、复数/插值/回退/`Intl` 格式、Chrome 侧栏 Light/Dark/System 切换与 `Settings → Appearance` 双向同步、`prefers-color-scheme` 动态响应、Light/Dark 对比度与 `390px` 窄屏防挤压、中英文即时切换与重启持久化、外观独立性及全主页面巡检），并在 `develop` 通过 `themes`、`sidebar-running-status`、`mcp-edit-delete`、`profile-memory` 回归（14/14），同时在任务分支通过 `os-sandbox`、`profile-tools-groups`、`profile-workspace`、`session-rename-actions`、`turn-limits` 回归及 Chrome DevTools MCP 实机 Light/Dark/桌面/`390px` 截图核验。未验证条件：帮助中心（#100）尚未合入，`EvaluationsPage` 与新建 `SandboxSettings` 正文及服务端错误原文保持英文；`tests/skill-discovery.test.mjs` 存在与此前新增技能源分组相关的旧断言未触及；待在 `develop` 进行人工 UAT。

## 2026-12-15 · #85 OS 级 Sandbox 可插拔架构与 macOS Seatbelt 首期适配（F48）

完成 macOS Seatbelt（`sandbox-exec`）、NVIDIA OpenShell 与 Gondolin MicroVM 的对比选型与权限边界文档（[os-sandbox.md](os-sandbox.md)），落地可插拔 `SandboxBackend` / `SandboxedExecutionEnv` 与 macOS 原生零依赖内核沙箱，并将后续多平台与虚拟化后端拆分为 [#104](https://github.com/wyf0931/pi-harness/issues/104)（Linux `bwrap`/Landlock & Windows/WSL2）与 [#105](https://github.com/wyf0931/pi-harness/issues/105)（Gondolin MicroVM & OpenShell/容器）：

- **可插拔沙箱引擎与 macOS Seatbelt 后端**（`packages/pi-adapter/sandbox.ts`、`packages/pi-adapter/index.ts`、`packages/protocol/index.ts`）：通过 Pi Durable `HarnessOptions.env(target, context)` 统一拦截内置 `bash`（含全部子进程）与内置文件工具（`read`/`write`/`edit`/`ls`/`find`/`grep`，自动覆盖 Team、委派子代理与 CodeMode 嵌套调用）。支持 `workspace-write`（推荐默认）与 `workspace-strict` 两种文件系统边界、网络 `off`/`on` 开关（关闭时同时阻断公网与 `127.0.0.1` Host API）、敏感环境变量剥离（`sanitizeEnv`）、`realpath` 规范化防 symlink 越界、始终强保护 `PI_DATA_DIR` 与跨工作区读取，以及 `Global → Workspace → Profile` 三层覆盖策略；启用后若后端不可用或预检失败，严格抛出 `SandboxUnavailableError` fail-closed 报错，绝不静默回退到宿主执行。
- **Host REST API 与 Settings → Sandbox 配置入口**（`apps/server/host.ts`、`apps/web/src/SandboxSettings.tsx`、`apps/web/src/ControlPage.tsx`、`apps/web/src/api.ts`、`apps/web/src/styles.css`）：新增 `GET/POST /api/settings/sandbox` 与 `POST /api/settings/sandbox/test`；在 `Settings → Sandbox` 展示实时后端就绪状态、总开关、文件系统/网络/额外读写路径配置、按 Workspace/Profile 覆盖策略与一键 `Test sandbox` 内核级 6 项自检清单，适配 Light/Dark 与 `390px` 窄屏。

已以 `git merge --no-ff` 合入本地 `develop`（`8ab669b`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在 `develop` 通过功能验证器 `npm run verify:feature -- F48`（4/4，覆盖三层覆盖/环境变量脱敏/多类 fail-closed 启动失败、macOS Seatbelt 真实内核写/读/symlink/`PI_DATA_DIR`/跨工作区/网络隔离、Host+Pi Durable 重启持久化与缺二进制 fail-closed 零宿主执行、以及 Chrome `Settings → Sandbox` 在线自检/保存刷新恢复与 `390px` 零横向溢出）与 `npm run test:cli`（2/2，Bun 单文件 `oma` 产物编译与运行），并完成 `tests/guardrails-and-trace-export.test.mjs`、`tests/agent-delegation.test.mjs`、`tests/themes.test.mjs` 回归（9/9）。未验证条件：真实外部大模型在开启 OS Sandbox 下的日常多轮编码体验，以及非 macOS 平台的后端实现（已拆至 #104、#105）；待在 `develop` 进行人工 UAT。

## 2026-12-15 · 对齐 Profile 记忆弹窗控件（F45）

Profile 记忆弹窗的 `Add memory` 按内容定宽，分类筛选复用 daisyUI 小尺寸下拉框，与搜索框同为 32px。Settings → Memory 的共享列表采用相同布局。

已合入本地 `develop`（`6436214`）。任务分支与 `develop` 均通过类型检查、Lint、构建、`git diff --check` 和 Memory 专项测试（4/4）。`develop` 的 F45 覆盖按钮尺寸、筛选和清除筛选、390px 弹窗布局。待人工 UAT，远程 Memory 验证使用模拟服务。

## 2026-12-15 · 简化 Settings → Memory 操作（F45）

本地后端沿用加载时的健康状态，隐藏手动连接测试。Mem0 / OpenMemory 保留保存前测试，表单内显示 `Connected` 或失败原因，编辑配置即清除旧结果。保存按钮改为 `Save memory`。

已合入本地 `develop`（`9d9e972`）。任务分支与 `develop` 均通过类型检查、Lint、构建、`git diff --check` 与 Memory 专项测试（4/4）。`develop` 已运行 `npm run verify:feature -- F45`，覆盖 Chrome 中本地测试入口隐藏、模拟 Mem0 认证失败及重试、结果清除、保存、密钥保护和 390px 布局。待人工 UAT，未连接真实 Mem0 / OpenMemory 服务。

## 2026-12-15 · 清理未发版前的历史兼容与迁移逻辑

针对尚未正式发版的本地阶段，一次性清理 4 处历史兼容与迁移代码并同步更新协议、界面、文档与测试：

- **前端插件启停简化**（`apps/web/src/plugins.tsx`）：移除已无使用方的 `defaultInstalled` 与 `ohmyagent.added-ui-plugins` 分支。
- **Automation 旧账本兼容移除**（`apps/server/automations.ts`、`packages/protocol/index.ts`、`apps/web/src/AutomationHistory.tsx`）：移除启动期从 `lastSession` 构造 `trigger: 'legacy'` 占位记录的迁移逻辑、`AutomationRun.trigger` 的 `'legacy'` 枚举值与对应 UI 特判。
- **Preferences 启动期迁移移除**（`packages/pi-adapter/preferences.ts`）：移除 `migratePreferences()`、`LegacyScoped`（旧 `workspace` 作用域）与 `legacyToolNames`（旧 `tool_search` / `classify` 工具名）迁移代码。
- **Trace `reconstructed` 旧会话标记移除**（`packages/protocol/index.ts`、`packages/pi-adapter/trace.ts`、`apps/web/src/TracePanel.tsx`）：移除 `TraceRun.reconstructed` 字段及前端 `Reconstructed` 徽章。

已以 `git merge --no-ff` 合入本地 `develop`（`e6b0582`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，以及 `tests/profile-workspace.test.mjs`（3/3）与 `tests/pi-extensions.test.mjs`（3/3）。未验证条件：依赖真实 Qwen 凭据的 `tests/automation-runs.test.mjs` 与 `tests/trace.test.mjs` 真模型对话用例未在本轮运行；待在 `develop` 进行人工 UAT。

## 2026-12-15 · #91/#94/#95/#96/#97/#98 Agent Evaluations 全生命周期能力闭环（F47）

在 #92 核心闭环（F46）基础上，全面补齐对标世界顶级 Agent 评估体系与 **Harness²** 递归优化的全生命周期能力：

- **#91 基线管理、跨配置回归对比与 Pairwise Judge**（`packages/pi-adapter/evals.ts`、`packages/pi-adapter/eval-judge.ts`、`apps/web/src/EvalCompareTab.tsx`）：支持为评测集设置/清除 Baseline（持久化在 SQLite），提供全程只读（零模型/工具调用）的双运行并排对比（Δ Pass Rate、Improved / Regressed / Unchanged、Harness Snapshot Diff 与逐用例输出对比）、版本/Grader 变更可比性自动校验，以及按需触发的 Pairwise A/B LLM Judge。
- **#94 开源数据集生态（HuggingFace Hub + JSONL/CSV）**（`packages/pi-adapter/eval-datasets.ts`、`apps/web/src/EvalImportDialogs.tsx`）：接入 HuggingFace `datasets-server` API（`/splits`、`/rows`，支持可选 HF Token 凭据托管且绝不回传明文），内置 GSM8K / HumanEval / BFCL / GAIA 精选 Benchmark 模板与字段映射预览导入；同时支持本地 JSONL / CSV 导入与导出下载。
- **#95 可靠性度量（`pass@k` / `pass^k`）、Matrix 实验与可复用 Grader 库**（`packages/pi-adapter/evals.ts`、`apps/web/src/EvalGradersTab.tsx`）：多 Trial 运行自动计算并展示 `pass@k`（能力上限）、`pass^k`（生产一致性）与 P50/P95 延迟；新增多 Profile/Team × 多 Model 的 Matrix 矩阵实验入口；新增 `Evaluations → Graders` 可复用 Grader 预设库并在用例编辑器中一键套用。
- **#96 独立 Chat Judge 模型与评测预算/并发护栏**（`packages/pi-adapter/eval-judge.ts`、`packages/pi-adapter/evals.ts`、`packages/pi-adapter/preferences.ts`）：支持在 `Eval settings`、单次 Run 或单个 Grader 中指定任意已启用的 Chat Provider/Model 作为 LLM-as-a-Judge（保留 F34 Decision Model 兜底）；新增 `maxConcurrency`（1–4）、`maxTotalTokens`、`maxDurationMs` 与 `maxCostUsd` 预算护栏，触达阈值可靠熔断并保留已完成用例与熔断原因。
- **#97 编码类工作区隔离、Outcome Grader 与人工校准**（`packages/pi-adapter/eval-isolation.ts`、`packages/pi-adapter/index.ts`、`packages/pi-adapter/evals.ts`）：支持 `none` / `temp_copy` / `git_worktree` 隔离执行策略，确保编码类评测零污染用户真实工作区；新增 `outcome` Grader（文件存在/内容匹配/验证命令退出码与 Git diff 摘要）；支持报告内人工逐用例覆写 Pass/Fail 与备注，自动计算并持久化 **Human–Judge 一致率**。
- **#98 Harness² 风格动态 Harness 递归优化（Propose–Probe–Compose）**（`packages/pi-adapter/eval-judge.ts`、`packages/pi-adapter/evals.ts`、`apps/server/evals.ts`、`apps/web/src/EvalCompareTab.tsx`）：从含失败用例的 Eval Run 一键触发 **Propose** 生成 Profile 指令改进提案与理由，通过 **Probe** 在不修改原 Profile 的隔离快照下执行对照运行，并在对比验证后一键 **Compose**（`Apply to Profile` 或 `Save as new Profile`）并沉淀持久化 **Reflection Log**。

已以 `git merge --no-ff` 合入本地 `develop`（`124d880`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，并在 `develop` 串行通过功能验证器 `npm run verify:feature -- F46`（2/2）与 `npm run verify:feature -- F47`（3/3，覆盖 HF Hub 模拟服务与 Token 保护、JSONL/CSV 导入导出、独立 Chat Judge 与 Token 预算熔断、`pass@k`/`pass^k` 与 Matrix 及 Grader 预设、`temp_copy` 零污染隔离与 Outcome Grader 及人工一致率校准、Baseline/Compare/可比性/Pairwise Judge、Harness² Propose–Probe–Compose 重启持久化，以及 Chrome 4 标签页与 `390px` 窄屏零横向溢出）。未验证条件：连接公网真实 `datasets-server.huggingface.co`、真实多 Provider 大规模 Matrix 运行及真实 Git 仓库 `git_worktree` 隔离场景待在 `develop` 进行人工 UAT。

## 2026-12-15 · #99 自主运行优先 Guardrails 护栏体系 & #93 Tracing 开放导出（JSONL / OpenTelemetry OTLP）

- **四层自主护栏引擎**（`packages/pi-adapter/guardrails.ts`、`packages/pi-adapter/redaction.ts`、`packages/protocol/index.ts`）：基于 Pi Durable 原生 Hooks 实现默认宽松自主、边界刚性、零频繁人工打断的四层护栏（支持 `autonomous` 默认 / `audit` / `strict` 三档预设与可配置阈值）：
  - **Tool Input（`ToolTask.beforeTool`）**：拦截不可逆宿主破坏命令（`rm -rf /`、清空 `~`/`.ssh`、强推 `main/master` 等）、限制宿主敏感凭据路径（`~/.ssh`、`~/.aws`、`~/.gnupg`、`/etc/shadow` 等）、对外部 MCP/HTTP 工具参数中的明文凭据在自主模式下自动 `redact`（严格模式 `block`），常规工作区读写/命令零摩擦通过；
  - **Tool Output（`ToolTask.afterTool`）**：自动脱敏工具输出（含 `structuredOutput`）中的高置信度密钥/Token 防入模型上下文，并对外部工具返回中的疑似 Prompt Injection 记录告警且附非破坏性安全提示；
  - **Loop / Runaway Tripwire（`GenerationTask.afterTools`）**：检测同一工具连续失败的 Doom Loop，达到 `steer` 阈值（默认 3 次）自动注入一次纠偏引导，达到 `tripwire` 阈值（默认 5 次）返回 `{ terminate: true }` 优雅止损；
  - **Output Self-Heal（`GenerationTask.onYield`）**：检测最终回复草稿中的明文密钥/私钥，自动触发至多 `maxOutputSelfHeals`（默认 1 次）无人工介入自修重写；同时增强 `packages/pi-adapter/redaction.ts` 对独立密钥前缀（`sk-`/`ghp_`/`AKIA`/私钥/`Bearer`）的统一脱敏。
- **Trace 护栏整合、脱敏 JSONL/JSON 导出与 OTLP 遥测**（`packages/pi-adapter/trace.ts`、`packages/pi-adapter/telemetry.ts`、`packages/pi-adapter/index.ts`、`apps/server/host.ts`）：
  - 持久化 `GuardrailEventEntry` 直接投影为 Trace `guardrail` 步骤（含 Team 与 `delegate_agent` 子代理 `seat` 归因）；
  - 新增只读导出端点 `GET /api/sessions/:id/trace/export?run=<id>&format=jsonl|json`（强制脱敏、零模型/工具调用）；
  - 基于 `@earendil-works/pi-telemetry` 实现 OTLP/HTTP（JSON）导出适配器并接入 `Harness.open()`，支持 Settings 或 `OTEL_EXPORTER_OTLP_*` 环境变量配置，默认关闭（零请求）、写保护自定义鉴权头不回传明文、远端异常严格非阻塞。
- **前端界面**（`apps/web/src/TracePanel.tsx`、`apps/web/src/ControlPage.tsx`、`apps/web/src/api.ts`、`apps/web/src/App.tsx`、`apps/web/src/plugins.tsx`）：Trace 面板新增 `Guardrails` 筛选与一键 `Export` 按钮；`Settings → Conversation` 新增 **Guardrails** 配置表单；`Settings → General` 新增 **OpenTelemetry (OTLP) export** 配置区。

已以 `git merge --no-ff` 合入本地 `develop`（`63ab924`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，以及 `node --test tests/guardrails-and-trace-export.test.mjs tests/agent-delegation.test.mjs tests/retry-policy.test.mjs tests/turn-limits.test.mjs`（7/7，覆盖四层护栏阻断/脱敏/Doom-loop steer+tripwire/onYield 自修、Trace 护栏投影、JSONL/JSON 脱敏只读导出、重启持久化、OTLP 默认关闭/开启上报/断连非阻塞，以及 Agent-as-Tool、Retry policy Chrome UI 与 Team 回归）。未验证条件：对接公网真实 OTLP 收集器（如 Langfuse / Arize Phoenix / Jaeger）及真实大模型触发护栏的端到端体验待在 `develop` 进行人工 UAT。

## 2026-12-15 · #81 收敛 Plugins 标签页与 WebUI Cordis 插件边界

盘点原 `Plugins → Plugins` 标签页（12 个硬编码于 `apps/web/src/builtins.tsx` 的纯前端 Cordis UI 插槽模块）并对照 DeepSeek Harness 全栈插件模型与 `HIDDEN_BUNDLES` 策略，明确内部前端解耦机制与面向用户的 Agent 运行时扩展边界：

- **保留内部架构、移除 UI 插件目录**：前端继续使用 Cordis `uiSlots` 管理组件插槽，但移除用户可见的 `Plugins` 子标签页（`PluginsPage`）及无意义的面板“卸载”交互（`reply-actions`、`skills`、`automations`、`integrations` 改为常驻），并清理 `.plugin-card` / `.plugin-option-card` 废弃样式。
- **Plugins 页面聚焦运行时扩展**：侧栏一级入口保留 `Plugins`（`?page=plugins`），内部直接以 **Extensions**（默认首标签，Pi Extensions）、**Skills**、**MCP servers**、**Commands** 四个标签页呈现。
- **Developer tools（Trace）迁入 Settings → General**：在 `Settings → General` 新增默认开启的 `Developer tools`（`Show chat Trace`）开关并经 `localStorage` 持久化，同步更新 `docs/DESIGN.md`、`docs/DECISIONS.md`、`docs/capability-terminology.md`、`docs/trace-product-spec.md` 与浏览器测试。

已以 `git merge --no-ff` 合入本地 `develop`（`a4d7d13`、清理补充合并见最新提交）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，以及 `tests/pi-extensions.test.mjs`（3/3，覆盖 `?page=plugins` 默认落到 `Extensions`、4 个标签页边界、零 WebUI 内部卡片、以及 `Settings → General → Show chat Trace` 默认开启与开关持久化）、`tests/catalog-visibility.test.mjs`（2/2）、`tests/themes.test.mjs`（1/1）与 `Chrome restores query navigation`（1/1）。未验证条件：依赖真实 Qwen 凭据的 `tests/trace.test.mjs` 真模型对话用例未在本轮运行；待在 `develop` 进行人工 UAT。

## 2026-12-15 · #92 Agent Evaluations 核心闭环：评测数据集、多维度 Grader 与持久化批量运行（F46）

建立产品级 Agent Evaluations 核心闭环，并为后续全生命周期演进（#91 基线对比、#94 HuggingFace/JSONL 数据集生态、#95 `pass@k`/`pass^k` 与实验矩阵、#96 独立 Judge 模型与预算护栏、#97 环境隔离与人工校准、#98 Harness² 风格动态优化）在协议与持久化模型中预留 `datasetVersion` / `caseVersion`、`trials` / `trialIndex`、`harness` 不可变快照与 `budget` 字段：

- **协议与 SQLite 持久化引擎**（`packages/protocol/index.ts`、`packages/pi-adapter/evals.ts`、`packages/pi-adapter/index.ts`）：
  - 基于 Pi Durable `sessions.sqlite` 文档原语（`EvalDatasetsDoc`、`EvalRunIndexDoc`、`EvalRunDoc`）实现原子持久化，天然兼容 Node `node:sqlite` 与 Bun `bun:sqlite`。
  - 实现三类多维度 Grader：**确定性断言**（`contains`、`not_contains`、`regex`、`json_schema` 与受控工作区 `command` 退出码）、**轨迹与行为断言**（基于 Pi Durable Trace 检查 `requiredTools`、`forbiddenTools`、`zeroToolErrors`、`maxTurns`、`maxDurationMs`、`maxTotalTokens`）、以及 **LLM-as-a-Judge**（直接复用 F34 Decision Model 输出 `bool` / `score` / `choice` 结构化评分与理由；未配置时明确标记 `skipped`）。
  - 批量运行在标记 `internal: true` 的隔离内部子会话中执行（零污染主聊天侧栏），支持停止、Host 重启自动恢复，并提供只读 `evalCaseTrace` 查看历史 Trace（零模型/工具调用）。
- **REST API 与一键沉淀**（`apps/server/evals.ts`、`apps/server/host.ts`）：
  - 新增 `/api/evals/datasets`、`/api/evals/datasets/:id/cases`、`/api/evals/datasets/:id/cases/from-session`、`/api/evals/feedback-candidates`、`/api/evals/runs`、`/api/evals/runs/:id/{stop,delete}` 与 `/api/evals/runs/:id/cases/:caseId/trace`。
- **Evaluations 侧栏入口与前端界面**（`apps/web/src/EvaluationsPage.tsx`、`apps/web/src/SaveToEvalDialog.tsx`、`apps/web/src/SidebarPanels.tsx`、`apps/web/src/builtins.tsx`、`apps/web/src/ReplyActions.tsx`、`apps/web/src/TracePanel.tsx`、`apps/web/src/styles.css`）：
  - 侧栏新增一级入口 **Evaluations**（Cordis 内置插件），沿用 `.app-tabs`（`Datasets` / `Runs`）与 DeepSeek Harness Tonal Minimalism 视觉规范，支持数据集与三类 Grader 可视化编辑、批量运行发起与实时进度轮询、报告汇总与只读 Trace 弹窗；同时在聊天回复操作栏（F20）与 Trace 顶栏新增一键 **Save to eval dataset** 入口。

已以 `git merge --no-ff` 合入本地 `develop`（`1c5c120`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在 `develop` 通过功能验证器 `npm run verify:feature -- F46`（2/2，覆盖确定性/轨迹/决策模型三类 Grader、未配置决策模型跳过提示、隔离内部会话零侧栏污染、Host 重启后报告与只读 Trace 零模型/工具调用、聊天反馈一键导入及 Chrome 桌面/`390px` 窄屏无横向溢出）。未验证条件：真实公网 Provider 与真实 OpenRouter Decision Model 批量评测及 Team 模式多成员 Eval 运行待在 `develop` 进行人工 UAT。

## 2026-12-15 · #84 Agent Profile 可选 Memory 能力、可插拔后端与 `search_tools` 延迟发现（F45）

对标 Claude Code（`MEMORY.md` 渐进式披露 + `tool_search` 延迟加载）、OpenClaw（Local-First Markdown + SQLite FTS5）、Hermes Agent（Per-Profile 隔离）与 Mem0/OpenMemory REST 生态，完成 Agent Profile 可配置、可管理、零冗余的持久化 Memory 体系（架构文档见 [memory-architecture.md](memory-architecture.md)）：

- **可插拔 `MemoryBackend` 适配器与双运行时支持**（`packages/pi-adapter/memory.ts`、`packages/protocol/index.ts`、`packages/pi-adapter/preferences.ts`）：
  - **`local`（默认零配置）**：以 `<PI_DATA_DIR>/memories/<profileId>/*.md`（YAML frontmatter）+ 自动维护的 `MEMORY.md` 索引为事实来源，配套 `<PI_DATA_DIR>/memory-index.sqlite` 内嵌 SQLite FTS5 BM25 + 中英文/CJK 混合检索（同时兼容 Node `node:sqlite` 与 Bun `bun:sqlite`，支持手工编辑 Markdown 增量同步与严格路径穿越防护）。
  - **`mem0`（成熟方案集成）**：实现标准 Mem0 REST API v1 适配器，支持 Mem0 Platform（`https://api.mem0.ai`）与本地/自部署 OpenMemory 服务；以 `agent_id = "ohmyagent:<profileId>"` + `user_id` 强制隔离 Profile，API Key 仅存于 Host `preferences.json` 且绝不回传明文，网络超时与错误经脱敏后优雅降级。
- **Per-Profile 显式控制、延迟工具发现与强隔离**（`packages/pi-adapter/index.ts`、`packages/pi-adapter/project.ts`、`apps/server/profiles.ts`）：
  - 新增 `snake_case` 动宾工具 `search_memory`（Layer 1/2 卡片与摘要）、`read_memory`（Layer 3 按需全文）、`save_memory`、`delete_memory`；Profile 默认关闭 Memory（零工具注册、零提示词注入、零读写）；启用时默认采用 `deferred` 模式（Pi Durable `deferred: true` + 自动启用 `search_tools` 按需发现，零首轮 Schema 冗余），亦可按需切换为 `direct` 直接加载。
  - 普通聊天、Team 成员与 Delegated 子代理均通过 Pi Durable 会话级 `ProfileScope` 强制绑定 `profileId` 与 `memoryEnabled`，杜绝跨 Profile 读写覆盖；关闭开关保留历史记忆数据不静默销毁。
- **配置与管理界面及 REST API**（`apps/server/control.ts`、`apps/web/src/MemoryPanel.tsx`、`apps/web/src/ProfilesPage.tsx`、`apps/web/src/ControlPage.tsx`、`apps/web/src/styles.css`）：
  - 新增 `/api/memory/{settings,test}` 与 `/api/memory/profiles/:profileId/{entries,entries/:entryId/delete,clear}` 端点。
  - `Profiles → New/Edit profile → Memory` 标签页支持按 Agent 开关 Memory 并选择 `deferred` / `direct` 发现模式，卡片展示记忆状态并提供大脑图标一键打开该 Profile 的 **Memories** 管理弹窗；`Settings → Memory` 提供后端切换、连通性测试（`Test connection`）及跨 Profile 搜索/分类筛选/增删改清的完整记忆管理体验，完整适配 Light/Dark 与 `390px` 窄屏。

已以 `git merge --no-ff` 合入本地 `develop`（`942a2a0`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在 `develop` 通过功能验证器 `npm run verify:feature -- F45`（4/4，覆盖 Local Markdown + FTS5 中英文检索/手动同步/路径穿越与 Profile 隔离、Mem0 REST 适配器隔离与脱敏降级、Pi Durable 开关/延迟 `search_tools` 发现/跨会话与 Host 重启持久化/跨 Profile 拒绝越权、以及 Chrome Desktop/`390px` 窄屏全流程 E2E）与 `npm run test:cli`（2/2，Bun 单文件 `oma` 产物编译与运行），并完成 `test:profile-tools-groups`（5/5）、`test:profile-workspace`（3/3）、`test:catalog-visibility`（2/2）与 `test:themes`（1/1）回归。未验证条件：公网 Mem0 Platform（`https://api.mem0.ai`）真实账号联调及真实外部 LLM 自主触发 `search_tools → save_memory/search_memory` 长对话体验待在 `develop` 进行人工 UAT。

## 2026-12-15 · #90 Agent-as-Tool 子代理动态委派（与 Team 共享 Pi Durable 子会话原语）

- **统一子会话委派底层**（`packages/pi-adapter/delegation.ts`、`packages/pi-adapter/team.ts`、`packages/pi-adapter/index.ts`）：抽离共享的 `ChildConversationSetup` 与 `runChildConversation()`，将静态可视化编排（**Team**）与聊天对话式动态委派（**Agent-as-Tool**）统一到同一套 Pi Durable owned 子会话原语（`tx.createConversation({ ownership: { kind: 'task', taskId } })` + `replay: 'safe'`）。保留用户按需启用社区 `pi-subagents` 扩展的自由，同时由 ohmyagent 原生实现与 Profile、自定义模型、MCP、SQLite 崩溃恢复及 Library 深度打通的动态委派。
- **新增内置 `snake_case` 动宾工具与防递归机制**：提供 `list_agents`（发现可用 Agent Profile 及其描述与能力概要）与 `delegate_agent`（按 Profile 名称或 ID 委派自包含子任务；单轮多调用天然并行；子会话自动剥离委派工具防止无限递归；父会话 Stop 级联中止子会话；Host 重启通过 `ownerTaskId` 复用原已建子会话而不重复执行）。在 `packages/protocol/index.ts` 抽离 `DEFAULT_AGENT_PROFILE` 作为单一事实来源，并将 `delegate_agent` 加入 `DEFAULT_PROFILE_TOOLS` / `PROFILE_TOOLS`。
- **Trace、聊天投影、文件归因与 Profile UI 集成**（`packages/pi-adapter/trace.ts`、`packages/pi-adapter/project.ts`、`apps/web/src/profile-tools.ts`、`docs/DESIGN.md`）：普通聊天 Trace 自动展开被委派子会话的 `member` 与内部模型/工具步骤并汇总 Token 用量；聊天过程展示 `List agents` 与 `Delegate to · <agent>` 摘要；子会话写入的工作区文件自动归因到父会话的 **Chat files → Output** 与 **Library**；Profile 编辑器 `Tools` 标签页新增 **Delegation** 分组支持按 Profile 开关。

已以 `git merge --no-ff` 合入本地 `develop`（`bfa45ed`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，以及 `node --test tests/agent-delegation.test.mjs tests/profile-tools-groups.test.mjs tests/turn-limits.test.mjs tests/profile-workspace.test.mjs`（11/11，覆盖 `list_agents`、并行 `delegate_agent`、递归防护、Profile 权限边界、未知 Profile 错误处理、Host 重启幂等恢复、Trace 展开与 Token 汇总、Chat files/Library 归因、Team 共享原语回归及 Chrome Profile Tools 分组 E2E）。未验证条件：依赖真实外部 LLM 自主决定多 Profile 委派的对话场景待在 `develop` 进行人工 UAT。

## 2026-12-15 · #89 Skills 注册中心配置、官方 Index、skills.sh 与应用内安装/卸载

- **协议与持久化**（`packages/protocol/index.ts`、`apps/server/skills.ts`）：为 `SkillDiscoveryPolicy` 扩展 `installTarget`（默认 `agents-user` 即 `~/.agents/skills`，可选 `agents-workspace`）与 `registries`（默认内置 `Official Index` 与 `skills.sh`，支持自定义 HTTP(S) JSON 注册中心 URL）。
- **服务端能力**（`apps/server/skill-registry.ts`、`apps/server/control.ts`）：新增 `GET /api/skills/registry`、`POST /api/skills/registry/install`、`POST /api/skills/registry/uninstall`。内置离线可用的 `Official Index`；接入 `skills.sh` 搜索与 `npx skills add` 安装；支持自定义 JSON 索引；同名技能冲突返回 `409 Conflict` 不静默覆盖；安装到全局 `~/.agents/skills` 时自动确保该目录已在发现列表中生效；单个注册中心网络异常仅返回非阻塞告警，不影响本地已安装技能。
- **前端界面**（`apps/web/src/SkillDiscoverySettings.tsx`、`apps/web/src/LibraryPages.tsx`、`apps/web/src/styles.css`）：`Settings → Skill discovery` 新增 **Skill registries** 配置区（默认安装目录选择、内置/自定义注册中心开关与增删改）；`Plugins → Skills` 新增 `Installed` / `Discover` 视图切换，区分 Official / skills.sh / Custom 来源徽标并支持一键安装与卸载。

已以 `git merge --no-ff` 合入本地 `develop`（`96ffa7c`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check` 及 `node --test tests/skill-registry.test.mjs`（1/1）。未验证条件：公网 `skills.sh` 真实搜索与 `npx skills add` 依赖外网环境，待在 `develop` 进行人工 UAT。

## 2026-12-15 · SemVer 2.0.0 版本管理与 Tag 驱动发布体系（含预发布通道，F44）

全面升级 ohmyagent 版本治理与发布基础设施，消除此前 `package.json`（`0.1.0`）与 CI `0.1.$GITHUB_RUN_NUMBER` 分裂导致的版本倒退隐患，建立对标顶级开源项目的工程化发布体系：

- **单一版本事实来源与 SemVer 2.0.0（含预发布）**：将 `package.json` 与 `package-lock.json` 对齐至已发布的 `0.2.0`；新增 `release/semver.ts` 实现完整 SemVer 2.0.0 解析、比较与升版（`patch`/`minor`/`major`/`prepatch`/`preminor`/`premajor`/`prerelease`/`graduate` 与显式版本）；升级 `release/cli.ts` 支持 `oma update --pre` 预发布通道及从预发布平滑升级至稳定版；更新 `scripts/build-distribution.mjs` 支持预发布版本号并同步产出 `.sha256` 与 `SHA256SUMS.txt`。
- **标准化发版工具与一键安装脚本**：新增 `scripts/release.mjs`（`npm run release -- <target> [--dry-run|--push|--local-publish]`），自动完成分支与干净工作区守卫、质量门禁、`package.json`/`package-lock.json` 同步升版、`CHANGELOG.md`（Keep a Changelog）`[Unreleased]` 冻结（空时自动按 Conventional Commits 归类）、annotated tag 打标与 GitHub Release 预发布/稳定版通道自动区分；新增 POSIX `scripts/install.sh` 一键安装脚本（支持默认稳定版、`OMA_PRERELEASE=1`、`OMA_VERSION=...` 及解包前强制 SHA-256 校验）。
- **CI 与 Release 解耦及治理文档升级**：拆分为 `.github/workflows/ci.yml`（`ubuntu-latest` 监听 `develop`/`main` 快速验证，绝不发版）与 `.github/workflows/release.yml`（仅监听 `v*.*.*` Tag 或 `workflow_dispatch`，强校验 `tag === v${package.json.version}` 并从 `CHANGELOG.md` 提取 Release Notes）；新增根目录 `CHANGELOG.md` 与 `docs/RELEASE.md`，并同步更新 `AGENTS.md`、`docs/git-workflow.md`、`README.md` 与 `docs/features.md`（F44）。

已以 `git merge --no-ff` 合入本地 `develop`（`52d8eaf`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run validate:themes`、`npm run build`、`git diff --check`，并在 `develop` 串行通过功能验证器 `npm run verify:feature -- F44`（5/5，覆盖 SemVer 2.0.0 优先级、SSOT 同步、`scripts/release.mjs` 隔离仓库全生命周期 `preminor → prerelease → graduate` 与 `scripts/install.sh` 稳定/预发布/指定版本/防篡改）、`npm run verify:feature -- F43`（2/2）与 `npm run verify:feature -- F29`（1/1，新增 `0.0.0 → 0.0.1-rc.1 → productionVersion` 的 `oma update --pre` 与稳定版毕业全链路验收）。未验证条件：新 `.github/workflows/ci.yml` 与 tag 触发的 `.github/workflows/release.yml` 待推送远端并在真实 GitHub Actions 环境首次实测验证；交付用户在 `develop` 做 UAT。

## 2026-12-15 · Library Markdown 交付物渲染修复与 YAML Frontmatter 结构化展示

修复 Library 预览无 `.md` 后缀的 Markdown 交付物（如通过 `publish_artifact` 发布的 `OmniData 前端设计审查与改进报告（frontend-design）` 或 Team 交付物）时直接显示原文的问题：`packages/pi-adapter/artifacts.ts` 新增 `looksLikeMarkdown()`，对无显式纯文本/代码后缀的产物按内容结构（Frontmatter、标题、围栏代码块、GFM 表格、链接、列表/引用/强调组合）以及 `team` 来源识别为 `markdown`；`packages/pi-adapter/index.ts` 下载无扩展名的 Markdown 产物时自动使用 `.md` 后缀（纯文本仍保留 `.txt`）。

预览渲染（`apps/web/src/markdown-frontmatter.ts`、`ArtifactContents.tsx`、`styles.css`）新增文档头部 YAML Frontmatter 解析：有效映射字段以独立结构化元数据表（数组值渲染为标签胶囊）展示在正文上方，非标准 YAML 降级为独立 YAML 块，避免与正文标题粘连；同时补齐 BOM 剥离、引用块/分隔线样式与 Mermaid 图表预览，底部 `Copy` 与 `Download` 继续保留包含 Frontmatter 在内的原始 Markdown 文本。

已以 `git merge --no-ff` 合入本地 `develop`（`8d2a2b9`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、新增 `npm run test:artifact-markdown`（2/2，覆盖无后缀 Markdown 识别、Frontmatter 表格/YAML 降级、BOM 剥离、原文复制与 `.md`/`.txt` 下载）、`npm run test:typography`（1/1）、`npm run test:mermaid`（1/1）与 `npm run test:themes`（1/1），并在 Chrome 完成 Light/Dark 截图核验。未验证条件：依赖真实外部模型调用的 `tests/artifacts.test.mjs` 未在本轮运行；待在 `develop` 进行人工 UAT。

## 2026-12-15 · #80 Bun 单文件独立 CLI 与 `oma webui` 启动体验（F43 / F29）

完成方案 A 技术 PoC 验证并全面重构独立分发架构，使用 Bun `bun build --compile --minify` 将 Host、Pi Durable、SQLite 适配层、CodeMode QuickJS Worker 与 Vite 前端构建产物打包为单个可执行文件 `oma`（`dist/release/oma` 约 72 MB，发布压缩包 `ohmyagent-<version>-darwin-arm64.tar.gz` 约 26 MB，构建耗时 ~1.5s），移除旧版打包 Node 22 与 `node_modules` 的过渡方案，同时保持开发态 Node >=22.19 全量兼容：

- **双运行时薄适配层**：新增 `packages/pi-adapter/sqlite.ts`（Bun 下基于 `bun:sqlite` 实现 `chord/sqlite` `SqliteDatabase` 接口，与 Node `node:sqlite` 数据库文件双向互通）、`packages/pi-adapter/codemode-worker.ts`（作为独立 Bun entrypoint 编译，保持 QuickJS WASM 运行在真实 Worker 线程中）；升级 `packages/pi-adapter/pi-extension-bridge.ts`，在 Bun 下通过 `Bun.plugin` `build.module` 注册内存 shim 模块并原生加载外部 `.ts`/`.js` 社区扩展（无需 `jiti` 或磁盘 shim）；抽离 `apps/server/host.ts` 导出 `startHost()` 支持嵌入式前端资产的 `ETag`/`304` 静态服务。
- **顶级 CLI 体验**：新增 `release/cli.ts` 与 `release/open-browser.ts`，提供 `oma webui` 主命令（同时支持无子命令 `oma` 快捷启动与 `ohmyagent` 别名），启动本地回环 WebUI、输出可访问地址并按策略自动在默认浏览器打开（支持 `--port`、`--host`、`--no-open`、`--open`、`--data-dir`、`--verbose`、`OMA_NO_OPEN=1`、`install`、`update`、`uninstall`、`--help`、`--version`、端口占用与参数错误提示及 `SIGINT`/`SIGTERM` 优雅退出）。同步更新 `scripts/build-distribution.mjs`、`.github/workflows/release.yml`、`README.md`、`docs/distribution-research.md`、`docs/DECISIONS.md` 与 `docs/features.md`（登记 F43）。

已以 `git merge --no-ff` 合入本地 `develop`（`0985e27`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，在 `develop` 串行通过功能验证器 `npm run verify:feature -- F43`（2/2，覆盖单文件独立运行 `oma webui`、浏览器自动打开策略、参数与回环安全校验、`ETag`/304 嵌入式前端、真实 Chrome 加载、外部 TypeScript Pi Extension 与 CodeMode QuickJS Worker 全链路执行及 `SIGINT` 0 退出）与 `npm run verify:feature -- F29`（1/1，覆盖打包产物清洁度、安装、Chrome 聊天与 Mermaid 渲染、端口冲突拦截、SHA-256 自更新校验与卸载保留用户数据），并完成 Node 态 `test:pi-extensions`（3/3）、`test:catalog-visibility`（2/2）与 `test:retry-policy`（2/2）回归。未验证条件：`darwin-x64`、`linux-x64`、`linux-arm64` 跨平台产物与真实公网 GitHub Releases `oma update` 尚未在对应平台实测（已在 `README.md` 明确标注仅 `darwin-arm64` 已验证）；真实桌面交互自动弹出系统默认浏览器待在 `develop` 人工 UAT 复验。

## 2026-12-15 · Profile MCP 标签页按连接状态分组与视觉统一

审查并优化 Agent Profile 编辑器 `MCP` 标签页（`apps/web/src/profile-tools.ts`、`ProfilesPage.tsx`、`styles.css`）：新增 `groupProfileMcpServers()`，将已配置 MCP 服务按 **Connected**（就绪，显示绿色状态点与工具数）与 **Not connected**（未连接/连接中/错误，显示状态点、状态文案与错误提示，保持展开便于预选）分组展示，已删除的历史绑定归入 **Unavailable** 组便于取消勾选清理；同步修正旧文案 `"Integrations"` 为 `"Plugins → MCP servers"`，透出全局 MCP 配置告警，并清理已废弃的 `.profile-resource-list` 样式，使 `Tools`、`Skills`、`Extensions`、`MCP` 四个资源标签页视觉与交互完全统一。

已以 `git merge --no-ff` 合入本地 `develop`（`de13cf5`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`npm run test:profile-tools-groups`（5/5，新增 MCP 分组单测与 Chrome 跨组勾选/删除清理 E2E）、`npm run test:mcp-edit-delete`（2/2）、`npm run test:profile-workspace`（3/3）与 `npm run test:themes`（1/1），并在 Chrome 完成 Light/Dark 截图核验。未验证条件：依赖真实外部 MCP 服务断连重连场景待本地 `develop` 人工 UAT 复验。

## 2026-12-15 · #82 统一 New Chat / Chat detail 的 Profile 与 Workspace 顺序 & #83 侧栏置顶图标斜置优化

- **#82**：调整 `apps/web/src/App.tsx` 中 New Chat 顶部的 `.hero-workspace` 顺序，改为先展示 **Profile** 选择器、再展示 **Workspace** 选择器，与 Chat detail 顶栏右侧（`.topbar-profile` → `.topbar-workspace`）保持一致；仅调整展示顺序，不改变选择、绑定或导航行为。同步更新 `tests/profile-workspace.test.mjs` 并显式断言 `.hero-workspace select` 的顺序为 `['Agent profile', 'Workspace']`。
- **#83**：评估侧栏会话置顶图标（`lucide-react` 的 `Pin`，15px 垂直渲染），垂直图钉在小尺寸下辨识度弱于主流桌面/Web 应用常见的斜置图钉；决定更换为 45° 斜置样式，在 `apps/web/src/styles.css` 为 `.session-record .session-pin svg` 增加 `transform: rotate(45deg)`，保留未置顶（`fill="none"`）与已置顶（`fill="currentColor"`）的清晰区分及既有置顶排序与持久化行为。

已以 `git merge --no-ff` 合入本地 `develop`（`28bd8e0`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`，以及 `npm run test:profile-workspace`（3/3）与 `npm run test:sidebar-running`（2/2）。未验证条件：无；待在 `develop` 进行人工 UAT。

## 2026-12-15 · Profile Skills / Extensions 去工作区绑定与分组展示

移除 Agent Profile 编辑器 `Skills` 与 `Extensions` 标签页的 `Skill source` / `Extension source` 工作区下拉选择，使 Profile 定义彻底保持工作区无关：`packages/pi-adapter/index.ts`（`visibleSkills`）与 `packages/pi-adapter/pi-extension-bridge.ts`（`selectForProfile`）改为默认自动发现并加载当前会话工作区内的本地 Skills（`.pi/skills`、`.agents/skills`）和工作区 Extensions（`.pi/extensions`），同时保持跨工作区严格隔离；Profile 的 `skillIds` / `extensionIds` 专注管理全局资源关联。

界面（`apps/web/src/profile-tools.ts`、`ProfilesPage.tsx`、`styles.css`）复用 `Tools` 标签页分组卡片样式：`Skills` 按 **Pi skills**（`~/.pi/agent/skills`）、**Shared skills**（`~/.agents/skills` 及用户技能目录）与 `Other skills` / `Unavailable` 分组展示；`Extensions` 将提供工具的扩展突出展示在 **Tool extensions**（显示工具数量），将 `0 tools` 的事件钩子/Pi CLI 脚本（如本地 `~/.pi/agent/extensions/` 下的 `profile`、`turn-timer`、`orca-*`）归入默认折叠的 **Hooks & CLI scripts**（若已勾选则自动展开），并省略未选中的 `tui-only` / `error` 扩展以减少噪音。

已以 `git merge --no-ff` 合入本地 `develop`（`e209096`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、`npm run test:profile-tools-groups`（4/4）、`npm run test:profile-workspace`（3/3）、`npm run test:pi-extensions`（3/3）、`npm run test:catalog-visibility`（2/2）与 `npm run test:themes`（1/1），并在 Chrome 完成 Skills 与 Extensions 折叠/展开及 Light/Dark 视觉核验。未验证条件：依赖真实 Qwen 凭据的真模型对话用例未在本轮运行；待在 `develop` 进行人工 UAT。

## 2026-12-15 · #87 Profile Tools 标签页按功能分组展示

优化 `Profiles` 新建/编辑弹窗的 `Tools` 标签页展示：新增 `apps/web/src/profile-tools.ts` 对 `PROFILE_TOOLS` 进行盘点与单主类分组，按 **Read**（`read`、`grep`、`find`、`ls`）、**Write**（`write`、`edit`）、**Script**（`bash`、`codemode`）、**Discovery**（`search_tools`）与 **Models**（`Image generation`、`Decision model`，附 `CodeMode` 与 `Settings → Models` 提示）五个功能组渲染，并将未来新增的未分类工具自动兜底归入尾部 `Other` 组（空组不渲染），确保 11 个内置工具不遗漏、不重复且跨类归属清晰。仅调整展示与选中态视觉区分，不改变默认启用集合（`DEFAULT_PROFILE_TOOLS`）、权限语义或保存逻辑。

已以 `git merge --no-ff` 合入本地 `develop`（`1d36dde`）。在任务分支与 `develop` 均通过 `npm run check`、`npm run lint`（0 warnings / 0 errors）、`npm run build`、`git diff --check`、新增 `npm run test:profile-tools-groups`（2/2，覆盖分组完备性/去重/未分类 `Other` 兜底、默认选中态一致性、跨组勾选保存与重载持久化、`390px` 窄屏无横向溢出）以及 `test:profile-workspace`（3/3）、`test:catalog-visibility`（2/2）、`test:themes`（1/1）与 Pi Durable Profile 绑定用例，并在 Chrome 完成 Light/Dark/窄屏截图核验。未验证条件：依赖真实 Qwen 凭据的 `tests/profiles.test.mjs` 真模型对话用例未在本轮运行；待在 `develop` 进行人工 UAT。

## 2026-12-12 · Plugins Skills / Extensions 隐藏与 Show hidden 过滤（F42）

为 `Plugins → Skills` 与 `Plugins → Extensions` 卡片新增隐藏/恢复图标按钮（`EyeOff` / `Eye`），并在两页工具栏 `Reload` 旁新增默认关闭的 `Show hidden` 开关（显示隐藏项数量）。隐藏状态持久化在 `preferences.json` 的 `hiddenSkillIds` / `hiddenExtensionIds`，并通过 `POST /api/skills/visibility`、`POST /api/extensions/visibility` 与 `GET /api/{skills,extensions}?includeHidden=1` 提供查询与更新。

未选中的隐藏项默认不会出现在 `Profiles` 新建/编辑弹窗的 `Skills` 与 `Extensions` 列表中，让 Agent 配置更清爽；已选中的隐藏项在对应 Profile 编辑视图中仍保留真实名称与 `Hidden` 标记方便查看或取消勾选，且隐藏仅控制目录可见性，不禁用也不影响已有 Profile/会话的真实工具与技能执行。

类型检查、Lint（0 warnings / 0 errors）、构建、`git diff --check`、F42 验证器（2/2，覆盖 API 过滤、重启持久化、隐藏后已有 Profile 仍可正常调用扩展工具、以及 Chrome `Plugins → Skills` / `Extensions` 与 `Profiles` 隐藏/恢复闭环）与 `test:pi-extensions`、`test:profile-workspace` 回归通过。下一步在 `develop` 进行人工 UAT。

## 2026-12-12 · 侧栏会话运行中状态指示与后台完成提示

补齐全链路会话运行状态实时推送与侧栏 UI/UX 细节：`packages/protocol/index.ts` 为 `Session` 增补 `busy?: boolean` 并新增 `SessionActivity`；`packages/pi-adapter/index.ts` 在 `list()` 读取 `LiveDoc` / `TeamState` 同步初始运行态，并通过 `harness.watchTaskGraph` 实现 `watchActivity()` 监听普通聊天（`pi.generation`）与 Team（`app.team-workflow`）任务变化且仅在集合变化时发布；`apps/server/index.ts` 抽离共享 SSE 传输逻辑并新增全局 `GET /api/sessions/events`。

前端（`apps/web/src/App.tsx`、`SidebarPanels.tsx`、`styles.css`）接入全局活动流并实现完整体验闭环：运行中的会话行在左侧固定 14px 视觉槽显示相位同步、纯 CSS GPU 合成的双弧呼吸转圈（使用主题 `--accent`、零 `<svg>`、空闲会话零装饰且切换运行态时标题零横向抖动），并与右侧 Pin / `...` 操作零冲突；后台非当前会话完成后在同槽位转为绿色未读完成圆点，点击打开即时清除，当前正在阅读的会话完成则不显示未读点；折叠的工作区在有运行或未读完成会话时显示右侧汇总指示与并发数量，桌面悬停或焦点进入工作区操作区时平滑让位；折叠侧栏与移动端菜单按钮在存在后台运行或未读完成会话时显示角标提示，并完整适配 Light/Dark 多主题、`prefers-reduced-motion` 与高对比模式。

类型检查、Lint、Vite 构建、`git diff --check`、新增专项 `npm run test:sidebar-running`（2/2，覆盖并发运行 SSE/列表、转圈动画与标题零偏移、Pin 共存、折叠工作区汇总与悬停让位、折叠侧栏/390px 移动角标、后台完成圆点与点击清除、当前会话完成无多余圆点、刷新恢复、停止清理、reduced-motion）及 `session-rename-actions`、`turn-process`、`themes`、`Chrome workspace actions` 回归均通过，并在 Chrome 完成 Light/Dark/折叠态视觉截图核验。未验证条件：真实外部 Provider 长时任务与多成员 Team 并发运行待本地 `develop` 人工 UAT 复验。下一步在 `develop` 进行人工 UAT。

## 2026-12-12 · Pi Extension 自动发现、兼容桥接与 Profile 授权（F41 Phase 1）

新增社区 Pi Coding Agent Extension 自动发现与 Pi Durable 兼容桥接层：`packages/pi-adapter/pi-extension-discovery.ts` 扫描 `~/.pi/agent/extensions`、`~/.pi/agent/settings.json` 中的 npm 包（`pi.extensions`）与工作区 `.pi/extensions`；`packages/pi-adapter/pi-extension-bridge.ts` 与 `packages/pi-adapter/shims/` 通过 `jiti` 与虚拟模块别名加载 `.ts`/`.js` 扩展，将 `registerTool`（TypeBox Schema）、`tool_call` / `tool_result` / `context` / `before_provider_request` / `turn_end` / `agent_end` / `session_before_compact`、`appendEntry`（SQLite 持久化的 `ExtensionCustomEntry`）、`sessionManager.getBranch()` 与 `exec` 翻译为标准 Pi Durable `Extension`，并对 TUI-only API 优雅降级和透明标注兼容等级（`compatible` / `partial` / `tui-only` / `error`）。

前端在 `Plugins` 新增只读的 `Extensions` 目录标签页（与 `Skills` 一致：支持 `?page=plugins&tab=extensions`、搜索、重载与详情展开，不设重复开关），并在 `Profiles` 新建/编辑弹窗新增 `Extensions` 标签页与 `Default` Profile 的继承开关作为唯一能力授权入口，服务端校验并跨 Host 重启持久化。

类型检查、Lint（0 warnings / 0 errors）、构建、`git diff --check`、F41 验证器（3/3，覆盖发现与兼容评级、TypeBox 工具执行、SQLite `appendEntry` 跨重启读取、`tool_call` 拦截、Profile 权限隔离、本机 4 个真实社区扩展 `@juicesharp/rpiv-todo` / `@narumitw/pi-goal` / `pi-lens` / `pi-subagents` 无错加载，以及 Chrome `Plugins → Extensions` 无开关目录与 `Profiles` 新建/编辑扩展配置流程）、`test:profile-workspace` 与 `test:turn-limits` 回归通过。下一步在 `develop` 做人工 UAT，确认后进入 Phase 2（slash 命令桥接、`agent_before_settle → onYield`、`registerMcpServer`）。

## 2026-12-12 · LLM 自动重试与指数退避策略配置（F40）

将 Pi Durable 1.8.0 原生持久化重试与单次请求超时配置接出到偏好存储与 `Settings → Conversation`：`packages/protocol/index.ts` 新增 `RetryPolicy`、`DEFAULT_RETRY_POLICY`（默认启用、最多 `10` 次重试、初始退避 `2s`、上限 `60s`、单次请求超时可选留空）与 `LiveRetry`；`packages/pi-adapter/index.ts` 在 `Harness.open()` 通过动态 `settings: () => ({ retry, stream })` 实时生效，无需重启或额外扩展；`packages/pi-adapter/project.ts` 与 `apps/web/src/App.tsx` 在聊天区实时展示脱敏后的重试计数、倒计时与原因；`apps/server/index.ts` 新增 `POST /api/settings/retry-policy` 校验并持久化配置。

类型检查、Lint、构建、`git diff --check`、F40 验证器（2/2，覆盖默认 10 次重试、4 次连续 429/503 指数退避恢复、单次请求超时中止并自动重试、配额耗尽快速失败、关闭重试即刻失败、Host 重启持久化、Chrome 桌面/`390px` 窄屏设置编辑及聊天区实时重试提示）与 `test:turn-limits` 回归通过。未验证条件：真实公网 Provider 实际限流场景待本地 `develop` 人工 UAT 复核。下一步在 `develop` 进行人工 UAT。

## 2026-12-09 · #74 可插拔 Theme 配色框架与 Meta / Pinterest 主题（已 UAT 关闭）

抽离 `apps/web/src/themes.ts` 主题注册表并重构 `Appearance.tsx`，使新增主题只需注册元信息与 `:root[data-palette="<id>"]` 语义配色令牌，字体家族、字号、圆角与组件尺寸统一沿用 DeepSeek Harness 基准。新增适配 Light / Dark 对比度的 `Meta` 与 `Pinterest` 主题。

与议题正文的一处偏离：议题要求「更新 `Warm canvas`」（仅移除 `font-family` 覆写），实际在 UAT 后决定整体移除 `Warm canvas`，最终交付 `DeepSeek Harness`、`Meta`、`Pinterest` 三套主题。理由见 `d515c24`，并同步更新 [DESIGN 视觉](DESIGN.md#视觉)。

类型检查、Lint、构建、`git diff --check` 与 F39 验证器通过，覆盖各主题在桌面与 `390px` 窄屏下 Light / Dark 对比度、字体/尺寸一致性及刷新持久化。人工 UAT 已在 `develop`（`62aa0cc`）确认，F39 标记为 `delivered`。

## 2026-12-08 · 升级 Pi Durable 等 @earendil-works 依赖至 1.8.0

将 `package.json` 与 `package-lock.json` 中的 `@earendil-works/chord`、`@earendil-works/pi-ai`、`@earendil-works/pi-codemode`、`@earendil-works/pi-durable`、`@earendil-works/pi-mcp`、`@earendil-works/pi-schema` 从 `1.7.0` 升级至最新 `1.8.0`，并同步更新 `README.md` 中的目录版本说明。

类型检查、Lint、Vite 构建、`git diff --check` 及 15 项本地/Chrome 回归用例（`profile-workspace`、`mcp-edit-delete`、`session-rename-actions`、`slash-projection`、`turn-limits`、`mermaid`、`typography`、`profiles` 持久绑定、`teams` 布局、`workspace-actions`）全部通过。

## 2026-12-08 · #72 统一内置 Tools 命名规范

核心编码与文件动词保留短词（`read`、`write`、`edit`、`bash`、`grep`、`find`、`ls`、`codemode`），应用层扩展工具统一为 `snake_case` 动宾短语 `verb_noun`：`workspace_files` → `list_workspace_files`，`tool_search` → `search_tools`（包装 Pi Durable `createToolSearchTool`），`classify` → `classify_text`。同步更新 `PROFILE_TOOLS`、`toolActions` 摘要映射、`ProfilesPage`、`docs/DESIGN.md`、`docs/BOOTSTRAP.md`、`README.md` 与测试，并在 `migratePreferences` 中幂等迁移旧版 `tool_search` / `classify`。

类型检查、Lint、构建、`git diff --check` 及 `tests/profile-workspace.test.mjs`、`tests/turn-limits.test.mjs`、`tests/profiles.test.mjs`（迁移与 Pi Durable 绑定用例）通过。

## 2026-12-08 · #66/#67 会话标题内联编辑与侧栏悬停操作菜单

新增 `POST /api/sessions/:id/rename` 与 `SessionRename` 协议类型，支持持久化更新会话标题。Chat 顶栏 `.topbar-title-group` 支持 hover 显示编辑图标（`Pencil`）、点击进入聚焦输入框并通过右侧 `Check`（`onMouseDown` 阻止提前 `blur`）或 `Enter` 保存，失焦点击其他区域或按 `Escape` 放弃修改并恢复原标题。侧栏 `.session-record` 改用 `:is(:hover, :has(:focus-visible, .session-menu:popover-open))` 控制操作图标显隐，解决点击选中会话后常驻显示的问题，并将删除图标替换为 `...`（`Ellipsis`）下拉菜单（含 `Rename` 与 `Delete`）。

类型检查、Lint、`git diff --check` 与 F38 验证器通过，覆盖重命名接口校验、顶栏内联编辑/失焦放弃/窄屏布局、侧栏非 hover 隐藏与 `...` 菜单重命名/删除及重启持久化。

## 2026-12-08 · #65 修复自定义 slash command 聊天重复显示

`packages/pi-adapter/project.ts` 将所有 `CommandEntry`（不仅限于 `skill:`）统一折叠到对应 `user` 消息中，保留 `command` 元数据并以 `/{name} {args}` 作为用户气泡内容，不再额外投影左侧 `kind: 'command'` 记录。`apps/web/src/App.tsx` 根据 `message.command` 高亮命令令牌，普通以 `/` 开头的聊天文本不受影响。

类型检查、Lint、`git diff --check`、构建与 `tests/slash-projection.test.mjs`（2/2，覆盖长参数 `prompt` 命令、`skill:` 命令、团队条目顺序、普通文本与 Chrome 重启恢复）通过。

## 2026-12-08 · #64 Plugins → MCP servers 编辑与删除

在 `Plugins → MCP servers` 卡片为 `harness` 配置补齐 Edit（`Pencil`）与 Delete（`Trash2` + `destructive-trigger` + `DeleteDialog`）操作，`pi` 外部导入配置保持只读。服务端（`packages/pi-adapter/mcp.ts`、`apps/server/control.ts`）新增 `GET /api/mcp/:name`、`POST /api/mcp/:name/update` 与 `POST /api/mcp/:name/remove`：读取详情仅返回 `envKeys` / `headerKeys` 不回传明文凭据，留空保留原值；更新与删除会先关闭现有连接并按需重连或清理工具与 `mcpEnabled`。

类型检查、Lint、`git diff --check` 与 F37 验证器通过，覆盖 stdio/http 编辑保存、凭据保护、已连接服务删除清理、只读 `pi` 服务拦截、窄屏布局与重启持久化。

## 2026-12-08 · #62 Profile 与 Workspace 解耦

移除 Profile 与 Team 的工作区绑定：协议、服务端校验（`profiles.ts`、`teams.ts`、`control.ts`、`index.ts`）与 Web 界面（`ProfilesPage`、`App`）不再限制跨工作区复用，会话始终在用户所选工作区运行。Profile 编辑器的 Skills 页改用非持久化的 `Skill source` 视图切换浏览用户级与各工作区技能，缺失或非当前视图的已选资源明确提示并支持取消勾选清理。新增 `migratePreferences` 在加载偏好时幂等移除旧版 `profile.workspace` / `team.workspace` 并保留指令、工具、技能/MCP 选择与历史会话工作区。

类型检查、Lint、`git diff --check` 与 F36 验证器通过，覆盖双隔离工作区技能/文件边界、旧版作用域迁移与重启幂等、服务端直接请求及 Chrome 交互。由于当前测试环境未配置 Qwen 凭据，依赖真实 Qwen 模型回复的 `test:profiles` 浏览器用例与 `test:teams` 端到端用例未跑通（仅通过 `Pi Durable binds MCP allowlists` 与 Team 布局 Chrome 用例）。

## 2026-12-04 · Installed 插件卡片间距

卸载按钮在卡片右下角，描述在同一区域给按钮留出横向空间。卡片底部使用与 Built-in 一致的内边距。保留桌面悬停、键盘焦点与触屏显示。类型检查、Lint、构建和 F04 的 Chrome 控制面专项通过，覆盖 390px 底部间距和卸载、重新安装流程。

## 2026-12-04 · 聊天用户气泡对齐

用户气泡贴齐聊天内容列右侧，附件来源定位聚焦气泡所在的容器。保留正文换行和气泡宽度上限。Chrome 回归覆盖桌面附件消息、320px 下的长链接和历史来源定位。已合入本地 `develop`（`8f9bbbf`），类型检查、Lint、构建及 F31、F32 验证器通过。

## 2026-12-04 · 文件夹选择按钮样式

Add workspace 和 Settings → Workspaces 共用主题细边框与内嵌键盘焦点环。Add workspace 打开时聚焦路径输入框。Chrome 深色窄屏覆盖两处样式、焦点、取消和选择流程。已合入本地 `develop`（`050bb37`），类型检查、Lint、构建、F28 和控制面回归通过。下一步在本地 Host 人工复验原生文件夹面板。

## 2026-12-04 · 统一 React 标签样式

Models、Chat / Trace、Chat files、Plugins、Profiles 和 MCP 配置统一使用 DeepSeek Harness 主题令牌渲染 React 标签。Models 使用应用的表单边框、按钮和焦点样式。Chrome 检查选中色、键盘焦点、明暗主题、390px 设置界面及各标签相关流程。Profiles 已在隔离浏览器验证编辑和保存。已合入本地 `develop`（`a3e8fdb`），类型检查、Lint、构建、F32、F33、F34 和控制面导航回归通过。

## 2026-12-04 · Conversation 设置布局

Settings 新增独立 Conversation 菜单。Message delivery 和 Tool round limits 使用同级标题，并用留白和分隔线区分。聊天与 Team 上限在宽屏同一行显示，在窄屏堆叠。Chrome 验收检查两种布局及设置保存，General 保留外观设置。

## 2026-12-04 · Models 设置标签页

Settings → Models 使用 Chat、Image、Decision 三个标签页。默认打开 Chat，可统一管理 Provider 凭据和默认聊天模型。Image 与 Decision 保留各自的编辑草稿，缺少凭据时可直接进入 Chat 中对应的 Provider 编辑器。

Chrome 专项覆盖默认标签页、键盘焦点和切换、草稿保留、保存、缺失凭据跳转及 390px 窄屏表单。已合入本地 `develop`（`55aff9e`），类型检查、Lint、构建、F33、F34、模型选择器和自定义 Provider 回归通过。下一步在本地 `develop` 做人工 UAT。

## 2026-12-04 · #59/#60 CodeMode 辅助模型

Settings → Models 分别配置生图和决策模型，两项默认关闭。Profiles → Tools 独立授权，使用 Pi 1.7.0 的模型目录、凭据和 Durable 嵌套工具。文本生成的图片保存在会话数据库，聊天、Chat files 和 Library 支持预览及下载。决策调用返回结构化估计，Trace 记录 Provider、模型及可用用量。

隔离验收覆盖凭据缺失、错误认证、模型不可用、禁用、Profile 授权、取消和超时。重启测试确认已完成的生图保留且未重发，进行中的付费调用未重发。Chrome 通过设置保存，以及聊天、Chat files 和 Library 的图片预览及下载，也通过既有聊天文件、过程折叠和轮次上限回归。普通 CodeMode 在受控 Provider 下通过文件读取和重启恢复。默认 Qwen 返回限流，现有 F17 真模型用例在合入前后均未进入工具步骤。

真实 OpenRouter 的 FLUX.2 Klein 4B 完成生图和重启后同字节下载，Jev 1.14 返回 choice、bool 及 token 用量。Gemini 2.5 Flash Image 返回凭据或账户权限错误。已合入本地 `develop`（`90d389f`），类型检查、Lint、构建与 F33、F34 验证器通过。下一步在本地 `develop` 做人工 UAT。

## 2026-12-04 · #61 工具轮次上限

Settings → Conversation → Tool round limits 分别保存聊天和 Team 的工具轮次上限，留空不限。Team 上限应用到各成员和 Leader 独立的运行。Pi Durable 按批次计数。普通会话在下一次运行采用最新设置，已开始的运行保留启动时的上限。

类型检查、Lint、构建、F35、聊天过程及聊天文件回归通过。隔离测试覆盖旧会话中原有 12 轮限制的清除、默认为不限、Team 独立上限、重启恢复、保持当前运行上限以及排队运行采用更新后的值。真实 SenseNova 验证在一轮工具调用后停止，清空上限后同一会话完成答复。下一步在更新后的 Host 复验 Settings 和会话 1043。

## 2026-12-04 · #57 思考文本字号

展开后的思考文本与工具动作共用 13px 字号。F31 在 Chrome 检查两者的实际字号。

## 2026-12-04 · #55 聊天文件抽屉

抽屉顶部使用 Input / Output 标签，分别显示文件数量。打开抽屉时默认显示 Input，切换时保留各自的滚动位置，预览返回原标签。F32 新增方向键、Home / End、窄屏滚动及文件数量检查。已在本地 `develop` 复跑类型检查、Lint、构建和 F32，均通过。

聊天顶栏的 Chat files 打开右侧文件抽屉，按 Input 和 Output 显示当前会话的上传文件和交付物。桌面并排显示，窄屏覆盖聊天，支持键盘关闭和焦点恢复。附件随消息持久保存，每次最多 4 个，总计 512 KiB，模型可读取每个文本附件的前 8,000 字符。图片可在抽屉预览，原始上传可以下载。Output 复用 Library 中的文件写入、具名文本和团队交接记录。路径文件预览显示写入时的快照，下载使用当前工作区文件。来源可以跳转到已有的历史消息或工具活动。

类型检查、Lint、构建、F32 及 Mermaid、排版和聊天过程的四项 Chrome 回归通过。F32 覆盖同名文件、重复上传、队列编辑、会话隔离、旧消息定位、文件移动、跨工作区链接拦截、图片预览以及重启恢复。真实 DeepSeek Flash 读取了隔离环境中的文本附件，并生成了文件和具名交付物。人工 UAT 及真实模型的团队附件流程待验证。

已合入本地 `develop`（`63e3db2`），同时保留 #57 的状态和耗时显示。合入后复跑类型检查、Lint、构建、F32、F31、Mermaid 和排版回归，均通过。下一步在本地 `develop` 进行人工 UAT。

## 2026-12-04 · #57 聊天过程视觉调整

每轮状态行直接显示运行、完成、停止、达到轮次上限或无最终答复。完成耗时依据用户消息提交到最终答复结束的记录，缺少时间数据时只显示状态。过程默认折叠，异常提示保持可见。展开直接阅读思考内容，工具动作末尾仅保留展开箭头及需要关注的状态。

F31 覆盖成功动作的简化、思考正文、失败和停止默认折叠，以及历史分页后显示耗时。下一步在新版 Host 复验会话 1043 的轮次上限提示和历史显示。

## 2026-12-04 · #57 聊天过程折叠

Process 按轮汇总思考和工具活动。运行中显示最近动作与实际状态，最终答复提交后默认折叠。助手正文和异常提示独立可见。手动展开在当前视图内保留，查看过程时保留滚动位置。读取、搜索等常见工具显示动作与合适的目标，MCP 和未知工具使用通用摘要。展开可查看已脱敏参数和输出。

类型检查、Lint、构建、F31 两项、排版和 Mermaid 回归通过。F31 覆盖并行工具、Steer 和 Follow-up、完成、失败和停止、重启历史、分页衔接、滚动、窄屏键盘及 Trace 数据。真实 SenseNova 6.8 Flash 完成读取文件和 Chrome 折叠验证。原有 Qwen 聊天和 Trace 模型用例受月度配额限制，另有一项 Qwen 聊天等待回复超时。下一步在 `develop` 进行人工 UAT，Qwen 配额恢复后复跑相关回归。

## 2026-12-04 · #56 思维导图和缩放 UAT 修复

会话 1011 的三张 `mindmap` 超出了 Mermaid Tiny 的图类型范围。聊天改用完整 Mermaid 12.4.1，支持思维导图、流程图和时序图。约 5.76 MB 的本地渲染资产仍在首次预览时加载，源码继续在沙箱内处理。每张图的预览右下角可以独立放大、缩小并查看倍率，放大后可在图内滚动。

在隔离 Chrome 中复放会话 1011 的四段原始图表源码，四张均能预览。F30 增加了中文、`<br/>` 换行、历史重开、键盘缩放和窄屏缩小覆盖。合入 `develop` 后，已在运行中的会话 1011 验证四张图和键盘缩放。静态检查与 F30 通过。上游 Node 下载过慢，F29 使用上次已验证的 Node 运行时重新构建安装包，安装、缩放、更新和卸载回归通过。下一步刷新会话 1011 做人工 UAT。

## 2026-12-03 · #54 短命令 oma

macOS 安装包同时提供 `ohmyagent` 和 `oma`。两个入口共用安装版本和数据目录，支持相同参数。安装、更新和卸载只管理本应用创建的入口，保留已有的同名 `oma`。通过旧版安装器升级后，可运行一次 `ohmyagent install` 补上短命令。

F29 覆盖从 `oma` 启动、版本检查、更新后的入口恢复、保留同名程序和通过别名卸载。下一步在 `develop` 做人工 UAT。

## 2026-12-03 · #56 聊天 Mermaid 图表

AI 回复中的 Mermaid 流程图与时序图使用 Mermaid Tiny 12.4.1 本地预览。流式生成期间可切换源码，停止或中断后的源码随会话恢复。预览支持键盘切换、复制、明暗模式与窄屏滚动。其他图类型和含配置的图表保留源码。预览按需加载约 3.07 MB 的本地静态资源，并限制源码长度、语句数和渲染尺寸。

Chrome F30 在隔离 Host 中使用可控的 OpenAI 兼容流验证完成、中断与重启恢复，并覆盖 HTML、脚本、外部链接、配置和过大输入。真实 DeepSeek Flash 回复已在 Chrome 渲染流程图。合入 `develop` 后，静态检查、F30、F29、字号回归和 9 项 Chrome 回归通过。下一步重启现有的开发 Host，在 `develop` 做人工 UAT。

## 2026-12-03 · #54 独立安装与更新

macOS arm64 安装包随应用提供 Node 22 和 Web 资源。首次启动创建独立的数据库与默认工作区。用户可用 `ohmyagent update` 从 GitHub 拉取经摘要校验的新版本，卸载会保留本地数据。[分发调研](distribution-research.md)

隔离安装验收覆盖 Chrome 启动、端口冲突、测试 Provider 对话、拒绝损坏的更新、重启和卸载保留数据。另用独立工作区完成真实 DeepSeek 流式对话。

GitHub Actions 在 `develop` 构建和验证安装包，并在 `main` 通过同样的验证后发布版本标签、安装包和校验文件。下一步从 `develop` 安装包进行人工 UAT，确认后再推进 `main`。

## 2026-12-03 · PM 第十二轮：UAT 关闭 #38/39/46 并发布 main

#38（Steer/FollowUp 投递，F24）、#39（队列管理 UI，F25）、#46（Teams 组织可视化）经 UAT 确认关闭。main 同步到 develop tip。三者代码均已核实落地（App/QueueDock/TeamsPage）。

## 2026-12-03 · Settings 默认工作区文件夹选择

Settings → Workspaces 的 Folder path 与 Add workspace 共用系统目录选择器。macOS 上可选择现有目录或在面板中新建目录，选中后填入路径，点击 Save 才更新新聊天的默认工作区。取消选择保留输入，表单也支持手动填写。选择器返回的路径保留文件夹名中的空格。

类型检查、Lint、构建、F28 两项和 Chrome 控制面回归通过。浏览器验收模拟选择器结果，并验证实际保存、刷新恢复、新聊天默认选择及旧会话工作区关联。已合入本地 `develop`（`4179213`），合入后 F28、Chrome 控制面回归及静态检查通过。下一步重启 UAT Host 后复验系统面板。
## 2026-12-03 · Settings 默认工作区文件夹选择

Settings → Workspaces 的 Folder path 与 Add workspace 共用系统目录选择器。macOS 上可选择现有目录或在面板中新建目录，选中后填入路径，点击 Save 才更新新聊天的默认工作区。取消选择保留输入，表单也支持手动填写。选择器返回的路径保留文件夹名中的空格。

类型检查、Lint、构建、F28 两项和 Chrome 控制面回归通过。浏览器验收模拟选择器结果，并验证实际保存、刷新恢复、新聊天默认选择及旧会话工作区关联。已合入本地 `develop`（`4179213`），合入后 F28、Chrome 控制面回归及静态检查通过。下一步重启 UAT Host 后复验系统面板。

## 2026-12-03 · Add workspace 文件夹选择

macOS 的 Add workspace 可打开系统文件夹选择器，支持选现有目录或使用系统面板的 New Folder。选择后 Name 默认为文件夹名，连续空白替换成一个下划线。Name 可编辑，目录路径原样保存。手动路径和创建目录仍可从同一弹窗使用。

类型检查、Lint、构建、F28 和 F27 通过。隔离 Host 已验证系统面板启动，Chrome 专项通过模拟选择器结果验证选中、取消、编辑名称和后续实际写入工作区。已合入本地 `develop`（`8ce5b85`），合入后复跑 F28、F27、手动添加工作区的 Chrome 回归和静态检查通过。下一步重启 UAT Host，在系统面板内点选 New Folder。

## 2026-12-03 · #51 侧栏工作区操作

工作区行悬停或键盘聚焦时显示 `…` 和 `＋`，触屏常显。`＋` 以该工作区打开新聊天草稿；菜单可重命名或确认移除，当前默认工作区受保护。移除保留目录和聊天，旧聊天在侧栏归入当前默认工作区，并继续使用原目录执行。重新添加原目录后，旧聊天回到该工作区。

类型检查、Lint、构建、差异检查和 F27 专项通过，覆盖默认工作区保护、取消移除、文件保留和重启恢复。隔离的本地 Provider 测试验证了旧聊天转录和原目录中的文件工具调用。F02 通过 8/11，F04 通过 8/12，依赖真实 Qwen 回复的用例收到月度配额耗尽的 429 或等待回复超时。默认工作区回归同样收到 429。已合入本地 `develop`（`652261c`），合入后类型检查、Lint、构建和 F27 专项通过。下一步人工 UAT，待 Qwen 配额恢复后重跑完整 F02/F04。

## 2026-12-03 · #53 自定义 Provider 增加 OpenAI Responses

新增和编辑表单支持 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages。Responses 复用 Pi AI 原生适配器，可填基础 URL 或完整的 `/responses` URL。类型检查、Lint、构建、三协议 Chrome 专项和 DeepSeek Responses 真实流式对话通过。下一步重启 UAT Host 后复验。

## 2026-12-03 · #46 Teams 新建弹窗

新建团队时，串行成员沿水平管线排列，可在节点间或末尾插入。并行模式将 Leader 显示在树根，首次从未编辑的草稿切换时提供两个成员。节点支持编辑和移除，切换模式保留已有成员与顺序。弹窗最宽 880px，窄屏在图内横向滚动。

已合入本地 `develop`（`ce06c11`）。类型检查、Lint 和 Chrome 弹窗专项通过，覆盖两种模式的保存、顺序、成员数量限制及 320px 窄屏。F06 的两项真实模型用例受 Qwen 配额耗尽（429）影响。F02 在合入前基线和合入后均为 7 项通过、3 项依赖模型回复的用例失败。下一步在 `develop` 做人工 UAT，配额恢复后补跑 F06/F02。

### UAT 布局调整

Workflow instructions 移到 Team name 下方，与团队配置集中呈现。Members 区包含组织图和编辑表单，Deliverable 与 Handoff instructions 各占一行。成员卡片右下角提供删除按钮，桌面悬停或键盘聚焦时显示，触屏常显。Member name 用于在工作流中称呼成员，并沿用 Team 数据的 role 字段。

已合入本地 `develop`（`306bf68`）。类型检查、Lint、构建及 Chrome 弹窗专项通过，覆盖桌面悬停、键盘聚焦、触屏删除和两种模式保存，并检查了 320px 触屏编辑。合入后的 F06 为 1 项通过、2 项模型用例失败，任务分支 F02 为 7 项通过、3 项模型用例失败，复现 Qwen 配额耗尽（429）。下一步人工复验弹窗，配额恢复后补跑模型用例。

## 2026-12-03 · Provider UAT 反馈

自定义 Provider 的删除操作改用垃圾桶图标，编辑复用新增表单，可修改端点和追加模型。留空密钥和请求头会保留原值。Host 兼容完整的 Chat Completions 与 Anthropic Messages 请求 URL，避免 SDK 重复追加路径。

会话 603 的 SenseNova 配置使用了完整的 `/v1/messages`。重复路径返回 404，正确路径返回 200。隔离 Host 用相同配置完成真实流式对话。类型检查、Lint、构建和 Chrome 专项通过。下一步刷新 UAT Host 后复验会话 603，待 Qwen 配额恢复后补跑完整 F02/F04。

## 2026-12-03 · #52、#53 Provider 启用与自定义端点

聊天模型选择器只列已启用且可用的 Provider。Settings 仍可浏览内置目录，环境变量中的 OpenRouter key 不会自动启用该 Provider。保留 Host 默认 Provider 与既有默认模型。Settings → Models 可新增和删除 OpenAI 兼容及 Anthropic Messages 自定义 Provider，支持多个手工配置的模型、可选 API key 和请求头。Host 重启后恢复配置，模型设置响应省略凭据。

代码已合入本地 `develop`（`38c8c14`）。类型检查、Lint、Chrome 专项和 DeepSeek 两种协议的真实流式对话通过。无效端点和模型配置返回 400，未写入配置。F02/F04 的 Qwen 用例遇到 429 或等待模型回复超时。下一步人工 UAT，待 Qwen 配额恢复后补跑完整验收。

## 2026-12-03 · #49、#50 顶栏信息与插件卸载

聊天顶栏的 Profile 和 Workspace 共用灰色、图标尺寸和间距，Profile 补人物图标。插件卸载移到卡片右下角，桌面悬停或键盘聚焦时显示，触屏常显。点击、卸载和重新安装沿用原流程。代码已合入本地 `develop`（`cad9d3d`）。类型检查、Lint 和五项无需模型生成的 Chrome 回归通过。完整 F02 因 Qwen 月度配额耗尽返回 429，模型生成用例未通过。下一步人工 UAT，待恢复配额后补跑完整 F02。

## 2026-12-03 · #47 Library 去重

Library 按写入时归一的绝对路径显示最新文件行。同一会话的同名具名文本显示最新发布。不同工作区中的同名文件仍分别显示。历史产物 ID 可在 Trace 中预览各自快照，文件下载读取当前内容。代码已合入本地 `develop`（`860ce2b`），类型检查、Lint、F07 两项和 F02 八项通过。下一步进行人工 UAT。

## 2026-12-03 · #38、#39 复核与投递状态竞态

浏览器收到运行状态前，Host 可能已经开始运行。普通聊天无论当前按钮显示何种状态，发送都携带设置中的运行中投递偏好，由 Host 按收到时的真实状态决定是否排队。Chrome 回归用第二个标签页模拟状态延迟，并核对 Durable inbox 实际记录为 Steer。

#39 复验了队列折叠、编辑、移除、Send now 及 Host 重启恢复。代码已合入本地 `develop`（`b665df7`），类型检查、Lint、F24、F25 及 F02 复跑均通过。F02 首轮命令管理用例超时，单项及完整复跑通过。下一步进行人工 UAT。

## 2026-12-03 · PM 第十一轮：UAT 关闭 #40/41/48/45 并发布 main

#40（Trace 详情 params/output）、#41（Trace 1080）、#48（字体体系对齐）、#45（默认 workspace 专用目录+配置）经 UAT 确认关闭。main 快进到 develop tip。#38/#39 已实现并开发复验，待人工 UAT。

## 2026-12-03 · General 设置分组与字号滑块外观

General 用分隔线区分 Appearance 和 Conversation，运行中 Enter 设置归入 Conversation。字号滑块沿用 daisyUI Range，使用主题色的无描边实心圆点并保留键盘焦点。已在 Chrome 检查浅色和深色外观，代码已合入本地 `develop`（`7f912b8`），类型检查、Lint、F26 和 F04 通过。下一步进行人工 UAT。

## 2026-12-03 · #48 字号滑块

Appearance 中的正文与代码字号改用滑块，右侧显示当前像素值，支持方向键逐像素调节。调整即时生效并沿用浏览器外观存储。已合入本地 `develop`（`be4a993`），类型检查、Lint、F26 和 F04 通过。下一步在桌面与触屏复验滑块。

## 2026-12-03 · #48 内容字号

Settings → General → Appearance 可分别调整正文和代码字号，偏好保存在当前浏览器。Markdown 标题和行高随正文字号缩放，触屏输入框保留 16px 下限。已合入本地 `develop`（`0d40ea3`），类型检查、Lint、F26、F02 和 F04 通过。下一步在该分支进行人工 UAT。

## 2026-12-03 · Trace 模型工具调用摘要

模型 Output 展示已记录的工具调用名和可见正文，纯工具调用也可展开查看。工具参数与工具返回值仍在对应工具步骤。会话 603 用于核对旧投影，专项回归用隔离会话完成。已合入本地 `develop`（`8ea79a8`），类型检查、Lint 和 F10 通过。下一步重启 UAT Host 后复验既有 Trace。

## 2026-12-03 · #40、#41 Trace 详情与宽度

Trace 步骤详情可展开和复制工具输入、文本输出、模型正文和已记录的思考级别。Host 先应用敏感字段脱敏，再截取长字段。桌面 Trace 内容列上限为 1080px，聊天和控制面保持 960px，窄屏表格和长详情各自在容器内滚动。

代码已合入本地 `develop`（`9dfaf22`）。类型检查、Lint、F10、F07 和 F02 通过。下一步在 Developer tools → Trace 进行人工 UAT。

## 2026-12-03 · #38、#39 输入栏与队列 UAT 调整

输入栏复用单个圆形主按钮，运行中草稿为空时显示停止，有草稿时使用原发送箭头。队列在输入框上方按单行截断显示，单条直接出现，多条可折叠。行操作在悬停和键盘聚焦时显示，最右侧铅笔进入原位编辑，触屏默认显示图标。行为约定见 [界面文案与操作指南](ui-copy.md#运行中发送)。

代码已合入本地 `develop`（`a1d7dae`）。静态检查、F24、F25 和 F02 通过。下一步在该分支复验运行中发送与队列交互。

## 2026-12-03 · #39 队列管理

会话内的队列坞展示 Durable inbox，可折叠、编辑、移除和 Send now。空队列不占位置。重启后保留待投递输入。运行中的 Send now 在可用工具边界转为 Steer，空闲时借助 Durable continue 恢复投递。

代码已合入本地 `develop`（`9f09f1d`）。静态检查、F25、F24、F02 及 Durable 回归通过。下一步在该分支对默认工作区、运行中发送和队列做人工 UAT。

## 2026-12-03 · #38 运行中消息投递

普通聊天运行中可 Steer 或 Queue，Settings → General 保存 Enter 与发送按钮的行为。转录显示实际投递方式。已合入本地 `develop`（`6b616ed`），静态检查、F24 和 F02 通过。下一步是 #39 队列管理和人工 UAT。

## 2026-12-03 · #45 默认工作区

新聊天默认使用 Host 数据目录中的 `workspaces/default`。Settings → Workspaces 可修改默认路径，已有聊天保留工作区，用户仍可显式选择项目。已合入本地 `develop`（`b57cfff`），静态检查、F23、F01、F04 通过。下一步在本地进行人工 UAT。

## 2026-12-03 · PM 第十轮：补关闭 #34，develop/main 对齐

用户补确认 #28/#33/#34 UAT 完成；#28/#33 上轮已关，#34（TraceOverview 三行概览）本轮核实落地后关闭。上轮 develop push 遇 SSL 瞬时失败致 origin/develop 落后 main，本轮补推对齐（origin/develop=origin/main）。

## 2026-12-03 · 统一复制成功反馈

Library 和 Trace 的预览弹窗显示 `Copied`，聊天回复显示对勾。三处共享 3 秒成功反馈计时，重复成功会重新计时，失败提示支持重试。约定见 [界面文案与操作指南](ui-copy.md#操作反馈)。

已合入本地 `develop`（`d1e517b`），类型检查、Lint、F07 和 F20 通过。下一步在 Library 预览和聊天回复中进行人工 UAT。

## 2026-12-03 · PM 第九轮：UAT 关闭 #28/33/35/36/37 并发布 main

#28（回复 action+反馈）、#33（Trace 表格+turn）、#35（slash 核心）、#36（Commands tab）、#37（URL 导航）经 UAT 确认关闭。main 快进到 develop tip。#34（Trace 概览）代码已在 main 但 issue 仍 open 待 UAT。

## 2026-12-03 · PM 第八轮：UAT 关闭 #42–#44 并发布 main

#42（Library 表格）、#43（预览白名单+渲染）、#44（Download 另存为）经 UAT 确认关闭。main 快进到 develop tip（含 #42–#44 批次）；此前 main 已在 `4e96d76`（含更早实现工作），故本次仅新增本批。

## 2026-12-03 · #42–#44 Library 表格、预览与下载

Library 以可搜索表格显示名称、工作区、生成时间、大小和行操作。窄屏可横向滚动。预览分别渲染 Markdown、语法高亮代码、CSV 表格与纯文本，可复制预览或打开来源聊天。二进制文件显示下载入口。文件预览使用写入快照，下载使用工作区内当前文件，跨工作区符号链接被拒绝。Trace 中的文件产物亦支持 macOS 工作区绝对路径别名。

代码已合入本地 `develop`（`c7b6868`）。合入后类型检查、Lint 和差异检查通过，F07 1 项、F10 2 项、F02 8 项全部通过。下一步在 `develop` 上打开 Library 进行人工 UAT。旧具名文本若仅保存了摘录，下载范围以历史记录为准。

## 2026-12-03 · #37 导航 URL

控制面与 Settings、Plugins 的四个标签、会话和 Trace 支持查询参数深链、刷新恢复及浏览器前进后退。控制面与会话参数互斥，从应用内打开 Settings 后关闭会返回原视图。生产 Host 沿用根路径静态服务。已合入本地 `develop`（`80f8af5`）。合入后静态检查通过，F02 8 项、F10 2 项通过。下一步在 `develop` 上进行人工 UAT。

## 2026-12-02 · #35–#36 Web Slash 命令 UAT 修正

Host 内置命令列表当前为空。Composer 已移除 `/new`、`/model`、`/settings` 的建议和动作接线。Plugins → Commands 保留空的 Built-in 区和 Custom 管理。技能仍可从 Composer 调用，也可作为自定义命令的来源。F21 与 F22 专项通过。合入本地 `develop` 后静态检查通过，F04 8 项、F02 7 项通过。下一步是人工复验。

## 2026-12-02 · #36 Plugins 命令管理

Plugins → Commands 展示内置命令、自定义命令及插件和技能贡献。自定义命令支持提示模板或技能引用，保存到 Host 偏好。命名冲突在 Host 校验，返回聊天后使用更新后的命令列表。F22 Chrome 专项覆盖新增、编辑、删除、冲突拒绝、重启保留和菜单更新。F04 8 项、F02 7 项通过。已在 #35 后合入本地 `develop`，下一步是人工 UAT。

## 2026-12-02 · #35 聊天 Slash 命令

Composer 支持命令来源、键盘选择、参数提示和执行。内置命令为 `/new`、`/model`、`/settings`，技能通过工作区发现注册为 `/skill:<name>`。Host 插件可通过 `registerCommand` 注册命令。会话保存命令名、参数和接受状态。F21 Chrome 专项使用真实 Qwen 验证模板展开、执行、重启恢复及内置入口。F02 共 6 项通过。已合入本地 `develop`。

## 2026-12-02 · Profile 完整编辑与分栏表单

已合入本地 `develop`（`935d7c3`）。自定义 Profile 的铅笔入口可编辑名称、描述、指令、工作区、工具、技能与 MCP。新建与编辑共用加宽弹窗，分为 Basic、Tools、Skills 和 MCP。切换标签保留输入，必填项校验回到 Basic，滚动内容时保存操作保持可见。

更新保留 Profile ID，已有会话继续使用创建时的配置。工作区变更同步到兼容的 Team，若与其他成员范围冲突则拒绝保存。合入后静态检查通过，F05 2 项、F06 2 项、F02 5 项通过。下一步是重启 Host 后进行人工 UAT。

## 2026-12-02 · #33–#34 Trace 表格与计时概览

UAT 调整将四项统计移到运行标题右侧，去掉概览标题、轮次提示、轮次上限说明和表格搜索与筛选。窄屏保留表格横向滚动，统计可换行。表格将 Tokens 和 Start 移至步骤详情，Summary 的模型和工具名称使用常规字重。MCP 显示单行短名，模型行只显示模型名。Timeline 表格独立滚动，桌面右侧详情留在原位。概览标记只滚动表格以定位步骤。

已依次合入本地 `develop`（`4c48783`、`b3d1cbb`）。Timeline 按所选轮次显示可搜索和筛选的步骤表，选择行可查看详情和已有产物。时间概览使用蓝灰输入点、紫色模型条和橙色工具条。点击标记可定位步骤或轮次行，缺时长用空心点，缺起点的标记单独放在时间轴之外。

轮次标题使用现有投影中的来源与合并输入数。Trace 投影提供安全元数据，消息正文、工具参数和原始结果仍由 Chat 提供。嵌套步骤按记录顺序缩进，现有投影未提供完整父子关系。合入后静态检查通过，F10 2 项、F02 5 项通过。下一步是人工 UAT。

## 2026-12-02 · PM 第七轮：UAT 关闭 #32，main 仍待 #28

#32（ReplyActions 插槽化）经 UAT 确认关闭。**main 仍 hold 在 `51f3cc4`**：#28（回复操作功能）尚未 UAT，而 #29–#32 代码均建立在 #28 之上（bundled `f6d0460` + 后续），无法单独发布；待 #28 UAT 后一并推进 main。

## 2026-12-02 · #32 回复操作插件化

已合入本地 `develop`（`616976a`）。Reply actions 通过 Cordis 的 `transcript.reply-actions` 插槽挂载，默认安装并按需加载。插件卸载后移除操作组，重新安装可读回 Host 保存的反馈。会话底部和中断提示的展示顺序延续 #28。合入后静态检查通过，F02 5 项、F20 1 项通过。下一步是人工 UAT。 [设计](DESIGN.md#扩展入口)

## 2026-12-02 · #28 回复操作的 UAT 修正

第二次 UAT 修正已合入 `cc2060f`。用量按钮只显示数值与单位，默认背景透明，悬停使用通用按钮背景，边框为零。已在会话 113 核对 `95k tokens` 和按钮上方带边框的明细卡。 明细卡随内容撑宽，最大 560px，并受视口宽度限制。Provider 和 Model 保持单行，超出时显示省略号，悬停可查看全名。

聊天结束后，操作组显示在转录末尾。中途结束的会话先显示最后的工具记录和中断提示。用量按钮使用 `k`、`M` 缩写，带边框的明细卡从按钮上方弹出并显示精确数值。赞和踩按已保存的反馈显示实心图标，取消后恢复空心。复制对号在 1.5 秒后恢复为复制图标。

已在本地会话 113 核对中断提示、操作组位置和用量卡。自动验收补充中断顺序、用量卡边框与位置、反馈填充状态及再次复制。合并提交为 `f4a30c3`。合入后静态检查通过，F02 5 项、F20 1 项通过。下一步是人工 UAT。

## 2026-12-02 · PM 第六轮：UAT 关闭 #29/30/31，截图归档

#29（pin）、#30（Actions icon）、#31（去会话前置 icon）经 UAT 确认关闭。**main 仍 hold 在 `51f3cc4`**：#29/30/31 代码与未 UAT 的 #28 同在 bundled 提交 `f6d0460`，无法单独发布；待 #28 UAT 后一并推进。用户截图归档至 `docs/issue-assets/` 并挂到 #28/#10，默契记入 MEMORY。

## 2026-12-02 · PM 第五轮：UAT 关闭 #25/#26 并发布 main

#25（统一宽度 960px）、#26（Skill discovery 开关化）经人工 UAT 确认关闭；#27 上轮已关闭。main 快进到 `51f3cc4`（含 #25/26/27、**不含尚未 UAT 的 #28–#31**）。注意：#28–#31 代码已合入 develop（`af8ac76`），待 UAT。

## 2026-12-02 · 聊天操作与定时任务图标（#28–#31）

本批已合入本地 `develop`（`af8ac76`）。最新 AI 回复可复制、查看时间和回合用量，点赞与点踩可切换或取消。Host 按会话和消息持久化反馈。会话可在所属工作区置顶，按置顶时间倒序显示。侧栏会话标题使用纯文本，Scheduled tasks 的行操作使用带无障碍名称的 32 × 32 图标按钮。

`npm run check`、`npm run lint`、`git diff --check` 通过。合入后复跑 F02、F04、F09、F10 和 F20，分别通过 5、6、2、2 和 1 项。Node 26 的测试输出包含计数，验证器在功能清单记录通过状态和退出码。Chrome 和真实 Qwen 验证覆盖会话排序、Host 重启恢复、复制与反馈、普通聊天含工具回合的用量，以及定时任务图标与历史弹窗的焦点恢复。回复用量卡直接使用当前转录中的模型用量，Team 跨成员汇总由 Trace 提供。超长回合跨转录分页的用量未验收。 [功能清单](features.md)

下一步从合入并记录本轮证据后的 `develop` 提交进行人工 UAT。

## 2026-12-02 · Appearance 选项与共享宽度约定

#27 已合入本地 `develop`（`ad317bc`）。Settings → General 的颜色模式使用 Light、Dark、System 三个图标卡片，选中态反映保存的偏好。Theme 仍使用下拉。新增页面的 960px 内容列、横向边距和窄屏滚动约定已写入 [架构](DESIGN.md#视觉)，并从 [AGENTS.md](../AGENTS.md) 链接。合入后 F02 3 项、F04 4 项通过。下一步是人工 UAT。 [功能清单](features.md)

## 2026-12-02 · Skill discovery 目录开关

#26 根据 UAT 反馈调整并合入本地 `develop`（`15eaf31`）。Settings → Skills 将 User-level 和 Workspace-level 分开呈现。开关直接保存对应来源的发现状态。右上角 New 打开独立的目录表单，已有自定义目录可编辑或移除，保存开关时保留其他目录的优先顺序。合入后 F08 1 项、F04 4 项通过。下一步是人工复验。 [功能清单](features.md)

## 2026-12-02 · PM 第四轮：UAT 关闭 #22–#24 并发布 main

#22–#24 经人工 UAT 确认，核实 develop（`2b617d4`）落地后关闭：#22 Plugins 多 tab + 侧栏精简、#23 Automations 表格化、#24 delete icon 统一（.destructive-trigger）。发布 main 快进到 `9d82b24`（含 #22–#24、**不含尚未 UAT 的 #25**）；develop 保留 #25（`12fcc26`）待 UAT。新增 #26（Settings Skill discovery 开关化 + VI，p2）。

## 2026-12-02 · 统一内容宽度

#25 对照 DeepSeek Harness 的 Plugins 与任务页统一为 960px，并合入本地 `develop`（`fcb3d57`）。聊天正文、输入区、Trace 和控制面共享这个宽度上限，窄屏左右各留 20px。Scheduled tasks 在窄屏继续使用表格局部横向滚动。

合入后 F02 的 3 项和 F10 的 2 项通过，覆盖跨页计算宽度、修改令牌后的同步变化，以及 375px 和 390px 窄屏。下一步是人工 UAT。 [功能清单](features.md) [内容宽度调研](content-width-research.md)

## 2026-12-02 · UI/UX 打磨第二批

#22–#24 已批量合入本地 `develop`（`599e810`）。Plugins 集中管理插件、技能与 MCP，卸载可选面板会隐藏对应标签页。Scheduled tasks 改为可横向滚动的表格，保留单任务历史和暂停灰点。卸载、任务删除、聊天删除，以及 Models 和 Teams 的文字移除入口采用相同的悬停颜色规则。

合入后 F02 3 项、F04 4 项、F09 2 项、F08 1 项通过。下一步从集成后的候选提交进行人工 UAT。 [功能清单](features.md)

## 2026-12-02 · PM 第三轮：UAT 关闭 #17–#21 并发布 main

#17–#21 经人工 UAT 确认，核实 develop（`85bf70d`）落地后关闭：#17 移除 All runs + Paused 灰点、#18 Profile Tools（并入 F05）、#19 CodeMode（F17）、#20 grep/find/ls（F18）、#21 tool_search（F19）。账本 F17–F19 stage 置 delivered。协作默契升级：uat ok 后 PM 可 push develop 并 merge develop→main（ff-only）push main。本轮据此发布 main。

## 2026-12-02 · Scheduled tasks 与 Profile 工具

#17–#21 已批量合入本地 `develop`（`4abb47b`）。Scheduled tasks 保留单任务历史，暂停时显示灰点。新会话使用所选 Profile 的工具组合，已有自定义 Profile 可以重新保存工具选择。默认文件工具包含 `grep`、`find`、`ls`，CodeMode 和 MCP 延迟发现按 Profile 开启。

CodeMode 使用 Pi Durable 的恢复日志。MCP 延迟发现沿用现有 Profile 的工作区绑定和 MCP 选择，验证覆盖模型直调与 CodeMode 嵌套调用。合入后 F02、F05、F09、F17–F19 均通过，F01 和 F06 回归通过。F06 首轮并行测试的负责人未返回结果，重跑通过。下一步是人工 UAT。 [功能清单](features.md)

## 2026-12-02 · MCP 类型与默认编码工具

#15（`4759156`）在浏览器和 Host 之间共享 MCP 新建请求类型，保留浏览器存储不可用时的插件兜底。#16（`abc9f10`）默认为新会话启用 `read`、`write`、`edit` 和 `bash`，可通过 `PI_ENABLE_CODING=0` 关闭。

本地 `develop` 的 F01 与 F02 各 3 项通过。真实 Qwen 在临时工作区完成读取、写入、编辑和命令执行，并验证关闭时无编码工具调用。停止与重启场景使用纯文本测试 Profile。下一步是集成版本的人工 UAT。 [功能清单](features.md)

## 2026-12-02 · PM 第二轮：UAT 关闭与工具能力扩充

#10–#14 经人工 UAT 确认，已核实 develop 落地并关闭。#15（`4759156`）、#16（`abc9f10`/`9b9b75e`）亦已核实 develop 落地并关闭（先前 comment 基于未推送的旧 origin `035e58c` 误判，已更正）。新增 issue：#17（Scheduled tasks 移除 All runs + Paused 灰点，p2）、#18（Profile Tools 选择配置，p1）、#19（CodeMode 接入，p1）、#20（grep/find/ls 基础工具，p1）、#21（tool_search 延迟发现，p2）。协作默契记入 [MEMORY.md](MEMORY.md)：用户说 "uat ok" 即人工验收完成，PM 核实 develop 后自行关闭。

## 2026-12-02 · UI/UX 打磨第一批

UI/UX 修复 #10–#14 已合入本地 `develop`（合并提交 `4c93f4d`），范围包括插件分组与卸载图标、定时任务操作行、MCP 状态与连接图标、破坏性操作确认、已有会话的只读工作区。#11 按 issue 正文移动现有的 Run history 入口。

F02 的 3 项与 F04 的 4 项验证均通过，覆盖本机 Chrome、真实 Qwen、MCP 与 Host 重启。合入前另有 2 项 Trace 回归通过。凭据确认测试使用临时 Host 数据和测试用凭据。下一步从集成后的候选提交进行人工 UAT。 [功能清单](features.md)

## 2026-12-02 交接状态

本页描述本地工作树。审查时，GitHub `main` 与本地最近一次提交均为 `5768687`（首版设置与工作区控制面）。下表的 Profiles、Teams、Library、Skill discovery、Run history、Trace 和近期 UI 改进来自该提交之后的本地改动。接手时按实际 checkout 核对文件和验收记录。

| 范围 | 当前产品行为 |
| --- | --- |
| F01、F02、F04 · Web 工作台 | 首条消息创建会话，支持流式回复、工具结果、停止、刷新、工作区搜索和会话删除。底部 Settings 管理模型与主题，Integrations 管理 MCP。Plugins 和 Skills 在宽屏以双列卡片显示 |
| F05、F06 · Profiles 和 Teams | 新聊天选用 Profile 或 Team。Profile 绑定指令、技能与 MCP 范围；用户可编辑 Default。Teams 支持顺序交接与并行分工，负责人汇总可见交付 |
| F07、F08 · Library 和 Skills | Library 记录具名文本、团队交接和成功写入的文件快照。Skill 发现策略覆盖 Pi 用户目录、附加用户目录和工作区相对目录 |
| F09、F10 · Run history 和 Trace | 自动化历史按派发记录和 Pi 提交核实结果，可跨重启查询。安装 Developer tools 后，Trace 可查看模型、Token、工具与团队交接；自动化历史可定位对应运行 |
| F03 · 工具审批 | 待实现。本轮最先可启动的功能。 [Issue #4](https://github.com/wyf0931/pi-harness/issues/4) |

功能清单记录 F01、F02、F04–F10 的通过证据和 F03 的待办状态。本次重新运行 F04，4 项测试通过，覆盖 Chrome、真实 Qwen、MCP 和重启。 [功能清单](features.md)

## 文档归档

6 份项目文档迁入 `docs/`，根目录保留 README.md 和 AGENTS.md 作为入口。已核对本地 Markdown 链接和标题锚点，`npm run check`、`npm run lint`、`git diff --check` 均通过。本次仅调整文档路径与引用，未运行产品端到端验收。

## 2026-12-02 · PM Issue 治理轮

GitHub 开放 issue 现有 15 条：p0 = #3/#4 + UI/UX 第一批 #10–#14（里程碑「UI/UX 打磨 · 第一批」）；p1 = #5/#7/#8/#9；p2 = #1/#2/#6/#15。#4 收缩为 F03 审批闭环，MCP 隔离/白名单/预算拆至 #7/#8/#9；#3 收缩为时间线 + 只读回放，复用 F10 Trace。功能清单转为用户故事生命周期账本，计划功能登记 F11–F16。现状核实以 develop 为准（pm worktree 曾落后导致 #10/#13 初版误记，已更正）。

## 下一步

并行开发与人工发布流程已写入 [开发流程](git-workflow.md)。已用临时 Git 仓库验证并行 worktree、串行集成和按 UAT 提交快进发布。新私有仓库已建立 `develop` 基线。

[Agent 团队探索](agent-team-workflow.md) 记录项目经理分诊、GitHub 派工、自测与合入方案。本轮核对了资料和文档链接，实际调度与端到端验收待试跑。

从 [TASKS.md](TASKS.md) 的 F03 开始。GitHub 开放 issue 的状态、范围裁剪和拆分后的验收已整理到 [Issue 审查](issue-review.md)。竞品同名能力的边界见 [能力术语表](capability-terminology.md)。
