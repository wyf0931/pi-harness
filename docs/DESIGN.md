# Omatelier Web 设计

## 会话路径

```text
React 工作台 → Fastify 命令 → Pi adapter → Pi Durable → SQLite / 模型 / 工具
React 工作台 ← SSE 快照    ← 会话投影 ← Pi Durable Watch
```

新聊天先在浏览器建立草稿，发送首条消息时才请求创建会话。每条消息带请求 ID，Host 在 Pi Durable 事务中提交消息并更新首条消息生成的标题。工作区是 Host 注册的目录 ID。界面与协议里的叫法见 [能力术语表](capability-terminology.md)。

SSE 连接先发送 watch 的当前快照，随后发送新的快照。连接断开时浏览器重新连接，首帧覆盖旧投影，因此局部文本和持久回答以 Host 状态收敛。历史超过 watch 窗口时，通过历史端点向前加载较早记录。慢连接只缓冲最新待发送快照，心跳用于保持连接。

运行中的普通聊天支持 Steer 和 Queue，投递边界由 Pi Durable 决定。队列坞用 SSE 读取 Durable inbox，空队列收起。编辑保留附件，移除在同一事务结算输入，Send now 将下一轮输入提升为引导。运行中等待下一次工具边界，空闲且有保留队列时用 Durable continue 继续处理。Stop 沿用 Durable 的中断与撤回规则。

## 数据与运行历史

| 存储 | 内容 |
| --- | --- |
| `sessions.sqlite` | Pi Durable 会话、提交、任务和条目；应用保存的会话配置、自动化运行关联及产物信息 |
| `preferences.json` | 工作区、Provider 凭据和默认模型、Profile（含 Memory 开关与发现模式）、Team、Skill/Extension 发现策略、Memory 后端配置、MCP 服务配置、重试策略、Guardrails 护栏策略、OS Sandbox 隔离策略、OTLP 遥测配置、定时任务和运行历史账本 |
| `memories/` 与 `memory-index.sqlite` | Local Memory 后端按 Profile 隔离的 Markdown 记忆源文档、`MEMORY.md` 索引与 SQLite FTS5 检索索引 [Memory 架构](memory-architecture.md) |
| 浏览器 `localStorage` | 外观、内置 UI 插件选择和侧栏状态 |

Host 原子记录已领取的定时任务和下一次到期时间。每次执行独占一个来源会话，使用同一 UUID 关联账本、SQLite 会话绑定和 Pi 提交。重启后按持久证据判断运行状态。Trace 从可归因的提交、任务和条目生成只读投影。聊天通过 SSE 更新，当前 Trace 视图按间隔刷新。 [Trace 与运行历史设计](trace-product-spec.md)

## 扩展入口

浏览器启动时将内置功能作为 Cordis 插件挂载。插件通过 `ctx.uiSlots.register()` 向类型化插槽注册 React 组件，注册函数返回清理回调。新增组件可沿用 [builtins.tsx](../apps/web/src/builtins.tsx) 的方式由 `ctx.effect()` 管理生命周期。现有插槽：`workspace.picker`、`composer.context`、`composer.stats`、`sidebar.panels/footer/workspaces`、`control.page/section`、`settings.dialog`、`plugins.section`、`transcript.tool`、`transcript.reply-actions`、`conversation.trace`。 [#32](https://github.com/wyf0931/pi-harness/issues/32)

**插件 vs 内置划分**：前端内部继续使用 Cordis `uiSlots` 解耦 UI 模块（Trace/developer-tools、skills、automations、integrations、profiles/teams/library 页面、回复操作组），核心骨架留内置（会话循环 transcript/composer/send/stop/SSE、会话 sidebar 与 pin/delete、Settings 外壳、protocol/api/Host）。但这些前端 UI 模块不再作为用户可见的“Plugins 目录”对外暴露：除 `developer-tools` 在 **Settings → General** 提供默认开启的 Trace 显隐开关（经浏览器 `localStorage` 持久化）外，其余内置 UI 模块均常驻挂载。 [#81](https://github.com/wyf0931/pi-harness/issues/81)

**隔离机制**：Host 定义插槽+props 契约并渲染 `<Slot>` 贡献，插件只依赖 props/protocol/api、不 import Host 内部（控制反转）；Cordis fiber mount/dispose 干净卸载贡献与监听；`Slots` map 以 `ComponentType<Slots[K]>` 类型隔离；重面板 `lazy()` 代码分割。

侧栏 **Plugins** 页面以五个顶层标签页呈现：**Extensions**（默认首标签，Pi Extensions）、**Skills**、**MCP servers**、**Commands** 与统一的 **Discover**（聚合 `agent / team / skill / mcp / extension / command` 六类资源的唯一发现/安装/升级/卸载/来源管理入口，支持 `?page=plugins&tab=discover&kind=<kind>` 深链预筛选），不混入内部 WebUI 插槽模块。各分类管理页（`Extensions` / `Skills` / `MCP servers` / `Commands` / `Teams` 与 `Agents`）不再保留重复的 `Installed / Discover` 子标签页（`Agents` 仅保留 `Installed` 与语义独立的 `Local CLIs`），页头与空态统一提供次级入口跳转至 Discover 并自动预筛对应类型；从 Discover 安装/升级后立即刷新管理状态并提供「前往{类型}」直达按钮。**服务端 Pi 扩展走宿主的 Durable registry（工具/钩子/任务），与客户端 Cordis 是两套独立 seams**；团队运行使用独立子会话，由 Host 按会话创建时的配置调度。 [#233](https://github.com/wyf0931/pi-harness/issues/233)

## 视觉

沿用 DeepSeek Harness Web 的 280px 会话栏、空会话居中的工作区和编辑器、会话开始后的底部编辑器，以及随系统切换的明暗配色。会话正文和编辑器共享宽度轴，工具输出以可展开行展示。窄屏通过抽屉切换会话。应用显示名为 Omatelier。所有主题（`Meta`、`Pinterest`、`Apple`）共享同一套 DeepSeek Harness 字体、字号、圆角与间距基准；[themes.ts](../apps/web/src/themes.ts) 注册主题标识与名称，[styles.css](../apps/web/src/styles.css) 通过 `:root[data-palette="<id>"]` 仅覆写语义配色令牌并映射到 daisyUI `"pi"` 主题，不改动排版与组件尺寸。

Sidebar 的顶部菜单、Settings 入口、颜色模式按钮、Workspace 文件夹行与展开后的会话行统一使用主题 `--ink` 文字色，图标跟随 `currentColor`；hover 只切换 `--hover` / `--selected` 背景而不改变文字颜色，选中态继续靠背景区分。工作区分组标题与空态说明等非交互文字保留 `--muted` 次级层级。

底部 `composer.stats` 统计栏在 Composer 下方居中展示 Token 用量与上下文占用入口。在 Team 会话或已选择 Team 的新建草稿中，Composer 工具栏模型选择器左侧展示轻量执行预算芯片（`TeamBudgetPicker`，普通 Agent 会话隐藏）：默认收起只显示摘要（如 `预算 · 30m · 10M tok`），点击展开滑块弹层调整当前会话的耗时与总 Token 上限（最右档为不限制），「更多上限」默认折叠收纳最大委派次数与单成员最大轮次，支持一键恢复团队默认值；修改通过 `POST /api/sessions`（`teamBudget`）或 `POST /api/sessions/:id/team-budget` 持久化到该会话的 `TeamState.team.budget` 并投影为 `Session.teamBudget`（不改写 Team 模板），运行中转为只读锁定提示。上下文占用由 Host 在 SSE 快照中投影：基于 Pi Durable 当前活跃上下文的系统消息（回放系统提示词与工具声明）和非系统消息，用 Pi AI 的文本/消息估算函数分别计算系统提示词、工具定义、对话消息，总量为三项之和；`contextWindow` 取会话当前模型声明，缺少时显示 N/A，超过 100% 保留实际百分比并钳制进度条。 会话统计入口同样位于 `composer.stats`，口径为当前会话累计：轮次按用户消息计数，步数按模型响应（含辅助模型条目）与工具调用计数，模型用时/工具调用用时分别汇总会话条目与工具结果中已记录的 `durationMs`；TTFT 只对真实流式首个内容事件测量并在模型消息上持久化 `firstTokenMs` 后取平均，TPS 为有输出与时长记录的模型响应输出 token 总数除以对应模型响应总时长，缺少真实数据时显示 N/A 而不伪造 0，空会话隐藏入口。

聊天正文使用 `--chat-column-width`：`min(100cqw - 64px, clamp(736px, 64cqw, 880px))`，默认 1280px 窗口（中栏 1000px）为 736px；输入区使用 `--composer-width`：`min(100cqw - 32px, chat + 32px)`，默认 768px、最宽 912px，输入卡比消息列每侧宽 16px，两者外缘在 800px / 944px 同一轴上对齐。控制页继续使用 `--page-width` 共享令牌（桌面上限 960px，两侧共留至少 40px 横向边距），不随聊天列收窄。Trace 详情页采用独立的 1360px 桌面上限，窄屏沿用同样的总边距。宽表格使用自己的横向滚动容器，普通内容在窄屏换行。验收检查跨页计算宽度和窄屏页面溢出。 [内容宽度调研](content-width-research.md)

### 色调极简与组件约定（Tonal Minimalism）

视觉语言以 **DeepSeek Harness 色板 + 色调分层（Tonal Surfaces）** 为核心，通过 `@plugin "daisyui/theme"`（`pi` 主题，`--depth: 0`、`--noise: 0`、`--radius-box: 12px`、`--radius-field: 8px`、`--radius-selector: 9999px`）统一落实到组件与明暗主题：

- **去框化（Surface over Border）**：列表与网格卡片优先采用无边框柔和底块（`--surface` = `var(--rail)`，悬停切换 `--surface-hover`），靠背景色差、留白与字重建立层级，避免卡片内多层套框。
- **语义类边界**：`.control-card` 保留给弹窗、表单字段集、tooltip、team-artifact、评测容器等需要边界的场景；Agents / Extensions / Teams 的 Installed 卡片、Registry Discover 五类资源卡片与 Skills / MCP / Commands 列表卡片显式组合 `.surface-card`（无边框、`--surface`、`hover: hover` 时切换 `--surface-hover`），不依赖具体卡片类隐式覆盖边框。
- **内部零描边**：卡片内的图标底块（`.plugin-icon-box`）、轻量来源标签（`.plugin-meta-tag`）与展开芯片均不加边框，仅用柔和色调填充（`--surface-control` 或 10–12% 语义色柔底）。
- **克制的标签与按钮权重**：普通元信息（如 `Streamable HTTP · Omatelier`）直接用 `12px var(--muted)` 纯文字呈现；卡片内正向次操作（如 `Connect`）采用无边框柔灰面按钮，低频/反向操作（如 `Disconnect`）静止时保持透明 Ghost，仅在 hover 时浮现柔和语义底色。

控制面卡片与表单操作共用尺寸和样式。Automations 的 New / Edit 弹窗中 **Agent** 与 **Repeat every (minutes)** 在桌面并排为 1 行 2 列（等宽列、控件同高同宽，Agent 触发器撑满列宽并保留完整名称 `title`），Name / Workspace / Prompt / 提示与错误保持整行；560px 以下回退为单列，390px 无横向溢出。工具栏选择器与表单下拉框统一复用共享 `SelectMenu` / `Select`（按钮触发、`role="listbox"` 弹层、主题令牌与 Escape 关闭），包括工作区、Agent Profile、Worktree、Library 筛选、Trace 运行选择，以及 Teams / Evaluations / Sandbox / Models / Settings 的表单字段；`Select` 接受原生 `<option>` / `<optgroup>` 写法并复用同一弹层，带 `name` 时通过隐藏 input 保留 FormData 提交，不再直接使用浏览器原生 `<select>`。弹窗统一通过 `Overlay` 渲染：指针打开时焦点落在 dialog 表面，避免右上角关闭图标出现焦点环；键盘打开保留主题色焦点环。指针模态下除统一抑制 `:focus-visible` 轮廓外，也复位 daisyUI 的 `--btn-bg` / `--btn-border` / `--btn-shadow` 聚焦状态变量，避免 WebKit/WKWebView 残留粗边框。React 标签页通过 `.app-tabs` 共用 DeepSeek Harness 主题令牌，以填充底色表示选中，并用主题焦点环提示键盘焦点。列表页按钮、图标和弹窗文字遵循 [界面文案与操作指南](ui-copy.md)。 字段标签与分区标题旁的说明入口统一复用 `control-ui.tsx` 的 `FieldHelp`（`?` 图标按钮，支持悬停、点击、键盘聚焦与触屏打开，Esc 关闭，带 `aria-label` / `aria-describedby` 与 `role="tooltip"`，采用固定定位并按视口钳制，避免被 Settings 弹窗滚动容器裁切或在 390px 窄屏溢出）；信息按层级呈现：标题、字段名、当前值、警告与关键约束保持简洁可见，定义、原因、示例、受影响能力列表与补充标签备注进入 `?`。Guardrail mode 与 Sandbox 的 backend / network / filesystem / Git、SSH 凭据以及 Profile / Workspace 覆盖字段均通过它展示各模式的完整说明，下拉选项只保留简洁模式名与必要的推荐/最严格标记；Settings 的 Sandbox 总览/隔离范围/额外读写路径/环境变量脱敏/覆盖优先级，Conversation 的 Model retries / Tool round limits / Guardrails，General 的 Developer mode / OpenTelemetry 与 Authorization header，以及 Shortcuts、Memory、Models 的长段补充说明也统一收敛到同一入口；安全关键警告（如沙箱后端不可用 fail-closed）保持直接可见，标签与 `?` 分置以保证点击标签仍聚焦控件。复制等就地操作使用 [操作反馈约定](ui-copy.md#操作反馈)。

Trace 详情从 Durable 已保存的记录投影工具参数与文本输出、模型正文、工具调用摘要、子代理（Team 与 `delegate_agent`）展开步骤、Guardrail 事件与已记录的请求选项。模型工具调用的参数在对应工具步骤查看。详情按统一敏感字段与独立密钥前缀规则脱敏（`packages/pi-adapter/redaction.ts`），单字段最多显示 8,000 个字符，复制与 JSONL/JSON 导出使用同一份脱敏投影；可选通过 `@earendil-works/pi-telemetry` 适配器以 OTLP/HTTP 非阻塞上报 Span。

Settings → General → Appearance 可用滑块分别调整正文字号（默认 14px，10–22px）和代码字号（默认 11px，10–16px），沿用本浏览器的外观偏好。聊天正文、气泡与编辑器以正文令牌为基准，默认行高 24px，并随正文字号等量增减。Markdown 排版层通过 `:root` 中主题解耦的 `--markdown-*` 语义令牌定义节奏与颜色别名（从 `--ink` / `--muted` / `--accent` / `--rail` / `--hover` 及 `light-dark()` / `color-mix()` 派生，不向 `:root[data-palette]` 添加非色板字段）：块间距统一 `16px`（文档首尾归零）；h1–h3 默认 `21/30`、`19/28`、`18/26`（`700`，上下 `32/16`），h4–h6 为正文 `14/24`（`600`，上下 `16/16`，紧接列表时收紧为 `8px`），标题内 `<strong>` 继承字重；列表左缩进 `18px`、项间 `6px`、嵌套 `4px`、项内段落 `8px`，GFM 任务列表去项目符号并用 `8px` 复选框间距；链接默认无下划线、`500`、hover/focus-visible 出现 `3px` 偏移点状下划线；引用块左竖线 `2px`、左内边距 `14px`；分隔线 `0.5px`、上下 `32px`；行内代码跟随正文 `0.875em`（默认 `12.25px`，`0 5px`、`8px` 圆角、`0.5px` 描边，保持 `display: inline` 与 `box-decoration-break: clone` 以支持长路径换行）；非空 fenced 代码块渲染为 `.md-code-block` 卡片（`16px` 圆角、`0.5px` 描边、语言标签、自动换行开关与复制按钮，`pre` 默认 `11px/19px` 随代码字号平移，内边距 `6px 22px 20px`）。次级文字（表格与 `.turn-thought`）复用 `--content-font-size-secondary`（`min(size-1px, max(13px, size-2px))`），并预留 `[data-markdown-variant="compact"]` 紧凑变体令牌覆写。为防止本地优先 AI 回复引入不可信外部追踪像素或外带请求，Markdown 继续禁用 `<img>`（`disallowedElements={['img']}`）。触屏编辑器保留 16px 下限，控制面标题和卡片沿用原字号。

Markdown 表格沿用 DeepSeek Harness 的线框型编辑式表格（[#131 调研方案](https://github.com/wyf0931/pi-harness/issues/131)）：无外框、无竖线、无表头底色与斑马纹，仅以两条 `0.5px` 横线表达结构（表头 `--table-rule-head` 深于表体 `--table-rule`，深色下自动减淡），浅色/深色与三种 palette 均由会话令牌 `--table-*` 派生。表体 `400 13px/22px`、表头 `500 13px/22px` 并随内容字号按 `min(size-1px, max(13px, size-2px))` 推导；单元格 `10px 16px`，首列左贴边、末列右贴边，数字 `tabular-nums`，空单元格显示 `—`，表内行内代码 `0.875em` 且不拆断。按列数分流：少于 4 列或位于引用块内的表格撑满 100%，其余宽表按 `max-content` 放入可聚焦横向滚动容器（`tabindex="0"`、`role="region"`、表头派生 `aria-label`、右侧 44px 渐隐、5px 滚动条），`th` 补 `scope="col"`；行悬停仅在 `hover: hover` 设备改背景与 6px 行端圆角，宽表 `focus-visible` 显示 2px 品牌环，打印解除滚动裁切且行不跨页。Chat 回复、Library 预览、Chat files 预览与 team-artifact 共用同一套组件。面板型/卡片型形态与长表 60vh 吸顶暂未启用（保留 `--table-head-fill`、`--table-radius` 令牌）；后续如需启用需避免与横向滚动形成双滚动条。

Settings → General 包含 Appearance、Default workspace、Developer tools（Show chat Trace）与 OpenTelemetry (OTLP) export。Settings → Conversation 包含 Message delivery、Tool round limits（聊天和 Team 轮次字段在宽屏并排、窄屏堆叠）、Model retries 与 Guardrails。Settings → Models 的 **Orchestration / 编排** 标签页只保存全局默认角色模型（Planner、Executor、可选 Verifier）与推理深度、最大重规划/修复次数，不提供全局启用开关或继承模式。**Agents → 编辑 → Model / 模型** 标签页决定每个智能体自己的行为：默认模型（Provider + Model）与编排开关（新建/编辑默认关闭，用户显式打开）；关闭时新建对话使用该智能体默认模型，打开时配置该智能体的 Planner / Executor / 可选 Verifier 模型与重规划次数并覆盖全局默认值（未填写的角色或旧配置回退全局默认）。Default 智能体迁移为关闭，因此定时任务等默认智能体会话不再隐式进入编排。Chat Composer 的模型弹层顶部将 **Orchestration / 编排** 作为独立分组展示，并与下方 Provider 模型列表共用同一个滚动容器：标题行带本对话开关，下方以 `Planner: …`、`Executor: …`、可选 `Verifier: …` 角色前缀列出解析后的模型；开启后普通 Provider 模型行不再显示选中态（选择任一普通模型会自动退出编排），触发器显示阶段徽章与 `Orchestration` 名称。新建对话默认继承所选智能体的编排开关；在 New chat 选择任一普通模型会只覆盖该对话，退出编排并使用所选模型。现有会话可按对话开关。阶段卡片以柔和底块展示阶段/动作/模型与可展开的计划（步骤、验收标准），内部 handoff 不显示为用户气泡；Trace 时间线显示 Stage 步骤，模型/工具步骤带阶段归属，顶部汇总各阶段 Token 用量。Settings → Sandbox 提供 OS 级隔离总开关、后端状态与实时自检（`Test sandbox`）、文件系统与网络边界、环境变量脱敏以及稀疏例外覆盖清单（`Overrides (N)`）；同时可在侧栏工作区 `…` 菜单的 `Workspace settings` 弹窗与 `Profiles` 弹窗的 `Sandbox` 标签页就地配置覆盖，全部文案支持 English / 简体中文实时切换。字号滑块使用主题色的无描边实心圆形滑块，并保留键盘焦点提示。

Library 以写入时归一后的绝对文件路径合并文件行，跨聊天显示最新一次写入的快照和来源聊天。不同绝对路径独立显示。具名文本在来源聊天内按标题显示最新发布。Trace 可按历史记录 ID 查看旧快照，文件下载读取工作区内的当前文件。macOS 桌面 App 内，Library 与 Chat files 对工作区文件提供 **Open Folder**：Host 仅按产物/文件 ID 解析并校验工作区内的真实路径，返回规范化的 `{ root, path }`，再由桌面壳的 `reveal_path` 命令校验后执行 `/usr/bin/open -R`；无磁盘路径的上传、具名文本、团队交接与生成图片保留 Download 作为另存入口，浏览器 WebUI 继续保留 Download。

macOS 桌面 App 生命周期与退出语义：关闭主窗口（红色 × 或 `⌘W` / Window → Close Window）仅隐藏窗口（若处于原生全屏则先退出全屏再隐藏），WebView、Dock 图标、Host sidecar 与运行中任务保持存活；点击 Dock 图标（`RunEvent::Reopen`）或二次启动（single-instance）恢复同一窗口与现场。启动失败错误窗口关闭时直接退出并清理 sidecar。显式退出（`⌘Q`、菜单 Quit、Dock Quit、系统关机/重启）及应用内更新重启共用 Host 轻量接口 `GET /api/desktop/activity` 查询活跃工作（运行中会话、子代理/Team、排队输入、待审批、运行中 Automations 与运行中评测）；存在活跃工作时弹出原生 `NSAlert` 确认（Cancel 默认，确认后优雅停服）；空闲或确认后向 sidecar 发送 `SIGTERM` 并等待最多 5 秒优雅退出（超时回退 `SIGKILL`）。外部 `SIGTERM`/`SIGINT` 直接优雅停服，不弹确认框。

macOS 系统通知（#216）：Host 通过独立 SSE `GET /api/notifications/events` 推送经过脱敏与有界去重的 `DesktopNotificationEvent`（覆盖 Chat/Team 结束与超限、F03 待审批、`ask_user` 待回答与 Automations 结束，不含凭据、原始工具参数与绝对本地路径），偏好持久化于 `preferences.json` 的 `notifications` 字段并通过 `GET/POST /api/settings/notifications` 读写。桌面壳在 `apps/desktop/src-tauri/src/notifications.rs` 封装原生 `UNUserNotificationCenter`，提供授权查询/请求、通知发送、系统设置打开与点击回调（唤醒同一主窗口并派发 `omatelier:notification-click` 定位目标会话/Automations 页面）；未授权或浏览器模式自动降级为应用内 Toast。Settings 新增 **Notifications / 通知** 分区（支持中英文 i18n、总开关、分类开关、前台策略、声音开关与权限引导）。

## Host 边界

- 服务商的选择、共享和移除遵循 [BYOK 决策](DECISIONS.md#byok)。`preferences.json` 中的 `managedProviders` 记录已添加的服务商，`removedProviders` 记录显式移除的内置服务商。
- Pi AI 的内置 Provider 目录和凭据解析由 SDK 提供。本机指定的千问 profile 作为额外 Provider 保留 Pi 配置的请求协议。应用保存的凭据优先，在 Host 解析，接口仅返回状态。
- 新会话使用全局默认或草稿中显式选择的模型。已有会话可在空闲时切换模型，选择随会话保存。
- **Plugins → MCP servers** 只管理配置，重载只重新读取目录。全局配置不授予工具权限；在 **Agents → MCP** 中明确勾选后，新会话才挂载对应工具，默认智能体也不继承旧的全局启用列表。工具清单来自已发现的服务，挂载错误在智能体中显示。HTTP 使用 Streamable HTTP，stdio 以 Host 用户的权限启动本地程序。
- Host 面向单用户环回访问，以工作区目录作为工具工作目录，执行权限取决于运行环境。工具审批、工作区工具策略及预算的产品范围见 [Issue 审查](issue-review.md)。
- Profile 与 Team 独立于工作区配置，可在任意已允许的工作区复用；运行始终使用会话所选工作区。技能 ID 绑定规范化文件路径：用户级技能跨工作区可见（不静默加载工作区同名覆盖），工作区技能仅在对应工作区会话中加载。
- 最小权限运行时时间上下文（#88 / F51）：系统提示词与工具声明保持绝对静态以保护 KV/Prompt Cache；Host 在每轮用户消息、Automation、`delegate_agent` 子代理与 Team 成员任务提交尾部不可变注入 `<runtime_context>`（`Current local time: ISO-8601±offset (Weekday, IANA_TimeZone)`），仅读取 Host 内存时钟与 `Intl` 时区（异常回退 `UTC`），不开放环境变量或宿主进程权限，并在投影层剥离标签以保持会话列表、标题与队列界面纯净。
- 内置工具命名约定：核心编码与文件动词保留行业通用短词（`read`、`write`、`edit`、`bash`、`grep`、`find`、`ls`、`codemode`）；应用层扩展工具统一采用 `snake_case` 动宾短语 `verb_noun`（`list_workspace_files`、`search_tools`、`list_skills`、`load_skill`、`list_agents`、`delegate_agent`、`publish_artifact`、`generate_image`、`classify_text`、`search_memory`、`read_memory`、`save_memory`、`delete_memory`）。
- 唯一委派通道（#157）：子代理与团队协作统一使用内置 `list_agents` + `delegate_agent` 与 **Teams**（共享 `runChildConversation()` 与 Pi Durable task-owned 子会话）。依赖 Pi CLI 子进程（如 `--no-extensions` / `--mode rpc`）的外部扩展（已知如 `pi-subagents`）在桥接层标记为 `unsupported`，不暴露 `subagent` 工具。
- 显式工具注册与最小权限（#156 / #163 / #221）：全部内置工具均纳入 `PROFILE_TOOLS` 并在 **Agents → Tools** 中按 8 个单主类功能组显式配置（前 5 组为核心默认能力：**Read**、**Write**、**Skills & MCP**、**Delegation**、**Script**；后 3 组为按需 opt-in：**Models**、**Governance**、**System**），不再在适配层静默挂载。`DEFAULT_PROFILE_TOOLS` 与 `NEW_AGENT_DEFAULT_TOOLS` 统一为 17 项世界级基础工具（文件读写检索、产物发布、`list_skills` / `load_skill`、`list_agents` / `delegate_agent` / `ask_user`、`bash` / `codemode`、`search_tools` / `list_mcp_servers`）；**Governance**（`get_project_cost_report`、`inspect_session_trace`、`list_anomaly_sessions`、`list_governance_events`、`publish_governance_briefing`）、**Models** 与 **System**（`AGENT_ADMIN_TOOLS`）保持 opt-in。已显式保存 `tools` 数组的 Profile 严格按列表授权；官方 Registry 全部 12 个内置 Agent 均默认包含 `list_skills`、`load_skill`、`codemode`、`search_tools`、`list_mcp_servers`，同时保留非 Shell 角色的 `bash` 限制。`list_skills` / `load_skill` 与 `list_agents` / `delegate_agent` 可分别独立开关；子会话与 Team（`allowDelegation: false`）仍同时禁用 `list_agents` 与 `delegate_agent`；系统提示词仅在对应工具实际启用时追加使用说明。`artifact-library` 的 `write` 后自动捕获文件产物 hook（`team-file-artifacts`）与 `publish_artifact` 工具授权解耦：禁用 `publish_artifact` 后模型不能主动发布文本交付物，但已授权 `write` 写入的文件仍自动出现在 Library 中。Memory（`search_memory` / `read_memory` / `save_memory` / `delete_memory`）、MCP 与 Pi 扩展工具仍由各自标签页独立授权，并在 Tools 标签页底部可折叠的「其他工具来源」总览中透明展示。
- Agent 一键安装推荐依赖（#160）：在 **Plugins → Discover** 安装或升级 Agent 时，Host 在创建/更新 Profile 前先解析 `recommendedSkills` / `recommendedMcpServers` / `recommendedExtensions`，复用已安装或手动放置的同名本地依赖，并按官方索引优先、自定义源其次、skills.sh 唯一精确同名的顺序自动安装缺失依赖，写入对应 `registryInstalls` 记录后绑定到 Profile（已有 Profile 的自定义绑定保留）。官方/自定义源与 skills.sh 遇到多个同名候选时返回结构化候选交回确认弹窗选择，未解析或同名不同来源冲突必须由用户确认忽略后才继续；单个依赖安装失败会中止 Profile 创建并返回包含类型/名称/原因的错误，重试幂等复用已成功安装的依赖。MCP 仅写入 Registry 占位配置（如 `${DEEPSEEK_API_KEY}`）并在结果与成功提示中列出仍需在 MCP 页面填写的凭据变量，不保存明文密钥。Discover 卡片与确认弹窗以结构化依赖清单展示将自动安装、已安装、歧义候选与无法解析原因，成功 notice 汇总已安装/复用数量与凭据提示。
