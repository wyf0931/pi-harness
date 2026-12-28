# Pi Roam 对标研究与 Omatelier 全面产品/架构体检报告

> 审计日期：2026-12-27 · 代码基线：`develop`（`edc62a4`，v0.9.0，~57.6k 生产 LOC + ~28.8k 测试 LOC）  
> 目标：以**世界顶级产品与工程标准**审视 Omatelier，对标新开源的 **Pi Roam** 与 **DeepSeek Harness**，找准不可替代的产品定位，彻底暴露架构、体验、安全与插件体系的深层短板，并输出可直接转化为 GitHub Issues 的演进路线图。

---

## 0. 核心结论（Executive Verdict）

### 0.1 一句话诊断

**Omatelier 在局部工程深度上非常扎实（Pi Durable 恢复、多智能体 Team 编排与实时进度树、OS Sandbox、Evaluations 2.0、Markdown 编辑式表格、HITL 问答卡），但作为完整产品，它正在滑向「一个披着 DeepSeek Harness 外皮、服务于开发者自我迭代的 MLOps 控制面」，而不是宣传中的「本地优先个人 AI 创作工坊（Personal Atelier）」。**

与此同时，一个极具戏剧性的战略事实已经出现：

- **Pi Roam**（Earendil 于 2026-12-21 随 2,500 万美元种子轮开源）与 **Omatelier** 共享**完全相同的底层引擎**（`@earendil-works/pi-durable`、`@earendil-works/pi-ai`、`@earendil-works/pi-codemode`、`@earendil-works/pi-mcp`）。
- 更惊人的是，支撑 Pi Roam「一切皆插件 + 跨进程热重载 + 多端同步」的核心框架 **`@earendil-works/chord@1.11.0`** **已经躺在我们的 `node_modules` 里**，但我们只用了它的 `Context` / `JsonValue` / `SqliteDatabase` 类型，却自己在外面另搭了 `Fastify + 静态 Cordis + 半残的 Pi Extension 桥接 + 全量快照 SSE + 5 个轮询定时器`。

### 0.2 我们的六大致命短板（不加修饰的实话）

| # | 维度 | 现状病灶（源码实证） | 为什么这会导致「平庸」而非「卓越」 |
| :-: | --- | --- | --- |
| **1** | **定位漂移与身份分裂** | 同时混用 `Omatelier` / `ohmyagent` / `oma` / `Pi` 四套身份（聊天输入框仍写 `Message Pi…`）；38 处界面文案仍叫 `profile`；`App.tsx:235` 硬编码了作者私人的 `harness analyst` 与 `A-class/B-class` 复盘指令；`Evaluations`（5,877 LOC）与 `Agents` 并列一级导航 | 新用户打开看到的是工程师自用的 Harness 控制台，不是为创作者和知识工作者打磨的顶级工作台 |
| **2** | **伪插件架构（双缝割裂 + 桥接撒谎）** | 前端 `@deepseek-ai/cordis` 13 个插件全部静态编译写死，仅 1 个可开关，**零动态 UI 插件能力**；后端 `pi-extension-bridge.ts` 无头运行且**虚报兼容性**（`before_agent_start`/`agent_start` 从未触发，`registerCommand` 丢弃 handler 不接入命令系统） | 既没有 Pi Roam「Agent 现场造插件、即时热重载交互应用」的魔力，又背上了双套抽象的复杂度包袱 |
| **3** | **核心对话与前 60 秒体验失血** | 首次启动是禁用输入框 + 极小 `Open Models` 按钮；Composer **无拖拽上传、无 `⌘V` 贴图、附件总额上限 512 KiB（放不下一张 Retina 截图）、无 `@file` 引用**；历史消息无法复制/分叉/编辑重发/重新生成；`⌘K` 只是侧栏过滤而非全局命令面板；`F03` 工具审批至今 `pending` | 把大量精力花在 Evaluations / Governance Log / OTLP 上，却把用户每分钟都在用的「输入、贴图、引用、审批、跳转」做成半成品 |
| **4** | **认知过载与渐进披露失效** | 顶层直接暴露 **23 个核心概念**、6 个一级页面、7 分区 Settings 弹窗、**8 标签页 Agent 弹窗**、6 处独立 `Installed/Discover` 市场、3 处重复 Sandbox 覆盖入口；`Developer mode` 默认开启，且关掉后仍满屏 Evaluations / OTLP / Seatbelt / Guardrails / Orchestration | 像把 Figma、VS Code、Kubernetes Dashboard 和 LangSmith 全塞进一个 280px 侧栏里，毫无「克制与留白」 |
| **5** | **单体膨胀、存储隐患与轮询债** | `styles.css`(2,941 LOC)、`pi-adapter/index.ts`(2,785 LOC 单闭包)、`resource-registry.ts`(2,303 LOC)、`protocol/index.ts`(2,015 LOC 无共享运行时校验)；**`dataDir` 零跨进程文件锁**（双开会静默写坏 `preferences.json` 并双发定时任务）；`preferences.json` 混存明文密钥与高频运行日志；6 处全表 O(N×M) 扫描 + 5 个高频轮询 | 会话上千后必然卡顿；单文件上帝对象拖慢一切迭代，且存在真实的数据损坏风险 |
| **6** | **安全防线漏洞与视觉工艺债** | `npm install` 缺少 `--ignore-scripts`（任意 postinstall RCE）；Eval 命令评分器与 Pi Extension `piApi.exec` 完全绕过 Seatbelt；Tauri `csp: null`；本地 API 无认证 Token；`issue-quality-audit.md` 已查出 **32.2%（56/174）首轮质量返工**，但建议的 3 项 P0 自动门禁**一项未落地** | 以安全与品质为卖点，却在供应链、沙箱逃逸与设计系统自动门禁上存在硬伤 |

---

## 1. Pi Roam 深度拆解：它做对了什么，它的弱点在哪？

### 1.1 Pi Roam 的本质与架构亮点

**Pi Roam**（`earendil-works/pi`，`pi.dev/roam`）由 Armin Ronacher、Colin Daymond Hanna、Mario Zechner 创立的 Earendil 团队于 2026 年 12 月开源，定位为**自托管、多人协作的「Agentic OS（智能体小操作系统）」**。

其核心优势与架构特征可以浓缩为六点：

1. **真正彻底的「一切皆插件 + 全栈热重载」（Chord 驱动）**
   - 底层不是简单前端插槽，而是 **`@earendil-works/chord`** 跨进程对象运行时：服务端、隔离的 Session Worker 进程（单会话约 ~55 MiB USS）、浏览器端通过类型化 `Contract`、`Facet`、`Document`、`Derive`、`Delta` 与 `WebSocketLink` 协同。
   - 除极薄内核外，连 **Home、Coding App、日历、看板、Issue Tracker、网页批注（`pi-annotate`）、Threads、Alerts** 全部是插件（独立目录 + `plugin.json` + 合约与前后端 Facet）。
   - 修改代码后由文件监听器与 `esbuild` 动态编译，通过 `apply` **按 Host 滚动热重载**——不杀活跃连接、不丢会话状态。
2. **可塑软件（Malleable Software / Self-Extending）的「Aha 时刻」**
   - 因为「应用本身就是插件」，用户可以在对话中直接让 Agent **现场编写、安装并渲染一个交互式小应用**（例如临时看板、行程表、家庭共享日历、带元素拾取器的网页评审批注器、交互小游戏），用完即拆。
   - 这打破了「所有 AI 交互都只能是 Markdown 聊天流」的范式天花板。
3. **极简概念模型：Places & Things**
   - 放弃繁杂的管理页面，将一切工作空间抽象为可嵌套的 **Places**（`Global → Workspace → Session`），插件产出的数据对象统一抽象为 **Things**（文档、清单、凭证、设置），概念数极少、心智极轻。
4. **原生 Multiplayer（多人实时协作）与无摩擦分享**
   - 本地运行在自己的设备上，但天生支持通过链接邀请同事/伴侣/家人免注册从浏览器/手机加入，配套 5 级 RBAC（`Admin / Editor / Participant / Viewer / None`）；配合 Earendil 的 **Radius Roaming** 可跨设备随时随地访问家中主机。
5. **多机器目标（Machines / `pi-env`）**
   - 通过轻量的 `pi-env` Rust 守护进程，Agent 可以把执行目标指向本机（`This device`）或远程 SSH 机器，不被锁死在单一本机目录。
6. **增量 Delta 同步与原生 Watch 体系**
   - 依托 `@earendil-works/chord/delta` 和 `WatchHandle<T>` 实现结构化增量 Diff 与反压合并，而非每次吐全量 JSON 快照。

### 1.2 Pi Roam 的显著短板与风险（我们的战略窗口）

Pi Roam 并非完美无缺，社区（Hacker News / Reddit）和实测已暴露其明显短板：

1. **零 OS 沙箱隔离（Alpha 最大软肋）**：Shell 工具直接以宿主全权运行，官方甚至警告「不要在存有敏感文件的主力机上运行」，RBAC 管得住人类 UI 却拦不住跑偏的 Agent。
2. **缺少严肃的多智能体工程编排、护栏与可观测治理**：偏重「自由即兴创作与协作」，缺乏结构化多角色 Team 编排（Sequential / Parallel / Orchestrator）、预算软着陆、Doom-loop 防空转护栏、多智能体泳道 Trace、项目级 FinOps 分账与自动化回归评测闭环。
3. **范式偏极客/实验性，缺乏桌面级精致成品感**：传统终端用户抱怨它变复杂了，而普通消费者又面对自托管、插件安全和粗糙 Alpha 界面的门槛；无原生 macOS 精致工坊体验与安全兜底。

---

## 2. 产品定位三方对照：Pi Roam vs. DeepSeek Harness vs. Omatelier

| 维度 | Pi Roam | DeepSeek Harness | Omatelier（现状） | **Omatelier（卓越目标定位）** |
| --- | --- | --- | --- | --- |
| **核心隐喻** | Agentic OS（可自编程的小型操作系统） | 极简高品味 AI Harness 桌面/Web 工作台 | 工程师自用多智能体 MLOps 控制面 | **可信赖、可进化的个人与专业多智能体创作工坊（Personal Agent Studio）** |
| **核心用户** | 极客开发者 + 小团队/家庭协作 | 追求高效简洁的个人开发者/知识工作者 | 当前仅适合重度 Harness 工程师（作者本人） | **双层受众：默认面向专业创作者/开发者（极简顺手），一键切入 Harness Lab（多智能体/评测/治理）** |
| **插件哲学** | **一切皆全栈热重载插件**（Chord Facets + Agent 现场造 App） | 统一全栈 Cordis 插件体系，UI 克制统一 | 伪 Cordis（静态 UI）+ 无头半残 Pi Extensions + 4 套孤立扩展 | **安全分层的真扩展体系**：无头后端工具（受沙箱约束）+ **沙箱化交互式 Workspace Canvas / Artifact Apps**（安全吸收 Pi Roam 可塑魔力） |
| **协作与拓扑** | 自托管 + 原生多人 + 手机/远程（Radius）+ 多机器（`pi-env`） | 单人本地桌面/Web | 严死本机单人 loopback，连 Chrome 与 Desktop 间都丢 UI 偏好 | 本地优先（单机体验拉满），后端状态统一收口，为未来局域网/安全远程访问预留 Token 鉴权与干净协议 |
| **安全与信任** | 公开 Alpha **无沙箱**，高风险 | 偏基础执行边界 | 有 Seatbelt + Guardrails，但缺 F03 工具审批且存在 4 处绕过逃逸 | **行业标杆级本地信任体系**：F03 交互式审批 + 零逃逸 OS 沙箱 + 密钥隔离 + 供应链防投毒 |
| **多智能体与进化** | 轻量并行会话/子代理 | 基础会话与插件 | **强项**：Team 3 模式 + 预算 + 实时插话 + 泳道 Trace + FinOps + Eval 2.0 | **核心护城河**：把多智能体协作与自进化打磨成**开箱即用、低门槛、有视觉惊艳感**的标志性体验 |
| **视觉与工艺** | 功能优先、偏实验 Web 风格 | **行业标杆级克制排版与色调分层** | 模仿 DeepSeek Harness 骨架，但 CSS 单体腐化、缺动效/Toast/引导、配色借用他厂名 | **拥有独立 Omatelier 美学识别**（靛蓝+朱红工坊视觉语言、Linear/Craft 级微交互与空间连续性） |

### 关键战略判断：不要去抄一个缩水版 Pi Roam！

Earendil 拿着 2,500 万美元、握着 `Pi` 和 `Chord` 的上游主导权，走的是**「开源多人可塑 Agentic OS + Radius 云中继」**的平台路线。如果我们照搬多人实时协作和开放全权插件 OS，只会做成低配版 Pi Roam。

**Omatelier 真正能做成世界顶级的差异化定位是：**

> **做一个比 Pi Roam 更安全、更精致、更懂多智能体协作与交付质量，比 DeepSeek Harness 更开放（BYOK）、更具可塑性与专业深度的「世界顶级个人多智能体创作工坊」。**
>
> - **默认界面（Studio 模式）**：像 **Linear + Claude Desktop + Craft** 一样克制、优雅、前 60 秒即有「Aha 时刻」，零 MLOps 噪音。
> - **安全底座（Trust-First）**：像 **1Password + macOS Gatekeeper 级严密**，每一项高危动作清晰可控、沙箱无逃逸，让用户敢在主力工作机上放心托付真实项目。
> - **专业纵深（Multi-Agent + Harness Lab）**：一键展开即拥有 **Team 多智能体工作室、可视化 Trace 泳道、成本账本、帕累托自进化评测**——这是 Pi Roam 和绝大多数聊天客户端完全不具备的降维打击能力。
> - **安全可塑性（Safe Malleability）**：吸收 Pi Roam 最迷人的点——**让 Agent 不止输出静态 Markdown，而是能生成安全沙箱内的交互式应用/看板/可视化画布（Interactive Artifacts / Micro-Apps）**，既有「现场造工具」的惊艳体验，又不牺牲本地安全边界。

---

## 3. Omatelier 全面体检报告（源码与数据实证）

### 3.1 代码规模与单体腐化体检

当前仓库共 232 个源码文件（57.6k 生产 LOC + 28.8k 测试 LOC），但复杂度高度坍缩到少数「上帝文件」：

| 热点文件 | 行数 | 结构病灶 |
| --- | ---: | --- |
| [apps/web/src/styles.css](../apps/web/src/styles.css) | **2,941** | 单文件混写 Tailwind v4 + daisyUI + 3 套主题 + 全站所有组件；含 **44 处裸 Hex 色值泄漏**、**315 处硬编码 `font-size`**、**13 处 `!important`**、**9 套不统一响应式断点**（400/520/560/600/640/680/710/720/960px） |
| [packages/pi-adapter/index.ts](../packages/pi-adapter/index.ts) | **2,785** | 巨型单函数闭包 `openPi()`（L135–2785），内联 10+ 工具定义、会话 CRUD、产物、Worktree、反馈、Trace、SSE 投影、Team 遥测；无法独立单测 |
| [apps/server/resource-registry.ts](../apps/server/resource-registry.ts) | **2,303** | 单文件硬揉 6 类资源（Skill/Command/MCP/Extension/Agent/Team）的检索、npm 安装、依赖解析、冲突状态机 |
| [packages/pi-adapter/evals.ts](../packages/pi-adapter/evals.ts) + [apps/server/evals.ts](../apps/server/evals.ts) + Eval Web | **5,877** | 评测子系统独占全仓前端 11% 代码量，且 `evals.ts:171` 在已有 `zod`/`typebox` 情况下手写 JSON Schema 校验器 |
| [packages/protocol/index.ts](../packages/protocol/index.ts) | **2,015** | 单文件 308 个 export、零分域、无共享运行时 Schema；Fastify 路由在 `host.ts`/`control.ts`/`evals.ts` 内联重写 Zod 校验，存在协议静默漂移风险 |
| [apps/desktop/src-tauri/src/updater.rs](../apps/desktop/src-tauri/src/updater.rs) + [main.rs](../apps/desktop/src-tauri/src/main.rs) | **3,618** | 手写裸 `TcpStream` HTTP/1.1 + chunked 解码器、XML 字符串切片解析与 `objc2` FFI |
| [apps/web/src/App.tsx](../apps/web/src/App.tsx) | **1,214** | 承载 30+ hooks、路由、快捷键、SSE、草稿、附件、编排切换与硬编码诊断 Prompt |
| [apps/web/src/i18n/en.ts](../apps/web/src/i18n/en.ts) & [zh-CN.ts](../apps/web/src/i18n/zh-CN.ts) | **3,886** | 首屏全量同步加载 ~1,900 条扁平文案 |
| [docs/PROGRESS.md](../docs/PROGRESS.md) | **371 KB** | 追加式交接日志已膨胀至 `DESIGN.md` 的 15 倍，严重消耗上下文与检索信噪比 |

---

### 3.2 插件与扩展体系体检：为什么说它是「两套割裂的伪缝合」？

对比 Pi Roam 统一的全栈热重载插件模型，Omatelier 目前把扩展拆成了 **6 套互不联通的机制**：

1. **前端 Cordis（[apps/web/src/plugins.tsx](../apps/web/src/plugins.tsx), [builtins.tsx](../apps/web/src/builtins.tsx)）—— 名存实亡**
   - `@deepseek-ai/cordis` 仅在浏览器端引入，13 个内置 UI 模块在构建期静态写死，仅 1 个（`developer-tools`）允许开关。
   - **不支持任何第三方或 Agent 生成的 UI 插件**，实质上只是一个重型版的 `Map<SlotName, ReactComponent[]>`。
2. **后端 Pi Extensions（[packages/pi-adapter/pi-extension-bridge.ts](../packages/pi-adapter/pi-extension-bridge.ts)）—— 存在真实的功能谎报与安全风险**
   - **静默死钩子 Bug**：`SUPPORTED_EVENTS`（L62–76）声明支持 `before_agent_start` 和 `agent_start`，L739–742 也据此注册了 `beforeRequest` 钩子，但全文件**从未调用** `handlers.get('before_agent_start')` 或 `handlers.get('agent_start')`——扩展被标为 `compatible`，实际逻辑完全不执行。
   - **假命令注册 Bug**：`piApi.registerCommand(name, _options)`（L509）直接丢弃 handler 参数，仅把名字塞进展示数组，从未接入 `apps/server/commands.ts`；更糟的是 `hasRuntimeSurface`（L563）仍将 `commands.length > 0` 算作 `compatible`。此外 `apps/server/host.ts:108` 的 `server.registerCommand` 装饰器也是死代码。
   - **无头空实现**：420 行 shim（`packages/pi-adapter/shims/*`）与 `createHeadlessUi()` 把 50+ 交互式 UI API 全部变为空操作。
   - **无热重载、无隔离**：运行在 Host 主进程内（Bun 下甚至读 `jiti/dist/babel.cjs` 字符串做 `new Function(...)`），重载无法清理残留定时器/监听器。
3. **Skills（[apps/server/skills.ts](../apps/server/skills.ts)）**：零缓存，每次 `/api/commands`、`list_skills`、`load_skill` 或组装 Prompt 都重新递归 `readdir` + `realpath` + `readFile`（单目录上限 300 项）。
4. **MCP（[packages/pi-adapter/mcp.ts](../packages/pi-adapter/mcp.ts)）**：仅连接时拉一次 `listTools()`（不支持 `tools/list_changed` 动态刷新），缺工作区级隔离（`F12` 未做），全局配置与 Agent 挂载分离但 UI 引导割裂。
5. **Commands（[apps/server/commands.ts](../apps/server/commands.ts)）**：仅纯文本模板替换，无法驱动结构化动作或 UI 面板。
6. **Agent 自我扩展盲区**：Agent 目前只能靠 `create_agent`/`update_agent` 改写声明式 Profile，无法安全创建交互式可视化/小工具并即时呈现给用户。

---

### 3.3 持久化、并发与性能伸缩体检

1. **严重隐患：`dataDir` 缺少跨进程文件锁**
   - `AGENTS.md` 明文约定「同一数据目录同时只允许一个 Host 运行」，但 `startHost()`（[apps/server/host.ts](../apps/server/host.ts)）**没有实现任何 `flock` / 独占 PID 锁**，而 Tauri 壳的 `choose_port()`（[main.rs:241–258](../apps/desktop/src-tauri/src/main.rs#L241-L258)）在 4317 端口被占用时会静默退回随机端口。
   - 结果：同时运行桌面 App 与本地 `npm run dev`（或残留 sidecar）会并发读写 `preferences.json`（导致配置静默丢失）、并发触发 `automations.ts` 1 秒轮询（定时任务双发）并放大 SQLite 锁竞争。
2. **`preferences.json` 成为过载上帝文件**
   - 明文 API Keys / OTLP Authorization Header / `hfToken` 与高频变更运行态（每任务最近 100 条 `automationRuns`、200 条 `agentAuditLog`）塞在同一个 JSON 文件，每次定时任务 tick 都会整文件 `structuredClone` + `JSON.stringify` + `rename`；且无统一 `schemaVersion` 迁移体系。
3. **无索引全表 O(N×M) 扫描**
   - `pi.list()`（[pi-adapter/index.ts:1540–1572](../packages/pi-adapter/index.ts#L1540-L1572)）：每次拉会话列表全扫所有会话，并对每条会话并行做最多 5 次 snapshot + `git` 子进程 worktree 校验。
   - `pi.artifacts()`（L1573–1597）、`pi.feedbackCandidates()`（L1438–1471）、`pi.desktopActivity()`（L2739–2763）、`evals.listRuns()`（[evals.ts:1005](../packages/pi-adapter/evals.ts#L1005)）：全部全库遍历进内存计算。
   - `governanceLog.append()`（[governance-log.ts:138–140](../packages/pi-adapter/governance-log.ts#L138-L140)）：每次追加事件都重读并 `JSON.parse` 整个 `events.jsonl`（每条含高达 20KB 指令快照），无截断/轮转。
   - `LocalMarkdownMemoryBackend`（[memory.ts:570–578](../packages/pi-adapter/memory.ts#L570-L578)）：每次查询先全扫磁盘 `stat`，查完 FTS5 后再把该 Profile 全部记忆行 `SELECT *` 拉进 JS 内存做子串打分，且写入索引无事务/互斥保护。
4. **全量快照 SSE + 轮询风暴**
   - 每次模型流式输出 tick，`projectRevision()`（L2607–2668）都会重算整会话上下文、重投影可见窗口、全量 `JSON.stringify` 推送，而非增量 Delta。
   - 系统内并存 6 处定时轮询：Team 运行态 `1.2s` 全量重扫所有子会话全部条目、Trace 页 `2.5s` 无条件轮询（连历史已完成运行也在轮询！）、Evaluations `1.5s`、ChatFiles 抽屉 `5s`、Automations `1s`、Eval 子会话等待 `150ms` 忙等。
5. **Bun SQLite 串行瓶颈**
   - [packages/pi-adapter/sqlite.ts:29–64](../packages/pi-adapter/sqlite.ts#L29-L64) 的 `BunSqliteDatabase` 用单一 `SerialOperationQueue` 串行化所有读写与 `BEGIN IMMEDIATE` 事务，多任务并发时读操作也会排队阻塞。

---

### 3.4 安全与沙箱体检：防线上的真实缺口

OS Sandbox（macOS Seatbelt）与最小权限工具分组是 Omatelier 相对 Pi Roam 的核心优势，但当前实现存在 **5 个必须堵死的真实安全缺口**：

1. **供应链 RCE 漏洞**：[apps/server/resource-registry.ts:204,234](../apps/server/resource-registry.ts#L204-L234) 调用 `npm install` **未传 `--ignore-scripts`**，安装恶意/被投毒扩展包会直接以宿主全权限执行 `postinstall` 脚本。
2. **三大子进程沙箱逃逸口**：
   - **Eval 命令评分器**（[evals.ts:341](../packages/pi-adapter/evals.ts#L341)、[eval-isolation.ts:132](../packages/pi-adapter/eval-isolation.ts#L132)）：直接 `/bin/sh -c` 在宿主无沙箱执行，导入外部 JSONL/CSV/HuggingFace 数据集即可实现无沙箱命令执行。
   - **Pi Extension `piApi.exec`**（[pi-extension-bridge.ts:319–338](../packages/pi-adapter/pi-extension-bridge.ts#L319-L338)）：直接调用 `child_process.execFile`，完全绕过 Seatbelt 与 Guardrails，且扩展本身运行在 Host 进程内可直接读取 `preferences.json` 全部密钥。
   - **MCP Stdio 服务**（[mcp.ts:185–190](../packages/pi-adapter/mcp.ts#L185-L190)）：仅做环境变量白名单过滤，未套用 OS Sandbox。
3. **Seatbelt 默认策略是 Default-Allow 黑名单**：[sandbox.ts:535](../packages/pi-adapter/sandbox.ts#L535) 使用 `(allow default)` + ~23 个敏感路径黑名单，默认模式下用户磁盘上的非标准密钥路径、其他应用数据目录与工作项目均可被读取；且 `/usr/bin/sandbox-exec` 已被 Apple 标记废弃、仅支持 macOS（Linux/Windows 无后端）。
4. **本地 API 零认证 + Desktop CSP 关闭**：
   - `127.0.0.1` 上任意同用户恶意进程/脚本可无鉴权调用所有 API（包括修改 Sandbox 为 `enabled: false` 或触发 `bash`）。
   - [apps/desktop/src-tauri/tauri.conf.json:11](../apps/desktop/src-tauri/tauri.conf.json#L11) 设置 `"csp": null`，桌面 WebView 缺少纵深防线。
5. **核心安全闭环 `F03` 工具审批仍未交付**：[docs/features.md](../docs/features.md) 中 `F03`（副作用操作执行前清晰审批）至今处于 `planned / pending`，反而是复杂度极高的 Governance Log 与 Pairwise Eval 先行落地，**产品安全优先级明显倒挂**。

---

### 3.5 产品体验、信息架构与视觉工艺体检

#### 1. 品牌与概念精神分裂
- **四套名字泄漏**：`Omatelier`（UI 标题）、`ohmyagent`（数据目录 / localStorage / OTLP 默认服务名）、`oma`（HITL 存储键）、**`Pi`**（最显眼的聊天占位符 `Message Pi…`、运行态 `Pi is working`、Settings 文案 `Enter while Pi is running`，见 [en.ts:216,319,363](../apps/web/src/i18n/en.ts#L319)）。
- **Agent vs. Profile 混用**：导航已改称 `Agents`，但 `en.ts` 仍有 **38 处**面向用户的 `profile / profiles` 文案。
- **私人工作流硬编码进产品内核**：[App.tsx:235–245](../apps/web/src/App.tsx#L235-L245) 的 `diagnoseSession()` 硬编码寻找名为 `harness analyst` / `chief of staff` 的 Agent，并注入英文 `A-class vs B-class` + `Tier 0/1/2` 提示词；官方 `registry/` 混入极小众个人研究技能（如 `cn-empirical-journal-style`、`sasq-journal-style`、`Standardization Researcher`）。

#### 2. 信息架构与认知负荷爆炸
- **23 个顶层概念**一股脑推给用户：Workspaces、Worktrees、Agents、Teams、Delegation、Stage Orchestration（3 处入口配置）、Auxiliary Models、CodeMode、Extensions、Skills、MCP、Commands、Memory（2 处入口）、OS Sandbox（3 处覆盖入口）、Guardrails、Model Retries、Tool Round Limits、Automations、Evaluations（6 标签页）、Library vs. Chat Files、Trace & OTLP、Busy Steer/Queue、Developer Mode。
- **弹窗套标签页泛滥**：全站 **32 个 `<Overlay>` 弹窗**；新建/编辑 Agent 是 **8 标签页弹窗**（`Basic | Tools | Model | Skills | Extensions | MCP | Memory | Sandbox`）；Settings 是 **7 分区大弹窗**（`General` 里竟然塞着 `OpenTelemetry OTLP` 与 `Authorization header`；`Conversation` 一页里摆了 **4 个独立 Save 按钮** 却混着自动保存项）；`Plugins` 4 个主标签 × 各自内嵌 `Installed / Discover` 二级标签，加上 `Agents` 和 `Teams`，全站共有 **6 个分散的小型应用商店**。
- **`Developer mode` 形同虚设**：默认开启，且关闭后仅隐藏 Trace、Worktree 等 5 个小元素——Evaluations、OTLP、825 行 Sandbox 策略、Guardrails 阈值、Retries 退避参数、Orchestration、MCP、Extensions 和每条回答下的 `Save to eval` 烧瓶图标依然全部赤裸暴露。

#### 3. 前 60 秒与日常核心闭环（Core Loop）短板
- **零引导冷启动**：无可用模型时只有禁用输入框 + 一行冷冰冰提示 + 极小 `Open Models` 按钮；点进去面对 4 标签表单手动加 Provider → 填 Key → 展开选默认模型 → 关弹窗，全程无引导、无 Starter Prompts、无开箱即用示范，连 `chat.heroSubtitle` 文案都未渲染。
- **高频日常操作严重掉队（对比 Cursor / Claude Desktop / Linear / Raycast）**：
  - **Composer 无拖拽文件、无 `⌘V` 直接粘贴截图**（全仓零 `onDrop`/`onPaste` 处理）；
  - **附件总大小死锁 512 KiB / 4 文件**（[packages/protocol/index.ts:1088–1089](../packages/protocol/index.ts#L1088-L1089)），一张 macOS Retina 截图即超限；
  - **无 `@file` 工作区文件引用**，且无工作区文件浏览器（只能看 Agent 动过的文件）；
  - **历史轮次无操作**：Copy / Fork / Feedback 仅挂在 `latestReply`（[App.tsx:997–998](../apps/web/src/App.tsx#L997-L998)），不能复制或分叉任意历史回答，不支持 **Edit & Resend（编辑重发）** 或 **Regenerate（重新生成）**；
  - **无全局 `⌘K` Command Palette**：`⌘K` 仅聚焦侧栏会话搜索框，无法一键跳转页面/切换 Agent/触发动作；
  - **双按 `Esc` 停止无视觉提示**，而 Composer 底部却常驻 3 个偏工程遥测的统计弹层入口（Token / Context / TTFT·TPS）。

#### 4. 视觉工艺与质量门禁欠账
- **缺少专属美学识别**：3 套配色名直接叫 `Meta`、`Pinterest`、`Apple`（且与 `docs/features.md` 提到的 `DeepSeek Harness` 已脱节），未能把 [docs/brand.md](../docs/brand.md) 中极有辨识度的 **Omatelier 靛蓝 `#414EE4` + 朱红 `#ED5029` 创作工坊语言** 沉淀成标志性默认主题。
- **交互反馈粗糙**：零 Toast 通知系统（尽管 `docs/ui-copy.md` 写了规范）、零骨架屏（全站闪烁纯文本 `Loading…`）、极少动效编排（弹窗/抽屉/Tab 瞬切无空间连续性）、除 Evaluations 外其余空态几乎都是光秃秃一行灰字无 CTA、侧栏/抽屉不可拖拽调宽。
- **返工债尚未机制化根治**：[docs/issue-quality-audit.md](../docs/issue-quality-audit.md) 已证实历史 **32.2%（56/174）的 Issue 是首轮视觉/交互质量返工**，但其提出的 3 条 P0 自动化门禁（CSS 令牌字面量检查、禁用原生 `<select>`/`<dialog>`、i18n 硬编码扫描）在 `package.json` 中**至今尚未接入**。

---

## 4. 通往「世界顶级」的四大支柱重构蓝图

要从「功能丰富的工程师工作台」跃迁到「世界顶级的个人多智能体创作工坊」，不能再靠堆新功能，必须做一次**减法、收口与升维**。

### 支柱一：彻底重构信息架构 ——「双层工作室（Studio + Harness Lab）」
- **默认层（Studio 极简工作台，面向 90% 日常创作与编码）**：
  - 侧栏收敛为极致清爽的 4 个一级入口：**New chat / Chats（工作区会话）**、**Agents（含 Teams 切换或统一为「工作室成员」）**、**Library（交付物与工作区文件）**、**Automations**；底部统一为 **Catalog / 扩展中心** 与 **Settings**。
  - **真正有意义的 `Developer / Harness Lab` 模式（默认关闭，一键开启）**：将 **Evaluations（全部 6 个 Tab + 回复栏 `Save to eval` 图标）**、**Trace**、**Git Worktree**、**OpenTelemetry OTLP**、**Guardrails 数值调参**、**Retries 退避参数**、**Stage Orchestration 细调**、**CodeMode / Decision 辅助模型** 与 **Composer 遥测栏（TTFT/TPS）** 整体收归 Harness Lab；普通模式下界面干净得像 **Linear / Craft / Claude Desktop**。
- **消灭表单怪兽**：
  - 把 **8 标签页 Agent 弹窗** 升级为**全页编辑视图**（顶部核心：身份/指令/模型/常用能力；底部折叠「高级：编排/记忆模式/沙箱覆盖」）。
  - 把 **6 个分散的 `Installed / Discover` 市场** 收敛为统一的 **Discover / Catalog** 资源中心（按类型筛选：Agents / Teams / Skills / MCP / Extensions / Commands），并拆分「官方通用包」与「用户自定义源」，移除官方包中过于私人的垂直研究角色。
  - 重整 Settings 为 5 个高内聚分区（General / Models / Safety & Sandbox / Extensions & Memory / Shortcuts + Lab 专属的 Observability），统一保存交互语义 + Toast 反馈。

### 支柱二：把日常 100 次/天的核心体验做到极致（Linear / Cursor / Claude Desktop 级手感）
- **惊艳的前 60 秒**：无 Provider 时在主画布直接呈现 2 步内联 Onboarding 卡片（选服务商贴 Key → 选默认模型），完成后立即展现 3–4 张可一键点击的 Starter Cards（如「审查当前仓库」「研究并生成报告」「启动多智能体团队」）。
- **无短板的 Composer & 对话流**：
  - 支持 **拖拽文件 + `⌘V` 粘贴图片/截图**，将单文件与总附件配额提升至现代水平（如单图支持自动压缩/多模态直传，上限提升至 10–20 MiB）；
  - 实现 **`@` 上下文提及**（`@file` / `@folder` / `@skill` / `@agent`）；
  - **任意历史轮次**支持 Copy、Fork from here、Edit & Resend、Regenerate；
  - 升级 **`⌘K` 为真正的全局 Command Palette**（搜索会话、切换工作区、快速以某 Agent/Team 开新对话、直达任意设置项、切换主题/语言/Lab 模式）。
- **打造 Omatelier 专属视觉与动效体系**：
  - 推出品牌原生默认主题 **`Omatelier`**（围绕 `#414EE4` 靛蓝 + `#ED5029` 朱红与温润纸面/深石墨阶打造），同时保留清爽替代主题；
  - 统一微动效曲线（弹窗/抽屉/弹层进出场）、全局 Toast 系统、骨架屏、带 CTA 的精致空态与可拖拽调节栏宽。

### 支柱三：安全吸收 Pi Roam 的「可塑魔力」—— 沙箱化交互式 Canvas + 诚实统一扩展层
我们**不应**让 Agent 无沙箱地改写 Host 代码（Pi Roam Alpha 的最大雷区），但我们**必须**打破「AI 只能吐纯文本 Markdown」的局限：
- **阶段 1（立刻止血）**：修复 `pi-extension-bridge.ts` 虚报兼容性（真正派发 `before_agent_start`/`agent_start` 并接通 `registerCommand`，或如实标注 `partial`/`unsupported`）；决定前端 Cordis 去留（要么撤掉 400 行静态 Cordis 改回 50 行简洁 Slot Map，要么规划真动态扩展）；把 `F03` 工具审批与 5 处安全/沙箱漏洞彻底补齐。
- **阶段 2（差异化杀招：Safe Interactive Artifacts / Workspace Mini-Apps）**：
  - 在右侧画布（Artifact / Canvas Panel）提供 **强沙箱化 `iframe`（strict CSP + `sandbox="allow-scripts"` + 受控 `postMessage` 桥）**，允许 Agent 在会话中生成**可交互 HTML/React/SVG/图表/看板/评审面板**（支持实时预览、版本回溯、导出与复用）。
  - 进一步结合仓库里已有的 `@earendil-works/chord` 能力评估：是否用 Chord 的 `Delta` / `Watch` 替代手工全量快照 SSE，以及用标准化 `plugin.json` + 沙箱边界统一管理「无头后端工具 + 沙箱 UI 卡片」，实现**「安全的 Pi Roam 级可塑性」**。

### 支柱四：工程底座现代化 —— 拆单体、加锁、去轮询、立门禁
- **立刻加 `dataDir` 进程锁**（`flock` / `O_EXCL` PID lock），杜绝双 Host 写坏配置与重复跑定时任务。
- **拆分 `preferences.json`**：密钥进独立受保护存储（macOS Keychain 或独立 `0600` `secrets.json`），运行态日志（`automationRuns`、`agentAuditLog`、`governance`）迁移进 SQLite 索引表。
- **消灭 O(N×M) 全表扫描与轮询风暴**：在 SQLite 建立轻量的会话/产物/评测摘要索引投影；用事件推送 + 增量更新替代 `1.2s`/`2.5s`/`5s`/`150ms` 轮询与全量快照重算。
- **拆解上帝文件并共享校验契约**：拆分 `pi-adapter/index.ts`、`protocol/index.ts`（Zod 单源生成 TS 类型与 Fastify 校验）、`resource-registry.ts`、`styles.css`。
- **把 `issue-quality-audit.md` 的 3 条 P0 自动化门禁真正落进 `npm run lint`**，彻底终结 32% 的 UI 返工循环。

---

## 5. 可直接立项的 GitHub Issue 演进路线图（按优先级分波次）

> 每一项均已按「可直接建 Issue」的粒度拆解，标注优先级、类型、核心证据位置与明确验收标准（DoD）。

### Wave 0（P0 · 止血：安全、数据一致性与产品诚实度）

| 建议 Issue 标题 | 类型 | 根因与证据位置 | 验收标准（DoD） |
| --- | --- | --- | --- |
| **W0-1 · `feat(safety)`: 交付 `F03` 副作用工具执行前交互审批闭环** | Feature / Safety | [docs/features.md](../docs/features.md) `F03` 仍为 `pending` | 副作用工具（写工作区外/高危 `bash`/未授权副作用 MCP）触发内联审批卡，展示工作区/动作/参数摘要；支持 Allow Once / Deny / 超时过期；Host 重启后待审态不丢失；通过 `F03` 验收 |
| **W0-2 · `fix(security)`: 堵死 4 处沙箱与供应链逃逸口（`--ignore-scripts` / Eval Grader / Extension Exec / Tauri CSP & Local Token）** | Security | [resource-registry.ts:234](../apps/server/resource-registry.ts#L234), [evals.ts:341](../packages/pi-adapter/evals.ts#L341), [pi-extension-bridge.ts:325](../packages/pi-adapter/pi-extension-bridge.ts#L325), [tauri.conf.json:11](../apps/desktop/src-tauri/tauri.conf.json#L11) | `npm install` 强制 `--ignore-scripts`；Eval command grader 与扩展子进程强制经 `SandboxManager` 执行；启用严格 Tauri CSP；本地 Host 引入启动期随机 Bearer Token 鉴权（桌面壳自动注入） |
| **W0-3 · `fix(host)`: 为 `dataDir` 实现 OS 级独占进程锁，杜绝双 Host 数据损坏与定时任务双发** | Reliability | [apps/server/host.ts](../apps/server/host.ts), [main.rs:241](../apps/desktop/src-tauri/src/main.rs#L241) | `startHost()` 获取独占 lockfile（含 PID 存活探测与陈旧锁回收），双开同 `dataDir` 明确报错/拉起已有实例；补充并发启动回归测试 |
| **W0-4 · `fix(brand)`: 统一产品身份与文案，清除 `Pi` / `profile` 残留与硬编码私人诊断 Prompt** | Product / UX | [en.ts:216,319,363](../apps/web/src/i18n/en.ts#L319), [App.tsx:235](../apps/web/src/App.tsx#L235) | 用户可见文案 0 处 `Message Pi`/`Pi is working`、0 处 `profile` 混用（统一 `Agent`）；`diagnoseSession` 改为可配置的通用模板而非硬编码 `harness analyst` / `A-class/B-class`；同步 `zh-CN` 与 `en` |
| **W0-5 · `fix(extensions)`: 修复 `pi-extension-bridge` 虚报兼容性（死钩子与丢弃的命令注册）** | Bug / Architecture | [pi-extension-bridge.ts:64,509,739](../packages/pi-adapter/pi-extension-bridge.ts#L509) | 真正触发 `before_agent_start` / `agent_start` 并把 `registerCommand` 接入 `manageCommands`（或如实降级兼容性状态并删除死代码 `server.registerCommand`）；补充端到端扩展集成测试 |

---

### Wave 1（P1 · 体验跃迁：打造世界级前 60 秒与日常核心闭环）

| 建议 Issue 标题 | 类型 | 根因与证据位置 | 验收标准（DoD） |
| --- | --- | --- | --- |
| **W1-1 · `feat(onboarding)`: 首次启动 2 步内联引导与 Starter Prompts 画布** | Product / UX | [App.tsx:1011–1032](../apps/web/src/App.tsx#L1011-L1032) | 未配置 Provider 时主画布展示 2 步引导卡（配 Key → 选默认模型，无需跳多层弹窗）；配置后展示 3–4 个可一键启动的场景 Starter 卡与 Agent 发现入口；中英双语 + 390px 验收 |
| **W1-2 · `feat(composer)`: Composer 现代化——拖拽上传、`⌘V` 粘贴截图、提升附件上限与 `@file` 引用** | Product / UX | [App.tsx](../apps/web/src/App.tsx), [protocol/index.ts:1088](../packages/protocol/index.ts#L1088) | 支持拖入文件与 `⌘V` 粘贴剪贴板图片（含桌面 WKWebView）；合理提升图片/文件附件限额与预览体验；输入 `@` 呼出工作区文件/技能联想弹层；补充 Chrome + 桌面回归测试 |
| **W1-3 · `feat(chat)`: 全轮次消息操作（任意历史回复 Copy/Fork + 编辑重发 + 重新生成 + 停止提示）** | Product / UX | [App.tsx:997–998](../apps/web/src/App.tsx#L997-L998), [ReplyActions.tsx](../apps/web/src/ReplyActions.tsx) | 每条历史助手消息均支持 hover/focus 显现 Copy 与 Fork；用户消息支持编辑重发（走 Durable Fork/Branch 语义）；支持重新生成；单按 `Esc` 显示轻量「再按一次 Esc 停止」提示 |
| **W1-4 · `feat(nav)`: 升级 `⌘K` 为全局 Command Palette** | Product / UX | [SidebarPanels.tsx:86](../apps/web/src/SidebarPanels.tsx#L86), [shortcuts.ts](../apps/web/src/shortcuts.ts) | 任意页面按 `⌘K` 打开居中命令面板，支持模糊搜索并直达：会话、工作区、新建指定 Agent/Team 对话、导航页、Settings 分区、切换主题/语言/Harness Lab 模式；全键盘操作无障碍 |
| **W1-5 · `feat(ia)`: 重构「Studio vs. Harness Lab」双层渐进披露架构** | Product / IA | [SidebarPanels.tsx](../apps/web/src/SidebarPanels.tsx), [ControlPage.tsx:203](../apps/web/src/ControlPage.tsx#L203) | 默认关闭 Harness Lab（极简模式）：隐藏 Evaluations 导航与回复栏 `Save to eval` 图标、OTLP、Trace、Worktree、数值型 Guardrails/Retries 调参、Orchestration 高级页与 Composer 遥测指标；一键开启 Harness Lab 后完整呈现；重构 Settings 5 分区并统一保存语义 |
| **W1-6 · `refactor(agents)`: 消灭 8 标签页 Agent 弹窗，升级为全页编辑器 + 统一 Discover 资源中心** | Product / IA | [ProfilesPage.tsx:154](../apps/web/src/ProfilesPage.tsx#L154), [ControlPage.tsx:76](../apps/web/src/ControlPage.tsx#L76) | Agent 编辑升级为清晰全页布局（基础/指令/核心能力显性，高级项折叠）；收敛 6 处分散 Discover 入口为统一 Catalog（支持按类型筛选）；从官方默认包剥离过于私人的垂直研究角色 |

---

### Wave 2（P1/P2 · 视觉工艺、设计系统自动化门禁与架构减重）

| 建议 Issue 标题 | 类型 | 根因与证据位置 | 验收标准（DoD） |
| --- | --- | --- | --- |
| **W2-1 · `feat(design)`: 打造 `Omatelier` 原生品牌主题 + 全局 Toast / 骨架屏 / 动效编排 / 空态升级** | Design / Craft | [themes.ts](../apps/web/src/themes.ts), [docs/brand.md](../docs/brand.md), [styles.css](../apps/web/src/styles.css) | 新增并默认启用基于 `#414EE4` + `#ED5029` 的 `Omatelier` 明暗双主题；上线统一 Toast 提示系统、骨架屏、弹窗/抽屉过渡动效、全站带 CTA 空态及可拖拽侧栏/抽屉宽 |
| **W2-2 · `chore(quality)`: 落地 `issue-quality-audit` 3 项 P0 自动化门禁并拆分 `styles.css`** | Engineering / Quality | [docs/issue-quality-audit.md](../docs/issue-quality-audit.md), [styles.css](../apps/web/src/styles.css) | 清理 44 处裸 hex、315 处硬编码字号并收敛为 3 套标准断点；在 `npm run lint` 接入 CSS 令牌检查、禁用裸 `<select>`/`<dialog>` 规则与 JSX/aria 硬编码文案扫描；按域拆分 `styles.css` |
| **W2-3 · `refactor(persistence)`: 拆分 `preferences.json`（密钥独立存储 + 运行日志入库）并建 SQLite 摘要索引** | Architecture / Perf | [preferences.ts](../apps/server/preferences.ts), [pi-adapter/index.ts:1540](../packages/pi-adapter/index.ts#L1540), [governance-log.ts:138](../packages/pi-adapter/governance-log.ts#L138) | 密钥与高变更配置分离（支持 `schemaVersion` 迁移）；`automationRuns` / `agentAuditLog` / `governance` 迁入 SQLite；为会话/产物/反馈/评测列表建索引表，1,000 会话下 `GET /api/sessions` 与 `GET /api/artifacts` 耗时 < 50ms |
| **W2-4 · `perf(realtime)`: 消除全量快照 SSE 与 5 处高频轮询（评估复用 `@earendil-works/chord/delta`）** | Architecture / Perf | [pi-adapter/index.ts:2597–2668](../packages/pi-adapter/index.ts#L2597-L2668), [TracePanel.tsx:108](../apps/web/src/TracePanel.tsx#L108), [evals.ts:1054](../packages/pi-adapter/evals.ts#L1054) | 历史已完成 Trace 停止轮询；Eval 用事件监听替代 150ms 忙等；Team 遥测与聊天 SSE 升级为事件驱动增量推送（或基于 `@earendil-works/chord/delta`）；Skill 扫描接入文件监听缓存 |
| **W2-5 · `refactor(core)`: 拆解 `pi-adapter/index.ts`、`protocol/index.ts` 与 `resource-registry.ts` 上帝文件** | Architecture | 3 个文件合计 7,103 LOC | `protocol` 按域拆分并改为 Zod 单源推导 TS 类型（消灭与 server 路由校验漂移）；`pi-adapter` 拆分为可独立单测的模块；`resource-registry` 抽象统一 `ResourceHandler` 接口；同时归档瘦身 371KB 的 `docs/PROGRESS.md` |

---

### Wave 3（P2 · 战略升维：安全可塑工作台与下一代扩展范式）

| 建议 Issue 标题 | 类型 | 战略价值 | 验收标准（DoD） |
| --- | --- | --- | --- |
| **W3-1 · `feat(canvas)`: 沙箱化交互式 Workspace Canvas / Interactive Artifacts（安全吸收 Pi Roam 魔力）** | Strategic / Product | 打破「只能输出静态 Markdown」天花板，让 Agent 可现场生成交互式仪表盘、表单、原型、评审看板与可视化，同时保持强安全隔离 | 右侧 Canvas 面板以严格 `iframe sandbox="allow-scripts"` + 零外链 CSP + 受控 `postMessage` 桥渲染 Agent 产出的 HTML/React/SVG 交互微应用；支持多版本切换、全屏、导出及与 Library 联动 |
| **W3-2 · `rfc(plugins)`: 统一插件契约 RFC —— 清理静态 Cordis 伪插件层，评估基于 `Chord` 的全栈沙箱插件体系** | Architecture / RFC | 结束「前端静态 Cordis + 后端无头桥 + 4 套孤立扩展」的割裂局面 | 输出正式架构 RFC：明确统一 `plugin.json` 清单规范、前后端能力声明、沙箱隔离边界、热重载策略（对比「精简原生 Slot Map + Canvas 微应用」与「采纳 `@earendil-works/chord` Facets」两条路径的成本与安全权衡） |
| **W3-3 · `feat(workspace)`: 内置轻量工作区文件浏览器与代码 Diff 审查抽屉** | Product / UX | 补齐本地编码与研究工作台最后一公里，减少频繁切出 IDE/Finder | 右侧抽屉新增 Workspace 文件树（只读预览、快速插入 `@file`、直接 Reveal in Finder）与 Git 改动 Diff 审查视图，配合 `F03` 审批形成完整本地交付闭环 |
| **W3-4 · `feat(security)`: 跨平台 OS 沙箱后端（Linux `bwrap`/Landlock）与 Apple Developer ID 签名公证** | Platform / Trust | 消除 macOS 专属 `sandbox-exec` 废弃风险与 Gatekeeper 首次启动劝退体验 | 抽象多平台沙箱后端并接入 Linux 实现；规划 Developer ID 签名与公证通道，消灭用户首次双击被系统拦截的「半成品感」 |

---

## 6. 建议的执行节奏

如果目标是**最快让 Omatelier 在真实体验上脱胎换骨**，建议严格按以下 4 步推进，**禁止在完成 Wave 0 + Wave 1 前再往 Evaluations / Governance 等控制面功能堆代码**：

1. **第 1 周（Wave 0 止血）**：优先关闭 `W0-2`（安全逃逸）、`W0-3`（`dataDir` 锁）、`W0-4`（品牌与身份去噪）、`W0-5`（扩展桥接诚实修复），同步启动 `W0-1`（`F03` 工具审批）。
2. **第 2–3 周（Wave 1 体验脱胎换骨）**：集中交付 `W1-1`（前 60 秒引导）、`W1-2`（拖拽/`⌘V` 贴图/`@file`）、`W1-3`（全轮次操作）、`W1-4`（全局 `⌘K`）与 `W1-5`（Studio vs. Harness Lab 渐进披露）——做完这一波，产品体感会立刻从「工程后台」跃升为「顶级工作台」。
3. **第 4 周（Wave 2 工艺与底座）**：上线 `W2-1`（Omatelier 原生美学主题 + Toast/动效/空态）与 `W2-2`（P0 自动化视觉/文案门禁），同时滚动推进 `W2-3` / `W2-4` / `W2-5` 拆单体与去轮询。
4. **第 5 周+（Wave 3 降维升维）**：发布 `W3-1`（沙箱化交互式 Canvas 微应用）与 `W3-2`（统一插件架构 RFC），在**不牺牲本地安全与多智能体护城河**的前提下，正式跨入「可塑智能体工坊」时代。
