# 设计决策

## 2026-12-31 · 收敛为单一统一 Discover 中心并消除分类页重复子标签页（#233）

`261e0a9` 新增了聚合 6 类资源的顶层 `Plugins → Discover`（`DiscoverCatalogPage.tsx`），但保留了 `Extensions` / `Skills` / `MCP servers` / `Commands` / `Teams` / `Agents` 六个管理页内各自的 `Installed / Discover` 子标签页与双份状态机，导致导航层级重叠以及 `#230` 式的功能漂移（顶层缺少 `repo`、`installedNewer`、同名冲突提示、依赖摘要、`warnings/requiredEnv/skipped` 提示与 `skillDiscoveryRevision` 刷新，且 `All` 视图隐藏 `Registries` 按钮）。

据此做出以下决策：

1. **单一发现入口 + 管理页只管已安装**：保留 `Plugins → Discover` 作为 `agent / team / skill / mcp / extension / command` 六类资源的唯一发现/安装/升级/卸载/来源管理入口，支持 `?page=plugins&tab=discover&kind=<kind>` URL 深链预筛选；移除 6 个分类页内重复的 `Installed / Discover` 子标签页（`Agents` 仅保留语义独立的 `Installed / Local CLIs`），各页头与空态统一提供次级入口「浏览发现 / Browse Discover」跳转并预筛对应类型。
2. **单一共享实现（零双份状态机）**：`RegistryDiscover.tsx` 收敛为共享卡片（`RegistryCatalogCard`）、状态提示格式化（`formatRegistryActionNotice`）、渐进披露确认弹窗（`RegistryConfirmDialog`）与来源管理弹窗（`RegistrySourcesDialog`）；`DiscoverCatalogPage.tsx` 作为唯一目录状态机（含竞态保护 `requestIdRef`、`skillDiscoveryRevision` 联动刷新），彻底移除未再使用的单页 `useRegistryDiscover` / `RegistryDiscover` / `RegistryDiscoverToolbar`。
3. **来源管理全局可达与安装回环**：`All` 视图下同样始终显示 `Registries` 按钮，`RegistrySourcesDialog` 支持在 `All` 视图内按资源类型切换管理源；安装/升级成功后刷新管理状态，并在提示条内提供「前往{类型}」直达按钮。

## 2026-12-31 · 拒绝将 `program.md` 平台化，收敛为按需实验循环技能 `autonomous-experiment-loop@1.0.0` 并修复官方角色路由漂移（#228）

基于对官方 2 个 Team、`registry/agents.json` 全部相关成员、`registry/skills.json`、运行时护栏（`guardrails.ts`、`team.ts`、`evals.ts`）以及调研会话 `e8000749-3dc0-4986-aa00-6f5cb6fe0d7a`（`ai-one-person-lab`）的第一性原理审查，做出以下决策：

1. **明确拒绝引入平台级 `program.md` 层（Non-Goal）**：仓库与工作台已有 `AGENTS.md`（协作规范）、`HANDBOOK.md`（项目事实源，`/handbook` 生成）、`PROGRESS.md`（单写入进度账本）、`teams.json`（流程/预算契约）、`guardrails.ts` / `team.ts`（代码级死循环与软着陆预算护栏）以及 **Evaluations / Harness² / GEPA**（Agent 指令/工具/预算优化闭环）。若再新增第 6 层项目根 `program.md`（及 UI 展示/只读保护/注入逻辑），将制造跨层重复漂移并与 GEPA 冲突，且 95% 的 `Chat`、常规缺陷修复与 0→1 交付用不上自治实验循环。
2. **证据校准（调研会话复盘）**：`e8000749-3dc0-4986-aa00-6f5cb6fe0d7a` 的核心结论“可验证性决定自主闭环边界”成立（且红队子代理有效拦截了定义张力与二手混标），但会话实际未抓取 `karpathy/autoresearch` 的 `program.md` 原文；已抓取的 `README.md` 与 `sankalp` 博客均表明 `program.md` 本质上只是面向单一可自动评分目标的轻量 `"skill"` / 实验说明书，不应神化或泛化为通用元提示。
3. **只补唯一真缺口——新增按需技能 `autonomous-experiment-loop@1.0.0`（Option B）**：
   - 不改 `Product Delivery Studio@2.0.0` 与 `Engineering Squad@2.0.0` 的默认 workflow、预算与版本，也不污染 `/handbook`。
   - 技能仅用于有自动评分指标的多轮实验优化（RAG 调参、性能/Bundle/延迟瘦身、ML 实验、警告清零等）；前置硬门禁要求先备齐自动评估器、可改/冻结边界与 Git 回滚分支。
   - 内置 6 字段极简 `program.md` 模板（目标指标与防作弊护栏、Mutable vs Frozen 范围、预算与停止条件、Keep/Revert 与简单性准则、非入库 `results.tsv` 实验日志、探索阶段与完整性规则），链接而非复制 `AGENTS.md`/`HANDBOOK.md`/`PROGRESS.md`。
   - 诚实边界：长循环存在指令漂移风险（Markdown 无法保证只读），必须配合 `git diff --name-only` 范围门禁、Host 沙箱/护栏与独立 Verifier（`QA & Eval Engineer`，Builder ≠ Verifier）。
4. **顺手修复审查发现的 3 处 Registry 真实漂移（并同步 `teams.json` refs）**：
   - `UI/UX Designer@1.4.1`：移除正文技能路由中残留的 `` `daisyui` ``；
   - `Chief of Staff@2.0.1`：补齐 `recommendedSkills` 的按需路由节；
   - `Inspector@1.3.1`：补齐 `recommendedSkills` 的按需路由节，并显式标明 Agent 优化走 **Evaluations / GEPA**；
   - `coder@2.0.1`、`QA & Eval Engineer@2.0.1`、`Researcher@1.1.1`：按需挂载 `autonomous-experiment-loop`（`recommendedSkills` + 单行路由触发）。
5. **Tier 2 平台化演进触发器（暂不实施）**：仅当使用 `autonomous-experiment-loop@1.0.0` 跑通 ≥2–3 个真实优化任务，并实证出现高频无人值守循环需求或 Agent 反复篡改冻结评估脚本时，才按 Shift-Left 原则在代码层补齐冻结文件 checksum 硬校验或 Automations 编排支持。

## 2026-12-31 · 非 Team 受控自委派与 Depth-2 递归（保持 Team Hub-and-Spoke 单协调者不变式）（#227）

1. **放开非 Team 自委派与受限递归**：`delegate_agent` 移除 #204 对非 Team 同 Profile 的一刀切封禁，改为对已启用 `delegate_agent` 的非 Team Profile 默认支持并行自委派与受限递归，消除“提示词允许并行子研究员但运行时拒绝”的契约撕裂，且不新增冗余 Profile 开关。
2. **三道平台硬护栏替代无限递归风险**：
   - 深度硬上限 `DEFAULT_MAX_DELEGATION_DEPTH = 2`（`Root 0 → Child 1 → Grandchild 2` 叶子，达到上限后不挂载 `delegate_agent`/`list_agents` 并在工具入口二次校验拒绝）；
   - 原子每轮总委派数上限 `DEFAULT_MAX_SUBAGENT_DELEGATIONS = 12`（根会话 `SubagentDelegationBudget` 按 `LiveDoc.run.taskId` 分轮重置并按 `taskId` 幂等，防并行竞态与 `N^2` 扇出失控）；
   - 子代理默认单分支轮次上限 `DEFAULT_SUBAGENT_MAX_TURNS = 40`（`turnLimits.team` 更小时取较小值），防止用户未配置全局 `turnLimits` 时单分支空转。
3. **Team Worker 保持 Leaf-Only（防绕过 `teamRoster` 与 `teamBudget`）**：`configureChild` 通过 `isTeamContext = mode === 'team' || Boolean(parentInfo.teamLeader || parentInfo.teamRoster)` 强制 Team 成员及其由 Leader 派生的 Worker 不获得委派工具，守住 Hub-and-Spoke 单协调者不变式（需要并行多个 `Researcher` 时由 Leader 直接扇出，统一受 `teamBudget` 与 `TeamProgressTree` 管控）。
4. **可观测性一致性**：`trace.ts` 跨递归层级共享 `usedSeats` 集合分配唯一 seat（`Researcher`、`Researcher (#2)`、`Researcher (#3)`），避免深层同名子会话碰撞丢汇总；Token 统计保持每条 Entry 仅计一次，产物归属复用 `session-files.ts` BFS 回溯链。

## 2026-12-29 · 陪伴式学习导师 `Learning Buddy`：三档自适应教学门禁、ZPD 认知盲区简报与零歧义一键安装（#223）

1. **起点分级门禁优先于统一苏格拉底追问（Expertise Reversal Effect）**：对完全陌生的新领域（L0–L1）直接运行苏格拉底式猜谜会无限放大搜索空间与认知负荷。`adaptive-learning-companion@1.0.0` 强制先查 Memory / `learning/` 并诊断起点等级：新手走 **Primer 科普模式**（心智模型、核心流程、术语表、底层原则、Worked Examples、温和封闭校验），进阶走引导式练习 + `InteractiveCanvas`（强化 Storage Strength），熟手才进入严格苏格拉底与对抗性追问（ASCII 技能图、一次一问、严格升级、零阿谀）。
2. **ZPD 认知盲区简报兼顾探索与行动闭环**：`zpd-blindspot-briefing@1.0.0` 与 `/zpd-daily` 融合维果茨基 ZPD × Max32 决策改变滤网 × 行动闭环（1 项立即可用成果 + 1 个 ≤15 分钟可验证实验 + 3 道 `[原理]`/`[决策]`/`[迁移]` 非开放题），支持领域聚焦并保留 20–30% 跨学科惊喜探索；依赖 Persistent Memory（`deferred`）防重复，并绑定 `deepseek-tools` MCP 与 `arxiv-hub`/`wikipedia-hub`/`hackernews-hub` 核实真实来源（严禁编造 URL）。兼容 Scheduled Tasks（Automations）定时推送（无人值守时解析折叠于 `<details>`）。
3. **拒绝在 `recommendedSkills` 中硬绑定 `skills.sh` 同名多包**：实测 `socratic-tutor`、`teach`、`wait-what`、`grill-me` 在 `skills.sh` 存在多个同名包，硬绑定会导致一键安装弹出歧义选择或离线失败。将其方法论内化为官方双技能，并仅在 `instructions` 中标注为可选外部参考，确保 `Learning Buddy` 在 `allowUnresolvedDependencies: false` 下零歧义一键安装。
4. **最小权限工具集**：`Learning Buddy` 含 5 项基线工具、`ask_user`、`publish_artifact` 与 `delegate_agent`（共 16 项），刻意不包含 `bash`、`Models`、`Governance` 或 `System`。

## 2026-12-27 · macOS 系统通知采用原生 `UNUserNotificationCenter` + Host 事件 SSE（#216）

为支持任务完成、HITL 待审批/待回答与定时任务完成时的后台系统提醒，系统通知采用以下架构取舍：

1. **原生 `UserNotifications.framework`（而非 `tauri-plugin-notification`）**：`tauri-plugin-notification` 在 macOS 上基于已废弃的 `NSUserNotificationCenter`，缺少授权状态查询与可靠的点击回调。我们直接通过已缓存的 `objc2`、`block2` 与 `objc2-foundation` 链接 macOS 系统 `UserNotifications.framework`（零新增 npm/Cargo 依赖），提供授权状态查询（`notDetermined` / `authorized` / `denied` / `provisional` / `unsupported`）、授权请求、点击 Delegate 回调唤起主窗口并跳转目标会话，以及 `x-apple.systempreferences:com.apple.Notifications-Settings.extension` 系统设置直达；调用前检查 `NSBundle.mainBundle().bundleIdentifier`，在非 bundle 或测试进程中安全降级为 `unsupported`。
2. **Host 为单一事件源，Web/Desktop 壳负责投递与防打扰策略**：Host 通过 `packages/pi-adapter/notifications.ts` 集中负责脱敏（凭据、URL 查询参数、绝对本地路径、控制字符）与去重（有界 TTL map），经独立的 `GET /api/notifications/events` SSE 推送给前端。Chat/Team 完成、F03 工具审批、`ask_user` 与 Automations 完成统一入队，重启时初始化基线不触发历史补发；由于桌面窗口关闭默认隐藏且保持 WebView 存活，后台提醒与单实例点击唤醒天然一致。
3. **前台防刷屏与优雅降级**：默认仅在应用失焦/隐藏或查看其他会话时发送 macOS 系统通知；前台正在查看同一会话时默认抑制系统横幅（可切换「应用在前台时仍发送系统通知」）。系统通知授权被拒或处于浏览器模式时，优雅降级为应用内 Toast，避免重复弹窗。
4. **最小权限与不启用 App Sandbox**：仅向 `build.rs` 与 `capabilities/remote-drag.json` 新增 4 个最小通知命令权限（`notification_permission_status`、`request_notification_permission`、`send_desktop_notification`、`open_notification_settings`），保持既有非 App Sandbox 约束。

## 2026-12-27 · 插件式本地外部 Agent 派发层（Antigravity / Codex / Claude Code / Pi）与安全边界（#210 / F67）

面对 Omatelier 内置通用 `Coder` Profile 难以追平原厂重度编码 Harness（LSP、原生工具/MCP 生态、模型-Harness 联合调优与用户既有订阅资产）的现实，确立「**Omatelier 作为控制面（编排、记忆、治理、Trace、Worktree、Library、Evals）+ 本机顶级 CLI 作为可插拔执行面**」的架构演进方向：

1. **原生 Headless Stream 驱动优先 + 插件化抽象（拒绝强制纯 ACP 一刀切）**：实测本机四大首发目标（`agy 1.6.4`、`codex 0.179.0`、`claude 2.1.351`、`pi 1.11.0`）中仅 `agy` 原生提供 ACP，强推纯 ACP 会引入外部 `npx` 包装器依赖并破坏 Bun 单文件 sidecar 体验与原厂参数透传。我们在 `packages/pi-adapter/external-agents/` 建立两层抽象：
   - **插件驱动层（`ExternalAgentDriver`）**：定义统一探活、模型发现、无 shell 拼接的 argv 编译与有状态 NDJSON 事件解析契约；首发零外部依赖实现 Antigravity（`agy -p --output-format stream-json`）、Codex（`codex exec --json` / `exec resume`）、Claude Code（`claude -p --output-format stream-json --verbose`）与 Pi CLI（`pi -p --mode json`），并保留统一接口供后续接入通用 `acp-stdio`、`custom-cli` 与远程 `a2a-http` 驱动。
   - **统一监督层（`ExternalAgentSupervisor`）**：集中处理并发信号量（默认 3）、`shell: false` 防注入、POSIX 进程组（`detached: true` + `kill(-pid)` `SIGTERM`→3s→`SIGKILL`）零孤儿终止、超时看门狗、`DesktopActivity` 活跃上报与全链路 `redaction.ts` 输出/参数脱敏。
2. **诚实安全边界与 Seatbelt 非嵌套原则**：不将外部 CLI 盲目套入 Omatelier 的 `macos-seatbelt`（后者阻断网络与 Keychain 且 macOS 不允许嵌套 `sandbox-exec`，会导致 Codex 原生沙箱与原厂 OAuth 崩溃）。改为四层纵深防御：（a）宿主凭据与内部变量零泄漏（剥离 `OMA_*` / `PI_DATA_DIR` / `OTEL_EXPORTER_OTLP_HEADERS`，不注入 Omatelier BYOK 密钥）；（b）默认 **`workspace-write`** 三档统一权限（`read-only` / `workspace-write` / `full-access`，选 `full-access` 醒目告警）映射至各 CLI 原生沙箱或工具白名单（Pi CLI 诚实标注无 OS 沙箱）；（c）100% 复用本机 CLI 登录态，Omatelier 仅提供可选 per-engine 脱敏 `env` 覆盖；（d）工作区目录严格绑定当前会话工作区/Worktree。
3. **坚持 `#157` 唯一委派通道与原生可观测融合**：不另造割裂的 `delegate_external_agent`。已启用的本地 CLI 自动进入 `list_agents` 与 `delegate_agent`（新增可选 `resume_session_id` 支持返工续聊），并可直接作为 `Team`（`sequential` / `parallel` / `orchestrator`）成员入选；运行事件持久化至任务归属子会话（`ExternalAgentRunEntry` / `ExternalAgentStepEntry`），原生复用 `Trace`、`TeamProgressTree`（带 `CLI` 徽标）与重启恢复语义。
4. **修复 macOS Desktop GUI PATH 发现缺口**：`apps/server/executables.ts` 与 `external-agents/probe.ts` 补齐 `~/.local/bin`、`~/.bun/bin`、`~/.cargo/bin`、`~/.npm-global/bin` 等常用目录，确保桌面 App 脱离终端 PATH 仍可自动发现 `agy` / `claude` / `pi` / `codex`；Antigravity 常规探测走轻量本地快速路径，仅在手动刷新模型或 `Test connection` 时触发远端 `agy models`，避免拖慢首屏加载。
5. **交互落位与分期**：配置页落位 **Agents → Local CLIs** 独立标签页（支持默认权限、开关、命令路径、模型、推理强度、权限覆写、额外参数 Chip 标签与快捷建议如 `--no-skills`、脱敏环境变量与一键自检）；多角色 Profile 派生与并发 Worktree 隔离归入 Phase 2，Direct Chat 与通用 ACP / A2A 驱动归入 Phase 3。

## 2026-12-28 · 通用角色与垂直能力分层：将 RAG/技术栈限制从 Agent/Team 下沉到 Skill（#211）

1. **角色按职责划分、技能按场景挂载**：将官方 `coder@2.0.0`、`QA & Eval Engineer@2.0.0`、`Chief of Staff@2.0.0`、`Product Manager@1.5.0`、`UI/UX Designer@1.4.0` 与 `Project Manager@1.5.0` 从 RAG / Python / daisyUI 偏置中解绑，改为“尊重目标仓库既有栈 + 按需路由垂直 Skill”；从通用角色的默认 `recommendedSkills` 中移出 `sqlite-fts5-vector-rag`、`python-uv-fastapi-service` 与 `daisyui`。
2. **扩充跨栈垂直技能与统一路由矩阵**：在 `registry/skills.json`（38 → 40 项）新增聚焦高频工程陷阱的 **`macos-app-engineering@1.0.0`**（Swift/Tauri、非 App Sandbox、签名/Gatekeeper 诚实口径、主线程/IOKit 生命周期、GUI PATH、数据目录与 LaunchServices）与 **`jvm-java-groovy-engineering@1.0.0`**（Gradle/Maven wrapper、JDK 版本、`@CompileStatic`/GString、显式超时与有界池、快慢测试分离），并升级 **`software-architecture-design@1.1.0`** 为统一跨栈技能路由矩阵。
3. **官方 Team 通用化命名与幂等迁移**：`Agent & RAG Delivery Studio` → **`Product Delivery Studio@2.0.0`**、`Engineering & RAG Squad` → **`Engineering Squad@2.0.0`**。在 `packages/pi-adapter/preferences.ts` 的 `openPreferences()` 中新增 `migrateLegacyTeamNames()`，原地平滑迁移本机旧名 Team 与 `registryInstalls` 键（保留 `id`、成员、预算与会话引用，避免重复），并在 **Teams → Discover** 中直接识别为已安装可升级。

## 2026-12-28 · 批判性吸收 `pstack` 工程精华：Shift-Left 注册表强校验、`verify-app-builder`、Proven-Findings QA 与精简 3 人工程小队（#222）

基于对 Lauren Tan（`@poteto`）演讲 *All Code Is Slop (Except Mine)* 与 `cursor/plugins/pstack` 一手源码的第一性原理审查，只吸收经验证适配本地优先 + BYOK 架构的高杠杆机制，坚决摒弃重型仪式与厂商锁定：

1. **Shift-Left 与倒置信任金字塔**：`scripts/validate-registry.mjs` 导出可单测的 `validateRegistryData()`，结构化强制校验 Skill YAML frontmatter、Agent `PROFILE_TOOLS` 合法/无重复/包含 5 项基线工具，以及 `teams.json` ↔ `agents.json` 的 `leaderRef` / `agentRef` / `recommendedAgents` 跨文件一致性（消除手工同步漂移）；`tests/registry-validation.test.mjs` 对每类历史错漏做了反向失效验证。
2. **薄运行时编排与反盲目并行**：精简 `packages/pi-adapter/team.ts` 硬编码规则为 7 条通用运行时契约（保留 `Hub-and-Spoke Orchestration Rules:` 标题兼容 `extractTeamTaskSummary`），明确**强耦合改动单 Owner 端到端负责，并行 Fan-out 仅用于无文件冲突的独立切片或竞争性产物**，消除与 `teams.json` / `agents.json` 的三层文案重复。
3. **补强本地验证与工程杠杆**：新增 `verify-app-builder@1.0.0`（为本地项目生成并实跑验证 `.agents/skills/verify-<app>/SKILL.md` 与用户视角 Feature Map）；升级 `session-retro-diagnosis@1.1.0`（Shift-Left 五级修环境阶梯 + 禁止业务任务中途顺手改 Skill）、`qa-eval-verification@1.2.0`（Proven-Findings 铁律 + 测量数字自检）与 `product-prototype-blueprint@1.1.0`（基于 `InteractiveCanvas` 的 2–3 变体单切换器一次性原型契约）；同步增强 7 个核心 Agent（含 `coder` / `Data Collector` 的 `Build the Lever` 与 `Why`-only 注释原则）。
4. **精简日常工程小队**：`Engineering & RAG Squad@1.3.0` 收敛为 **`Chief of Staff` + `coder` + `QA & Eval Engineer`** 3 人高密小队（由 `Chief of Staff` 直管轻量 `PROGRESS.md` 与 `get_project_cost_report` FinOps），消除与 `Project Manager` 的角色重叠；完整 0→1 的 `Agent & RAG Delivery Studio@1.3.0` 保留 7 角色并同步全部引用。
5. **本仓 Dogfood 项目级技能（反冗余自审）**：在 `.agents/skills/` 仅沉淀按需加载的 **`verify-omatelier`**（Launch / Doctor / Drive / Evidence / Cleanup + 4 份用户视角 Feature Map，覆盖代码无法表达的安全边界与稳定定位器，已对隔离 Host + Chrome 实跑取证）；自审后**主动删除**了初拟的 `shift-left-omatelier`（因其 ~80% 复述现有 `validate:registry` / `check-ui-quality` / `validate:themes` 门禁，符合“删废话、留约束”原则）。
6. **明确拒绝项（Non-Goals）**：不引入 Cloud Agents 替代本地工作区/Worktree；不引入 24 原则 + 22 Playbook 重型路由及硬编码厂商模型池；不采用一刀切禁注释（保留解释非显而易见不变量与 *Why* 的注释）；不把 TLA+/Lean 4 形式化验证纳入日常默认栈。

## 2026-12-28 · 统一内置 Agent 基础工具基线并抽离独立 `Governance` 工具分组（#221）

1. **开箱即用的 17 项基础工具基线**：将 `DEFAULT_PROFILE_TOOLS` 与 `NEW_AGENT_DEFAULT_TOOLS` 统一为 17 项核心能力（文件读写检索、`list_skills` / `load_skill`、`publish_artifact`、`ask_user`、`list_agents` / `delegate_agent`、`bash` / `codemode`、`search_tools` / `list_mcp_servers`），同步升级 `registry/agents.json` 全部 12 个官方内置 Agent（`Chat@1.2.0`、`Project Manager@1.4.0`、`UI/UX Designer@1.2.0`、`Chief of Staff@1.3.0`、`Inspector@1.2.0`），并更新 `create_agent` 省略 `tools` 时的回退集合（按 `callerTools` 过滤以守住防提权边界）。已有用户显式保存 `tools` 列表的 Agent 保持原值不被静默扩大。
2. **MCP 默认按需发现**：`search_tools` 进入 `DEFAULT_PROFILE_TOOLS` 后，默认 `Chat` 及未显式声明 `tools` 的 Agent 以延迟模式加载 MCP 工具（`agent.deferred` + `agent.callable`），兼顾开箱即用与上下文精简；显式指定不包含 `search_tools` 的 `tools` 子集仍保留直挂语义。
3. **独立 `Governance` 分组与 8 组对称布局**：将 5 项治理与可观测性工具（`get_project_cost_report`、`inspect_session_trace`、`list_anomaly_sessions`、`list_governance_events`、`publish_governance_briefing`）从 **Read** / **Write** 抽离为独立 opt-in 分组 **Governance（治理与诊断）**，与 **System** 同级；**Skills & MCP** 合并为统一能力组，前 5 组为默认核心能力、后 3 组（`Models` / `Governance` / `System`）按需 opt-in。

## 2026-12-25 · 采用 Hub-and-Spoke 总参调度 + 磁盘事实源 + 独立 QA/Eval（替代消息总线与并发 Blackboard）（#169–#173）

结合 Hacker News 工程实践、Anthropic *Building Effective Agents* / *Worse Together*、Martin Fowler *Accidental Blackboard* 与生产级 RAG 评估共识，团队编排与共享上下文做出以下架构决策：

1. **拒绝扁平群聊、消息总线与自由竞争 Blackboard**：采用**单一总参（`Chief of Staff`）Orchestrator + 隔离 Worker + 磁盘事实源（`HANDBOOK.md` + 单写入 `PROGRESS.md` + 产物文件指针）**。所有委派通过精简 Context Pack（≤300 字）+ 文件路径指针传递，消除“传话筒失真”、Token 爆炸与并发覆盖竞态。
2. **平台硬护栏而非纯提示词约束**：`extensionsFor` 将单一 `allowDelegation` 拆细为 `allowAskUser` / `allowSubagents` / `allowAgentAdmin`；子会话/Team/子代理恒强制 `allowAgentAdmin: false`；`orchestrator` Leader 的 `list_agents`/`delegate_agent` 强制限定在 `teamRoster` 内，且仅其 `ask_user` 卡片经 Pi Durable Signal 转发至父 Team 会话挂起/恢复。
3. **Builder ≠ Verifier 独立验收与 RAG 黄金集解耦**：新增官方角色 **`QA & Eval Engineer`**（不具备 `create_agent`/`update_agent`/`delegate_agent`），把 Agent 与 RAG 从 MVP 推向生产时强制先单独评估检索层（`Recall@K`/`MRR`），再评估生成层（`Faithfulness`/`Answer Relevancy`/`Citation Coverage`/无答案拒答率）。
4. **Team 模板可移植化**：`registry/teams.json` 严格引用可移植 Agent 名称（`scripts/validate-registry.mjs` 拒绝 UUID）；安装时自动补装缺失官方 Agent 并映射本地 UUID；卸载 Team 绝不误删被引用的 Agent Profiles。
5. **高权限 Agent 管理工具保持 Opt-in**：`get_agent` / `create_agent` / `update_agent` 归入独立 **System** 分组，不进入 `DEFAULT_PROFILE_TOOLS` / `NEW_AGENT_DEFAULT_TOOLS`；模型工具调用禁止授予管理权限或自身不具备的工具，禁止自我修改与未确认修改默认 `Chat`，全部写操作附 `expectedRevision` 并发保护与无凭据 `agentAuditLog`。

## 2026-12-24 · 通用 Deep Research Agent（`Researcher`）与双技能综合架构（#168）

基于 Hacker News 对主流 Deep Research 工具高频失效模式（“信息墙/SEO 汇编”“骑墙无观点”“真链接错数字”“同源回声室”“过早收敛/死循环”“偷运前提”）及 DEFT/FINDER、FutureSearch RetroSearch 与 Anthropic 多代理研究实践的分析，在官方 Registry 新增通用探索性研究角色 **`Researcher`**（`official/agent-researcher@1.0.0`）及两项互补协议型技能：

- **职责分层与既有角色隔离**：`Researcher` 专注开放性技术、产品、市场、行业与科研探索命题（启用 `memory: { enabled: true, mode: 'deferred' }`、`ask_user`、`delegate_agent`、`publish_artifact`、`bash` 与 `deepseek-tools`/`chrome-devtools` MCP）；`Standardization Researcher` 保持聚焦标准化与 CSSCI 计量/政策论文起草；`Data Collector` 承担大批量采集与数据清洗。
- **两项核心技能（零重复现有 `research-*` 技能）**：`deep-research-protocol` 负责 7 阶段端到端协议（Research Frame → T1–T4 来源分层与停止门禁 → 证据账本与同源合并 → 分析与量化 → 倒金字塔决策简报 → 10 项硬审计门禁 → `research/<slug>/` 持久化与并行委派）；`deep-research-synthesis` 专攻“最后一公里洞察”（ACH 竞争假设矩阵、六要素 *Strong Opinions, Weakly Held* 观点卡片、五类洞察启发式与 7 项对抗性红队审查），消除“只有资料堆砌、没有结论观点”的平庸报告。
- **复用 thin-harness 架构**：不引入硬编码厂商逻辑或新运行时工具；全部流程、矩阵与模板沉淀为按需加载的 `SKILL.md`，Agent `instructions` 保持高密度精炼并严守零编造与零个人路径原则。

## 2026-12-24 · 默认 Agent 从 Default 统一为 Chat，保留内部 `default` 槽位兼容（#165）

用户期望移除“Default”与自定义“Chat”两个通用 Agent 的重复概念，将 `Chat` 作为 Omatelier 默认 Agent 并发布到官方 Registry（`registry/agents.json`）。我们采用**保留内部 `DEFAULT_PROFILE_ID = 'default'` 槽位、迁移对外身份与配置为 `Chat`** 的方案，而非拆除 `defaultProfile` 槽位引入新的 `defaultProfileId` 指针：

- **向后兼容零风险**：既有 SQLite 会话（`profileId: 'default'`）、评测基线、自动化调度、`ProfileScope` 与 `/api/profiles/default` 端点无需破坏性迁移。
- **幂等合并迁移**：在 `openPreferences()` 加载阶段（复用 #158 的原子清理模式）检测旧占位文案并升级为优化后的 `DEFAULT_CHAT_INSTRUCTIONS`；若 `profiles[]` 中存在同名旧自定义 `Chat`，则将其技能、扩展、MCP 服务器、工具、记忆与 Worktree 配置并入 `defaultProfile`（保留用户已配置的模型与编排策略），移除重复条目，并重写 `automations` 与 `teams` 的 `profileId` 引用。
- **官方 Registry 一等公民**：`registry/agents.json` 新增可移植的 `Chat`（`official/agent-chat@1.0.0`，不含本机路径、凭据或强制私有 MCP/技能依赖）；Discover 将默认槽位识别为已安装，升级时原地更新默认 `Chat` 并保留模型/编排/Worktree 偏好，禁止卸载当前默认 `Chat`。

## 2026-12-23 · 移除独立 CLI 分发通道，全面转向 macOS Desktop App（#144）

产品已全面转向 macOS Desktop App（`Omatelier.app`，通过 DMG 与 Homebrew cask 分发），独立 CLI 通道（`scripts/install.sh`、`oma install`/`update`/`uninstall`、`~/.local/share/ohmyagent` 与 `.tar.gz` Release 资产）不再维护。`scripts/build-distribution.mjs` 产出的 Bun 单文件二进制继续保留作为桌面壳内置 sidecar（保留 `webui`、`--port`、`--host`、`--data-dir`、`--no-open`、`--verbose`、`--print-json`、`--version`、`--help` 最小入口），用户数据目录 `~/Library/Application Support/ohmyagent` 保持不变。

## 2026-12-21 · Homebrew 只发布 App cask（#120）

Homebrew tap（`wyf0931/homebrew-omatelier`）仅发布 `omatelier` cask，不提供 CLI formula。cask 只引用与 Tag 同源的 `ohmyagent-<version>-darwin-arm64.dmg` 与 `.dmg.sha256`，由 tap workflow 自动更新，不手工改版本；`brew uninstall --cask` 保留 `~/Library/Application Support/ohmyagent`，`--zap` 才清理。

## 2026-12-01 · 嵌入 Pi Durable 1.7.0

官方 Node SQLite adapter 支持持久对话、任务调度和恢复。把发布包固定在锁文件，并通过产品协议隔离实验性 API。使用 Node 的 SQLite 单文件，每个数据目录由一个 Host 进程负责。

## 2026-12-01 · 用 Cordis 管理 UI 扩展生命周期

沿用 DeepSeek Harness 的服务依赖和可撤销注册方式。首版通过类型化插槽组合 UI，并保留 Pi Durable 提供的运行时扩展体系。只依赖发布包，因此克隆项目后可独立安装。

## 2026-12-01 · 用 SSE 快照实现重连

首次连接就获得已提交的会话视图。完整的窗口快照便于处理重连和节流。达到性能瓶颈后再测量快照体积、频率和增量传输需求。

## 2026-12-01 · 启用本机单用户模式

Web Host 绑定 loopback 并校验 Host 和 Origin，浏览器选择 Host 预先配置的目录。通用编码工具默认启用，可用 `PI_ENABLE_CODING=0` 关闭。公开部署需要专门设计身份、工作区授权和执行隔离。

## 2026-12-01 · 验证器管理功能状态

使用 Markdown 内的结构化清单保存行为和验收证据。验证入口只接受已登记的单个功能 ID，避免文档文本直接成为可执行命令。进程锁阻止同时验证多项，命令退出状态决定是否通过。

## 2026-12-02 · 用 Pi 提交和持久任务核实运行状态

调度在偏好文件里原子保存执行记录和下一次到期时间。每次执行的 UUID 同时用于 SQLite 会话绑定和 Pi 提交去重。重启后先按 UUID 处理账本中的未结算记录。手动 Run now 拥有独立执行记录，保留原定时计划。

Trace 由可选 Cordis 插件接入。Host 从原生提交、会话条目和任务记录生成字段受限的视图。旧数据以持久证据为准，缺少的时间和用量显示不可用。

## 2026-12-02 · 按用户可观察行为拆分议题

F03 聚焦单次工具审批闭环。工具访问策略和运行预算拥有独立验收。运行观察、只读回放、Host 恢复与重新运行各有执行语义，可分别规划和验证。竞品术语、产品含义及候选 Issue 以 [能力术语表](capability-terminology.md) 和 [Issue 审查](issue-review.md) 维护。

## 2026-12-02 · Issue 治理与功能清单视角

Issue 必须区分方向与目标：方向是"更大更强"，目标是有明确节点的可判定验收。每条验收须能被第三方判定完成/未完成；定义不出的部分不立项。优先级 p0/p1/p2 与 GitHub label 一致：p0 可立即处理且可能阻碍核心流程（chat/skill/profile），p1 重要但不阻塞核心，p2 普通。

#4 收缩为 F03 审批闭环（允许/拒绝/24h 过期，至多一次执行）；MCP 隔离、白名单、预算拆至 #7/#8/#9。#3 收缩为时间线 + 只读回放，固定脱敏规则，复用已交付 F10 Trace 通路。计划功能登记为 F11–F16（F05–F10 已被交付功能占用）。

功能清单以用户故事生命周期沉淀（stage: delivered/active/planned/paused），state/evidence 仍由验证器独占写入。PM worktree 判断现状前先同步 develop；本地文档更新及时 commit 并合入 develop。

## 2026-12-02 · Trace 呈现：turn 定义与计时可行性

**turn（轮次）= user input → 其 generation run**；Trace 表格以 turn 分组（头行含 input 摘要），组内 step 行（模型/工具/上下文），nested 子调用缩进。替换现 card list（[#33](https://github.com/wyf0931/pi-harness/issues/33)）。

**计时可行性已判定**：Pi Durable model/toolResult/nested 带 `durationMs?`（可选）+ timestamp，我方 trace 已投影 at（起点）+durationMs；input 仅 at（点）。故三行时长概览（[#34](https://github.com/wyf0931/pi-harness/issues/34)）可实现：模型/工具按真实时长比例条、输入为点；**缺 durationMs 降级为空心点/「—」，不伪造时长**。先判定后开发的原则据此执行。

## 2026-12-02 · Slash 命令设计：来源分类与管理放置

调研 Pi CLI（`core/slash-commands.ts`）：`SlashCommandSource = extension|prompt|skill`，内置命令带 description/argumentHint；DeepSeek 经 Cordis `registerCommands` 注册 + input claim + 菜单 + command/run 生命周期。据此决定：我方 slash 来源分 **built-in / prompt / skill / plugin**；自定义 slash = prompt 模板或 skill 引用（例 `/research <题>`）；核心（触发/菜单/执行/注册表/协议）=#35，管理 UI 放 **Plugins 新增 Commands tab**（内置只读 + 自定义 CRUD）=#36。命令执行记录进转录/trace。

## 2026-12-02 · 导航状态进 URL：选 query 方案

侧栏导航原不写 URL 致刷新丢页（#37）。因 prod 经 `@fastify/static` serveStatic **无 index SPA 回退**（path 路由刷新 404），决定用 **query 参数**（page/tab/session/trace）反映导航态，不改 Host 静态回退；page 与 session 互斥，pushState+popstate 支持前进/后退。若未来改 path 路由需另立 issue 加 prod SPA 回退。

## 2026-12-02 · Steer/FollowUp：复用 durable inbox，不自造调度

核实 Pi Durable submit `whenBusy: steer|followUp|reject` + inbox 投影；steer=当前 turn 工具后/下次 LLM 前，followUp=stop 后。我方原 busy 禁发。决定：协议透传 whenBusy（#38），composer 运行中可发送 + Enter 行为设置（steer/followUp，对齐 DeepSeek EnterBehaviorRow）；队列可视管理（编辑/移除/立即发送）=#39，投影自 durable inbox。**投递时序严格由 durable 决定，Host/UI 不自造调度**。

## 2026-12-02 · Trace 开发者密度：详情 params/output 与宽度例外

Trace 面向开发者、信息密度高。决定：详情卡补 model/tools 的 params/input/output（#40，仅投影 durable 已有记录，缺则省略不伪造；折叠/等宽/换行/滚动/复制/脱敏，排版安全）；Trace 页宽度单独 **1080**（#41），作为共享 `--page-width`(960) 的显式例外，其它页保持 960；DESIGN 宽度约定注明例外。

## 2026-12-02 · Library：表格化、预览白名单、本地另存为

Library 改表格（#42，列含 workspace/日期/size，size 不可得显示—）；预览**仅文本类白名单**（code/txt/md/yaml/json/csv/log…），拒绝 zip/xlsx 等二进制/压缩（#43），code 高亮（引入轻量高亮库懒加载）/MD 复用 react-markdown/CSV 简单表格，dialog 加大；被拒类型引导下载。**Download = 本地另存为**（#44）：Host 流式下发 + Content-Disposition + 工作区路径校验，不做云同步/外链。协议扩展 workspace/createdAt/size/kind/mime 为三者共享。

## 2026-12-02 · Teams 组织可视化（#46）

Teams New dialog 采用**组织形态可视化**：串行=水平管线节点、并行=leader 根+默认 2 子节点的树，节点可编辑/添加，dialog 加宽；数据模型不变仅呈现层。

## 2026-12-03 · Artifact 发布去重：path 键控 keep-latest

根因：publish_artifact/write 逐 call 生成独立 entry，Library 逐条列出致同文件重复。决定（#47）：file artifact 按 **realpath 归一绝对 path** 键控、保留最新（投影/记录层去重，不删 durable 历史 entry，trace 仍见每次写入）；text deliverable 按 title upsert。参考 DeepSeek deliverable=path 引用（内容 live 自 path）+ forge lenses byPath keep-latest。与 #42–44 协调：去重后表格一行/文件。

## 2026-12-03 · Workspace 删除兑底：归默认 workspace，不删盘

调研：我方无 workspace rename/remove 端点；默认 workspace 为专用 default（#45）。决定（#51）：workspace hover 显 …（rename/删除）+ ＋（新会话自动选该 workspace）；**删除仅从列表移除绑定，文件夹与会话记录保留，会话兑底归默认 workspace**（对齐 DeepSeek 未分组），默认 workspace 不可删；rename 仅改 label 不改目录路径；新增后端 rename/remove 端点+协议；删除 confirm 文案对齐 DeepSeek、按钮动词化。

## 2026-12-03 · 仓库合并：pi-harness 为唯一项目

原有两个仓库：`pi-harness`（12-01 早期 MVP 副本，3 提交，**16 个 open issues 在此**）与 `pi-harness-workbench`（12-02 起，100+ 提交，**代码在此**）。两者同源，旧 main 为 workbench develop 的祖先、可 fast-forward。决定以 **`pi-harness` 为准**：将 workbench 的 develop/main fast-forward 推送到 pi-harness（main 由 3 提交前进到 100+，历史保留），本地与 pm origin 改指向 pi-harness；issues 原已在 pi-harness 无需迁移；`pi-harness-workbench` **归档不删**（保留历史可查）。此后所有 git/gh 操作均落在 pi-harness。

## 2026-12-03 · 模型选择只列显式配置 Provider；自定义 Provider 走 createProvider

OpenRouter 泄漏根因：`OPENROUTER_API_KEY` 在环境中，`envApiKeyAuth` 自动通过 `checkAuth` → `configured=true` → 内置目录大量 OpenRouter 模型进入选择器，与用户心智（Settings 配了才显）不符。决定（#52）：显示范围 = **Settings 显式配置/启用**的 Provider，环境变量自动通过不算；选择器与 Settings 联动。

自定义 Provider（#53）：复用 pi-ai `createProvider`+`setProvider`（范例=本仓库 `local-qwen.ts`），首发支持 `openai-completions`/`anthropic-messages`，必填 endpoint+protocol+≥1 model，key 单独存。推理强度按模型能力处理。

## 2026-12-03 · 字体体系对齐 DeepSeek（纠正 16px 假设）

核实 DeepSeek `DEFAULT_FONT_SIZE=14`（10–22 可配），**非 16**；16 仅个别 UI token。我方正文 14 已与其默认一致；真正差距 = markdown 标题无显式字号（浏览器默认 28/21/16.4 vs DeepSeek 21/19/18/h4=base）、无 role 可配置字号、code 13 vs 11、行高不随字号缩放。决定（#48）：对齐 DeepSeek role 字号令牌（content 14/code 11/terminal 13 可配）+ markdown 标题 scale + 行高 24+delta；Settings 加字号控制；不盲目改默认 16。

## 2026-12-02 · Profile 工具组合与 MCP 延迟发现

旧 Profile 继续使用默认文件工具组合。显式选择工具时，空列表表示关闭该组。CodeMode 和工具搜索由 Profile 单独开启。Host 的编码工具开关优先于 Profile 的编码工具选择。

工具较多的 MCP 服务适合启用按需发现，减少初始模型请求携带的工具定义。启用工具搜索的会话使用现有 MCP 注册的延迟版本，服务连接、名称及 Profile 选定范围与直接模式一致。Pi Durable 将搜索结果加载到会话并持久化。延迟表示模型声明的可见性，CodeMode 等嵌套调用仍只能使用同一会话的已授权扩展。工作区绑定 Profile 的准入检查适用于两种模式。

## Library 预览与下载（#42–#44）

代码预览采用 Highlight.js 的常用语言包，按预览类型懒加载。Markdown 沿用 react-markdown 与 GFM，CSV 用 csv-parse 处理引号和换行，表格最多展示 100 行数据和 50 列。浏览器预览按 F11 的敏感字段名规则遮盖可识别的字段值，复制使用同一份预览。

文件预览使用写入时保存的快照。下载和文件大小使用工作区内的当前文件，Host 检查实际路径和已打开文件，并以附件流式发送。文件移动、删除或指向工作区之外时下载不可用。具名文本和团队交接从已保存的记录下载。旧版记录如果只保存了文本摘录，下载也只包含该摘录。

## 2026-12-21 · macOS 桌面 App 文件改为 Open Folder（#130 / F54）

macOS 桌面 App（`html.omatelier-desktop` / Tauri）中，Library 列表与预览、Chat files 列表与预览对有工作区磁盘路径的文件改为 **Open Folder**，调用系统 Finder 并尽量选中文件（`/usr/bin/open -R`）。路径解析不开放任意路径参数：Host 按 artifact ID 或会话文件 ID 通过现有 realpath 边界校验解析当前工作区/worktree 内的真实文件，返回 `{ root, path }`；桌面壳 `reveal_path` 命令再次规范化并校验 `path` 位于 `root` 内且为常规文件，再固定执行 `open -R`，不经过 shell 或终端。文件缺失、符号链接越界或非磁盘条目返回可读的 404/错误提示。上传（数据库字节）、具名文本、团队交接和生成图片没有工作区文件路径，桌面 App 中保留 Download 作为另存入口；浏览器 WebUI 保持全部 Download 行为。中英文文案同步（Open Folder / Open containing folder / 打开所在文件夹 / Open folder for {title} / 打开 {title} 所在文件夹）。

## #45 默认工作区目录

每个 Host 自动创建 `<PI_DATA_DIR>/workspaces/default`，无默认路径偏好的旧配置也使用该目录。Settings → Workspaces 保存新的默认路径，已选项目工作区和已有会话继续绑定原目录。全局 New chat 使用当前默认目录，从工作区选择器或侧栏进入的草稿使用用户显式选择的目录。

## 2026-12-08 · 内置工具命名规范（#72）

核心编码与文件工具沿用行业通用短词（`read`、`write`、`edit`、`bash`、`ls`、`find`、`grep`）。应用层新增内置工具统一采用 `snake_case` 动宾短语（`verb_noun`，如 `publish_artifact`、`list_skills`、`load_skill`、`generate_image`），避免名词前置或缺少动词的混用。既有不一致项在早期迭代中通过 #72 统一重构收敛，不背负历史包袱。


## 2026-12-15 · Bun 单文件独立 CLI 与 `oma webui` 启动体验（#80）

放弃 #54 中随包分发完整 Node 22 二进制与 `node_modules` 的过渡方案，改用 Bun `bun build --compile` 将 Host、Pi Durable、SQLite 适配层、CodeMode QuickJS Worker 与 Vite 前端构建产物打包为单一可执行文件 `oma`（压缩包约 26 MB，构建约 1.5s）。

实现原则：开发态继续保持 Node >=22.19 原生运行与全量测试兼容；运行时差异隔离在薄适配层中——`packages/pi-adapter/sqlite.ts` 在 Bun 下以 `bun:sqlite` 实现 `chord/sqlite` 接口（与 `node:sqlite` 数据库文件双向互通），`packages/pi-adapter/pi-extension-bridge.ts` 在 Bun 下通过 `Bun.plugin` `build.module` 为外部社区扩展提供内存 shim 模块，`apps/server/host.ts` 抽离可组合的 `startHost()` 支持从嵌入式资产提供 `ETag`/`304` 静态服务。CLI 主命令对齐 DSH 体验提供 `oma webui`（并保留无子命令 `oma` 作为快捷入口与 #54 兼容），启动后输出访问地址并自动在默认浏览器打开（支持 `--no-open`、`--port`、`--host`、`--data-dir`、`--verbose` 及 `OMA_NO_OPEN=1`）。首期仅声明已实测验证的 `darwin-arm64` 平台。

## 2026-12-15 · Agent Profile 可选 Memory 与延迟工具发现（#84 / F45）

> **更新说明（2026-12-24，#158）**：外部 `mem0` / OpenMemory REST 适配已被下方决策移除，当前仅保留本地 `local`（Markdown + `MEMORY.md` + SQLite FTS5）方案。

参考 Claude Code（`MEMORY.md` 渐进式披露 + `tool_search` 延迟加载）、OpenClaw（Local-First Markdown + SQLite FTS5）、Hermes Agent（Per-Profile 隔离）与 Mem0/OpenMemory REST 生态，决定在 `packages/pi-adapter/memory.ts` 建立可插拔 `MemoryBackend` 适配器，首期同时支持零配置 `local`（`<PI_DATA_DIR>/memories/<profileId>/*.md` + `MEMORY.md` 索引 + 双运行时 SQLite FTS5 BM25/CJK 混合检索）与成熟生态 `mem0`（Mem0 REST API v1 / 自部署 OpenMemory，`agent_id = ohmyagent:<profileId>` 隔离，凭据仅存 Host 且错误脱敏）。

Profile 默认关闭 Memory，零工具与提示词注入；显式启用时默认使用 `deferred` 模式，将 4 个动宾工具（`search_memory`、`read_memory`、`save_memory`、`delete_memory`）以 Pi Durable `deferred: true` 注册并自动启用 `search_tools` 按需发现，避免多工具 Schema 膨胀（亦可切换为 `direct` 直接加载）。会话 `ProfileScope` 强制绑定 `profileId` 与 `memoryEnabled`，杜绝跨 Profile 越权读写；关闭开关保留历史记忆数据，用户可在 `Settings → Memory` 与 `Profiles` 卡片 `Memories` 弹窗完成统一配置、检索与增删改清。详见 [Memory 架构](memory-architecture.md)。

## 2026-12-15 · 收敛 Plugins 标签页与 WebUI Cordis 插件边界（#81）

盘点原 `Plugins → Plugins` 标签页：其展示的 12 项全部是硬编码在 `apps/web/src/builtins.tsx` 的纯前端 Cordis UI 插槽模块（7 项不可操作的内置骨架 + 5 项仅写 `localStorage` 控制面板显隐的开关），不承载真实的 Agent 运行时能力，且与同页的 `Extensions`（Pi Extensions）产生严重概念混淆。对照 DeepSeek Harness：DSH 是全栈统一 Cordis Loader（Host 驱动 Client 模块同步），且即便如此也在 `HIDDEN_BUNDLES` 中刻意隐藏了 `dsh-base`/`dsh-web-app` 等内置核心与纯前端 UI 骨架包。

决定：
- **架构保留、UI 目录移除**：前端继续使用 Cordis `uiSlots` 做内部组件解耦，但移除用户态 `Plugins` 子标签页（`PluginsPage`）及无意义的面板“卸载”操作（`reply-actions`、`skills`、`automations`、`integrations` 改为常驻）。
- **Plugins 页面聚焦运行时扩展**：侧栏一级入口保留 `Plugins`（`?page=plugins`），内部直接以 `Extensions`（默认首标签，Pi Extensions）、`Skills`、`MCP servers`、`Commands` 四个标签页呈现。
- **Developer tools（Trace）迁入 Settings → General**：作为独立开关（默认开启，可随时关闭并经 `localStorage` 持久化），控制聊天页 `Trace` 标签与自动化历史 `View trace` 入口的显示。

## 2026-12-15 · OS 级 Sandbox 可插拔架构与 macOS Seatbelt 首期适配（#85 / F48）

对比 macOS Seatbelt（`sandbox-exec`）、NVIDIA OpenShell 与 Gondolin MicroVM 后，决定先在 `packages/pi-adapter/sandbox.ts` 抽象可插拔 `SandboxBackend` 与 `SandboxedExecutionEnv` 包装层接入 Pi Durable `HarnessOptions.env`，首期交付零外部依赖、毫秒级启动、与 Bun 单文件 `oma` 兼容的 **macOS Seatbelt（`macos-seatbelt`）** 后端，并在 `Settings → Sandbox` 提供全局策略、按 Workspace / Profile 覆盖及在线自检入口。

边界约定：隔离内置 `bash`（含全部子进程）与内置文件工具（`read`/`write`/`edit`/`ls`/`find`/`grep`，自动覆盖 Team、委派子代理与 CodeMode 嵌套调用）；Host 进程、SQLite、`preferences.json`、LLM Provider 凭据、MCP Servers 与 Pi Extensions 留在 Host 侧，且沙箱策略始终在末尾强拒绝读写 `PI_DATA_DIR` 与其他注册工作区，并默认剥离敏感环境变量与阻断网络（含 `127.0.0.1` Host API）。启用后若后端不可用或启动失败，严格 fail-closed 报错，绝不静默回退宿主执行。Linux (`bubblewrap` / Landlock) 与 Windows/WSL2 拆至 [#104](https://github.com/wyf0931/pi-harness/issues/104)，Gondolin MicroVM 与 OpenShell / 容器强隔离拆至 [#105](https://github.com/wyf0931/pi-harness/issues/105)。详见 [OS Sandbox 设计](os-sandbox.md)。

## 2026-12-15 · 自定义 Provider 拉取模型列表与模型输入能力（text / image）（#106）

为 `Settings → Models` 的自定义 Provider 增加服务端模型列表拉取（`POST /api/models/custom-provider/fetch-models`）与模型级输入类型配置（`input: ["text"]` 或 `["text", "image"]`）：

- **接口协议与路径**：默认按协议拼接同源路径（`openai-completions` / `openai-responses` 请求 `<baseUrl>/models`，`anthropic-messages` 请求 `<baseUrl>/v1/models` 且自动携带 `anthropic-version` 并支持 `has_more`/`last_id` 分页）；同时支持在 `Advanced settings` 手工指定同源相对 `modelsPath`（拒绝跨源 URL、查询串与凭据，防止 SSRF 与密钥泄漏）。编辑已有自定义 Provider 时由 Host 直接复用已保存凭据与请求头，前端不接触明文密钥。
- **严禁写入猜测值**：仅自动填充接口真实返回的字段（`id`、显式 `display_name`/`name`、显式上下文窗口与输出上限）；未提供的字段（上下文窗口、最大输出 Token、成本、推理支持等）保持空白并明确标注 `Needs confirmation / 待确认`。根据接口元数据或模型 ID 推断出的输入能力仅作为建议提示展示，必须经用户显式选择或点击确认后才可保存。
- **多模态附件按声明生效**：更新 `packages/pi-adapter/chat-uploads.ts` 与 `packages/pi-adapter/index.ts`，将聊天图片附件以 Pi 原生 `{ type: "image", data, mimeType }` 块写入用户消息，由 Pi AI 的 `transformMessages` / `downgradeUnsupportedImages` 按当前活动模型的 `model.input` 统一决定透传图片或降级为不支持占位文本；`read` 工具读取图片亦直接复用 Pi Durable 原生 `model.input` 检查。
- **`inputLimits.images.resize` 取舍（本期不暴露）**：经核查，当前聊天附件体积上限为 `MAX_CHAT_FILE_BYTES = 512 KiB`，远低于 Pi Durable `DEFAULT_IMAGE_LIMITS`（`2000×2000`、`4.5 MiB`）；且 `packages/pi-adapter/index.ts` 使用的 `CodingTools` 尚未接入 `@earendil-works/pi-images` 图像缩放处理器，此时在自定义模型表单暴露 `maxWidth`/`maxHeight`/`maxBytes`/`jpegQuality` 会产生无实际消费方的伪配置（尤其是 `jpegQuality` 完全不会生效）。因此本期不暴露 `inputLimits.images.resize`，沿用 Pi Durable 默认图像限制；待后续引入图片缩放管线并接入 `createCodingTools({ images })` 与聊天上传预处理时，再为支持图片的模型按需增加高级图片限制选项。

## 2026-12-15 · WebUI 多语言（i18n）、系统原生 CJK 字体栈与侧栏术语约定（#101 / #102）

- **零依赖类型安全 i18n 与偏好隔离**：新增 `apps/web/src/i18n/`（`en.ts` 为唯一 `MessageKey` 事实源，`zh-CN.ts` 使用 `Record<MessageKey, string>` 强制编译期齐备），默认 `en`，缺键或空串自动回退英文；语言偏好独立存于 `ohmyagent.locale`，与 `ohmyagent.appearance` 解耦，即时切换无需刷新并同步 `<html lang>`。所有新增页面、标签与弹窗均须接入 `useI18n()`，并在 `tests/i18n.test.mjs` 守护键一致、占位符一致与无裸 key 泄漏。
- **侧栏与高频中文术语定型**：
  - `Profiles` 面向用户统一命名为 **`Agents`**（英文）/ **`智能体`**（中文），准确传达深度工具/技能/扩展/记忆定制能力，避免“角色配置”带来轻度提示词预设的误解（内部协议与存储字段仍保持 `AgentProfile` 兼容）。
  - `Library` 中文统一为 **`文件库`**（页内文案用「对话文件 / 文件」而非「产出库 / 产出物」），对齐主流 AI 应用心智，降低理解成本。
  - 插件页命令标签与页内标题简化为 **`命令`**；运行与步骤状态徽章简化为简洁结果词（**`成功`** / **`失败`**，不再冗长写「已成功」）；工具栏短标签（如 Trace `.trace-run-picker`）须显式加 `white-space: nowrap` 防止中文字串被下拉框挤压折行。
- **系统原生 CJK 字体栈（对齐 DeepSeek Harness）**：在 `apps/web/src/styles.css` 通过 Tailwind v4 `@theme` 与 `:root` 统一 `--font-sans`（`-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Helvetica Neue", Helvetica, Arial, sans-serif`）与 `--font-mono`（`"SF Mono", "JetBrains Mono", "Fira Code", Consolas, "Liberation Mono", Menlo, Courier, "PingFang SC", "Microsoft YaHei"`），并启用 `-webkit-font-smoothing: antialiased` 与 `text-rendering: optimizeLegibility`。**关键经验**：等宽字体栈刻意省略末尾裸 `monospace`，避免 Windows 下代码块中的中文回退到宋体（SimSun）；在 Tailwind v4 项目中必须通过 `@theme` 覆盖 `--font-sans` / `--font-mono`，否则 Tailwind `@layer base` 的默认 `ui-sans-serif` 会导致中文渲染发粗或字体回退不一致。
- **侧栏外观快捷切换视觉约定（#101）**：侧栏底部 `Light` / `Dark` / `System` 快捷切换共享响应式存储（`useSyncExternalStore` + 单例 `matchMedia`），容器与图标按钮均不叠多层边框，仅通过 `--selected` 色阶底色与 hover 过渡表达选中态，保持轻量克制。

## 2026-12-16 · MCP 目录与智能体授权分离（#107）

MCP 页面负责配置目录，展示来源、范围和已发现的工具，保留编辑、删除与重新加载。刷新目录不代表授权，也不触发全量连接。仅智能体明确选中的服务可向其会话提供工具，空选择和旧全局开关均不授予权限。直接调用、延迟搜索和嵌套调用遵循同一边界。工作区级隔离另由 #7 跟踪。

## 2026-12-16 · 通用端到端测试不绑定 Qwen

验证通用模型行为时，使用真实 Provider，但不把单一供应商的凭据作为前置条件。可显式选择已配置的 SenseNova `sensenova-6.9-flash` 或 `sensenova-6.8-flash-lite`，仅在临时 Host 中设置，不改变产品默认模型或用户偏好。测试不静默切换模型；报告实际使用的模型。涉及特定 Provider、协议或模态时，必须验证目标能力，缺少条件时标记未验证。见 [真实模型测试](BOOTSTRAP.md#真实模型测试)。

## 2026-12-19 · 会话级推理深度（#118）

Composer 模型选择弹层内使用离散滑块选择推理深度，选择模型后保持弹层打开，拖动时显示档位，松手后更新会话配置。明确声明 `thinkingLevelMap` 的模型沿用声明；其余模型使用 Pi AI 支持的等级。未声明档位的 BYOK Chat 模型使用完整 Pi 枚举，默认 off 保持原请求形状，用户选择推理深度时由 Pi AI 发送相应档位，Provider 可能按自身能力处理或拒绝。新会话使用最低合法档位，Profile 使用会话级设置。切换模型保留原等级或按 off / minimal / low / medium / high / xhigh / max 顺序选择最近合法档位，等距优先较低档位，模型按钮显示实际等级。既有自定义映射作为能力声明保留。

会话通过 SQLite 中的 Pi Durable Agent 配置持久保存等级，同时更新会话投影。运行中沿用模型切换的拒绝规则，Team 和委派子会话继承当前等级。Pi AI 负责 Provider 请求映射和采样参数，Trace 使用实际出站请求中的 effort 字段补足 Pi AI 未记录的 Provider 等级。扩展上下文读取当前 Agent 的推理深度，会话设置通过 Composer 进行调整。

## 2026-12-21 · 分阶段模型编排（plan / execute / verify）（#115 / F59）

### 调研结论（一手资料与原理）

- **Google Antigravity Orchestrator 是 harness 侧的模型配对/路由，不是新模型**：官方文档说明 Orchestrator 只是模型选择器选项，在同一会话内把更大的 **orchestrator (planner) 模型**（探索代码、写计划、审核进度）与更快的 **executor 模型**（搜索、改文件、构建、测试）配对，控制权随任务推进来回交接；planner 先做只读摸底，能直接回答的问题不进入执行；可在 **Settings → Models → Orchestrator Settings** 配置角色与思考深度，或在模型选择器悬停覆盖单会话 planner；同一模型不同思考深度也可交接。Antigravity 同时明确 Claude 模型直接运行时由其执行主要推理/工具编排，后台轻量 Gemini 模型只做上下文摘要等客户端协调。来源：[Models and hybrid execution](https://antigravity.google/docs/business/models.md)、[Choose a model](https://antigravity.google/docs/models.md)、[Pairing reasoning models with Flash subagents](https://cloud.google.com/blog/products/ai-machine-learning/claude-opus-55-and-claude-sonnet-55-available-in-antigravity)。
- **Claude Code 在既有模型目录内做模式边界路由**：`opusplan` 别名在 plan mode 用 `opus` 做架构推理，退出计划进入执行时自动切换到 `sonnet`，不需要独立模型；支持通过 `/model opusplan`、`--model` 或设置配置，并受组织模型 allowlist 约束。子代理模型默认继承当前会话模型，可在定义里设置 `model`；会话切换模型也会影响继承型子代理。另有 fallback model chain 处理过载/不可用，不改变会话模型。来源：[Model configuration · `opusplan` model setting](https://code.claude.com/docs/en/model-config#opusplan-model-setting)、[Create custom sub-agents · model](https://code.claude.com/docs/en/sub-agents)。
- **学术/工程侧**：FrugalGPT 用“便宜模型先行、置信/质量不足再升级”的级联降低 LLM 成本（<https://arxiv.org/abs/2305.05176>）；RouteLLM 用偏好数据训练事前路由器在强弱模型间选择（<https://arxiv.org/abs/2406.18665>）。这些工作论证了按查询/阶段分配模型的价值，但也提示：路由误判、级联延迟和只覆盖单轮路由的静态分类器在长轨迹上会失真。Plan-and-Execute 类实践把计划作为可检查/交接的中间产物（LangChain, <https://blog.langchain.com/plan-and-execute-agents/>），Reflexion 说明失败反馈回传对后续改进重要（<https://arxiv.org/abs/2303.11366>）。结合本 issue 的关键难点：任务初期的摸底本身就是 execute，阶段边界不可能靠一次性线性切分保持干净，因此需要**显式、可回溯、预算有界的阶段协议**，而不是训练一个不可解释的阶段分类器。

### 架构可行性（Pi Durable + extension + Cordis UI）

- **可行，无需改 Pi 引擎，更无需新发布模型**。Pi Durable 的 `AgentDoc` 为会话级持久配置，`model`、`thinkingLevel`、`modelTools`、`extensions` 可在工具执行或自定义任务提交的同一个 Transaction 中更新，并在下一个 generation / tool-round 边界生效；`ToolControl.handoff` 会写入 `reset` 上下文并携带交接文本；`GenerationTask.afterRun` hook 可在 run 收尾、排队输入落位前运行自定义任务。现有 `extensionsFor`、Trace 条目投影、Cordis `uiSlots` 和 i18n 体系都可直接复用。
- **落地为内置 Pi Durable 扩展** `stage-orchestration`（`packages/pi-adapter/orchestrator.ts`）：持久化 `app.stage-routing` 文档与 `app.stage` 条目，提供 `submit_plan` / `request_replan` / `submit_for_verification` / `request_fix` / `approve_result` 工具和阶段系统段落；阶段通过工具与 `modelTools` 白名单切换：规划阶段只暴露只读工具 + `submit_plan`，执行阶段恢复完整 Profile 工具并暴露 `request_replan`（配置验证时暴露 `submit_for_verification`），验证阶段只暴露只读工具 + `bash` + `approve_result` / `request_fix`。
- **阶段划分与动态边界**：把 survey 合并进 planning（规划模型使用只读工具摸底、写计划，问题型请求可直接答复而不调用工具），显式阶段为 `plan → execute → verify(optional) → plan`；执行受阻或计划不可行时用 `request_replan` 回到规划，验证失败时用 `request_fix` 回到执行，形成有界回环。阶段判定不依赖额外分类模型或隐藏启发式，而由结构化工具调用与可用工具集决定，收益是零额外路由调用、可测试、可在 Trace 还原；代价是模型需遵循扩展指令，若跳过工具则按正常单阶段答复结束（fail-open，不伪造阶段）。
- **阶段交接与上下文**：`submit_plan` / `request_replan` / `submit_for_verification` / `request_fix` 通过 reset + handoff 把「原始请求 + 计划目标/步骤/验收标准 + 升级证据或执行摘要」作为新上下文起点，并附现有 `<runtime_context>`；规划探索的长上下文不原样带入执行，降低执行阶段 token 与漂移风险，同时保证计划与验收标准不丢失。内部 handoff 带 `<orchestrator_handoff>` 标记，`projectEntries` 在 UI 投影中剥离，仅保留结构化 `app.stage` 阶段卡片与 Trace 事件。
- **升级、验证与回退规则**：全局默认 `maxReplans = 1`（0–10），同时限制 `request_replan` 与 `request_fix` 循环；预算耗尽时工具返回明确错误，不静默再调用更强模型或无限循环。传输/Provider 错误继续由既有 Pi retry policy 处理。未配置、缺角色、Provider 凭据不可用或禁用时，会话解析失败即回退单一模型且不挂载阶段工具、不增加任何调用；在 Chat 中选择普通模型也会自动退出分阶段模式。跨阶段后的下一次用户输入重置为 plan，`afterRun` 自定义任务确保排队 follow-up 也在新 run 开始前恢复 plan 配置。
- **阶段模型配置的分层交互（UAT 后修订）**：**Settings → Models → Orchestration** 只保存全局默认角色模型（Planner / Executor / 可选 Verifier）与预算，**移除全局启用开关与继承模式**，避免全局开关让所有智能体（含 Default 与定时任务）隐式进入编排；**Agents → 编辑 → Model** 标签页按智能体设置默认 Provider + Model，并提供默认关闭的编排开关：关闭时新建对话使用该智能体默认模型，开启时配置该智能体的 Planner / Executor / 可选 Verifier（与全局默认相同表单）并覆盖全局配置，未填写角色或旧配置回退全局默认；Default 与新建智能体默认关闭，旧 `inherit` / `off` 迁移为关闭、旧 `custom` 保留为开启。**Chat Composer 模型弹层** 仍显示解析后的角色摘要与按对话开关：新建对话默认采用所选智能体的开关；在 New chat 选择任一普通模型会只覆盖该对话并退出编排，使用所选模型。
- **可观测性与对比**：`app.stage` 条目投影为聊天阶段卡片与 Trace `stage` 步骤（含 `stageAction`）；Trace 的模型/工具步骤标记所属 `stage`，选中的运行汇总 `stageUsage`（阶段、模型、步数、Token），可直接与单一模型基线对比。阶段配置写入 `preferences.json`/Profile/会话文档，重启保留。
- **适用与不适用**：适合长任务、多文件实现与希望用强模型规划 + 快模型执行/复核的场景；简单问答、单步小改或团队/委派子会话不启用分阶段（Team 子会话继续按 Profile 与 Team 配置运行，不继承阶段编排）。不实现独立的自动模型 fallback 链与分类器路由，避免增加额外调用和不可解释行为。

- **UAT 修订（2026-12-22）**：先前实现存在全局 `enabled` 与 `ProfileStageRouting.mode` 继承关系，默认智能体继承全局开启导致定时任务意外编排。现全局仅保留角色默认模型供智能体预填与缺省回退，编排启停完全归属智能体；智能体可设置默认模型，新建对话显式选模型覆盖智能体级默认。

## BYOK

2026-12-16 · 服务商选择与移除（#111、#112）

用户自行选择服务商并管理密钥。DeepSeek Harness 的参考范围包括界面、主题和 Cordis 插槽。历史验收记录中的 DeepSeek 等模型只说明当时的测试环境。任何厂商都可以移除。

- Pi AI 内置目录提供可添加的服务商。凭据可用、已添加到设置列表、已选为默认模型是三个独立状态。启动选项见 [启动与验收](BOOTSTRAP.md#本地启动)。
- 设置中的「移除服务商」统一调用 `POST /api/models/provider/remove`。清除本应用保存的凭据、服务商配置和关联的默认及辅助模型选择。内置服务商仍可从目录重新添加。显式移除优先于启动默认值，重启后继续生效。环境变量和外部 Pi 配置由原来源管理。
- 图像和决策页按模型类型显示服务商卡片。支持图片输入的对话模型仍属于对话类型。通过「添加自定义服务商」可复用已有服务商的地址与凭据。移除共享服务商会影响所有标签页。

## 2026-12-17 · 免 Bash 日期、时间与时区上下文注入（#88 / F51）

针对禁用 `bash` 的 Agent Profile（如写作、分析、评审、Automation 与子代理）在无 shell 时缺乏当前日期、时间与时区感知的问题，对标 Claude Code（静态 System Prompt + User 侧 `<system-reminder>` 日期注入）、OpenAI Codex CLI（`<environment_context>` append-only user block）及 ChatGPT / Claude.ai（每轮请求附带精确本地时间与时区），并核查底层 `pi-durable` / `pi-ai` 消息序列化机制后作出如下架构决策：

- **选型：Per-Turn 不可变 User 消息尾部 `<runtime_context>` 注入，首期不新增内置工具**：
  - 在 `packages/pi-adapter/runtime-context.ts` 集中生成标准格式块：`<runtime_context>\nCurrent local time: YYYY-MM-DDTHH:mm:ss±HH:MM (Weekday, IANA_TimeZone)\n</runtime_context>`，在每次向 Pi Durable 提交用户消息（Chat、Automation）、动态委派子代理（`delegate_agent`）及 Team 成员/Leader 子任务时追加至输入尾部随 Durable 事务落盘。
  - **为什么不写入 System Prompt / Pi Durable `sections`**：`pi-ai` 在 `supportsMidConvoSystemMessages === false`（多数 Provider 默认值，且 Gemini / Bedrock 无条件折叠）下会通过 `collapseSystemMessages()` 将后续系统段落变更合并回第 0 条 leading system message；若把动态时分秒放入系统前缀，每一轮甚至同轮内多次工具循环都会击穿全量 Prompt / KV Cache。放在每轮新的 User 消息尾部且提交后保持字节不可变，可使系统提示词、工具声明与历史轮次前缀 100% 保持字节稳定。
  - **为什么首期不新增 `get_current_time` 工具（亦不扩充 `PROFILE_TOOLS`）**：获取“今天几号、现在几点”属于通用平台时空常识，做成可选工具不仅污染工具面与 Profile 勾选体验，还迫使每次时间询问额外消耗一次 LLM 工具往返延迟，且模型可能未调用直接产生日期幻觉。仅当未来出现「无 Bash 且单轮持续超长运行后需读结束时刻」等重度长尾需求时，再按需评估以 `deferred` 工具或 MCP 补齐。
- **时间来源与最小权限边界**：仅读取 Host 内存时钟（`Date`）与 `Intl.DateTimeFormat().resolvedOptions().timeZone`（非法或缺失时回退 `UTC`），通过 whole-second UTC 算术计算偏移与 DST；严禁读取任意环境变量（`process.env`）、宿主文件或启动子进程。
- **投影与队列无损隔离**：`packages/pi-adapter/project.ts` 与排队编辑逻辑（`replaceQueuedUserText`）在保留模型侧不可变 `<runtime_context>` 的同时剥离尾部注入块，确保聊天界面气泡、侧栏自动标题、QueueDock 预览/编辑、Team 对话摘要与 Eval 抽样完全不被标签污染。

## 2026-12-24 · 唯一委派通道与 Pi CLI 子进程扩展不兼容边界（#157）

Omatelier 仅维护一套原生子代理与团队委派通道，不引入或兼容第二套 `subagent` 工具：

- **唯一原生委派体系**：动态委派通过内置 `list_agents` + `delegate_agent`（`packages/pi-adapter/delegation.ts`），静态编排通过 **Team**（`packages/pi-adapter/team.ts`）。二者底层共享同一个 `runChildConversation()` 原语、Pi Durable `ownership: { kind: 'task', taskId }` 子会话生命周期、`runtime-context` 注入与 Trace 投影，并严格遵守目标 Profile 的工具与沙箱边界。
- **Pi CLI 子进程扩展边界**：Omatelier 的运行时是内置 `oma` sidecar Host，不支持 Pi CLI 的 `--no-extensions` / `--mode rpc` 等子进程参数。依赖 Pi CLI 子进程运行时的社区扩展（如 `pi-subagents`）在扩展发现/桥接层直接标记为 `unsupported`（不加载、不注册工具、在 Extensions 列表展示原因与 `delegate_agent` / Teams 替代指引，且在 Agents → Extensions 中隐藏未勾选项、仅对已勾选项放在 Incompatible extensions 组以便移除），避免同时暴露 `subagent` 与 `delegate_agent` 两套注册表导致混淆与启动失败。

## 2026-12-24 · Memory 收敛为 Local-only，移除 Mem0 / OpenMemory REST 适配（#158）

短期内产品聚焦做深本地化、私有化私人 Agent，不将用户记忆数据对接到外部服务，也不引入额外的部署与网络复杂度，因此决定取代 2026-12-15 决策中的双后端部分，移除 `Mem0MemoryBackend` 及全部 `mem0*` 协议字段、偏好字段、服务端校验与前端配置表单：

- **仅保留本地存储**：保留 `LocalMarkdownMemoryBackend`（`<PI_DATA_DIR>/memories/<profileId>/*.md` + `MEMORY.md` + `memory-index.sqlite` FTS5 BM25/CJK 混合检索）、四个受控工具（`search_memory` / `read_memory` / `save_memory` / `delete_memory`）、`deferred` / `direct` 发现模式与严格 Profile 隔离。
- **无损兼容迁移**：启动加载旧版 `preferences.json` 时，若存在 `backend: 'mem0'` 或 `mem0BaseUrl` / `mem0UserId` / `mem0TimeoutMs` / `mem0ApiKey` 等字段，自动迁移回 `{ backend: 'local' }` 并立即原子重写以清除遗留凭据字段；绝不发起外部网络请求，也不删除既有本地 `memories/` 与 `memory-index.sqlite` 数据。
- **界面收敛**：`Settings → Memory` 仅展示本地存储状态、目录路径、**Check index** 索引自检/刷新按钮以及跨 Profile 记忆浏览器。

## 2026-12-28 · macOS 运行时防休眠采用 Tauri 单一所有者原生 IOKit 断言（#218）

- **唯一所有者与原生 API**：在 `apps/desktop/src-tauri/src/power.rs` 直接链接 macOS `IOKit` 与 `CoreFoundation`（零新增 Cargo 依赖），调用 `IOPMAssertionCreateWithName` 持有 `kIOPMAssertionTypePreventUserIdleSystemSleep`（`PreventUserIdleSystemSleep`），并在关闭开关或应用退出时通过 `IOPMAssertionRelease` 立即释放，同时在 `shutdown_sidecar()` 与 `Drop` 上双保险清理；相比拉起 `caffeinate` 子进程，无额外子进程与孤儿进程风险。
- **断言语义与默认策略**：默认 `Off`（`keepAwake.enabled: false`），不改变既有用户节能行为；不叠加 `PreventUserIdleDisplaySleep`（允许屏幕正常熄灭省电），也不阻止用户手动睡眠、重启或关机。关闭/隐藏主窗口时保持断言，真正退出应用时释放。
- **状态同步**：Host 通过 `preferences.json` 持久化并提供 `GET/POST /api/settings/keep-awake`（及 `GET /api/settings` 中的 `keepAwake` 与 `hostPlatform`）；桌面启动就绪后由 Tauri 主动拉取同步，Settings 开关切换时同步写入 Host 并即时调用 `set_keep_awake` 命令生效。非 macOS 宿主隐藏该设置且原生模块为安全空操作。
