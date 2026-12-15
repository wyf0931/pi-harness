# 设计决策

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

## 2026-12-01 · 首版沿用 DeepSeek Harness Web 样式

首版以其 Web 布局、明暗配色和组件尺寸为视觉基线。主题抽离和独立视觉见 [GitHub issue #1](https://github.com/wyf0931/pi-harness/issues/1)。

## 2026-12-01 · 为 ohmyagent 接入真实 Qwen 和设置

Provider 使用 Pi AI 内置目录。本机 Pi 中的指定千问 Token Plan 配置保留原请求协议，默认模型为 Qwen 3.8 Flash。应用凭据限于 Host，模型设置响应只公开配置状态和目录。自动化验收使用真实 Provider 与单独的测试工作区。

## 2026-12-02 · 用 Pi 提交和持久任务核实运行状态

调度在偏好文件里原子保存执行记录和下一次到期时间。每次执行的 UUID 同时用于 SQLite 会话绑定和 Pi 提交去重。重启后先按 UUID 处理账本中的未结算记录。手动 Run now 拥有独立执行记录，保留原定时计划。

Trace 由可选 Cordis 插件接入。Host 从原生提交、会话条目和任务记录生成字段受限的视图。旧数据以持久证据为准，缺少的时间和用量显示不可用。

## 2026-12-02 · 按用户可观察行为拆分议题

F03 聚焦单次工具审批闭环。工具访问策略和运行预算拥有独立验收。运行观察、只读回放、Host 恢复与重新运行各有执行语义，可分别规划和验证。竞品术语、产品含义及候选 Issue 以 [能力术语表](capability-terminology.md) 和 [Issue 审查](issue-review.md) 维护。

## 2026-12-02 · Issue 治理与功能清单视角

Issue 必须区分方向与目标：方向是"更大更强"，目标是有明确节点的可判定验收。每条验收须能被第三方判定完成/未完成；定义不出的部分不立项。优先级 p0/p1/p2 与 GitHub label 一致：p0 可立即处理且可能阻碍核心流程（chat/skill/profile），p1 重要但不阻塞核心，p2 普通。

#4 收缩为 F03 审批闭环（允许/拒绝/24h 过期，至多一次执行）；MCP 隔离、白名单、预算拆至 #7/#8/#9。#3 收缩为时间线 + 只读回放，固定脱敏规则，复用已交付 F10 Trace 通路。计划功能登记为 F11–F16（F05–F10 已被交付功能占用）。

功能清单以用户故事生命周期沉淀（stage: delivered/active/planned/paused），state/evidence 仍由验证器独占写入。PM worktree 判断现状前先同步 develop；本地文档更新及时 commit 并合入 develop。

## 2026-12-02 · 默认启用编码工具，核心流程优先

修订 2026-12-01「通用编码工具需要显式启用」：Pi durable 内置 coding-tools（read/write/edit/bash）为 opt-in，本 harness 原由 `PI_ENABLE_CODING=1` 闸住且默认关，导致默认实例的 agent 无法读写文件与执行命令，核心编程能力缺失。决定默认启用全部 coding tools（保留显式关闭），先跑通核心编程流程。F03 落地前 write/edit/bash 无审批门为已知接受的风险（本机单用户 loopback）；安全/审批由 #4/#8/#9 后续承接。见 [Issue #16](https://github.com/wyf0931/pi-harness/issues/16)。

## 2026-12-02 · UI 扩展分层与插件边界

客户端 UI 扩展走 Cordis 插槽（`uiSlots` + `<Slot>` 控制反转、fiber 生命周期、localStorage 安装态），服务端 Pi 扩展走 Durable registry，两套独立 seams；共享契约仅 `packages/protocol`。划分原则：additive、可独立开关、不破坏核心的 UI 做插件（Trace/skills/automations/integrations/profiles/teams/library/回复操作组）；核心骨架（会话循环、会话 sidebar/pin/delete、Settings 外壳、protocol/api/Host）留内置。卸插件只删 UI 不删后端数据。

回复操作组（#28）现为硬编码，决定插槽化为 `transcript.reply-actions` 插件（[#32](https://github.com/wyf0931/pi-harness/issues/32)）；反馈端点与持久化留 Host/server，卸 UI 不丢反馈数据。架构详见 [DESIGN 扩展入口](DESIGN.md#扩展入口)。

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

## 2026-12-02 · 默认 workspace 专用目录与 Teams 组织可视化

根因：默认 workspace = process.cwd() 致生成文件混入用户项目。决定：自有**专用默认 workspace**（建议 `~/ohmyagent-workspace` 或 `<PI_DATA_DIR>/workspaces/default`，实现时二选一锁定）+ Settings 配置入口，新会话默认用它、项目 workspace 保留显式可选（#45）；参考 DeepSeek 专用 dsh-workspace、Pi 用 cwd。Teams New dialog 改**组织形态可视化**：串行=水平管线节点、并行=leader 根+默认 2 子节点的树，节点可编辑/添加，dialog 加宽（#46）；数据模型不变仅呈现层。

## 2026-12-03 · Artifact 发布去重：path 键控 keep-latest

根因：publish_artifact/write 逐 call 生成独立 entry，Library 逐条列出致同文件重复。决定（#47）：file artifact 按 **realpath 归一绝对 path** 键控、保留最新（投影/记录层去重，不删 durable 历史 entry，trace 仍见每次写入）；text deliverable 按 title upsert。参考 DeepSeek deliverable=path 引用（内容 live 自 path）+ forge lenses byPath keep-latest。与 #42–44 协调：去重后表格一行/文件。

## 2026-12-03 · Workspace 删除兑底：归默认 workspace，不删盘

调研：我方无 workspace rename/remove 端点；默认 workspace 为专用 default（#45）。决定（#51）：workspace hover 显 …（rename/删除）+ ＋（新会话自动选该 workspace）；**删除仅从列表移除绑定，文件夹与会话记录保留，会话兑底归默认 workspace**（对齐 DeepSeek 未分组），默认 workspace 不可删；rename 仅改 label 不改目录路径；新增后端 rename/remove 端点+协议；删除 confirm 文案对齐 DeepSeek、按钮动词化。

## 2026-12-03 · 仓库合并：pi-harness 为唯一项目

原有两个仓库：`pi-harness`（12-01 早期 MVP 副本，3 提交，**16 个 open issues 在此**）与 `pi-harness-workbench`（12-02 起，100+ 提交，**代码在此**）。两者同源，旧 main 为 workbench develop 的祖先、可 fast-forward。决定以 **`pi-harness` 为准**：将 workbench 的 develop/main fast-forward 推送到 pi-harness（main 由 3 提交前进到 100+，历史保留），本地与 pm origin 改指向 pi-harness；issues 原已在 pi-harness 无需迁移；`pi-harness-workbench` **归档不删**（保留历史可查）。此后所有 git/gh 操作均落在 pi-harness。

## 2026-12-03 · 模型选择只列显式配置 Provider；自定义 Provider 走 createProvider

OpenRouter 泄漏根因：`OPENROUTER_API_KEY` 在环境中，`envApiKeyAuth` 自动通过 `checkAuth` → `configured=true` → 内置目录大量 OpenRouter 模型进入选择器，与用户心智（Settings 配了才显）不符。决定（#52）：显示范围 = **Settings 显式配置/启用**的 Provider，环境变量自动通过不算；选择器与 Settings 联动。

自定义 Provider（#53）：复用 pi-ai `createProvider`+`setProvider`（范例=本仓库 `local-qwen.ts`），首发支持 `openai-completions`/`anthropic-messages`，必填 endpoint+protocol+≥1 model，key 单独存；对齐 DeepSeek CustomProviderCard，不做 provider 级 reasoning-effort（per-model 能力）。

## 2026-12-03 · 字体体系对齐 DeepSeek（纠正 16px 假设）

核实 DeepSeek `DEFAULT_FONT_SIZE=14`（10–22 可配），**非 16**；16 仅个别 UI token。我方正文 14 已与其默认一致；真正差距 = markdown 标题无显式字号（浏览器默认 28/21/16.4 vs DeepSeek 21/19/18/h4=base）、无 role 可配置字号、code 13 vs 11、行高不随字号缩放。决定（#48）：对齐 DeepSeek role 字号令牌（content 14/code 11/terminal 13 可配）+ markdown 标题 scale + 行高 24+delta；Settings 加字号控制；不盲目改默认 16。

## 2026-12-02 · Profile 工具组合与 MCP 延迟发现

旧 Profile 继续使用默认文件工具组合。显式选择工具时，空列表表示关闭该组。CodeMode 和工具搜索由 Profile 单独开启。Host 的编码工具开关优先于 Profile 的编码工具选择。

工具较多的 MCP 服务适合启用按需发现，减少初始模型请求携带的工具定义。启用工具搜索的会话使用现有 MCP 注册的延迟版本，服务连接、名称及 Profile 选定范围与直接模式一致。Pi Durable 将搜索结果加载到会话并持久化。延迟表示模型声明的可见性，CodeMode 等嵌套调用仍只能使用同一会话的已授权扩展。工作区绑定 Profile 的准入检查适用于两种模式。

## Library 预览与下载（#42–#44）

代码预览采用 Highlight.js 的常用语言包，按预览类型懒加载。Markdown 沿用 react-markdown 与 GFM，CSV 用 csv-parse 处理引号和换行，表格最多展示 100 行数据和 50 列。浏览器预览按 F11 的敏感字段名规则遮盖可识别的字段值，复制使用同一份预览。

文件预览使用写入时保存的快照。下载和文件大小使用工作区内的当前文件，Host 检查实际路径和已打开文件，并以附件流式发送。文件移动、删除或指向工作区之外时下载不可用。具名文本和团队交接从已保存的记录下载。旧版记录如果只保存了文本摘录，下载也只包含该摘录。

## #45 默认工作区目录

每个 Host 自动创建 `<PI_DATA_DIR>/workspaces/default`，无默认路径偏好的旧配置也使用该目录。Settings → Workspaces 保存新的默认路径，已选项目工作区和已有会话继续绑定原目录。全局 New chat 使用当前默认目录，从工作区选择器或侧栏进入的草稿使用用户显式选择的目录。

## 仓库合并：pi-harness 为唯一项目

原有两个仓库：`pi-harness`（12-01 早期 MVP 副本，3 提交，**16 个 open issues 在此**）与 `pi-harness-workbench`（12-02 起，100+ 提交，**代码在此**）。两者同源，旧 main（`5768687`）为 workbench develop 的祖先、可 fast-forward。决定以 **`pi-harness` 为准**：将 workbench 的 develop/main fast-forward 推送到 pi-harness（main 由 3 提交前进到 100+，历史保留），本地与 pm 的 origin 改指向 pi-harness；issues 原已在 pi-harness 无需迁移；`pi-harness-workbench` **归档不删**（保留历史可查）。此后所有 git/gh 操作均落在 pi-harness。

## 2026-12-08 · 内置工具命名规范（#72）

核心编码与文件工具沿用行业通用短词（`read`、`write`、`edit`、`bash`、`ls`、`find`、`grep`）。应用层新增内置工具统一采用 `snake_case` 动宾短语（`verb_noun`，如 `publish_artifact`、`list_skills`、`load_skill`、`generate_image`），避免名词前置或缺少动词的混用。既有不一致项在早期迭代中通过 #72 统一重构收敛，不背负历史包袱。


## 2026-12-15 · Bun 单文件独立 CLI 与 `oma webui` 启动体验（#80）

放弃 #54 中随包分发完整 Node 22 二进制与 `node_modules` 的过渡方案，改用 Bun `bun build --compile` 将 Host、Pi Durable、SQLite 适配层、CodeMode QuickJS Worker 与 Vite 前端构建产物打包为单一可执行文件 `oma`（压缩包约 26 MB，构建约 1.5s）。

实现原则：开发态继续保持 Node >=22.19 原生运行与全量测试兼容；运行时差异隔离在薄适配层中——`packages/pi-adapter/sqlite.ts` 在 Bun 下以 `bun:sqlite` 实现 `chord/sqlite` 接口（与 `node:sqlite` 数据库文件双向互通），`packages/pi-adapter/pi-extension-bridge.ts` 在 Bun 下通过 `Bun.plugin` `build.module` 为外部社区扩展提供内存 shim 模块，`apps/server/host.ts` 抽离可组合的 `startHost()` 支持从嵌入式资产提供 `ETag`/`304` 静态服务。CLI 主命令对齐 DSH 体验提供 `oma webui`（并保留无子命令 `oma` 作为快捷入口与 #54 兼容），启动后输出访问地址并自动在默认浏览器打开（支持 `--no-open`、`--port`、`--host`、`--data-dir`、`--verbose` 及 `OMA_NO_OPEN=1`）。首期仅声明已实测验证的 `darwin-arm64` 平台。

## 2026-12-15 · Agent Profile 可选 Memory 与延迟工具发现（#84 / F45）

参考 Claude Code（`MEMORY.md` 渐进式披露 + `tool_search` 延迟加载）、OpenClaw（Local-First Markdown + SQLite FTS5）、Hermes Agent（Per-Profile 隔离）与 Mem0/OpenMemory REST 生态，决定在 `packages/pi-adapter/memory.ts` 建立可插拔 `MemoryBackend` 适配器，首期同时支持零配置 `local`（`<PI_DATA_DIR>/memories/<profileId>/*.md` + `MEMORY.md` 索引 + 双运行时 SQLite FTS5 BM25/CJK 混合检索）与成熟生态 `mem0`（Mem0 REST API v1 / 自部署 OpenMemory，`agent_id = ohmyagent:<profileId>` 隔离，凭据仅存 Host 且错误脱敏）。

Profile 默认关闭 Memory，零工具与提示词注入；显式启用时默认使用 `deferred` 模式，将 4 个动宾工具（`search_memory`、`read_memory`、`save_memory`、`delete_memory`）以 Pi Durable `deferred: true` 注册并自动启用 `search_tools` 按需发现，避免多工具 Schema 膨胀（亦可切换为 `direct` 直接加载）。会话 `ProfileScope` 强制绑定 `profileId` 与 `memoryEnabled`，杜绝跨 Profile 越权读写；关闭开关保留历史记忆数据，用户可在 `Settings → Memory` 与 `Profiles` 卡片 `Memories` 弹窗完成统一配置、检索与增删改清。详见 [Memory 架构](memory-architecture.md)。

## 2026-12-15 · 收敛 Plugins 标签页与 WebUI Cordis 插件边界（#81）

盘点原 `Plugins → Plugins` 标签页：其展示的 12 项全部是硬编码在 `apps/web/src/builtins.tsx` 的纯前端 Cordis UI 插槽模块（7 项不可操作的内置骨架 + 5 项仅写 `localStorage` 控制面板显隐的开关），不承载真实的 Agent 运行时能力，且与同页的 `Extensions`（Pi Extensions）产生严重概念混淆。对照 DeepSeek Harness：DSH 是全栈统一 Cordis Loader（Host 驱动 Client 模块同步），且即便如此也在 `HIDDEN_BUNDLES` 中刻意隐藏了 `dsh-base`/`dsh-web-app` 等内置核心与纯前端 UI 骨架包。

## 2026-12-15 · OS 级 Sandbox 可插拔架构与 macOS Seatbelt 首期适配（#85 / F48）

对比 macOS Seatbelt（`sandbox-exec`）、NVIDIA OpenShell 与 Gondolin MicroVM 后，决定先在 `packages/pi-adapter/sandbox.ts` 抽象可插拔 `SandboxBackend` 与 `SandboxedExecutionEnv` 包装层接入 Pi Durable `HarnessOptions.env`，首期交付零外部依赖、毫秒级启动、与 Bun 单文件 `oma` 兼容的 **macOS Seatbelt（`macos-seatbelt`）** 后端，并在 `Settings → Sandbox` 提供全局策略、按 Workspace / Profile 覆盖及在线自检入口。

边界约定：隔离内置 `bash`（含全部子进程）与内置文件工具（`read`/`write`/`edit`/`ls`/`find`/`grep`，自动覆盖 Team、委派子代理与 CodeMode 嵌套调用）；Host 进程、SQLite、`preferences.json`、LLM Provider 凭据、MCP Servers 与 Pi Extensions 留在 Host 侧，且沙箱策略始终在末尾强拒绝读写 `PI_DATA_DIR` 与其他注册工作区，并默认剥离敏感环境变量与阻断网络（含 `127.0.0.1` Host API）。启用后若后端不可用或启动失败，严格 fail-closed 报错，绝不静默回退宿主执行。Linux (`bubblewrap` / Landlock) 与 Windows/WSL2 拆至 [#104](https://github.com/wyf0931/pi-harness/issues/104)，Gondolin MicroVM 与 OpenShell / 容器强隔离拆至 [#105](https://github.com/wyf0931/pi-harness/issues/105)。详见 [OS Sandbox 设计](os-sandbox.md)。

决定：
- **架构保留、UI 目录移除**：前端继续使用 Cordis `uiSlots` 做内部组件解耦，但移除用户态 `Plugins` 子标签页（`PluginsPage`）及无意义的面板“卸载”操作（`reply-actions`、`skills`、`automations`、`integrations` 改为常驻）。
- **Plugins 页面聚焦运行时扩展**：侧栏一级入口保留 `Plugins`（`?page=plugins`），内部直接以 `Extensions`（默认首标签，Pi Extensions）、`Skills`、`MCP servers`、`Commands` 四个标签页呈现。
- **Developer tools（Trace）迁入 Settings → General**：作为独立开关（默认开启，可随时关闭并经 `localStorage` 持久化），控制聊天页 `Trace` 标签与自动化历史 `View trace` 入口的显示。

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
