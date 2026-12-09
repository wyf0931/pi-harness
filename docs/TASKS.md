# 任务与验收顺序

当前优先项为 **F03 工具审批**，状态为 `pending`。接手时以 [PROGRESS.md](PROGRESS.md) 确认工作树，以 [功能清单](features.md) 确认状态与验收命令。以下顺序用于选择下一项，独立任务可按 [并行开发与发布](git-workflow.md) 并行开发，验收记录逐项更新。

优先级口径（与 GitHub label 一致）：p0 = 可立即处理、可能阻碍核心流程（chat / skill / profile）；p1 = 重要但不阻塞核心流程；p2 = 普通任务。

## 1. 工具审批（F03）

交付一个 Web 用户闭环。需要确认的工具调用在产生副作用前等待决定，界面显示 Workspace、调用动作、目标和安全参数摘要。决定附着于同一调用及其最终参数。

验收覆盖：

- 同意后执行，拒绝或超时后退出等待。用受控工作区中的可检查副作用验证执行次数。
- 重启 Host 后可继续处理同一待审批请求。重复或并发提交决定只生效一次。
- 中断发生在工具副作用边界时，如缺少可靠结果则显示“结果未知”。恢复流程保留该状态。
- 补齐 `npm run test:approval` 并注册 F03，再用 `npm run verify:feature -- F03` 记录证据。

[Issue #4](https://github.com/wyf0931/pi-harness/issues/4) 已收缩为纯审批闭环（允许/拒绝/24h 过期，至多一次执行）。MCP 工作区隔离、工具白名单、运行预算分别独立立项为 [#7](https://github.com/wyf0931/pi-harness/issues/7)、[#8](https://github.com/wyf0931/pi-harness/issues/8)、[#9](https://github.com/wyf0931/pi-harness/issues/9)（F12–F14）。实现依据见 [Issue 审查](issue-review.md)。

## 2. 观察与会话操作

按 [Issue 审查](issue-review.md) 选取独立交付项，入场时登记功能 ID 和验收命令。

| 顺序 | 交付项 | 可验证结果 |
| --- | --- | --- |
| 2a | 运行时间线与只读回放（F11，p0） | 从稳定 Run ID 查证尝试、耗时、token 与费用；重启后历史可打开；回放零调用；固定脱敏规则。复用 F10 Trace 数据通路。 [Issue #3](https://github.com/wyf0931/pi-harness/issues/3) |
| 2b | MCP 工作区隔离（F12，p1） | A 工作区授权的 MCP 工具在 B 工作区不可发现/执行，覆盖 direct/nested。 [Issue #7](https://github.com/wyf0931/pi-harness/issues/7) |
| 2c | 工作区工具白名单（F13，p1） | 清单外工具不暴露给模型；清单内副作用工具仍走 F03 审批。 [Issue #8](https://github.com/wyf0931/pi-harness/issues/8) |
| 2d | 运行预算（F14，p1） | token/工具次数双阈值，超限在调用边界停机并展示理由。 [Issue #9](https://github.com/wyf0931/pi-harness/issues/9) |
| 2e | 命名检查点和会话分支（F15，p1） | 从指定消息锚点派生独立会话，可核对来源、继承的上下文及配置。 [Issue #5](https://github.com/wyf0931/pi-harness/issues/5) |
| 2f | 验证证据，再做回归基线（F16，p2） | 通过已登记验证命令写持久证据。基线和对比建立在可比的验证结果上。 [Issue #6](https://github.com/wyf0931/pi-harness/issues/6) |

## 3. UI/UX 打磨 · 第一批（p0，F02/F04 体验修正）

里程碑「UI/UX 打磨 · 第一批」：[#10](https://github.com/wyf0931/pi-harness/issues/10) 插件分组 + trash icon、[#11](https://github.com/wyf0931/pi-harness/issues/11) 操作行统一、[#12](https://github.com/wyf0931/pi-harness/issues/12) MCP 状态圆点 + Disconnect 图标、[#13](https://github.com/wyf0931/pi-harness/issues/13) 确认文案动词化、[#14](https://github.com/wyf0931/pi-harness/issues/14) 会话顶栏工作区只读。不新增功能 ID，完成后重跑 F02/F04 验证器。已全部 UAT 关闭。

## 4. UI/UX 打磨 · 第二批（F02/F04 体验修正）

里程碑「UI/UX 打磨 · 第二批」：[#22](https://github.com/wyf0931/pi-harness/issues/22) Sidebar 整合 Plugins 多 tab（p1）、[#23](https://github.com/wyf0931/pi-harness/issues/23) Automations 表格化（p2，协调 #17）、[#24](https://github.com/wyf0931/pi-harness/issues/24) delete icon 交互统一（p2）、[#25](https://github.com/wyf0931/pi-harness/issues/25) 统一内容宽度（p2，以 Scheduled tasks 为标准，含 chat detail）、[#30](https://github.com/wyf0931/pi-harness/issues/30) Scheduled tasks Actions 列 icon 化（p2）、[#31](https://github.com/wyf0931/pi-harness/issues/31) 移除 sidebar 会话标题前置装饰 icon（p2）。不新增功能 ID，完成后重跑 F02/F04 验证器。状态：#22–#25、#30、#31 已 UAT 关闭。

Settings 优化：[#26](https://github.com/wyf0931/pi-harness/issues/26) Skill discovery 默认目录开关化（Pi/Agents/Workspace switch）+ VI 优化（p2），保持 F08 行为与协议兼容；[#27](https://github.com/wyf0931/pi-harness/issues/27) Appearance 颜色模式三卡片带 icon（p2，参考 DeepSeek AppearanceRow）。均已 UAT 关闭。

Chat 增强：[#28](https://github.com/wyf0931/pi-harness/issues/28) AI 回复 action 行（复制/赞/踩/用量明细卡/时间戳）+ 反馈记录（p1，复用 F10 usage 通路，反馈供未来 #6 评估）；[#29](https://github.com/wyf0931/pi-harness/issues/29) sidebar session 置顶 pin（p2，workspace 内按 pinnedAt 倒序）。两者均需扩展共享协议。#29、#28 已 UAT 关闭。

架构隔离：[#32](https://github.com/wyf0931/pi-harness/issues/32) ReplyActions 插件化（新增 transcript.reply-actions 插槽，p2），反馈数据留 Host；原则见 [DESIGN 扩展入口](DESIGN.md#扩展入口) 与 DECISIONS。已 UAT 关闭。

Trace 呈现：[#33](https://github.com/wyf0931/pi-harness/issues/33) timeline 表格化 + turn 分组（p1，自主优化设计）；[#34](https://github.com/wyf0931/pi-harness/issues/34) 顶部三行时长概览（p2，可行性已判定：model/tool 有 durationMs、input 为点，缺时长降级；依赖 #33）。

Slash 命令：[#35](https://github.com/wyf0931/pi-harness/issues/35) 核心（composer / 触发 + autocomplete + 执行 + 注册表，p1）；[#36](https://github.com/wyf0931/pi-harness/issues/36) 管理（Plugins Commands tab，p2，依赖 #35）。来源分类 built-in/prompt/skill/plugin，参考 Pi CLI slash-commands 与 DeepSeek registerCommands。均已 UAT 关闭。

导航 URL：[#37](https://github.com/wyf0931/pi-harness/issues/37) 导航状态进 URL（query 方案，p1）：page/tab/session/trace 可深链、刷新保留、前进/后退可用。已 UAT 关闭。

Steer/FollowUp：[#38](https://github.com/wyf0931/pi-harness/issues/38) 投递核心 + composer 运行中发送（whenBusy + Enter 行为设置，p1）；[#39](https://github.com/wyf0931/pi-harness/issues/39) 队列管理 UI（QueueDock 等价，p2，依赖 #38）。复用 durable inbox/whenBusy。#38/#39 已 UAT 关闭。

Trace 增强：[#40](https://github.com/wyf0931/pi-harness/issues/40) 详情卡补 model/tools params/output（p1，折叠/换行/脱敏）；[#41](https://github.com/wyf0931/pi-harness/issues/41) Trace 单独加宽 1080（p2，共享 960 的显式例外）。注：#33/34/40/41 已 UAT 关闭。

Library：[#42](https://github.com/wyf0931/pi-harness/issues/42) 表格化（名称/workspace/日期/size/actions，p2）；[#43](https://github.com/wyf0931/pi-harness/issues/43) 预览类型白名单+针对性渲染（code 高亮/MD/CSV，拒二进制，p1）；[#44](https://github.com/wyf0931/pi-harness/issues/44) Download 本地另存为（p2）。三者共享协议扩展（workspace/createdAt/size/kind/mime）。均已 UAT 关闭。

Workspace/Teams：[#45](https://github.com/wyf0931/pi-harness/issues/45) 默认 workspace 专用目录 + Settings 配置（p1，生成文件不混入项目）；[#46](https://github.com/wyf0931/pi-harness/issues/46) Teams dialog 组织形态可视化（串行管线/并行树，p2）。#45/#46 已 UAT 关闭。

Artifact 去重：[#47](https://github.com/wyf0931/pi-harness/issues/47) 按 realpath 归一绝对 path 同文件不重复进 Library（keep-latest，p1）；text 按 title upsert；参考 DeepSeek path 引用 + byPath keep-latest。

细节 UI/Workspace：[#49](https://github.com/wyf0931/pi-harness/issues/49) 顶栏 meta 一致性（p2）；[#50](https://github.com/wyf0931/pi-harness/issues/50) Plugins 卸载 trash hover 化（p2）；[#51](https://github.com/wyf0931/pi-harness/issues/51) Workspace hover …/＋（p1，需后端补 rename/remove）。#49、#50 已 UAT 关闭。

模型/Provider：[#52](https://github.com/wyf0931/pi-harness/issues/52) 选择器联动 Settings（只列显式配置，修 OpenRouter 环境变量泄漏，p1）；[#53](https://github.com/wyf0931/pi-harness/issues/53) 自定义 Provider（OpenAI 兼容/Anthropic，复用 createProvider，p1）。

聊天图表：[#56](https://github.com/wyf0931/pi-harness/issues/56)（F30）。在 AI 回复中预览 Mermaid 流程图、时序图和思维导图，支持缩放、源码切换、复制以及中断恢复。

CodeMode 辅助模型：[#59](https://github.com/wyf0931/pi-harness/issues/59)（F33）文本生图和 [#60](https://github.com/wyf0931/pi-harness/issues/60)（F34）文本分类。共用 Pi 模型目录、凭据与 Durable 嵌套调用，分别配置、授权和验收。

聊天文件：[#55](https://github.com/wyf0931/pi-harness/issues/55)（F32）。在聊天详情查看上传文件和已有交付记录。 [交互调研](session-files-research.md)

字体体系：[#48](https://github.com/wyf0931/pi-harness/issues/48) 对齐 DeepSeek font style（markdown 标题 21/19/18 + role 可配置字号，p2）。纠正：DeepSeek content 默认 14 非 16。已 UAT 关闭。

主题配色：[#74](https://github.com/wyf0931/pi-harness/issues/74)（F39，p2）抽离 `apps/web/src/themes.ts` 可插拔配色注册表，新增 `Meta`、`Pinterest` 并移除 `Warm canvas`，排版与尺寸统一沿用 DeepSeek Harness 基准。`npm run verify:feature -- F39` 通过，已 UAT 关闭。

`Continue`、忙时输入、上下文压缩、`Rerun`、只读回放与运行预算在 Issue 审查中分别定义。主题令牌和独立视觉见 [Issue #1](https://github.com/wyf0931/pi-harness/issues/1)，品牌资产见 [Issue #2](https://github.com/wyf0931/pi-harness/issues/2)。 [能力术语表](capability-terminology.md)


## 5. 独立安装与更新（F29）

[Issue #54](https://github.com/wyf0931/pi-harness/issues/54) 的首版使用 macOS arm64 安装包。Host 和 Node.js 随包提供，用户数据在首次启动时创建，安装包通过 GitHub Releases 分发。

`npm run verify:feature -- F29` 检查安装包内容、浏览器启动、工作区和模型交互、重启、更新以及卸载保留数据。发布由 `main` 的 GitHub Actions 构建。版本的主、次版本号取自 `package.json`，补丁号使用 workflow 运行编号。更新命令读取最新 Release 并校验 GitHub 提供的资产摘要。

聊天过程：[#57](https://github.com/wyf0931/pi-harness/issues/57)（F31）按轮折叠思考和工具活动，保留正文和失败状态，待人工 UAT。
