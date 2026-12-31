## 2026-12-31 · #233 收敛 Plugins 统一 Discover 中心并移除各分类页重复 `Installed / Discover` 子标签页

任务分支 `wyf0931/refactor-ui-plugins-plugins`（`ed3e95b`，开工前已 fast-forward 对齐 `develop` `dea8bf8` 以完整保留 `#230` 渐进披露与 `#231` 改动）已以 `git merge --no-ff` 无冲突合入本地 `develop`（`82eebe4`，净减 125 行：`+628 / -752`）。

- **统一发现中心与 URL 深链（方案 A）**：
  - [navigation.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/navigation.ts)、[plugins.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/plugins.tsx)、[App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx)、[ControlPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ControlPage.tsx)、[builtins.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/builtins.tsx)：新增 `?page=plugins&tab=discover&kind=<kind>` 深链查询参数（离开 Discover 自动清理）、`openDiscover(kind)` 与 `openControlPage(page, tab)` 回调，并透传 `skillDiscoveryRevision`。
  - 移除全部 6 个管理页内重复的 `Installed / Discover` 子标签页与单页状态机：[ExtensionsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ExtensionsPage.tsx)、[LibraryPages.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/LibraryPages.tsx)（`SkillsPage`）、[McpPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/McpPage.tsx)、[CommandsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/CommandsPage.tsx)、[TeamsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamsPage.tsx) 与 [ProfilesPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ProfilesPage.tsx)（仅保留语义独立的 `Installed / Local CLIs`）。页头与空态统一提供次级入口「浏览发现 / Browse Discover」跳转并预筛对应类型。
- **单一共享实现（消除 `#230` 式漂移）**：
  - [RegistryDiscover.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/RegistryDiscover.tsx)：收敛为共享 `RegistryCatalogCard`（保留 `repo`、`installedNewer`、同名冲突提示、`#230` 紧凑依赖摘要与 `CheckCircle2` 已安装徽标）、`formatRegistryActionNotice`（统一 `with deps`、`requiredEnv`、`skipped`、`warnings` 提示）、`RegistryConfirmDialog` 与升级后的 `RegistrySourcesDialog`（`All` 视图下常驻 `Registries` 按钮并在弹窗内支持切换资源类型），移除已无人使用的单页 `useRegistryDiscover` / `RegistryDiscover` / `RegistryDiscoverToolbar`。
  - [DiscoverCatalogPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/DiscoverCatalogPage.tsx)：作为唯一目录状态机，增加 `requestIdRef` 搜索竞态保护、`skillDiscoveryRevision` 自动刷新、安装/升级/卸载完成后先刷新再展示状态条的时序修复，以及成功提示条内的「前往{类型}」直达按钮。
- **文档、双语与样式**：同步更新 [en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts)、[zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts)、[controls.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/controls.css)、[docs/DESIGN.md](file:///Users/scott/orca/projects/pi-harness/docs/DESIGN.md)、[docs/DECISIONS.md](file:///Users/scott/orca/projects/pi-harness/docs/DECISIONS.md) 与 [CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。

验证：任务分支通过 `npm run check`、`npm run lint`（286 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`；Chrome / 集成测试通过：`tests/i18n.test.mjs`（**11/11 PASS**，含中英文无重复子 tab 与 390px 检查）、`tests/skills-discover.test.mjs`（**2/2 PASS**，含多源冲突/替换/卸载/zh-CN/390px/`#230` 渐进披露与 Agent 依赖审核）、`tests/team-registry.test.mjs`（**3/3 PASS**，含安装后点击 `Open Teams` 回环）、`tests/w1-command-palette-and-ia.test.mjs`（**2/2 PASS**，含 `All` 视图 `Registries` 切换器、`Agents`/`Teams` 无重复子 tab、`?kind=team` 深链与 390px 检查）及 `tests/surface-cards.test.mjs` 的 6 套 palette×明暗+390px 子用例（PASS）。`develop`（`82eebe4`）复跑 `npm run check`、`npm run lint`、`git diff --check` 通过。已知既有无关失败（未涉及本次改造）：`tests/pi-extensions.test.mjs:288`（旧 `Show chat Trace` 选择器；其 5 tab 断言已通过）、`tests/surface-cards.test.mjs:214`（旧模态 Agent 编辑器选择器）与 `tests/surface-cards.test.mjs:371`（默认主题 `color(srgb ...)` 与 `rgb(...)` 格式比较）。未验证条件：未跑全量 `tests/browser.test.mjs` 与 `tests/desktop.test.mjs`（均已同步迁移选择器），按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；待用户在 `develop` 进行人工 UAT。

## 2026-12-31 · #231 Team 会话 Composer 预算设置入口（滑动条弹层）与默认预算更新

任务分支 `wyf0931/feat-team-ui-team-composer-token-team`（`bb21405`）已以 `git merge --no-ff` 合入本地 `develop`（`96e0cb8`，解决 `CHANGELOG.md`、`App.tsx`、`packages/pi-adapter/index.ts`、`registry/README.md` 4 处并行合并冲突，并同步修复 `#230` 合并后 `TeamsPage.tsx` 折叠摘要对 `formatTeamBudgetSummary` 的 2 处引用）。

- **默认值与官方模板更新**：
  - [packages/protocol/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/protocol/index.ts)：`DEFAULT_TEAM_BUDGET` 更新为 `maxDurationMs: 30 * 60_000`（`30m`）、`maxTotalTokens: 10_000_000`、`maxDelegations: 12`、`maxChildTurns: 100`；`Session` 新增可选 `teamBudget?: TeamBudget`（SSOT 为 `TeamState.team.budget`，不在 `SessionInfo` 冗余保存）。
  - [registry/teams.json](file:///Users/scott/orca/projects/pi-harness/registry/teams.json) & [registry/README.md](file:///Users/scott/orca/projects/pi-harness/registry/README.md)：升级 `Product Delivery Studio@2.0.1` 与 `Engineering Squad@2.0.1`，预算统一为 `30m` / `10,000,000` Token / `100` 轮次（保留各模板 `16` / `10` 委派次数）；不覆写用户已保存的 Team 自定义预算。
- **会话级预算覆盖与持久化**：
  - [packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) & [apps/server/host.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/host.ts)：`POST /api/sessions` 支持可选 `teamBudget`（非 Team 会话返回 400）；新增 `POST /api/sessions/:id/team-budget`（仅限 Team 会话、运行中返回 409、传 `null` 清除为不限制）；`list()` / `create()` / `renameSession()` / `setModel()` / `setTeamBudget()` 统一从 `TeamState.team.budget` 投影 `Session.teamBudget`，确保与 `evaluateTeamBudget()` 及 `TeamProgressTree` 零漂移。
- **简洁滑动条 Popover（[TeamBudgetPicker.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamBudgetPicker.tsx)）**：
  - 仅在 Team 会话或已选 Team 的新建草稿中渲染于 Composer 模型选择器左侧（普通 Agent 会话隐藏），默认仅展示摘要芯片（桌面 `预算 · 30m · 10M tok`，`<=520px` 紧凑显示 `30m · 10M` 不截断）。
  - 展开后默认显示 **最长耗时** 与 **最大总 Token** 两个滑动条（最右档为「不限制」，动态保留非刻度自定义值，支持键盘方向键与 `aria-valuetext`），**更多上限**（最大委派次数 / 单成员最大轮次）默认折叠；支持一键 **恢复默认**（仅修改后启用并显示 `团队默认：...` 差异提示），运行中保持可读并只读锁定提示。
  - 复用 `formatTeamBudgetSummary` 至 [TeamsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamsPage.tsx)，同步更新 [api.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/api.ts)、[App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx)、[chat.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/chat.css)、[en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts)、[zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts)、[docs/DESIGN.md](file:///Users/scott/orca/projects/pi-harness/docs/DESIGN.md)、[CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。
- **测试与视觉检查**：[tests/team-budget.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-budget.test.mjs) 新增端到端测试（默认常量、非 Team 拒绝、单会话覆盖不改模板、重启持久化、运行时 150 tok 软着陆执行、仅 Team 显示且位于模型选择器左侧、键盘滑动/更多上限/重置、zh-CN/390px/三套 palette 无溢出与清空）；[tests/team-registry.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-registry.test.mjs) 校验官方模板新默认预算。已通过 Playwright 截图复核桌面亮色与 390px 暗色中文布局。

验证：合入后 `develop`（`96e0cb8`）通过 `npm run validate:registry`（44 skills / 3 commands / 3 mcp / 3 ext / 14 agents / 2 teams）、`npm run check`、`npm run lint`（286 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 与 5 套相关测试 **24/24 PASS**（`team-budget`、`team-registry`、`registry-validation`、`i18n`、`team-trace-and-progress`）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；未直接修改本机已保存的 Team 自定义预算（仅新创建、Discover 升级或手动重置后生效）；待用户在 `develop` 进行人工 UAT。

## 2026-12-31 · #230 全量 Dialog 渐进披露审查与逐个优化（以 Registry Discover 安装/升级确认对话框为核心）

任务分支 `wyf0931/feat-ui-registry-agent-discover`（`58c8582`）已以 `git merge --no-ff` 合入本地 `develop`（`4ac4ff6`）。

- **全量审查**：盘点 `apps/web/src/` 下 28 个 `Overlay` / `<dialog>` 弹窗，复用共享 `.surface-disclosure` 原语（零裸 hex、零新增 `<select>`/`<dialog>`）并补齐 `.control-dialog .surface-disclosure` 嵌套控件表面对比规则（[controls.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/controls.css)）。
- **P0 · #230 Registry 确认对话框与 Discover 卡片（[RegistryDiscover.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/RegistryDiscover.tsx)、[DiscoverCatalogPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/DiscoverCatalogPage.tsx)）**：
  - **第一层（始终可见）**：标题、安全提示 `registry-security-notice`、冲突警告、force 确认、`ambiguous` 选择器、`unresolved` 确认与 `requiredEnv` 凭据提示；移除 `ambig-skill` 下与选择提示重复的 `unresolved` 说明。
  - **第二层（2 列紧凑网格，`<=520px` 单列）**：`registry-confirm-meta` 单行省略 + `title` + 可点击/Enter/Space 切换完整文本（`aria-expanded`），不再仅依赖 hover；推荐依赖顶部展示实时统计摘要（总数/已安装/将安装/需确认），简单依赖 2 列图标化（绿色 `--success` `CheckCircle2`、蓝色 `--accent` `Download`、`aria-label`/`title` 保留完整说明），可操作项（`ambiguous`/`unresolved`/`conflict`/`requiredEnv`）跨全宽展开并补齐下拉框表面对比。
  - **第三层（默认折叠 `<details>`）**：「将写入的内容」默认收起并展示 `N 行 · X B/KB` 摘要，展开后限高内部滚动；同步收敛 `RegistryDiscover` 与 `DiscoverCatalogPage` 卡片的 `skill-installed-tag`（语义绿色图标 + 短版本号 / `aria-label`）与紧凑依赖提示。
- **P1 / P2 对话框渐进披露收敛**：
  - [TeamsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamsPage.tsx)（`TeamDialog`）：4 项执行预算字段收进 `.surface-disclosure`（新建默认折叠并显示默认上限摘要，编辑已设预算团队时自动展开）。
  - [EvaluationsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/EvaluationsPage.tsx)（`StartRunDialog`、`CaseDialog`）：运行高级参数（试验次数/隔离/裁判模型/并发/Token 上限，含隔离需求时自动展开）与用例可选详情（上下文/期望输出/Split/Severity，有非默认值时自动展开）改为可折叠区并带实时摘要。
  - [EvalImportDialogs.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/EvalImportDialogs.tsx)（`HuggingFaceImportDialog`、`FileImportDialog`）：子集/切片/偏移/行数与列映射收进可折叠区（拉取 splits 后自动展开），JSONL/CSV 字段映射折叠并展示当前映射摘要。
  - [LibraryPages.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/LibraryPages.tsx)（`AutomationDialog`）：`daily`/`cron` 的可选 IANA 时区折叠（已配置时自动展开）。
  - [McpPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/McpPage.tsx)（`McpDialog`）：保留 `stdio` 命令与参数可见，可选 `env` / `headers` 折叠（编辑且已存密钥时自动展开）。
  - [SidebarPanels.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/SidebarPanels.tsx)（`DeleteSessionDialog`）：托管 worktree 分支底部操作栏补齐 `dialog-actions` 类统一视觉。
- **双语 i18n 与测试**：同步更新 [en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts)、[zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts)、[tests/skills-discover.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/skills-discover.test.mjs) 与 [tests/mcp-edit-delete.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/mcp-edit-delete.test.mjs)。

验证：任务分支通过 `npm run check`、`npm run lint`（284 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`；定向测试 `i18n`（**11/11 PASS**）、`evaluations` + `evaluations-lifecycle`（**5/5 PASS**）、`team-budget`（**2/2 PASS**）、`Chrome Agents Discover`（**1/1 PASS**，覆盖默认折叠预览、2 列/1 列切换、展开交互、状态图标与 `--success` 语义色、zh-CN/390px 零溢出）、`Chrome Plugins -> MCP servers`（**1/1 PASS**），以及隔离 Chrome 视觉脚本校验 `meta`/`pinterest`/`apple` 三套 palette × 明暗主题与 1280px/390px 截图审查。`develop`（`4ac4ff6`）无冲突合入并复跑 `npm run check`、`npm run lint`（285 files，0 warnings / 0 errors，UI quality check PASS）、`git diff --check` 通过。既有无关失败（均确认未涉及本次改动）：`automation-edit.test.mjs`（`.automation-agent-field` 与 `New automation` strict-mode 双元素）、`mcp-edit-delete.test.mjs` 后端用例（`beforeTools.includes('mcp__local_files__read_fixture')`）、`skills-discover.test.mjs` 首用例与 `surface-cards.test.mjs`（`Discover` tab strict-mode 双元素及 `Edit agent` 旧弹窗断言）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；待用户在 `develop` 进行人工 UAT。

## 2026-12-31 · #229 单 Agent 会话委派统一子任务进度树与紧凑 `delegate_agent` 工具卡

任务分支 `wyf0931/feat-ui-delegation-agent-teamprogresstree`（`73a2593`，已先快进至含 `#227`/`#228` 的 `7ecd2be`）已以 `git merge --no-ff` 合入本地 `develop`（`184fb3a`）。

- **统一进度数据模型与零伪造协议（[packages/protocol/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/protocol/index.ts)）**：新增 `ToolMessageDelegation`（挂载于 `ToolMessage.delegation`）与 `DelegationProgress`（挂载于 `Snapshot.delegationProgress`，不伪造 `teamName`）；向后兼容扩展 `TeamProgressNode` 支持 `status: 'aborted'`、`parentId`、`depth`、`conversationId`、`resultSummary` 与脱敏 `error`。
- **共享遥测投影与零开销探测（[packages/pi-adapter/team-telemetry.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/team-telemetry.ts)、[packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts)、[packages/pi-adapter/project.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/project.ts)）**：
  - 抽取 `inspectChildNode` 供 Team 与单 Agent `projectDelegationTelemetry` 复用，保留既有 1.2s 实时轮询、Transcript/终态缓存、外部 CLI 节点、产物芯片与 `redactTextFields` 脱敏；
  - 仅在最新非 steer 轮次存在 `delegate_agent` 调用时投影 `delegationProgress`（无委派普通单 Agent 会话零额外 DB 查询；进入无委派新轮次后自动清空底部卡片，历史轮次保留紧凑 `delegate_agent` 卡片）；
  - 支持并行 fan-out 与 `#227` 递归深度层级（DFS 前序展开 + `seenConversations` 环路保护）、`LiveDoc` in-flight 节点、未创建子会话前的即时失败原因（如未知智能体）、以及 `Stop` / 重启恢复后的诚实终态（`aborted` / `failed` / `done`，不残留 `running`），并修复总耗时 `lastActivityAt` 漏算 `finishedAt` 导致 `0s` 小于子节点 `1s` 的问题。
- **共享进度树 UI 与紧凑 `delegate_agent` 转录卡片（[TeamProgressTree.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamProgressTree.tsx)、[builtins.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/builtins.tsx)、[App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx)、[chat.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/chat.css)、[en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts)、[zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts)）**：
  - 抽取共享 `ProgressTreeView`，同时导出 `TeamProgressTree`（零破坏兼容）与可折叠的 `DelegationProgressTree`（`Subtasks` / `子任务`、`Parallel` / `并行`、状态徽标、心跳、总 Token、递归缩进、最近步骤展开、产物芯片直达 `ChatFiles`、`View trace` 跳转与 `sr-only aria-live="polite"` 播报）；
  - 新增 `DelegationToolCard`（仅作用于 `delegate_agent`，非委派工具卡保持不变）：展示 `Agent`、独立 `role` 徽标、任务与结果摘要，将原始脱敏 JSON 参数与完整输出折叠为默认收起的 `View parameters` / `View output`（`查看参数` / `查看结果`）；
  - 收紧 `.tool-card > summary` 选择器防止样式串扰，补齐 `@media (prefers-reduced-motion: reduce)` 与 `<=560px` 窄屏对齐（`390px` 实测零横向溢出）。
- **测试与变更日志**：新增 [tests/delegation-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/delegation-progress.test.mjs) 覆盖实时态、并行与递归深度层级、失败与 `Stop` 中断、Host 重启恢复、多轮清理、密钥脱敏、产物预览、Trace 跳转、非委派 `ToolCard` 不回归、1440px 亮色 + 390px 暗色 `zh-CN` 截图审校与 0 控制台错误；同步更新 [CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。

验证：任务分支通过 `npm run check`、`npm run lint`（285 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 与 5 套测试（`delegation-progress` **2/2 PASS**、`agent-delegation` **3/3 PASS**、`team-trace-and-progress` **5/5 PASS**、`turn-process` **2/2 PASS**、`i18n` **11/11 PASS**）；`develop`（`184fb3a`）无冲突合入并复跑 `npm run check`、`npm run lint`、`git diff --check` 通过。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；真实模型长任务流式委派体验待用户在 `develop` 进行人工 UAT。

## 2026-12-31 · #228 审查官方 Team/成员与 `program.md` 评估：新增按需 `autonomous-experiment-loop@1.0.0` 并修复角色路由漂移

任务分支 `wyf0931/team-project-level-program.md`（`9115d49`）已以 `git merge --no-ff` 合入本地 `develop`（`7ecd2be`）。

- **架构决策（拒绝平台级 `program.md` 第 6 层）**：完成 2 个官方 Team、全部相关成员、`registry/skills.json`、运行时护栏（`guardrails.ts`、`team.ts`、`evals.ts`）与调研会话 `e8000749-3dc0-4986-aa00-6f5cb6fe0d7a`（`ai-one-person-lab`）的交叉审查。确认会话未抓取 `karpathy/autoresearch` 的 `program.md` 原文（已核验的 `README.md` 与 `sankalp` 博客均表明其本质是轻量 `"skill"`），且仓库已有 `AGENTS.md` / `HANDBOOK.md` / `PROGRESS.md` / `teams.json` / 运行时硬护栏与 **Evaluations / GEPA** 闭环。决定**不引入平台级 `program.md` 机制、不改动官方 Team 默认 workflow 或 `/handbook`**，并记入 [docs/DECISIONS.md](file:///Users/scott/orca/projects/pi-harness/docs/DECISIONS.md)（含 Tier 2 演进触发器）。
- **新增按需实验循环技能（[registry/skills.json](file:///Users/scott/orca/projects/pi-harness/registry/skills.json)，43 → 44 项）**：发布 **`autonomous-experiment-loop@1.0.0`**（`official/skill-autonomous-experiment-loop@1.0.0`），面向有自动评分指标的多轮实验优化（RAG 调参、性能/Bundle/延迟瘦身、ML 实验、警告清零等；明确排除普通 `Chat`、常规交付与 Agent 指令优化）。内置前置验证器门禁、6 字段极简 `program.md` 模板、非入库 `results.tsv`、`git diff --name-only` 范围门禁与 Builder ≠ Verifier 诚实边界。
- **修复官方 Agent 漂移与按需路由（[registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json)、[registry/teams.json](file:///Users/scott/orca/projects/pi-harness/registry/teams.json)）**：
  - `UI/UX Designer@1.4.1`：移除正文技能路由中残留的 `` `daisyui` ``；
  - `Chief of Staff@2.0.1`、`Inspector@1.3.1`：补齐 `recommendedSkills` 按需路由节（`Inspector` 明确 Agent 优化走 **Evaluations / GEPA**）；
  - `coder@2.0.1`、`QA & Eval Engineer@2.0.1`、`Researcher@1.1.1`：按需挂载 `autonomous-experiment-loop`；
  - `registry/teams.json` 仅同步 `leaderRef` / `agentRef`（保持两个 Team 的 `@2.0.0` 版本、workflow 与预算不变）。
- **文档与测试**：同步更新 [registry/README.md](file:///Users/scott/orca/projects/pi-harness/registry/README.md)、[CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)、[registry-validation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/registry-validation.test.mjs) 与 [resource-registry.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/resource-registry.test.mjs)。

验证：任务分支通过 `npm run validate:registry`（44 skills / 14 agents / 3 commands / 2 teams）、`npm run check`、`npm run lint`（284 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 与 3 套测试 **15/15 PASS**（`registry-validation` 2/2、`resource-registry` 10/10、`team-registry` 3/3）；`develop`（`7ecd2be`）复跑 `npm run validate:registry`、`npm run check`、`npm run lint`、`git diff --check`、`npm run verify:feature -- F52 F66`（`F52` 10/10 PASS、`F66` 10/10 PASS）以及 `registry-validation` + `team-registry`（**5/5 PASS**）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；本机已安装的官方 Agent/Skill 需在 **Discover** 升级或安装后生效；真实模型多轮实验循环端到端效果待用户在 `develop` 进行人工 UAT。

## 2026-12-31 · #227 支持非 Team 受控自委派与 Depth-2 递归委派（保持 Team Hub-and-Spoke 边界）

任务分支 `wyf0931/feat-delegation-agent-researcher-researcher`（`b943990`）已以 `git merge --no-ff` 合入本地 `develop`（`5a2d6bc`）。

- **价值评估与边界取舍**：确认 #227 根因完全属实（`delegation.ts` 一刀切封禁自委派、`configureChild` 一刀切禁用子会话委派，且与官方 `Researcher` 指令直接冲突）；**放开**非 Team Profile 的并行自委派与 depth-2 受限递归（零新增冗余 Profile 开关），**保留** Team Worker（含 Orchestrator Leader 派生的 Worker）为 leaf-only Hub-and-Spoke，避免绕过 `teamRoster` / `teamBudget` / `TeamProgressTree`。同步记入 [docs/DECISIONS.md](file:///Users/scott/orca/projects/pi-harness/docs/DECISIONS.md) 与 [CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。
- **核心改动**：
  - [delegation.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/delegation.ts)：新增默认常量 `DEFAULT_MAX_DELEGATION_DEPTH = 2`、`DEFAULT_MAX_SUBAGENT_DELEGATIONS = 12`、`DEFAULT_SUBAGENT_MAX_TURNS = 40`；移除 #204 对非 Team 同 Profile 的封禁，改为工具入口与 `configureChild` 双层深度硬校验；更新 `delegate_agent` 工具描述。
  - [index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts)：`SessionInfo` 增加 `delegationDepth`；新增根会话级 `SubagentDelegationBudget` 文档按 `LiveDoc.run.taskId` 原子幂等计次并在新轮次重置；`configureChild` 通过 `isTeamContext = mode === 'team' || Boolean(parentInfo.teamLeader || parentInfo.teamRoster)` 守住 Team 边界并按真实权限注入深度感知提示词，默认子代理单分支上限 `40` 轮（与 `turnLimits.team` 取小）。
  - [trace.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/trace.ts)：修复 `entrySteps` 递归调用中同名子会话 seat 碰撞缺陷，跨深度共享 `usedSeats` 分配唯一 seat（`Researcher`、`Researcher (#2)`、`Researcher (#3)`），保证多层汇总不丢失、Token 不重复计费。
- **测试更新**：
  - [agent-delegation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/agent-delegation.test.mjs) 补充并行自委派 + depth-2 递归 + 叶子硬边界 + Trace 唯一 seat + 精确 Token 汇总（`420` = 7 × 60）+ depth-2 产物归属 + 每轮委派上限与新轮次重置用例；
  - [session-diagnostics.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/session-diagnostics.test.mjs) 将旧版自委派封禁检查更新为 `maxDelegationDepth` 硬上限校验。

验证：任务分支通过 `npm run check`、`npm run lint`（284 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`，以及 `agent-delegation`（**3/3 PASS**）、`session-diagnostics`（**2/2 PASS**）、`team-orchestrator`（**1/1 PASS**）、`team-budget`（**2/2 PASS**）、`agent-management`（**1/1 PASS**）、`external-agents`（**4/4 PASS**），共 **13/13 PASS**；`develop`（`5a2d6bc`）复跑 `npm run check`、`npm run lint`、`git diff --check` 全部通过（无冲突合入，未触发 `build:sidecar` / `build:desktop` / `test:desktop` 打包）。未验证条件：按默认不打包策略未执行桌面打包验证；真实 LLM 端到端多分支 `Researcher` 调研与并行耗时/质量效果待用户在 `develop` 进行人工 UAT。

## 2026-12-30 · 统一 `Settings → Skills` 开关左置布局

任务分支 `fix-skills-switch-layout`（`209bbd3`）已以 `git merge --no-ff` 合入本地 `develop`（`c4ad1ab`）。

- [SkillDiscoverySettings.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/SkillDiscoverySettings.tsx)：将 4 个目录开关统一改为 `[Switch] 标签 [?]`，将 Registry 源行改为 `[Switch] 名称 URL`（左）+ `[编辑] [删除]`（右），与 `Keep Awake` / `Harness Lab` / `Notifications` / `Sandbox` / `Telemetry` 保持一致并避免删除按钮紧贴开关引起误触。
- [controls.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/controls.css)：`.skill-directory-label` 间距对齐 `.settings-toggle-row`（`gap: 10px`），保留 `.toggle` `1px` 边框规则兼容既有视觉断言。
- [skill-discovery.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/skill-discovery.test.mjs)：补充 4 个默认目录的 `switch.x < label.x < help.x` 左置断言。

验证：任务分支通过 `npm run check`、`npm run lint`（284 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 与 `Chrome Settings -> Skills` 测试（**1/1 PASS**）；`develop`（`c4ad1ab`）复跑 `npm run check`、`npm run lint`、`git diff --check` 通过。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；待用户在 `develop` 进行人工 UAT。

## 2026-12-30 · #225 Agent 新建/编辑页渐进披露优化（#224 已确认在 `develop`）

- **#224 状态确认**：已在 `f97598e` 完整合入 `develop`（`daily`/`cron` 定点调度、7 项 opt-in `Automations` 工具、`callerTools` 防提权、顶层写保护、`automation-task-manager@1.0.0` 与官方 `Steward@1.0.0`），无需重复编码；本机「大管家」/ `Steward` 仍按约定由用户在 **Discover** 安装或手动勾选。
- **#225 渐进披露改造**：任务分支 `feat-225-agent-editor-disclosure`（`93012ab`）已以 `git merge --no-ff` 合入本地 `develop`（`82a799a`）。
  - [ProfilesPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ProfilesPage.tsx)：
    - 将 4 个 opt-in 工具组（`Models` / `Governance` / `Automations` / `System`，含 `Other` 兜底）收进默认折叠的 `profile-optin-tools` `<details>`，摘要实时显示已选数量；编辑已勾选任意 opt-in 工具的 Agent 时自动展开。
    - `selectedToolList` 改为受控状态，4 个能力 Tab（`Tools` / `Skills` / `MCP` / `Extensions`）实时展示已选/继承计数徽标（`aria-hidden="true"` 保持既有无障碍名称与 `exact: true` 测试兼容）。
    - `Advanced settings` 折叠头改为实时状态摘要（`Routing: off · Memory: off · Sandbox: default` / `路由：关 · 记忆：关 · 沙箱：默认`）。
  - 同步更新 [controls.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/controls.css)、[en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts)、[zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts)、[profile-tools-groups.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/profile-tools-groups.test.mjs) 与 [i18n.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/i18n.test.mjs)。

验证：任务分支通过 `npm run check`、`npm run lint`（284 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`、`tests/profile-tools-groups.test.mjs`（**5/5 PASS**）与 `tests/i18n.test.mjs`（**11/11 PASS**）；`develop`（`82a799a`）复跑 `npm run check`、`npm run lint`、`git diff --check` 通过。已知既有无关失败：`tests/profiles.test.mjs` 中 `worktreeDefault: undefined` 严格键断言与 `real Qwen` 用例（均未涉及本次 UI 改动）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；待用户在 `develop` 进行人工 UAT。

## 2026-12-30 · #226 统一 Settings Optimistic UI 与显式 Save 规范、补齐优雅降级与 `dirty` 校验

任务分支 `refactor-226-settings-interaction`（`5cab971`）已以 `git merge --no-ff` 合入本地 `develop`（`0cff77c`）。

- **共享 Optimistic Hook**：新增 [useOptimisticSetting.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/useOptimisticSetting.ts)（含版本竞态保护 `versionRef`、草稿即时更新、失败回滚、Toast 与行内错误状态），供 `Notifications`、`Keep Awake`、`Busy Enter`、`Guardrails` 主下拉复用；[SkillDiscoverySettings.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/SkillDiscoverySettings.tsx) 策略更新同步补齐乐观更新、失败回滚与 Toast。
- **收敛 `Conversation` 设置页（[ControlPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ControlPage.tsx)）**：
  - `Busy Enter` 与 `Guardrails` 主表单（`Guardrail mode` / `Tool approval`）改为 Optimistic UI 即时生效并失败回滚，移除 `Save guardrails` 按钮；
  - `Guardrail mode` 与 `Tool approval` 下拉下方常驻当前选中项的一句话说明（关键安全语义不再只依赖 Tooltip）；
  - `Advanced Tuning` 折叠区内的 `Turn Limits` / `Retry Policy` / `Guardrail Thresholds` 合并为单个显式 `Save tuning` 按钮（仅在 `dirty` 时可点，仅提交实际改动的子项），彻底隔离错误状态，修复原 `guardrailError` 串台。
- **`dirty` 保护与优雅降级**：
  - `TelemetrySettingsSection`（`Harness Lab`）新增 `dirty` 检测，未改动时禁用 `Save telemetry`；
  - [KeepAwakeSettings.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/KeepAwakeSettings.tsx) 不再静默吞掉 `getKeepAwakeStatus()` 读取失败，新增可见提示与 `Retry` 按钮；
  - 保留 `Workspace`、`Sandbox`、`Models`、`Memory` 条目、`Telemetry` 的显式 `Save`；同步更新 [en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts) 与 [zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts)。

验证：任务分支通过 `npm run check`、`npm run lint`（284 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`、`tests/i18n.test.mjs`（**11/11 PASS**）、`tests/keep-awake.test.mjs`（**3/3 PASS**）、`tests/notifications.test.mjs`（**5/5 PASS**）、`tests/retry-policy.test.mjs`（**2/2 PASS**）、`tests/settings-field-help.test.mjs`（**1/1 PASS**，含 500 回滚与 `Save tuning` `dirty` 校验）、`tests/tool-approval.test.mjs`（**4/4 PASS**）、`tests/w2-visual-craft-and-gates.test.mjs`（**2/2 PASS**）；`develop`（`0cff77c`）复跑 `npm run check`、`npm run lint`、`git diff --check` 通过。未通过项（均确认与本次改动无关的既有问题）：`tests/skill-discovery.test.mjs` 中 `explain-fixture` 在打开 Settings 前以过期 `heading` 选择器等待 `Plugins → Skills` 超时（`Chrome Settings -> Skills` 子用例 PASS）；`tests/turn-limits.test.mjs` 的 UI/保存/重启限次校验（`T3`–`T8`）全部通过，仅尾部 `T9` `entered.promise` 因 `messages[input]?.content === 'Start a held run'` 字符串匹配与运行时上下文数组块不一致而超时。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；待用户在 `develop` 进行人工 UAT。

## 2026-12-29 · 聊天过程继续降噪：过滤 `bash` 命令步骤并为工具动作文案接入中英文 i18n

任务分支 `fix-hide-bash-steps`（`1e4f612`）已以 `git merge --no-ff` 合入本地 `develop`（`8e4156f`）。

- **过滤 `bash` 命令步骤**：
  - [packages/pi-adapter/project.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/project.ts) 新增 `isHiddenTranscriptTool`，在 `projectEntries` 中省略 `bash` 工具调用及其 `toolResult`（含分页 `resultOnly` 结果），保留原始 SQLite 记录、开发者 `Trace` 面板、文件产物列表以及交互式 `tool-approval` 审批卡片。
  - [apps/web/src/TurnProcess.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TurnProcess.tsx) 防御性跳过 `kind === 'tool' && name === 'bash'`（与 `thinking` 统一通过 `isHiddenMessage` / `isProcess` 控制），避免旧快照或 mock 事件透传；仅含 `bash` 的运行中/已停止轮次仍正常显示工作状态与停止结果。
- **工具动作文案 i18n（零协议破坏、实时切换语言）**：
  - [en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts) 与 [zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts) 新增 24 个 `chat.toolAction.*` 键（覆盖 `read`/`write`/`edit`/`grep`/`find`/`ls`/`bash`/`load_skill`/Memory/Agents/MCP 等全部内置工具及兜底）。
  - [TurnProcess.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TurnProcess.tsx) 导出 `formatToolSummary(tool, t)`，同时接入 `TurnProcess` 折叠栏摘要与 [builtins.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/builtins.tsx) `ToolCard` 标题（保留 `· <路径/参数>` 后缀）。
- **测试更新**：[tests/turn-process.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/turn-process.test.mjs) 验证 `bash` 不再出现在投影结果与 `.tool-card` 中（但仍保留在 `Trace`），纯 `bash` 的停止流程正常完成，且切换至 `zh-CN` 后 `读取 · example.txt`、`搜索 · local test fixture`、`MCP 工具 · unknown tool` 正常显示。

验证：任务分支通过 `npm run check`、`npm run lint`（283 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`、`tests/i18n.test.mjs`（**11/11 PASS**）与 `tests/turn-process.test.mjs`（**2/2 PASS**）；`develop`（`8e4156f`）复跑 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F31`（**F31 passing**，2/2 PASS）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；待用户在 `develop` 进行人工 UAT。

## 2026-12-29 · 聊天过程降噪：隐藏内部 `thinking` 推理块并移除中间说明行的重复操作栏

任务分支 `fix-transcript-noise`（`d15b22e`）已以 `git merge --no-ff` 合入本地 `develop`（`5fea0e6`）。

- **根因定位**：排查本地会话 `1d3f92cc-9786-4ef4-ab3a-8db15109a326`（`conversation_id = 40777`）确认 Provider（`sensenova-6.9-flash`）的 `toolUse` 响应格式正常，且 [project.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/project.ts) 已将过程性说明标记为 `final: false`；但在 [App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx) 中 `earlierReplyActions` 未排除 `message.final === false`，导致每条中间说明下方都挂载了占位的复制/置灰分叉操作栏（视觉上如同多轮对话）；此外，会话结尾连续 11 次收到上游 `502`/`503` `engine is not available temporarily`，故停在过程说明且未生成最终答复。
- **修复与降噪（与既有投影过滤风格统一）**：
  - [packages/pi-adapter/project.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/project.ts)：`projectEntries` 与 `projectView` 统一过滤内部推理 `thinking` 内容块（仅从投影层省略，保留原始 SQLite 记录与全部面向用户的 `assistant` 文本，包括 `final: false` 的过程说明和 `final: true` 的最终答复）。
  - [apps/web/src/TurnProcess.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TurnProcess.tsx)：`isProcess` 仅统计 `tool` 步骤，防御性跳过 `kind === 'thinking'` 消息并移除 `.turn-thought` 文本渲染，避免旧快照或 mock 事件透传推理文本。
  - [apps/web/src/App.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/App.tsx)：`earlierReplyActions` 增加 `message.final !== false` 过滤，不再给中间说明渲染复制/分叉操作栏与多余间距。
  - [tests/turn-process.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/turn-process.test.mjs)：验证 `reasoning_content` / `thinking` 不会出现在投影结果或 DOM `.turn-thought` 中，面向用户的中间说明仍保持可见，且 `.reply-actions-earlier` 仅出现在已完成的历史答复上。

验证：任务分支通过 `npm run check`、`npm run lint`（283 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`、`tests/turn-process.test.mjs`（**2/2 PASS**）与 `tests/w1-composer-onboarding.test.mjs`（**4/4 PASS**）；`develop`（`5fea0e6`）复跑 `npm run check`、`npm run lint`、`git diff --check` 与 `npm run verify:feature -- F31`（**F31 passing**，2/2 PASS）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；待用户在 `develop` 进行人工 UAT。

## 2026-12-29 · #224 对话式定时任务管理内置工具组（Automations）、定点调度（daily/cron）与官方通用「Steward / 大管家」发布至 Discover

任务分支 `wyf0931/feat-automations-automations-daily-cron`（`22af11c`）已以 `git merge --no-ff` 合入本地 `develop`（`f97598e`）。

- **定点调度引擎（向下兼容）**：[packages/protocol/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/protocol/index.ts) 新增可选 `AutomationSchedule`（`interval` / `daily` `HH:mm` / 5 字段 `cron` + 可选 IANA `timezone`），保留 `intervalMinutes` 兼容既有任务；新增零依赖纯调度模块 [packages/pi-adapter/automation-schedule.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/automation-schedule.ts)（DST 安全的墙钟时间计算、重启/晚跑不漂移、Vixie cron 语义校验），接入 [apps/server/automations.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/automations.ts) 与 [apps/server/control.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/control.ts)（含 `update` 透传 `schedule` 及 `recentRuns()`）。
- **独立 Opt-in `Automations` 工具组与硬护栏**：在 `PROFILE_TOOLS` 新增 7 项工具（`list_automations`、`list_automation_runs`、`list_workspaces`、`create_automation`、`update_automation`、`delete_automation`、`run_automation`），**均不加入 `DEFAULT_PROFILE_TOOLS` / `NEW_AGENT_DEFAULT_TOOLS`**。新增 [packages/pi-adapter/automation-tools.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/automation-tools.ts) 并在 [packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts)、[apps/server/host.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/host.ts) 与 [packages/pi-adapter/tool-approval.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/tool-approval.ts) 完成挂载：写类工具仅顶层交互会话可用（委派子会话/Team/automation/eval 硬拒绝），`<15` 分钟高频间隔须 `confirmHighFrequency: true`，删除须 `confirmDelete: true` 且先停用，全部变更写入治理日志。
- **Automations UI 与双语文案**：[apps/web/src/LibraryPages.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/LibraryPages.tsx)、[apps/web/src/profile-tools.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/profile-tools.ts)、[apps/web/src/ProfilesPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ProfilesPage.tsx)、[en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts) 与 [zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts) 支持在新建/编辑弹窗切换 `daily` / `interval` / `cron` 及可选 IANA 时区，并在 **Agents → Tools** 呈现独立 **Automations / 定时任务** 分组（8 → 9 组）。
- **发布至 Discover（完全可移植，零本地绑定）**：
  - [registry/skills.json](file:///Users/scott/orca/projects/pi-harness/registry/skills.json)（42 → 43 项）新增 **`automation-task-manager@1.0.0`**（`official/skill-automation-task-manager@1.0.0`）：7 槽位解析、先推荐 Prompt 草案再用 `ask_user` 对齐、确认落地、失败巡检与删除红线。
  - [registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json)（13 → 14 项）新增 **`Steward@1.0.0`**（`official/agent-steward@1.0.0`，大管家 / 平台级 Assistant & Bot）：包含完整 `Automations` 工具组、基础交互/协作/Skills/MCP/CodeMode 工具、开启 `memory: { enabled: true, mode: "deferred" }`，绑定 `["automation-task-manager", "shared-context-protocol"]`，`recommendedMcpServers: []`、`recommendedExtensions: []`（零本地路径、零环境变量、零私人 MCP 依赖）。

验证：任务分支通过 `npm run validate:registry`（43 skills / 14 agents / 3 commands / 2 teams）、`npm run check`、`npm run lint`（283 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 与 5 套测试 **33/33 PASS**（含新增 [tests/automation-tools.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/automation-tools.test.mjs) 5/5、`profile-tools-groups` 5/5、`registry-validation` 2/2、`resource-registry` 10/10、`i18n` 11/11）；`develop`（`f97598e`）复跑 `npm run validate:registry`、`npm run check`、`npm run lint`、`git diff --check` 与 `tests/automation-tools.test.mjs`（**5/5 PASS**）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；未直接修改用户本机运行中的 `preferences.json`（请用户在 **Agents → Discover** 安装 `Steward` 或在本地「大管家」中按需勾选 **Automations** 工具组与开启 **Persistent Memory**）；真实模型端到端对话式创建/巡检待用户在 `develop` 进行人工 UAT。

## 2026-12-29 · #223 陪伴式学习导师 `Learning Buddy`、自适应教学 / ZPD 认知盲区双技能与 `/zpd-daily` 命令

任务分支 `feat-223-learning-buddy-agent`（`543d308`）已以 `git merge --no-ff` 合入本地 `develop`（`67e7255`）。

- **双官方学习技能（[registry/skills.json](file:///Users/scott/orca/projects/pi-harness/registry/skills.json)，40 → 42 项）**：
  - **`adaptive-learning-companion@1.0.0`**（`official/skill-adaptive-learning-companion@1.0.0`）：强制意图与起点分级门禁（L0–L1 完全新手走 **Primer 科普模式**，严禁盲目苏格拉底猜谜；L2–L3 引导式练习 + 间隔提取 + **`InteractiveCanvas`** 单文件 HTML 交互实验；L4–L5 严格苏格拉底与对抗性追问、0–5 ASCII 技能图、一次一问、严格升级与零阿谀）；内置 `wait what` 大白话重讲协议、Memory + `learning/`（`GLOSSARY.md` / `records/` / `lessons/`）状态化沉淀与学习控制指令。
  - **`zpd-blindspot-briefing@1.0.0`**（`official/skill-zpd-blindspot-briefing@1.0.0`）：融合维果茨基最近发展区（ZPD）× **Max32 决策改变滤网** × 行动闭环（1 项立即可用成果 + 1 个 ≤15 分钟可验证实验 + 3 道 `[原理]`/`[决策]`/`[迁移]` 非开放题），支持领域聚焦与 20–30% 跨学科惊喜破茧、`deepseek-tools`/`arxiv-hub`/`wikipedia-hub`/`hackernews-hub` 核实真实来源（零幻觉链接）、Persistent Memory 与 `learning/zpd-log.md` 防重复（支持连续多日深挖）以及 Scheduled Tasks（Automations）无人值守折叠解析输出。
- **官方 Agent 与命令**：
  - [registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json)（12 → 13 项）新增 **`Learning Buddy@1.0.0`**（`official/agent-learning-buddy@1.0.0`）：16 项最小权限工具（含 5 项基线工具、`ask_user`、`publish_artifact`、`delegate_agent`，不含 `bash`/`Models`/`Governance`/`System`）；开启 `memory: { enabled: true, mode: "deferred" }`；绑定 `recommendedMcpServers: ["deepseek-tools"]` 与 6 项官方技能（无同名多包歧义，支持 `allowUnresolvedDependencies: false` 零歧义一键安装）。`socratic-tutor`/`teach`/`wait-what`/`grill-me` 仅在 `instructions` 作为可选 `skills.sh` 参考。
  - [registry/commands.json](file:///Users/scott/orca/projects/pi-harness/registry/commands.json)（2 → 3 项）新增 **`zpd-daily@1.0.0`**（`official/command-zpd-daily@1.0.0`，支持可选关注领域参数）。
- **测试与文档**：同步更新 [tests/registry-validation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/registry-validation.test.mjs)、[tests/resource-registry.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/resource-registry.test.mjs)（新增 `Learning Buddy` 严格零歧义一键安装与依赖绑定端到端测试）、[registry/README.md](file:///Users/scott/orca/projects/pi-harness/registry/README.md)、[docs/DECISIONS.md](file:///Users/scott/orca/projects/pi-harness/docs/DECISIONS.md) 与 [CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。

验证：任务分支通过 `npm run validate:registry`（42 skills / 3 commands / 13 agents / 2 teams）、`npm run check`、`npm run lint`（280 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 与 3 套测试 **15/15 PASS**；`develop`（`67e7255`）复跑静态检查、`npm run verify:feature -- F52 F66`（`F52` 10/10 PASS、`F66` 10/10 PASS）以及 [registry-validation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/registry-validation.test.mjs) + [team-registry.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-registry.test.mjs)（**5/5 PASS**）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；`deepseek-tools` 实时检索需用户本机配置 `DEEPSEEK_API_KEY`；每日 ZPD 定时推送需用户在 **Automations** 中按需创建定时任务；待用户在 `develop` 进行人工 UAT。

## 2026-12-28 · #211 通用角色与垂直能力分层：将 RAG/技术栈限制从 Agent/Team 下沉到 Skill（新增 macOS & JVM 技能）

任务分支 `refactor-211-generalize-agents-teams`（`8546447`）已以 `git merge --no-ff` 合入本地 `develop`（`84a344e`）。

- **通用化官方 Agent 定义（去 RAG/Python/daisyUI 绑定）**：[registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json) 升级 6 个核心角色——`coder@2.0.0`（跨栈 Principal Engineer，覆盖 Web / macOS 桌面 / Python / Node / Java / Groovy / CLI / AI 系统，从默认 `recommendedSkills` 移出 `sqlite-fts5-vector-rag`、`python-uv-fastapi-service`、`daisyui`）、`QA & Eval Engineer@2.0.0`（移出 `sqlite-fts5-vector-rag`，AI/RAG 评测改为按需加载 `qa-eval-verification`）、`Chief of Staff@2.0.0`、`Product Manager@1.5.0`、`UI/UX Designer@1.4.0`（移出 `daisyui`，改为目标项目既有设计系统/平台 HIG）、`Project Manager@1.5.0`。
- **新增高频垂直工程技能与统一路由矩阵**：[registry/skills.json](file:///Users/scott/orca/projects/pi-harness/registry/skills.json)（38 → 40 项）新增 **`macos-app-engineering@1.0.0`**（Swift/Tauri、非 App Sandbox、签名/Gatekeeper 诚实口径、主线程/IOKit 生命周期、GUI `PATH`、数据目录与 LaunchServices）与 **`jvm-java-groovy-engineering@1.0.0`**（Gradle/Maven wrapper、JDK 工具链、`@CompileStatic`/GString、显式超时与有界池、快慢测试分离），并升级 **`software-architecture-design@1.1.0`** 为跨栈技能路由矩阵。
- **官方 Team 通用化命名与幂等平滑迁移**：[registry/teams.json](file:///Users/scott/orca/projects/pi-harness/registry/teams.json) 将 `Agent & RAG Delivery Studio` 重命名为 **`Product Delivery Studio@2.0.0`**、`Engineering & RAG Squad` 重命名为 **`Engineering Squad@2.0.0`**，同步全部引用。[packages/pi-adapter/preferences.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/preferences.ts) 新增 `migrateLegacyTeamNames()`，原地平滑迁移既有 `teams[]` 与 `registryInstalls` 键（保留 `id`、成员、预算与会话引用，避免重复），并在 **Teams → Discover** 识别为 `installed: true` / `upgradeAvailable: true`。同步更新 [commands.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/commands.ts)、[registry/README.md](file:///Users/scott/orca/projects/pi-harness/registry/README.md)、[.agents/skills/verify-omatelier/features/teams-and-trace.md](file:///Users/scott/orca/projects/pi-harness/.agents/skills/verify-omatelier/features/teams-and-trace.md)、[docs/DECISIONS.md](file:///Users/scott/orca/projects/pi-harness/docs/DECISIONS.md) 与 [CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。

验证：任务分支通过 `npm run validate:registry`（40 skills / 12 agents / 2 teams）、`npm run check`、`npm run lint`（280 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 与 6 套测试 **23/23 PASS**；`develop`（`84a344e`）复跑静态检查、`npm run verify:feature -- F52 F66`（`F52` 9/9 PASS、`F66` 9/9 PASS）以及 [registry-validation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/registry-validation.test.mjs)、[team-registry.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-registry.test.mjs)（含旧名幂等迁移与升级检测用例）、[team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs)（**10/10 PASS**）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；本机已安装的旧版官方 Agent/Team 需在 **Discover** 升级后刷新指令与推荐技能；待用户在 `develop` 进行人工 UAT。

## 2026-12-28 · #222 团队编排瘦身与去重、Shift-Left 注册表强校验、`verify-app-builder` / `verify-omatelier` 与核心 Agent 方法论升级

任务分支 `feat-222-team-agent-architecture-upgrade`（`8f21693`）已以 `git merge --no-ff` 合入本地 `develop`（`069a1b7`）。

- **Shift-Left 注册表强校验与 `team.ts` 运行时去重**：[scripts/validate-registry.mjs](file:///Users/scott/orca/projects/pi-harness/scripts/validate-registry.mjs) 导出可单测的 `validateRegistryData()` 与 `BASELINE_AGENT_TOOLS`，在既有安全检查之上强制校验 Skill YAML frontmatter（`name` 与 `entry.name` 一致且 `description` 非空）、Agent `tools` 均在 `PROFILE_TOOLS` 中且无重复/均含 5 项基线工具，以及 `teams.json` ↔ `agents.json` 跨文件引用一致性（`leaderRef` / `agentRef` / `recommendedAgents`）；新增 [tests/registry-validation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/registry-validation.test.mjs) 对 8 类真实错漏做反向失效验证。[packages/pi-adapter/team.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/team.ts) 将硬编码的 14 条业务细则精简为 7 条通用运行时契约（保留 `Hub-and-Spoke Orchestration Rules:` 标题兼容 `extractTeamTaskSummary`），明确**强耦合改动单 Owner 端到端负责，并行 Fan-out 仅用于无文件冲突的独立切片或竞争性产物**。
- **官方验证技能与核心技能升级**：[registry/skills.json](file:///Users/scott/orca/projects/pi-harness/registry/skills.json)（37 → 38 项）新增 **`verify-app-builder@1.0.0`**（为本地项目生成并实跑验证 `.agents/skills/verify-<app>/SKILL.md` 与用户视角 Feature Map）；升级 `session-retro-diagnosis@1.1.0`（Shift-Left 五级修环境阶梯 + 禁止业务任务中途顺手改 Skill）、`qa-eval-verification@1.2.0`（Proven-Findings 铁律 + 测量数字自检）与 `product-prototype-blueprint@1.1.0`（基于 `InteractiveCanvas` 的 2–3 变体单切换器一次性原型契约）。
- **核心 Agent 与精简 3 人工程小队**：[registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json) 升级 7 个核心角色（`Chief of Staff@1.4.0`、`coder@1.6.0`、`QA & Eval Engineer@1.4.0`、`Inspector@1.3.0`、`Data Collector@1.2.0`、`Product Manager@1.4.0`、`UI/UX Designer@1.3.0`），引入 `Build the Lever`、*Why*-only 注释原则、Proven-Findings 与 `InteractiveCanvas` 原型分离。[registry/teams.json](file:///Users/scott/orca/projects/pi-harness/registry/teams.json) 将 **`Engineering & RAG Squad@1.3.0`** 精简为 3 人高密小队（`Chief of Staff` + `coder` + `QA & Eval Engineer`，消除与 `Project Manager` 的重叠），并将 **`Agent & RAG Delivery Studio@1.3.0`**（7 角色）全部引用对齐最新 `installRef`。
- **本仓 Dogfood 项目级技能（反冗余自审）**：沉淀按需加载的 [.agents/skills/verify-omatelier/](file:///Users/scott/orca/projects/pi-harness/.agents/skills/verify-omatelier/SKILL.md)（含 4 份用户视角验收地图，已对隔离临时 Host + Chrome 实跑验证并确认 proof JSON 在清理后留存：`doctor 200/200`、8 分组、17 默认工具、`overflow390: false`、`consoleErrorCount: 0`）。自审后**主动删除**初拟的 `shift-left-omatelier`（约 80% 复述现有脚本门禁，遵守“删废话、留约束”）。同步更新 [docs/DECISIONS.md](file:///Users/scott/orca/projects/pi-harness/docs/DECISIONS.md) 与 [CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。

验证：任务分支通过 `npm run validate:registry`、`npm run check`、`npm run lint`（280 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`；`develop`（`069a1b7`）复跑静态检查、`npm run verify:feature -- F52 F66`（`F52` 9/9 PASS、`F66` 9/9 PASS）以及 [registry-validation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/registry-validation.test.mjs)、[team-registry.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-registry.test.mjs)、[team-budget.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-budget.test.mjs)、[team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs)、[agent-delegation.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/agent-delegation.test.mjs)（**13/13 PASS**）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop` 打包；既有无关失败（未涉及本次改动）包括 `tests/teams.test.mjs`（W2-1 `EmptyState` 引入第二个 `New team` 按钮导致的 Playwright strict-mode 冲突，未运行 `verify:feature -- F06`）与 `tests/skill-discovery.test.mjs:44`（等待 `explain-fixture` 标题超时，本任务未修改任何 UI 文件）；本机已安装的旧版 `Engineering & RAG Squad` 或官方 Agent 需在 Discover 升级后生效。待用户在 `develop` 做人工 UAT。

## 2026-12-28 · #221 提升默认与内置智能体基础能力（Skills/CodeMode/MCP 默认勾选）并优化工具分组（独立 Governance 治理组）

任务分支 `feat-221-agent-default-tools-grouping`（`8c50cd3`）已以 `git merge --no-ff` 合入本地 `develop`（`af14ae6`）。

- **统一 17 项世界级基础工具基线**：[packages/protocol/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/protocol/index.ts) 将 `DEFAULT_PROFILE_TOOLS` 与 `NEW_AGENT_DEFAULT_TOOLS` 统一为 17 项核心能力（文件读写检索、`list_skills` / `load_skill`、`publish_artifact`、`ask_user`、`list_agents` / `delegate_agent`、`bash` / `codemode`、`search_tools` / `list_mcp_servers`）；`search_tools` 默认启用后默认 `Chat` 及未显式声明 `tools` 的 Agent 自动以延迟模式加载 MCP 工具（`agent.deferred` + `agent.callable`）。`Models`、`Governance` 与 `System`（`AGENT_ADMIN_TOOLS`）保持 opt-in；已有用户显式保存 `tools` 列表的 Agent 保持原值不被静默扩大。
- **`create_agent` 默认回退对齐与防提权**：[packages/pi-adapter/agent-management.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/agent-management.ts) 定义 `CREATE_AGENT_FALLBACK_TOOLS`（`read/grep/find/ls/list_workspace_files/list_skills/load_skill/codemode/search_tools/list_mcp_servers`），省略 `args.tools` 时按 `callerTools` 过滤以守住防提权边界。
- **对齐全部 12 个官方内置智能体**：[registry/agents.json](file:///Users/scott/orca/projects/pi-harness/registry/agents.json) 升级缺失 `codemode` 或 `list_mcp_servers` 的 5 个官方角色——`Chat`（`1.2.0`）、`Project Manager`（`1.4.0`）、`UI/UX Designer`（`1.2.0`）、`Chief of Staff`（`1.3.0`）、`Inspector`（`1.2.0`），确保全部 12 个官方 Agent 均默认包含 `list_skills`、`load_skill`、`codemode`、`search_tools`、`list_mcp_servers`，同时保留非 Shell 角色的 `bash` 限制、`publish_artifact` 收口与 `AGENT_ADMIN_TOOLS` 安全边界。
- **独立 `Governance` 治理组与 8 组视觉均衡布局**：[apps/web/src/profile-tools.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/profile-tools.ts)、[ProfilesPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ProfilesPage.tsx)、[en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts) 与 [zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts) 将 5 项治理/可观测性工具（`get_project_cost_report`、`inspect_session_trace`、`list_anomaly_sessions`、`list_governance_events`、`publish_governance_briefing`）从 `Read`/`Write` 抽离为独立 opt-in 分组 **`Governance`（治理与诊断）**，并整合 **`Skills & MCP`（技能与 MCP）**，按 5 组默认核心能力（`Read` / `Write` / `Skills & MCP` / `Delegation` / `Script`）+ 3 组按需 opt-in（`Models` / `Governance` / `System`）呈现；同步更新 [docs/DESIGN.md](file:///Users/scott/orca/projects/pi-harness/docs/DESIGN.md)、[docs/DECISIONS.md](file:///Users/scott/orca/projects/pi-harness/docs/DECISIONS.md) 与 [CHANGELOG.md](file:///Users/scott/orca/projects/pi-harness/CHANGELOG.md)。

验证：任务分支通过 `npm run validate:registry`（37 skills / 12 agents）、`npm run check`、`npm run lint`（279 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check`；任务分支跑 7 套测试 37/38 通过（`agent-management`、`governance-event-bus`、`i18n`、`mcp-diagnostics`、`profile-tools-groups`、`resource-registry` 全过），`profiles.test.mjs` 的 `migrate idempotently` 通过；`develop`（`af14ae6`）复跑静态检查、`npm run verify:feature -- F52 F66`（`F52` 9/9 PASS、`F66` 9/9 PASS）以及 [tests/profile-tools-groups.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/profile-tools-groups.test.mjs) + [tests/i18n.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/i18n.test.mjs)（**16/16 PASS**）。既有无关失败（均未涉及本次改动）：`tests/profile-memory.test.mjs:442`（搜索与分类控件高度 0.18px 子像素差）与 `tests/profiles.test.mjs:80`（`#217` 已记录的 `worktreeDefault: undefined` 比较差异）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop` 打包；已保存显式 `tools` 的用户本机 Agent 不会被自动覆盖（需在 Discover 升级官方 Agent 或在 Agents → Tools 按需勾选）；待用户在 `develop` 进行人工 UAT。

## 2026-12-28 · #216 第一性原理审查与根因加固（权限诚实语义 / 自动授权 / 主线程点击 / 日志 / Team 耗时 / 文案本地化）

基于 `first-principles-review`（Tier L 六维审查）复盘 `#216` 初版实现后，在任务分支 `fix-216-notifications-hardening`（`a56b98e`）一次性修复 7 项真实缺陷并无冲突合入本地 `develop`（`f6177ca`）：

- **诚实授权与发送语义（消除静默丢弃与假 `"sent"`）**：[notifications.rs](file:///Users/scott/orca/projects/pi-harness/apps/desktop/src-tauri/src/notifications.rs) 新增纯决策函数 `decide_send_action()` 与 `can_deliver_with_status()`；区分 `timeout` 与 `unsupported`；仅在 `authorized`/`provisional` 时真正投递并仅在 `UNUserNotificationCenter` 回调成功时返回 `"sent"`；首次真实通知或测试通知遇到 `notDetermined` 时自动触发一次 `requestAuthorizationWithOptions:`（由 `AUTO_REQUESTED` 防重复弹框），未授权/超时均诚实返回状态并由前端自动降级为 Toast。
- **macOS 主线程安全与可观测日志**：[main.rs](file:///Users/scott/orca/projects/pi-harness/apps/desktop/src-tauri/src/main.rs) 将通知点击回调 `emit_notification_click` 切至 `app.run_on_main_thread(...)`，避免后台 Delegate 线程调用 AppKit；全链路（delegate 安装、权限查询/请求、发送结果、超时、错误、点击、打开系统设置）写入无正文敏感信息的 `[notifications]` 日志到 `~/Library/Logs/Omatelier/desktop.log`。
- **修复 Team 耗时永远缺失与多层子代理监听盲区**：[team.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/team.ts) 在删除 `state.active` 前将 `startedAt` 持久化至终态 `TeamRunEntry`；[packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) 的 `watchNotifications` 同时兼容历史 `working` 条目 `at` 回退，并将审批/提问 `parent` 扩展从 1 跳修复为最多 8 跳（与 `resolveVisibleRoot` 对称）。
- **本地化失败原因 + 一键测试通知**：[apps/web/src/notifications.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/notifications.ts)、[en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts) 与 [zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts) 为全部 11 类内部失败码补齐中英文文案（杜绝 `"runtime-failed"` 英文码透出中文正文）；[NotificationsSettings.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/NotificationsSettings.tsx) 新增「发送测试通知 / Send test」按钮、支持 `timeout` 状态提示与系统设置入口，并在修改设置时清除陈旧测试提示。

验证：任务分支通过 `cargo fmt --check`、`cargo test --offline`（**24/24 PASS**，含 `decides_honest_send_actions_without_false_sent`）；`develop`（`f6177ca`）通过 `npm run check`、`npm run lint`（279 files，0 warnings / 0 errors，UI quality check PASS）、`npm run build`、`git diff --check` 以及 [notifications.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/notifications.test.mjs) + [i18n.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/i18n.test.mjs)（**16/16 PASS**）。未验证条件：本机当前安装的 `/Applications/Omatelier.app`（`19:51` 构建）尚未包含本次 `f6177ca` 加固；按默认不打包策略未执行 `build:desktop`，请重新打包安装后在 `Settings → Notifications` 点击「发送测试通知」并在真机验证 macOS 26.5 ad-hoc 签名下的系统授权弹窗、声音、勿扰模式与后台点击唤醒。

## 2026-12-28 · #220 第一性原理深度重构 + 沉淀 `first-principles-review` 反拟合审查协议

任务分支 `wyf0931/mcp-server-search_tools-profile-mcp`（`72c6c9a`）已以 `git merge --no-ff` 合入本地 `develop`（`f54da02`）。

- **元经验沉淀（`first-principles-review`）**：
  - 在 [registry/skills.json](registry/skills.json) 新增官方技能 **`first-principles-review`**（`official/skill-first-principles-review@1.0.0`，同步安装至本机 `~/.agents/skills/first-principles-review/SKILL.md`），定义分层按需触发机制（Tier S 跳过 / Tier M 60 秒 4 问快检 / Tier L 六维第一性原理与反拟合审查 + 红旗反模式对照表），强调以用户价值与系统不变式（而非 Issue 表象清单）为判据。
  - 在 [registry/agents.json](registry/agents.json) 为 **`coder`**（`1.5.0`）、**`QA & Eval Engineer`**（`1.3.0`）和 **`Inspector`**（`1.1.0`，同时补齐 `recommendedMcpServers` / `recommendedExtensions` / `shared-context-protocol` 契约一致性）挂接薄触发钩子与推荐技能，并为官方绑定 MCP 的 Agent 显式授予 `list_mcp_servers`。
- **#220 六项架构级重构**：
  1. **实证本机 `chrome-devtools-mcp` 握手 + 抽离共享 `cli-path.ts`**：实测本机 `chrome-devtools-mcp` v1.15.0 stdio `initialize` 握手返回 `init_ok`；抽离 [packages/pi-adapter/cli-path.ts](packages/pi-adapter/cli-path.ts) 供 `mcp.ts` 与 `external-agents/probe.ts` 共同依赖（消除反向跨模块耦合），并在 `resolveCliExecutable()` 中将 `dirname(resolvedPath)` **前置**到子进程 `PATH`，确保 `#!/usr/bin/env node|python3` 脚本使用同工具链解释器；[packages/pi-adapter/mcp.ts](packages/pi-adapter/mcp.ts) 同时透出脱敏后的运行时 `callTool` 错误摘要。
  2. **根治子会话 `modelTools` 泄漏不变式**：[packages/pi-adapter/index.ts](packages/pi-adapter/index.ts) 的 `configureChild` 显式写入 `modelTools: null`，彻底切断父会话已加载延迟工具向委派子会话/Team 成员的泄漏。
  3. **删除 Demo 级字符串拟合，统一复用 BM25**：移除 `search_tools` 中的纯 ASCII 正则与硬编码英文停用词，直接复用 `@earendil-works/pi-codemode/discovery` 的 `searchCatalog` 且仅检索已激活的延迟来源工具（`tool.deferred === true`），消除核心工具误报噪声；提示语动态遵循当前 Agent 是否实际拥有 `list_mcp_servers`。
  4. **诚实 UI 开关与最小权限边界**：`extensionsFor()` 严格按 `selection.has('list_mcp_servers')` 挂载（取消勾选即真正移除）；`list_mcp_servers({ scope: 'all' })` 仅允许顶层交互会话且具 agent-admin 权限的 Agent 枚举全量本地 Server，普通/子会话强制收敛为 `profile` 范围并标注 `scopeRestricted: true`；`mcp-status` 告警按 Server 名确定性排序。
  5. **对称写入保护**：[packages/pi-adapter/agent-management.ts](packages/pi-adapter/agent-management.ts) 统一 `skills`、`extensions` 与 `mcpServers` 的严格校验语义——未解析任何引用时默认中止写入并保留原值，仅显式传 `force: true` 才跳过并记告警。
  6. **零盲区测试与漂移修复**：[tests/mcp-diagnostics.test.mjs](tests/mcp-diagnostics.test.mjs) 补齐 `resolveCliExecutable` PATH 前置、子会话 `modelTools` 隔离、BM25 已激活工具零误报、`list_mcp_servers` 勾选开关诚实性与 `scope: "all"` 最小权限测试；[tests/agent-management.test.mjs](tests/agent-management.test.mjs) 覆盖三类资源对称中止与 `force: true`；[tests/resource-registry.test.mjs](tests/resource-registry.test.mjs) 同步官方目录断言（12 agents / 37 skills）。

验证：任务分支与 `develop`（`f54da02`）均通过 `npm run validate:registry`（37 skills / 12 agents）、`npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 0 violations）、`npm run build`、`git diff --check`；任务分支 6 套测试 **35/35 PASS**，`develop` 复跑 `tests/mcp-diagnostics.test.mjs`、`tests/agent-management.test.mjs`、`tests/external-agents.test.mjs`、`tests/resource-registry.test.mjs` **19/19 PASS**。未验证条件：按用户要求与默认策略未执行 `build:sidecar` / `build:desktop` / `test:desktop` 打包。

## 2026-12-28 · #219 评测治理日志长文本横向溢出

修复提交 `4ed33bd` 已合入本地 `develop`（合入提交 `f4f3f42`）。治理卡片的长标题、路径、URL、工具名和验证摘要在卡片内换行。前后快照在窄屏按单列显示。

任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 和定向测试（11/11）。合入后复跑静态检查、F46（2/2）、F47（3/3）及治理日志测试（3/3）。Chrome 覆盖 1440px / 390px、中英文、亮暗主题、快照开合、事件与目标筛选、会话跳转、Issue 链接和回滚。待在 `develop` 进行人工 UAT，桌面打包尚未执行。

## 2026-12-28 · #220 修复 MCP 故障可观测性、search_tools 诊断隔离、GUI PATH 查找与 Profile 写入保护，并重命名 Harness Analyst → Inspector

任务分支 `wyf0931/mcp-server-search_tools-profile-mcp`（`72598c5`）已以 `git merge --no-ff` 合入本地 `develop`（`19fe53a`）。

- **真实会话复盘根因（`900d1d9e-f801-41ae-9958-97c134978b48`，conv `38479` / child `38574`）**：
  1. `chrome-devtools-mcp` 实际安装在 `/Users/scott/.nvm/versions/node/v24.23.0/bin/chrome-devtools-mcp`，但 [packages/pi-adapter/mcp.ts](packages/pi-adapter/mcp.ts) 仅透传宿主 `process.env.PATH`，macOS GUI 桌面端缺少 nvm Node `bin` 目录导致 stdio 启动找不到命令。
  2. MCP 连接失败仅写入 `failures` map，未注入模型上下文，也无只读自检工具。
  3. `pi-durable` 的 `search_tools` 仅检索 `agent.deferred`（未加载工具），当失败 server 0 工具且另一 server 工具已激活时返回裸 `"No matching tools found."`。
  4. [packages/pi-adapter/agent-management.ts](packages/pi-adapter/agent-management.ts) 仅对比 `preferences.mcp`（`harness` 来源），忽略 `~/.pi/agent/mcp.json`（`pi` 来源），且解析失败时静默降级写入 `[]`。
  5. 本地存在重复 Agent：`Inspector`（`4e07c380-6527-4969-a085-1b752d06ea4b`，保留记忆、`deepseek-tools` 与默认模型）与 `Harness Analyst`（`8fa69a03-46b5-4ba6-9d4f-37cad504e9a2`，官方 Registry 安装的新版指令与 3 个 `skillIds`，无记忆）。
- **改动**：
  - [packages/pi-adapter/mcp.ts](packages/pi-adapter/mcp.ts)：stdio 启动接入 `resolveCliExecutable()` 补全 GUI `PATH`；新增脱敏只读状态接口 `statusForServers()`（`McpServerRuntimeStatus`）。
  - [packages/protocol/index.ts](packages/protocol/index.ts)、[apps/web/src/profile-tools.ts](apps/web/src/profile-tools.ts)、[apps/web/src/i18n/en.ts](apps/web/src/i18n/en.ts)、[apps/web/src/i18n/zh-CN.ts](apps/web/src/i18n/zh-CN.ts)、[packages/pi-adapter/project.ts](packages/pi-adapter/project.ts)：注册内置工具 `list_mcp_servers`（Discovery 分组与双语文案）。
  - [packages/pi-adapter/index.ts](packages/pi-adapter/index.ts)：新增 `list_mcp_servers` 工具、动态 `mcp-status` 提示词告警段（`CONNECT_FAILED` / `UNCONFIGURED` / `INVALID_CONFIG`），并增强 `search_tools` 在返回同时提示已激活匹配工具及不可用已映射 MCP server；向 `agentManagementExtension` 传入完整 `mcp.list()`。
  - [packages/pi-adapter/agent-management.ts](packages/pi-adapter/agent-management.ts)：`create_agent` / `update_agent` 解析范围覆盖 `harness` 与 `pi` 双来源，未解析成功时默认中止写入并保留原 `mcpServers`（仅显式 `force: true` 才允许丢弃）。
  - [registry/agents.json](registry/agents.json)：将官方 `Harness Analyst`（`official/agent-harness-analyst@1.0.0`）重命名为 `Inspector`（`official/agent-inspector@1.0.0`，督察员）并授予 `list_mcp_servers`。
  - 测试：[tests/mcp-diagnostics.test.mjs](tests/mcp-diagnostics.test.mjs) 新增 #220 端到端测试（故障隔离、`CONNECT_FAILED` 提示、`list_mcp_servers` 无凭据泄露、`search_tools` 诊断）；[tests/agent-management.test.mjs](tests/agent-management.test.mjs) 覆盖 `pi` 来源解析与写入保护；[tests/profile-tools-groups.test.mjs](tests/profile-tools-groups.test.mjs) 同步 `list_mcp_servers`。

验证：`develop`（`19fe53a`）通过 `npm run validate:registry`、`npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 0 violations）、`npm run build`、`git diff --check` 以及 `OMA_SKIP_BUILD=1 node --test tests/mcp-diagnostics.test.mjs tests/agent-management.test.mjs tests/profile-tools-groups.test.mjs tests/i18n.test.mjs`（**21/21 PASS**）。另查得 `tests/resource-registry.test.mjs` 存在 2 处历史基线数量断言过时（预期 11 agent / 35 skill，当前为 12 / 36），本次未改动。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；因运行中的桌面 Host（PID `54678`，端口 `4317`）启用了鉴权（`401`）且内存持有配置，**未直接改动本机运行中的 `preferences.json`**——需用户退出应用后合并 `Inspector`/`Harness Analyst` 并恢复 `coder.mcpServers`，再重启新版本做真实 `chrome-devtools` 启动与人工 UAT。

## 2026-12-28 · #218 新增 macOS 运行时防休眠能力（原生 IOKit 断言）与 Settings 开关

任务分支 `wyf0931/feat-desktop-macos-settings-on-off-off-orca-caff`（`cdbd3a2`）已以 `git merge --no-ff` 合入本地 `develop`（`d2ad3f8`）。

- **原生 macOS IOKit 断言（零新增 Cargo 依赖）**：新增 [apps/desktop/src-tauri/src/power.rs](apps/desktop/src-tauri/src/power.rs)，在 macOS 上直接链接 `IOKit` / `CoreFoundation` 调用 `IOPMAssertionCreateWithName` 持有 `PreventUserIdleSystemSleep`（`kIOPMAssertionLevelOn`），并通过 `IOPMAssertionRelease` 幂等释放；不影响屏幕正常熄灭，也不阻止用户手动睡眠、重启或关机；非 macOS 平台安全空操作。
- **单一所有者生命周期**：`PowerManager` 挂载于 `AppState`，在 `wait_for_host` 就绪后从 Host 拉取 `GET /api/settings/keep-awake` 恢复状态；关闭/隐藏主窗口（`CloseAction::Hide`）保持断言，所有退出路径（`shutdown_sidecar`、`SIGTERM`/`SIGINT`、`RunEvent::Exit`、`install_update`）及 `Drop` 自动释放。新增 Tauri 命令 `keep_awake_status` 与 `set_keep_awake`（已注册至 `build.rs` 与 `capabilities/remote-drag.json`）。
- **协议、Host API 与偏好持久化**：在 [packages/protocol/index.ts](packages/protocol/index.ts) 新增 `KeepAwakeSettings` / `DEFAULT_KEEP_AWAKE_SETTINGS`（默认 `enabled: false`）与 `Settings.keepAwake` / `Settings.hostPlatform`；在 [packages/pi-adapter/preferences.ts](packages/pi-adapter/preferences.ts) 新增 `normalizeKeepAwakeSettings`；在 [apps/server/host.ts](apps/server/host.ts) 新增 `GET/POST /api/settings/keep-awake` 并透出 `keepAwake` / `hostPlatform`。
- **Settings UI 与 i18n**：新增 [apps/web/src/KeepAwakeSettings.tsx](apps/web/src/KeepAwakeSettings.tsx) 并接入 `Settings → General`（仅 `hostPlatform === 'darwin'` 显示），提供 On/Off 开关、`FieldHelp` 语义说明、桌面端实时 `Active` / `生效中` 状态徽标与浏览器模式回退提示；补齐 `en`/`zh-CN` 文案、语义令牌样式（无裸 hex）与 `390px` 窄屏适配。

验证：任务分支通过 `cargo fmt --check`、`cargo test --offline`（**23/23 PASS**，含真实 macOS `pmset -g assertions` 断言可见与释放验证）、`npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 0 violations）、`npm run build`、`git diff --check` 以及 [tests/keep-awake.test.mjs](tests/keep-awake.test.mjs) + [tests/i18n.test.mjs](tests/i18n.test.mjs)（**14/14 PASS**）。合入 `develop`（`d2ad3f8`）后复跑 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与 `OMA_SKIP_BUILD=1 node --test tests/keep-awake.test.mjs`（**3/3 PASS**）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；真机打包 `.app` 后关窗隐藏保持断言与退出释放需用户自行打包后做人工 UAT。

## 2026-12-28 · #186 修复 Settings → Usage 模型排行显示自定义 Provider UUID 与徽标溢出遮挡

任务分支 `wyf0931/settings-usage-7-30-12-agent-workspace-team-toke`（`323acd3`）已以 `git merge --no-ff` 合入本地 `develop`（`07aa962`）。

- **根因**：(1) `buildUsageReport()` 直接将原始 `sample.provider` 写入 `sublabel`，未通过 `ModelManager` 映射为人类可读的 Provider / Model 名称，导致自定义服务商显示内部 UUID（`custom-<uuid>`）；(2) `.usage-row-badge` 设置了 `flex: none` 且无 `max-width`/`overflow: hidden`，长 Provider UUID 将 `.usage-row-name` 挤压至 `0px` 并溢出遮挡右侧 `总 Token 数` 列。
- **修复**：
  - [packages/pi-adapter/usage-stats.ts](packages/pi-adapter/usage-stats.ts) 支持传入 `providerNames` 与 `modelNames` 映射；已注册 Provider 解析为可读名称，外部 CLI 保留引擎标识，已删除的 `custom-*` Provider 隐藏原始 UUID 并标记 `deleted: true`（模型本身仍保留可读名称或原始模型 ID）。
  - [packages/pi-adapter/index.ts](packages/pi-adapter/index.ts) 的 `computeUsageReport()` 从 `models.getProviders()` / `models.getModels(provider.id)` 构建并传入两个名称映射。
  - [apps/web/src/styles/controls.css](apps/web/src/styles/controls.css) 为 `.usage-row-title` 加 `overflow: hidden`，`.usage-row-name` 改为 `flex: 1 1 auto; min-width: 0`，`.usage-row-badge` 改为 `flex: 0 1 auto; min-width: 0; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`；[apps/web/src/UsageSettings.tsx](apps/web/src/UsageSettings.tsx) 补充完整 `title` 悬停提示。
  - [tests/usage-stats.test.mjs](tests/usage-stats.test.mjs) 新增自定义/已删除 Provider 映射单测与 Chrome 长 UUID 几何防重叠回归测试。

验证：`develop`（`07aa962`）通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 0 violations）、`npm run build`、`git diff --check` 与 `OMA_SKIP_BUILD=1 node --test tests/usage-stats.test.mjs`（**4/4 PASS**）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop`，待用户在 `develop` 或新构建中视觉 UAT。

## 2026-12-28 · #186 Settings 新增 Usage 用量统计标签页

任务分支 `wyf0931/settings-usage-7-30-12-agent-workspace-team-toke`（`dc9cb2c`）已以 `git merge --no-ff` 合入本地 `develop`（`5c001ed`）。

- **需求审查与架构增强**：对齐 Codex / Claude Code / Antigravity 的本地成本透明体验，在 issue 描述基础上补齐三项关键能力：(1) 同时聚合内置模型消息与 `#210` 本地外部 CLI（`ExternalAgentRunEntry` completed）用量，避免委派消耗静默丢失；(2) 按单条消息 / 单次外部运行自身时间戳与客户端 `tzOffsetMinutes` 归桶，跨天会话准确拆分；(3) 折线图支持 **Total / Breakdown（未缓存输入、缓存读取、输出）** 双模式与可移除筛选 Chip 联动。
- **协议与后端**：在 [packages/protocol/index.ts](packages/protocol/index.ts) 定义 `UsageRange` / `UsageDimension` / `UsageReport`；新增纯聚合模块 [packages/pi-adapter/usage-stats.ts](packages/pi-adapter/usage-stats.ts)（零双计跳过 Team root 镜像摘要、保留已删除 Workspace / Agent / Team 历史名称与 `deleted` 标识、零外部依赖）；在 [packages/pi-adapter/index.ts](packages/pi-adapter/index.ts) 暴露 `usageReport()`，并在 [apps/server/host.ts](apps/server/host.ts) 注册 `GET /api/usage`。
- **前端与入口**：新增 [apps/web/src/UsageSettings.tsx](apps/web/src/UsageSettings.tsx)（零重型图表依赖的响应式 SVG 折线图、悬停/键盘聚焦 Tooltip、4 张核心 KPI 卡片、`Agent / Workspace / Team / Model` 四维排行表与占比条，遵循主题令牌且无裸 hex）；接入 [ControlPage.tsx](apps/web/src/ControlPage.tsx)、[CommandPalette.tsx](apps/web/src/CommandPalette.tsx)、[navigation.ts](apps/web/src/navigation.ts)（支持 `?page=settings&section=usage`）、[controls.css](apps/web/src/styles/controls.css) 与中英文 i18n。

验证：合入 `develop`（解决与 `#216` macOS 通知设置页的 5 处小冲突，同时保留 `notifications` 与 `usage`）后通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 0 violations）、`npm run build`、`git diff --check` 以及 [tests/usage-stats.test.mjs](tests/usage-stats.test.mjs) 与 [tests/i18n.test.mjs](tests/i18n.test.mjs)（**14/14 PASS**，涵盖 7D/30D/12M 时区补零、多天会话、Team 去重、外部 CLI 归集、已删除对象、筛选联动、Chrome 1280px/390px 与中英文切换）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop`，未在真实多天生产历史数据库下做人工视觉 UAT，待用户在 `develop` 上验收。

## 2026-12-28 · #217（F48）清理已删除智能体的沙箱覆盖并截断长名称

修复提交 `c142e26` 已合入本地 `develop`（合入提交 `fb0a2a4`）。

- 删除智能体时在同一次偏好写入中清理其沙箱覆盖。Host 启动时清理历史孤立条目，保存旧设置时也会丢弃已失效的覆盖。核对委派代码后确认，内置委派复用已保存的智能体，外部 CLI 标识只写入子会话，两条路径均不写入沙箱覆盖。
- Settings → Sandbox 仅显示仍能解析为智能体的条目。长名称单行省略，悬停可查看全名，桌面宽度下下拉控件保持同行。

任务分支通过 `npm run check`、`npm run lint`、`npm run build`、`git diff --check` 与沙箱测试（6/6）。合入后通过静态检查与 `npm run verify:feature -- F48`（6/6），包括删除后持久化、历史数据清理、旧设置重存以及 Chrome 长名称布局。扩展跑的 `tests/profiles.test.mjs` 有两个失败，在合入前的 `develop`（`773947a`）同样复现，分别涉及默认智能体 `worktreeDefault` 比较与 Chrome 键盘焦点断言。人工 UAT 与桌面打包尚未执行。

## 2026-12-28 · #216 支持 macOS 原生系统消息通知（任务完成 / 待审批 / 待回答 / 定时任务完成）

任务分支 `wyf0931/feat-desktop-notifications-macos`（`e6e60de`）已以 `git merge --no-ff` 合入本地 `develop`（`37298cf`）。

- **原生 macOS `UNUserNotificationCenter` 封装（零新增 npm/Cargo 依赖）**：新增 [notifications.rs](file:///Users/scott/orca/projects/pi-harness/apps/desktop/src-tauri/src/notifications.rs)（直接通过已缓存的 `objc2`、`block2`、`objc2-foundation` 链接 `UserNotifications.framework`），支持授权状态查询（`notDetermined` / `authorized` / `denied` / `provisional` / `unsupported`）、请求授权、声音开关、打开系统通知设置（`x-apple.systempreferences:com.apple.Notifications-Settings.extension`）及点击 Delegate 回调（唤醒同一主窗口并派发 `omatelier:notification-click` 定位目标会话或 Automations 页面）；非 bundle / 测试进程自动安全降级为 `unsupported`。仅向 `build.rs` 与 `capabilities/remote-drag.json` 新增 4 个最小命令权限，保持非 App Sandbox 约束。
- **Host 统一事件源、脱敏与有界去重**：新增 [notifications.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/notifications.ts)，集中执行密钥/URL 查询参数/绝对路径/控制字符脱敏与 TTL+容量有界去重；通过 [packages/pi-adapter/index.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/index.ts) 的 `watchNotifications`（覆盖 Chat/Team 结束与超限、F03 待审批、`ask_user` 待回答，启动初始化基线不补发历史）与 [automations.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/automations.ts) 的 `onRunFinished` 汇入独立 SSE `GET /api/notifications/events`；偏好持久化于 `preferences.json` 并暴露 `GET/POST /api/settings/notifications`。
- **Web 投递策略与 `Settings → Notifications`**：新增 [apps/web/src/notifications.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/notifications.ts) 与 [NotificationsSettings.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/NotificationsSettings.tsx)，默认仅后台或非当前会话触发系统通知（前台同会话抑制重复横幅，可开关覆盖），授权被拒或浏览器模式自动降级为应用内 Toast；提供总开关、分类开关（任务完成 / 需要我处理 / 定时任务）、前台策略、提示音开关、授权状态与系统设置直达，完整覆盖 en/zh-CN i18n 与 390px 窄屏无溢出。

验证：任务分支通过 `cargo fmt --check`、`cargo test --offline`（17/17 PASS，含通知清洗/标识符/状态映射/安全点击载荷/非 bundle 安全降级）；解决 `CHANGELOG.md`、`docs/DECISIONS.md`、`packages/pi-adapter/index.ts`、`packages/pi-adapter/preferences.ts` 合并冲突后，`develop`（`37298cf`）完整通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，273 files，UI quality check PASS）、`npm run build`、`git diff --check` 以及 [notifications.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/notifications.test.mjs) + [i18n.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/i18n.test.mjs)（**16/16 PASS**，含脱敏/去重/TTL/全事件文案/Host 重启持久化与 SSE/Chrome 设置 UI 与点击跳转/390px 布局）。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`；原生 macOS 系统通知弹窗、声音、勿扰模式与点击唤醒需重新打包 `.app` 后在真机做授权 UAT。

## 2026-12-27 · #210（F67）插件式本地外部 CLI 智能体委派层（Antigravity / Codex / Claude Code / Pi）与 `Agents → Local CLIs`

任务分支 `wyf0931/feat-delegation-agent-codex-claude-code-antigrav`（`7adbbaf`）已以 `git merge --no-ff` 合入本地 `develop`（`73a3fba`），并提交 `F67` 功能验收证据。

- **插件式双层外部 Agent 架构**：在 [packages/pi-adapter/external-agents/](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/external-agents/index.ts) 落地 `ExternalAgentDriver` 插件契约 + `ExternalAgentSupervisor` 统一进程监督器（`shell: false`、POSIX 进程组 `detached: true` + `kill(-pid)` `SIGTERM`→3s→`SIGKILL` 零孤儿终止、默认 3 并发信号量、超时看门狗、剥离 `OMA_*`/`PI_DATA_DIR`/`OTEL_EXPORTER_OTLP_HEADERS` 宿主内部变量、全链路 `redaction.ts` 输出/参数脱敏与 `DesktopActivity` 活跃上报）。
- **四大高优原生流式驱动 + macOS GUI PATH 修复**：零外部依赖实现 **Antigravity (`agy`)**、**Codex (`codex`)**、**Claude Code (`claude`)**、**Pi (`pi`)** 四个驱动，支持自动发现、登录态/模型探测、三档统一权限映射（默认 `workspace-write`，支持 `read-only` 与带告警的 `full-access`）、用户自定义 `extraArgs` 与 `env` 覆盖及可选 `resume_session_id`；同步在 [executables.ts](file:///Users/scott/orca/projects/pi-harness/apps/server/executables.ts) 与 `external-agents/probe.ts` 补齐 `~/.local/bin` / `~/.bun/bin` / `~/.cargo/bin` / `~/.npm-global/bin` 路径，确保桌面 App 脱离终端 PATH 仍能识别全部 4 个本机 CLI。
- **统一委派通道、Team 融合与可观测性**：坚持 `#157` 唯一委派通道（扩展 `list_agents` + `delegate_agent`），支持在 **Teams** 成员选择器（`Built-in Agents` / `Local CLIs` 分组）直接选用启用的本地 CLI；运行事件通过 `ExternalAgentRunEntry` / `ExternalAgentStepEntry` 持久化到任务归属子会话，在 [trace.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/trace.ts)、[team-telemetry.ts](file:///Users/scott/orca/projects/pi-harness/packages/pi-adapter/team-telemetry.ts)、[TeamProgressTree.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamProgressTree.tsx) 与 [TracePanel.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TracePanel.tsx) 原生展示步骤、Token 与 `CLI` 标识。
- **`Agents → Local CLIs` 交互页**：新增 [ExternalAgentsTab.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ExternalAgentsTab.tsx) 接入 [ProfilesPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ProfilesPage.tsx) 独立标签页，提供全局默认权限（附 `FieldHelp` 说明）、刷新检测、单引擎开关与可折叠配置（命令路径、模型下拉+刷新+自定义、推理强度、权限覆写与 `Full access` 警告、额外参数 Chip 标签与快捷推荐参数如 `--no-skills`/`--no-lens`/`--ephemeral`/`--bare`、脱敏环境变量与一键 `Test connection`），同时修复 [SelectMenu.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/SelectMenu.tsx) 展平 `React.Fragment` 子元素；完整覆盖 en/zh-CN i18n、Tonal Minimalism 语义色令牌与 390px 窄屏无溢出。

验证：`develop` 完整通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 0 violations）、`git diff --check`、`npm run verify:feature -- F67`（[external-agents.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/external-agents.test.mjs) **4/4 PASS**，涵盖驱动契约、零孤儿进程组取消、宿主 E2E 委派/Team/Trace 与 Chrome 390px/i18n/Teams 分组 UI）以及冲突相关测试套件 `tests/agent-delegation.test.mjs`、`tests/team-trace-and-progress.test.mjs`、`tests/i18n.test.mjs`（**18/18 PASS**）；并在隔离临时目录对本机真实二进制完成受控实测：4/4 自动识别就绪（`agy 1.6.4`、`codex 0.179.0`、`claude 2.1.351`、`pi 1.11.0`），真实 **Antigravity (`gemini-4-carbon-low`)**、**Codex**、**Pi (`deepseek/deepseek-flash` + `--no-skills --no-lens`)** 均端到端跑通并完整捕获 `session_started`/`tool_start`/`tool_end`/`usage`/`finished` 事件与 `sessionId`。未验证条件：（1）真实 `claude` CLI 在当前无代理终端环境下完成 `auth status` 与 `system init` 握手后，远端 Anthropic API 请求超时未返回正文（已验证超时后进程组干净终止且零孤儿，待用户在具备 Anthropic 网络通路环境 UAT 实测）；（2）按默认不打包策略未执行 `build:sidecar` / `build:desktop`，待用户在 `develop` 启动或自行打包后做 UAT。

## 2026-12-27 · 修复 `TeamProgressTree` 长工具状态胶囊挤换行右侧统计与展开按钮

任务分支 `fix-team-progress-row-wrap`（`a09fa99`）已以 `git merge --no-ff` 合入本地 `develop`（`f5a9084`）。

- **根因**：[TeamProgressTree.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/TeamProgressTree.tsx) 中 `.team-progress-row` 启用了 `flex-wrap: wrap`，而 `.team-progress-tool`（当前运行工具/命令胶囊）仅有 `max-width: 280px` 未配置可压缩收缩（`flex: 0 1 auto; min-width: 0`），导致桌面宽屏下较长命令把右侧统计信息与 `>` 展开按钮单独挤到下一行。
- **修复**：
  - 将 `.team-progress-row` 拆分为左组 `.team-progress-main`（状态图标 / 角色 / 智能体 / 当前工具胶囊）与右组 `.team-progress-end`（耗时/步数/Token/上下文与 `>` 展开按钮绑定为不可拆分的整体）。
  - [chat.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/chat.css) 在桌面保持单行对齐（`.team-progress-tool` 使用 `flex: 0 1 auto; min-width: 0; max-width: 280px` 动态省略截断），`560px` 以下窄屏允许整组折行但保持统计与 `>` 同行不孤立。
  - [team-trace-and-progress.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/team-trace-and-progress.test.mjs) 新增 1280×800 单行对齐/不溢出与 390×844 右组同行/无横向溢出 Chrome 几何回归测试。

验证：`develop`（`f5a9084`）通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 0 violations）、`npm run build`、`OMA_SKIP_BUILD=1 node --test tests/team-trace-and-progress.test.mjs`（**5/5 PASS**）与 `git diff --check`。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop`，待用户在 `develop` 启动或重新打包后验收。

## 2026-12-27 · #214 补齐 New/Edit Agent Tools 区域全部内置工具多语言文案

任务分支 `wyf0931/fix-i18n-new-edit-agent-tools-delegate_agent-id`（`5f30f62`）已以 `git merge --no-ff` 合入本地 `develop`（`3dad26d`）。

- **根因与修复**：在 [en.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/en.ts) 与 [zh-CN.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/i18n/zh-CN.ts) 为 `PROFILE_TOOLS` 全集 27 个内置工具补齐 `profiles.toolLabel*` key（含 `delegate_agent`、`ask_user`、`search_tools`、`get_agent`、`create_agent`、`update_agent`、`update_team` 以及核心文件/脚本短词）；在 [profile-tools.ts](file:///Users/scott/orca/projects/pi-harness/apps/web/src/profile-tools.ts) 建立类型完备的 `PROFILE_TOOL_LABEL_KEYS: Record<ProfileTool, MessageKey>` 统一中英文来源，移除重复 `TOOL_LABELS` 字典；在 [ProfilesPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/ProfilesPage.tsx) 将 7 分支 `if` 链替换为 `t(profileToolLabelKey(tool))`，并在工具标签上加 `title={tool}` 保留悬停查看原始 ID。
- **回归测试**：[tests/i18n.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/i18n.test.mjs) 新增全集覆盖与禁止原始 snake_case ID 泄漏断言，并在中文 Chrome 用例中核对新建智能体 Tools 面板全部 27 个工具的中文标签与 `title` 提示；同步更新 [tests/profile-tools-groups.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/profile-tools-groups.test.mjs) 与 [tests/profiles.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/profiles.test.mjs) 的英文标签断言。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 通过）、`npm run build`、`git diff --check` 以及 `tests/i18n.test.mjs`、`tests/profile-tools-groups.test.mjs`（**16/16 PASS**，含 Chrome 端到端中英文校验）；合入 `develop` 后复跑 `npm run check`、`npm run lint`、`git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop`，`tests/profiles.test.mjs` 仅同步更新了 4 处复选框文案选择器未全量实跑，待用户在 `develop` 做 UAT。

## 2026-12-27 · #213 修复 Evaluations → Inbox 异常会话卡片之间缺少纵向间距

任务分支 `fix-evaluations-inbox-gap-eval-case-list-eval-ca`（`1f99946`）已以 `git merge --no-ff` 合入本地 `develop`（`a6c182f`）。

- **根因与修复**：[EvaluationsPage.tsx](file:///Users/scott/orca/projects/pi-harness/apps/web/src/EvaluationsPage.tsx) 的 Inbox 异常列表容器误写为单数 `eval-case-list`，未命中 [trace-evals.css](file:///Users/scott/orca/projects/pi-harness/apps/web/src/styles/trace-evals.css) 中 `.eval-cases-list, .eval-runs-list { display: flex; flex-direction: column; gap: 10px; }`，改为统一的 `eval-cases-list` 后与 Cases / Runs 列表保持一致的 10px 间距。
- **回归测试**：[tests/ui-consistency.test.mjs](file:///Users/scott/orca/projects/pi-harness/tests/ui-consistency.test.mjs) 新增静态结构断言，检查 Web 页面使用的所有 `eval-*-list` 容器类名均存在对应 CSS 定义、禁止 `eval-case-list` 拼写漂移，并验证 `.eval-cases-list` 具备 flex 列布局与 `10px` gap。

验证：任务分支通过 `npm run check`、`npm run lint`（0 warnings / 0 errors，UI quality check 通过）、`npm run build`、`tests/ui-consistency.test.mjs`（3/3，含 Chrome 对话框流程）与 `tests/evaluations.test.mjs`（2/2，含 Chrome Evaluations UI）及 `git diff --check`；合入 `develop` 后复跑 `npm run check`、`npm run lint`、`git diff --check` 全部通过。未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop`，未在真实异常会话数据下做视觉截图复验，待用户在 `develop` 或新构建中 UAT。

## 2026-12-27 · Wave 0–3 全面架构、安全、体验与美学升级（20 项全部合入 `develop`）

按 [Pi Roam 对标研究与 Omatelier 全面体检报告](pi-roam-benchmark-and-product-audit.md) 的 4 波次路线图，全部 20 项均已在独立分支/worktree 开发并通过自测，串行以 `git merge --no-ff` 合入本地 `develop`：

- **Wave 0 — 安全、进程锁、扩展诚实度、F03 工具审批与品牌统一**
  - **W0-4**（合入 `e291a1c`）：清除面向用户的 `Pi` / `profile` 文案残留（统一 `Omatelier` 与 `Agent` / `智能体`），将 `diagnoseSession` 改为基于工具能力的国际化通用模板。
  - **W0-2 / W0-3 / W0-5**（合入 `38b3e6b`）：新增 `apps/server/data-dir-lock.ts` 独占锁；`resource-registry` 加 `--ignore-scripts`；Eval 命令评分器与 Pi Extension `piApi.exec` 经 `SandboxManager.runCommand()` 沙箱执行；Tauri 启用严格 CSP 并支持可选 `PI_HOST_TOKEN` 鉴权与 `GET /api/health`；修复 `pi-extension-bridge` 死钩子（`before_agent_start` / `agent_start`）与可运行命令注册。
  - **W0-1 / F03**（合入 `b489200`，验证证据 `cc837b7`）：落地基于 Pi Durable `ToolTask.beforeTool` 的交互式工具审批（`ToolApprovalCard`、脱敏预览、24h TTL、并发序列化、重启恢复、侧栏等待提示与 `Settings → Conversation → Guardrails` 选择器），`npm run verify:feature -- F03` 通过（`passing`，4/4）。
- **Wave 1 — 前 60 秒引导、现代 Composer、全轮次操作、`⌘K` 与 Studio/Harness Lab 分层**
  - **W1-1 / W1-2 / W1-3**（合入 `fdd05ff`）：新增 `OnboardingCard` 2 步内联引导与 Starter Chips；附件上限提升至 8 文件 / 10 MiB（body 16 MiB），支持拖拽、`⌘V` 贴图、`GET /api/workspaces/:id/files` 与 IME 安全 `@` 引用；历史助手消息支持 Copy/Fork，最新回复支持 Regenerate，用户消息支持 Edit & Resend（`POST /api/sessions/:id/branch-send`），运行态单按 `Esc` 提示再按停止。
  - **W1-4 / W1-5 / W1-6**（合入 `9aa585f`）：新增全局 `⌘K` `CommandPalette`；`developer-tools` 重塑为默认关闭的 **Harness Lab**（Studio 模式隐藏 `Evaluations`、`Save to eval`、`Trace`、`Git` worktree、`Session stats`、`Worktree default` 与 `OTLP`，并收敛 `Conversation` 高级调参）；8 标签 Agent 弹窗升级为全页编辑器 + `Advanced settings` 折叠；新增统一 `Plugins → Discover` 资源中心。
- **Wave 2 — 品牌原生主题、视觉工艺、P0 自动门禁、持久化与性能重构**
  - **W2-3 / W2-4 / W2-5**（合入 `e0860ff`）：密钥分离至 `0o600` `secrets.json`（`preferences.json` 升为 `schemaVersion: 2`）；Skill mtime 缓存、Governance JSONL 增量索引、`pi.artifacts()` 与 Team 已完成成员缓存及 3s worktree 校验缓存；停止已完成 `TracePanel` 轮询，Eval 忙等替换为 watch/signal 等待；从 `packages/pi-adapter/index.ts` 拆出 `builtin-tools.ts` / `session-files.ts` / `team-telemetry.ts`；归档 `2026-12-24` 之前记录至 [PROGRESS-archive.md](PROGRESS-archive.md)。
  - **W2-1 / W2-2**（合入 `fa079cd`）：新增并默认启用 `Omatelier` 品牌主题（靛蓝+暖白/深石墨，4 套主题全部通过 `validate:themes`）；上线 `Toast`、`Skeleton`、`EmptyState`、微动效（尊重 `prefers-reduced-motion`）与可拖拽侧栏/抽屉宽；清理组件 CSS 裸 Hex 并按域拆分为 `apps/web/src/styles/{layout,chat,controls,trace-evals,overlays}.css`；在 `npm run lint` 接入 `scripts/check-ui-quality.mjs`。
- **Wave 3 — 沙箱交互式 Canvas、工作区文件树、Linux 沙箱后端与插件架构 RFC**
  - **W3-2 / W3-4**（合入 `716c747`）：新增 Linux `bubblewrap`（`linux-bwrap`）后端与纯函数 `buildLinuxBwrapArgs()` 单元测试；输出 [rfc-unified-plugin-architecture.md](rfc-unified-plugin-architecture.md)。
  - **W3-1 / W3-3**（合入 `0c91292`）：`publish_artifact` 支持 `format: 'markdown' | 'html' | 'svg'`；新增强沙箱 `InteractiveCanvas`（`sandbox="allow-scripts"`、无 `allow-same-origin`、严格 CSP、预览/源码/桌面/390px/全屏/复制/下载），接入代码块、Library 与 ChatFiles；右侧抽屉新增全模式可用的 `Explorer` 文件树与内联预览（支持一键 `@` 提及，后端 `GET /api/workspaces/:id/tree`、`/file-preview`、`/location` 严格 `realpath` 边界校验）。

验证（`develop`）：
- `npm run validate:themes`：PASS（4 套主题 × 19 tokens × 5 对比度规则）
- `npm run validate:registry`：PASS（36 skills / 2 commands / 3 mcp / 3 extensions / 12 agents / 2 teams）
- `npm run check`、`npm run check:rust`、`npm run lint`（含 `check-ui-quality.mjs`：0 warnings / 0 errors、0 raw `<select>`、0 unauthorized `<dialog>`、0 raw hex）：全部 PASS
- `npm run build` + 13 套核心测试套件（`w0-security-and-lock`、`tool-approval`、`w1-composer-onboarding`、`w1-command-palette-and-ia`、`w2-visual-craft-and-gates`、`w2-persistence-and-perf`、`w3-canvas-and-explorer`、`linux-sandbox-backend`、`themes`、`i18n`、`ui-consistency`、`shortcuts`、`session-diagnostics`）：**49/49 PASS**（修复 2 项旧 Trace 测试 `ohmyagent.enabled-ui-plugins` 使用 `'developer-tools'` 字符串以适配 Studio 默认模式）
- `npm run verify:feature -- F03`：`F03 passing`（4/4）

未验证条件：按默认不打包策略未执行 `build:sidecar` / `build:desktop` / `test:desktop`（Tauri Rust 已通过 `cargo fmt --check` 与 `cargo test` 12/12）；Linux `bwrap` 仅在 macOS 上通过纯参数构建与 mock 平台验证，未在真实 Linux 内核实跑；未用真实云端模型实跑全流程人工 UAT，待用户在 `develop` 上启动或重新打包后验收。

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

---

历史记录已归档至 [PROGRESS-archive.md](PROGRESS-archive.md)
