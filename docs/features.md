# 功能清单（用户故事视角）

本清单以用户故事沉淀功能的完整生命周期：**已交付**、**计划中**、**暂停**。每个条目对应一个可观察行为与一条验收命令；`state` 与 `evidence` 只能由验证器写入（`npm run verify:feature -- <ID>`），禁止手工修改。`stage` 记录生命周期，由项目管理维护：

- `delivered`：已交付并通过验收（state 为 passing）。
- `active`：当前正在实现的功能项，同一时间至多一个。
- `planned`：已登记行为与验收命令，等待激活；命令须先在 `scripts/verify-feature.mjs` 显式登记方可执行验收。
- `paused`：暂停推进，保留已有 state/evidence，恢复时改回 planned 或 active。

优先级口径（与 GitHub label 一致）：p0 = 可立即处理、可能阻碍核心流程（chat / skill / profile 等 agent 运行链路）；p1 = 重要但不阻塞核心流程；p2 = 普通任务。

> 基线说明：F01–F10 的 state/evidence 同步自 develop 分支（`33a53c6`）验证器记录；本 worktree 落后于 develop 时以 develop 为准。F05–F10 编号已被已交付功能占用，计划中功能从 F11 起编号。

## 已交付

- **F01 · 在授权工作区开始编程**：作为开发者，我选择工作区提交问题，看到流式回答与工具结果；可停止、去重，Host 异常重启后恢复。
- **F02 · 浏览器工作台**：作为开发者，我在 Chrome 中发消息、展开工具结果、刷新恢复会话，窄屏下切换会话与工作区；Plugins/Skills 卡片网格，控制面按钮与弹窗一致。
- **F04 · 配置模型与工作台**：作为本地开发者，我配置内置或自定义 Provider 与默认模型，在聊天中选择已启用且可用的模型，切换主题、搜索和创建工作区、查看插件与技能、配置 MCP、创建自动化。
- **F05 · Agent Profile**：作为开发者，我创建 Profile 并在新聊天中选择它，指令、Skills、MCP 范围与工具组合由会话持久保存。
- **F06 · Team 协作**：作为开发者，我创建 Team，按顺序或并行运行成员，以具名产物交接并由 leader 汇总。新建弹窗以串行管线或并行树显示成员，可插入、编辑和移除节点，切换形态保留成员与顺序。
- **F07 · Library 交付物**：作为开发者，我在 Library 表格中搜索聊天交付、团队交接与文件快照，查看工作区、生成日期和大小，预览文本、下载文件并跳回来源会话；macOS 桌面 App 中工作区文件改为 Open Folder 在 Finder 中显示。同一文件及同一会话的同名文本只显示最新记录。
- **F08 · Skill 扫描目录**：作为开发者，我设置技能扫描目录，保存后同步到浏览、Profile 选择与 Pi Durable 加载。
- **F09 · 自动化运行记录**：作为开发者，我查看定时任务的触发来源、时间、状态与来源聊天，记录在重启或计划删除后保留。
- **F10 · 聊天 Trace**：作为开发者，我启用 Developer tools 后查看可选择的执行与安全证据，定时任务可定位对应运行。
- **F17 · CodeMode 工具编排**（[#19](https://github.com/wyf0931/pi-harness/issues/19)）：作为开发者，我显式启用 CodeMode 后模型可组合调用会话工具，Host 重启后恢复脚本且已完成嵌套调用不再执行。
- **F18 · 基础文件工具**（[#20](https://github.com/wyf0931/pi-harness/issues/20)）：作为开发者，我在授权工作区搜索文本、查找文件、列目录（grep/find/ls），越界路径被拒绝。
- **F19 · MCP 延迟发现**（[#21](https://github.com/wyf0931/pi-harness/issues/21)）：作为开发者，我选择延迟发现后模型可按需搜索加载 Profile 范围内的 MCP 工具。

- **F21 · Slash 命令**（[#35](https://github.com/wyf0931/pi-harness/issues/35)）：在 Composer 搜索、选择与执行命令，查看参数提示和会话执行记录。

- **F22 · 命令管理**（[#36](https://github.com/wyf0931/pi-harness/issues/36)）：在 Plugins 中管理提示模板和技能命令，保存后同步到聊天菜单，重启后可继续使用。

- **F39 · 可插拔 Theme 配色框架**（[#74](https://github.com/wyf0931/pi-harness/issues/74)）：作为开发者，我在 Settings → General → Appearance 切换 `DeepSeek Harness`、`Meta`、`Pinterest` 主题，刷新后保留；三套主题共享同一套 DeepSeek Harness 字体、字号、圆角与间距基准，仅在 Light / Dark 下切换语义配色令牌。

## 计划中

- **F03 · 审批副作用操作**（[#4](https://github.com/wyf0931/pi-harness/issues/4)，p0，下一激活候选）：作为开发者，我在副作用工具执行前看清工作区、操作、目标与参数摘要，允许后至多执行一次；拒绝或 24 小时未处理过期均不执行并持久记录；Host 重启后待审项仍可处理。
- **F11 · 查看运行时间线与只读回放**（[#3](https://github.com/wyf0931/pi-harness/issues/3)，p0）：作为开发者，我用运行 ID 打开时间线，查看模型尝试、工具与子调用的状态、耗时、token 与费用；历史运行重启后仍可打开；回放零模型/工具调用；敏感字段按固定规则脱敏为 `***`。与已交付 F10（Trace）的区别：F11 面向全部用户、含持久回放与脱敏投影，不依赖 Developer tools 开关；实现时须复用 F10 的 Trace 数据通路，避免平行造轮子。
- **F12 · MCP 按工作区隔离**（[#7](https://github.com/wyf0931/pi-harness/issues/7)，p1）：作为开发者，我在工作区 A 授权的 MCP 工具不会出现在工作区 B 的会话中，direct 与 nested 调用均被隔离。
- **F13 · 工作区工具白名单**（[#8](https://github.com/wyf0931/pi-harness/issues/8)，p1）：作为开发者，我为每个工作区维护工具允许清单，清单外工具不暴露给模型；清单内的副作用工具仍走 F03 审批。
- **F14 · 运行预算**（[#9](https://github.com/wyf0931/pi-harness/issues/9)，p1）：作为开发者，我为单次运行设置 token 与工具调用次数上限（默认 200,000 / 50），超限在调用边界停机并看到理由。
- **F15 · 会话分支与检查点**（[#5](https://github.com/wyf0931/pi-harness/issues/5)，p1）：作为开发者，我在稳定锚点创建检查点并 fork 会话，原会话保留，分支继承上下文；不自动重跑结果不确定的工具。
- **F16 · 验证证据与基线对比**（[#6](https://github.com/wyf0931/pi-harness/issues/6)，p2）：作为开发者，我运行可信本地验证并留下持久证据，保存基线并比较两次运行的确定性结果；查看证据不触发模型或命令。

- **F17 · CodeMode**（[#19](https://github.com/wyf0931/pi-harness/issues/19)）组合会话工具，重启后恢复脚本。
- **F18 · 文件导航工具**（[#20](https://github.com/wyf0931/pi-harness/issues/20)）在授权工作区搜索内容、查找文件和列目录。
- **F19 · MCP 工具搜索**（[#21](https://github.com/wyf0931/pi-harness/issues/21)）在 Profile 范围内按需发现和加载 MCP 工具。

- **F20 · 回复操作与反馈**（[#28](https://github.com/wyf0931/pi-harness/issues/28)）：复制最新 AI 回复，查看时间，切换或取消可跨 Host 重启保留的反馈；底部统计栏展示会话累计 Token 用量与缓存命中率，弹层展示未缓存输入、缓存读取、缓存写入、输出及服务商与模型。回复时间在本地日历日当天仅显示 24 小时制 `HH:mm`，其他日期显示本地化日期 + `HH:mm`（#129）。验收命令为 `npm run test:reply-actions`。

- **F31 · 聊天运行过程**（[#57](https://github.com/wyf0931/pi-harness/issues/57)）：聊天按轮展示过程，成功答复后默认折叠，保留助手正文、异常状态、手动展开和 Trace。验收命令为 `npm run test:turn-process`。

- **F35 · 工具轮次上限**（[#61](https://github.com/wyf0931/pi-harness/issues/61)）：Settings 可分别设置聊天和 Team 的工具轮次上限，两项默认不限。验收命令为 `npm run test:turn-limits`。

## 暂停

- **F29 · 独立 CLI 分发归档**（[#54](https://github.com/wyf0931/pi-harness/issues/54)，[#144](https://github.com/wyf0931/pi-harness/issues/144)）：产品全面转向 macOS Desktop App（F54 / F58），独立 CLI 安装/更新/卸载与 `.tar.gz` 分发通道已在 #144 移除；Bun 单文件构建仅保留给桌面 sidecar（F43）。仅在重新决定恢复独立 CLI 通道时恢复。

## 体验修正（不新增功能 ID）

UI/UX 打磨第一批（[#10](https://github.com/wyf0931/pi-harness/issues/10)–[#14](https://github.com/wyf0931/pi-harness/issues/14)，p0）是对已交付 F02/F04 的交互与布局修正，完成后重跑对应验证器验收；不改主题令牌（主题抽离见 [#1](https://github.com/wyf0931/pi-harness/issues/1)）。

## 工作区操作

- **F27 · 工作区操作**（[#51](https://github.com/wyf0931/pi-harness/issues/51)）：从侧栏为指定工作区打开聊天草稿、修改名称或确认移除工作区。移除保留文件夹和聊天记录，旧聊天显示在默认工作区，默认工作区受保护。
- **F28 · 选择本地工作区文件夹**：在 Add workspace 和 Settings → Workspaces 中选择现有目录或新建目录。Add workspace 带出可编辑的名称，默认将空白换成下划线。Settings 在保存后应用默认目录。
- **F30 · 聊天 Mermaid 图表**：AI 回复中的 Mermaid 代码块支持预览缩放与源码复制。流式生成期间提供源码，预览失败时保留源码。
- **F33 · 生图模型**：为授权的 CodeMode Profile 配置文本生图，图片进入聊天、Chat files 和 Library。
- **F34 · 决策模型**：为授权的 CodeMode Profile 配置按需文本分类，返回 choice、score 或 bool 结果。
- **F32 · 聊天文件**：在聊天右侧通过 Input 和 Output 标签查看当前聊天的文件，预览、下载并定位来源；macOS 桌面 App 中工作区文件改为 Open Folder 在 Finder 中显示。
- **F55 · 开发运维脚本**（[#134](https://github.com/wyf0931/pi-harness/issues/134)）：`./ops.sh build` 默认先 clean 再从当前分支构建桌面应用，`./ops.sh clean` 清理本地构建产物、缓存与已注册 git worktree 的历史构建副本并反注册 LaunchServices 记录，`./ops.sh install` 一键替换安装到 `/Applications/Omatelier.app`；构建输出写入 `.metadata_never_index`，只保留已安装应用可被 Launchpad / Spotlight 索引（#132）。验收命令为 `npm run test:ops`。
- **F56 · 上下文用量**（[#127](https://github.com/wyf0931/pi-harness/issues/127)）：Composer 下方底部统计栏显示当前会话上下文占用百分比，弹层展示已用 / 上下文窗口、进度条与系统提示词 / 工具定义 / 对话消息估算分解。验收命令为 `npm run test:context-usage`。
- **F57 · 会话统计**（[#126](https://github.com/wyf0931/pi-harness/issues/126)）：Composer 下方底部统计栏显示当前会话累计轮次/步数与输出速度入口，弹层展示模型用时、工具调用用时、首 token 平均（TTFT）与输出速度（TPS）；无真实数据时显示 N/A，空会话隐藏。验收命令为 `npm run test:session-stats`。
- **F58 · Homebrew App cask**（[#120](https://github.com/wyf0931/pi-harness/issues/120)）：Homebrew tap `wyf0931/homebrew-omatelier` 只发布 App cask，不提供 CLI formula；`Casks/omatelier.rb` 引用同一 Tag Release 的 `ohmyagent-<version>-darwin-arm64.dmg` 与 `.dmg.sha256`，由 tap workflow 从最新稳定版自动更新，预发布不更新；cask caveats 说明未公证、Gatekeeper 处理与 `--no-quarantine` 风险；`brew uninstall --cask` 保留 `~/Library/Application Support/ohmyagent`，`--zap` 才清理。验收命令为 `npm run test:homebrew`。
- **F59 · 阶段模型编排**（[#115](https://github.com/wyf0931/pi-harness/issues/115)）：Settings → Models → Orchestration 只配置全局默认的规划 / 执行 / 可选验证模型与思考深度、最大重规划次数（无全局开关/继承）；Agents → Model 标签页按智能体设置默认 Provider + Model 与编排 on/off 开关（新建/编辑默认关闭，开启时配置该智能体的规划 / 执行 / 可选验证模型并覆盖全局默认）。Chat 模型弹层与 Provider 列表共用滚动区并显示 Orchestration 分组与角色摘要，新建对话默认采用智能体开关，选择任一普通模型只覆盖该对话并退出编排；已有会话可按对话开关。规划阶段只读摸底并提交含步骤与验收标准的计划，执行阶段使用完整工具实现，验证阶段按验收标准复核并在失败时回退执行；阶段切换通过结构化 handoff 传递原请求、计划、验收标准与失败证据，内部 handoff 不污染聊天气泡。禁用或配置不完整时回退单一/智能体默认模型与零额外调用；Trace 标注阶段/动作并按时段聚合 Token 用量，聊天显示阶段卡片，设置、智能体与会话配置跨重启保留。验收命令为 `npm run test:stage-routing`。
- **F60 · 定时任务编辑与 Agent**（[#136](https://github.com/wyf0931/pi-harness/issues/136)）：Scheduled tasks 支持编辑已创建任务（名称、Workspace、重复间隔、Prompt 与 Agent Profile），预填当前值并在保存后即时更新且跨重启持久化；保留任务 ID、启用状态与运行记录，启用任务修改间隔时按当前时间重算 `nextAt`，未修改间隔及暂停任务保留原 `nextAt`；进行中的 Run 使用派发时配置快照，编辑不创建会话；Host 按任务指定 Profile 创建自动化会话，缺失 Profile 返回可读错误并记录失败，旧任务缺少 `profileId` 时迁移为 Default；新建/编辑弹窗使用共享 `SelectMenu` 选择 Agent，列表展示 Agent 列，Profile 加载失败时显示错误并禁用提交。验收命令为 `npm run test:automation-edit`。
- **F61 · 卡片 Surface over Border 统一**（[#139](https://github.com/wyf0931/pi-harness/issues/139)）：Agents Installed / Discover、Extensions Installed、Teams 与 Registry Discover 五类资源卡片统一采用无边框 `--surface` 底块，hover（仅 `hover: hover` 设备）切换 `--surface-hover`，圆角沿用 `--radius-box`；Skills / MCP servers / Commands 列表卡片共享同一 `.surface-card` 语义类，弹窗、表单字段集、tooltip、team-artifact 与评测容器继续使用有边界的 `.control-card`。Light / Dark、Meta / Pinterest / Apple 三套 palette 与 390px 窄屏保持对比度与布局，Agents 编辑/删除/记忆/展开详情及 Discover 安装/升级/卸载/来源管理不回归。验收命令为 `npm run test:surface-cards`。
- **F62 · MCP Installed 两列网格**（[#141](https://github.com/wyf0931/pi-harness/issues/141)）：Plugins → MCP servers 的 Installed 列表使用与 Skills / Extensions / Commands 一致的 `.control-grid`，容器宽度 ≥620px 时 1 行 2 列、窄屏回落 1 列，gap 10px；长名称、长工具名与展开的工具列表在 2 列与 390px 下不溢出卡片或页面，编辑/删除操作保持可见可用，顶部 hint / 错误 / 空态位于网格外。验收命令为 `npm run test:plugins-layout`。
- **F63 · Extensions 详情与统计同行**（[#142](https://github.com/wyf0931/pi-harness/issues/142)）：Plugins → Extensions 卡片将可折叠 Details 入口移动到 tools / hooks / commands 统计同一行右侧，统计在左、Details + chevron 在右并两端对齐，卡片高度减少一行；展开后 Entry / Tools / Commands / Skipped APIs 详情在卡片内占满宽度显示，保持原生 `<details>/<summary>` 的键盘 Tab/Enter/Space、chevron 旋转与语义；无 commands 或较短统计、`extension.error` 错误态以及 390px 窄屏下 Details 均可点击且不与错误文案重叠；不改变 Agents / Teams 复用 `.profile-details` 的卡片布局。验收命令为 `npm run test:plugins-layout`。

```json
[
  {
    "id": "F01",
    "stage": "delivered",
    "behavior": "在授权工作区创建会话。Pi durable 流式返回模型和工具结果，支持去重、停止以及 Host 异常重启后的恢复。",
    "verification": "npm test",
    "state": "passing",
    "evidence": {
      "command": "npm test",
      "verifiedAt": "2026-12-03T04:07:58.185Z",
      "exitCode": 0,
      "tests": 3,
      "pass": 3,
      "fail": 0
    }
  },
  {
    "id": "F02",
    "stage": "delivered",
    "behavior": "在 Chrome 中发送消息、展开工具结果、刷新恢复会话，在窄屏切换会话与工作区。Plugins 与 Skills 使用响应式卡片网格，侧栏 New chat 与品牌区分隔，控制面使用一致的按钮和弹窗。内置 UI 由 Cordis 插件挂载。",
    "verification": "npm run test:browser",
    "state": "failing",
    "evidence": {
      "command": "npm run test:browser",
      "verifiedAt": "2026-12-18T16:16:39.663Z",
      "exitCode": 1
    }
  },
  {
    "id": "F03",
    "stage": "planned",
    "issue": 4,
    "behavior": "对有副作用的工具操作在执行前显示审批请求（工作区、操作、目标与参数摘要）。允许后至多执行一次；拒绝或 24 小时未处理过期均不执行并在会话中持久记录结果。Host 重启后待审项目仍可处理，重复提交同一决定不重复执行副作用。",
    "verification": "npm run test:approval",
    "state": "passing",
    "evidence": {
      "command": "npm run test:approval",
      "verifiedAt": "2026-12-26T17:23:14.226Z",
      "exitCode": 0
    }
  },
  {
    "id": "F04",
    "stage": "delivered",
    "behavior": "管理 Pi AI 内置及自定义供应商与默认模型。自定义端点支持 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages，Host 重启后恢复，设置响应省略凭据。聊天提供已启用且可用的模型。支持搜索和创建工作区、查看插件及技能、创建自动化、切换主题，并通过智能体选择已有或新增的 MCP 服务。",
    "verification": "npm run test:control",
    "state": "failing",
    "evidence": {
      "command": "npm run test:control",
      "verifiedAt": "2026-12-03T09:25:04.851Z",
      "exitCode": 1,
      "tests": 12,
      "pass": 8,
      "fail": 4
    }
  },
  {
    "id": "F05",
    "stage": "delivered",
    "behavior": "从侧栏创建 Agent Profile；在新聊天中选择它，生效的指令、Skills、MCP 范围与工具组合由会话持久保存。",
    "verification": "npm run test:profiles",
    "state": "passing",
    "evidence": {
      "command": "npm run test:profiles",
      "verifiedAt": "2026-12-02T09:41:37.218Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F06",
    "stage": "delivered",
    "behavior": "创建和选择 Team，按顺序或并行运行成员，以具名产物完成交接并由 leader 汇总。",
    "verification": "npm run test:teams",
    "state": "failing",
    "evidence": {
      "command": "npm run test:teams",
      "verifiedAt": "2026-12-03T09:12:27.121Z",
      "exitCode": 1
    }
  },
  {
    "id": "F07",
    "stage": "delivered",
    "behavior": "在 Library 表格中按工作区筛选和搜索交付物，刷新后保留筛选、搜索和分页，查看工作区、生成日期和大小，按类型预览文本，下载交付物并跳回来源会话；macOS 桌面 App 中工作区文件改为 Open Folder 在 Finder 中显示，无磁盘路径条目与浏览器版保留 Download。同一文件及同一会话的同名文本只显示最新记录。",
    "verification": "npm run test:artifacts",
    "state": "passing",
    "evidence": {
      "command": "npm run test:artifacts",
      "verifiedAt": "2026-12-15T16:52:44.448Z",
      "exitCode": 0
    }
  },
  {
    "id": "F08",
    "stage": "delivered",
    "behavior": "设置 Skills 的用户和工作区扫描目录；保存后同步到浏览、Profile 选择和 Pi Durable 的技能加载。",
    "verification": "npm run test:skill-discovery",
    "state": "passing",
    "evidence": {
      "command": "npm run test:skill-discovery",
      "verifiedAt": "2026-12-02T06:53:16.535Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F09",
    "stage": "delivered",
    "behavior": "Scheduled tasks 的运行记录弹窗显示触发来源、时间、执行状态和来源聊天，并在 Host 重启或计划删除后保留记录。",
    "verification": "npm run test:automation-runs",
    "state": "passing",
    "evidence": {
      "command": "npm run test:automation-runs",
      "verifiedAt": "2026-12-02T07:40:43.334Z",
      "exitCode": 0
    }
  },
  {
    "id": "F10",
    "stage": "delivered",
    "behavior": "启用 Developer tools 后，聊天 Trace 显示模型、工具及交接步骤，详情可展开和复制已脱敏的记录。Scheduled tasks 可定位对应运行，切换标签保留草稿。",
    "verification": "npm run test:trace",
    "state": "passing",
    "evidence": {
      "command": "npm run test:trace",
      "verifiedAt": "2026-12-03T05:19:11.227Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F11",
    "stage": "planned",
    "issue": 3,
    "behavior": "用稳定运行 ID 打开时间线，逐项查看模型尝试、工具与子调用的状态、耗时、已记录的 token 与费用；活动运行经 SSE 更新，历史运行在刷新与 Host 重启后仍可打开。只读回放零模型调用、零工具执行。字段名匹配 token/key/secret/password/credential/authorization 的值在浏览器投影中替换为 ***，规则定义在共享协议。复用 F10 Trace 的数据通路，不依赖 Developer tools 开关。",
    "verification": "npm run test:runview",
    "state": "pending",
    "evidence": null
  },
  {
    "id": "F12",
    "stage": "planned",
    "issue": 7,
    "behavior": "MCP 工具授权以工作区为边界：工作区 A 授权的 MCP 服务，其工具在工作区 B 的会话中不可发现、不可执行，覆盖 direct 与 nested 调用。授权与撤销持久化，Host 重启后隔离仍成立。",
    "verification": "npm run test:mcp-scope",
    "state": "pending",
    "evidence": null
  },
  {
    "id": "F13",
    "stage": "planned",
    "issue": 8,
    "behavior": "每个工作区维护一份工具允许清单，清单外工具不暴露给模型、不可调用。默认内置只读工具允许，副作用工具允许但须经过 F03 审批，MCP 工具先受工作区授权约束。清单按工作区持久化，变更自下一次运行生效。",
    "verification": "npm run test:whitelist",
    "state": "pending",
    "evidence": null
  },
  {
    "id": "F14",
    "stage": "planned",
    "issue": 9,
    "behavior": "单次运行受两个独立阈值约束：累计 token（来源 pi.usage，默认 200,000）与工具调用次数（默认 50）。每次模型调用前与工具执行前检查，超限拒绝该次调用、运行置为 stopped 并持久记录阈值名与当前值。阈值可配置且重启后生效，查看用量不触发任何调用。",
    "verification": "npm run test:budget",
    "state": "pending",
    "evidence": null
  },
  {
    "id": "F15",
    "stage": "planned",
    "issue": 5,
    "behavior": "在稳定 transcript 锚点创建命名检查点并 fork 会话，原会话保留，分支继承锚点处上下文与配置。区分继续、派生与重新执行；用户明确发起的重跑记录父运行，不自动重执行结果不确定的工具。中断恢复、排队输入、压缩与分支后上下文均可验证。",
    "verification": "npm run test:branch",
    "state": "pending",
    "evidence": null
  },
  {
    "id": "F16",
    "stage": "planned",
    "issue": 6,
    "behavior": "声明并运行可信本地验证命令，持久记录运行 ID、输入版本、退出码、限制后的输出、时间与完整日志位置。可保存一条通过的基线并比较两个运行的确定性结果，缺失或不可比较作明确标记。查看证据或基线不执行模型和命令，新验证显式启动并复用功能清单状态门控。",
    "verification": "npm run test:evidence",
    "state": "pending",
    "evidence": null
  },
  {
    "id": "F17",
    "stage": "delivered",
    "issue": 19,
    "behavior": "显式启用 CodeMode 后，模型可组合调用会话工具。Host 重启后恢复脚本且已完成的嵌套调用不再执行。",
    "verification": "npm run test:codemode",
    "state": "passing",
    "evidence": {
      "command": "npm run test:codemode",
      "verifiedAt": "2026-12-02T05:48:32.433Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F18",
    "stage": "delivered",
    "issue": 20,
    "behavior": "在会话的授权工作区中搜索文本、查找文件和列出目录，拒绝越界路径。",
    "verification": "npm run test:file-tools",
    "state": "passing",
    "evidence": {
      "command": "npm run test:file-tools",
      "verifiedAt": "2026-12-02T05:48:43.253Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F19",
    "stage": "delivered",
    "issue": 21,
    "behavior": "选择延迟发现后，模型可按需搜索和加载 Profile 范围内的 MCP 工具。",
    "verification": "npm run test:tool-search",
    "state": "passing",
    "evidence": {
      "command": "npm run test:tool-search",
      "verifiedAt": "2026-12-02T05:48:51.296Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F20",
    "stage": "active",
    "issue": 28,
    "behavior": "复制最新 AI 回复并切换或取消可跨 Host 重启保留的反馈；底部统计栏展示会话累计 Token 用量与缓存命中率，弹层展示未缓存输入、缓存读取、缓存写入、输出及服务商与模型；回复时间在本地日历日当天仅显示 24 小时制 HH:mm，其他日期显示本地化日期 + HH:mm。",
    "verification": "npm run test:reply-actions",
    "state": "passing",
    "evidence": {
      "command": "npm run test:reply-actions",
      "verifiedAt": "2026-12-21T15:28:05.022Z",
      "exitCode": 0,
      "tests": 3,
      "pass": 3,
      "fail": 0
    }
  },
  {
    "id": "F21",
    "behavior": "在聊天中搜索并执行 Slash 命令，提示词和技能命令可携带附件，重启后保留命令记录和输入文件。",
    "stage": "active",
    "state": "passing",
    "verification": "npm run test:slash",
    "evidence": {
      "command": "npm run test:slash",
      "verifiedAt": "2026-12-15T16:38:52.794Z",
      "exitCode": 0
    }
  },
  {
    "id": "F22",
    "stage": "delivered",
    "behavior": "在 Plugins 的 Commands 标签页管理自定义命令，跨 Host 重启保留，并同步到聊天菜单。",
    "state": "passing",
    "verification": "npm run test:command-management",
    "evidence": {
      "command": "npm run test:command-management",
      "verifiedAt": "2026-12-02T12:27:59.780Z",
      "exitCode": 0
    }
  },
  {
    "id": "F23",
    "issue": 45,
    "stage": "active",
    "behavior": "新聊天默认使用 Host 专用工作区，可在 Settings 修改路径并保留项目工作区的显式选择。",
    "verification": "npm run test:default-workspace",
    "state": "passing",
    "evidence": {
      "command": "npm run test:default-workspace",
      "verifiedAt": "2026-12-03T04:07:22.611Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F24",
    "issue": 38,
    "stage": "planned",
    "behavior": "普通聊天运行中按 Enter 引导当前运行或排队下一轮，偏好跨重启保留，转录标注投递类型。",
    "verification": "npm run test:busy-input",
    "state": "passing",
    "evidence": {
      "command": "npm run test:busy-input",
      "verifiedAt": "2026-12-03T05:41:36.822Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F25",
    "issue": 39,
    "stage": "planned",
    "behavior": "在会话中查看 Durable 排队输入，折叠队列、编辑或移除消息，并提升下一轮输入到当前轮可用边界。",
    "verification": "npm run test:queue-dock",
    "state": "passing",
    "evidence": {
      "command": "npm run test:queue-dock",
      "verifiedAt": "2026-12-03T05:41:44.385Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F27",
    "issue": 51,
    "stage": "planned",
    "behavior": "工作区行在悬停、键盘聚焦和触屏下提供新聊天及菜单。重命名即时更新显示并保留路径；移除需确认，旧聊天归默认工作区，文件夹保留，默认工作区不可移除。",
    "verification": "npm run test:workspace-actions",
    "state": "passing",
    "evidence": {
      "command": "npm run test:workspace-actions",
      "verifiedAt": "2026-12-03T10:31:12.702Z",
      "exitCode": 0
    }
  },
  {
    "id": "F28",
    "stage": "planned",
    "behavior": "macOS 上可从 Add workspace 和 Settings → Workspaces 打开系统目录选择器，选中现有或新建的目录。添加时带出可编辑的名称，将空白默认换成下划线。默认目录在点击 Save 后保存，并应用于新聊天。取消选择保留表单，两处均可手动输入路径。",
    "verification": "npm run test:workspace-folder-picker",
    "state": "passing",
    "evidence": {
      "command": "npm run test:workspace-folder-picker",
      "verifiedAt": "2026-12-03T17:38:34.502Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F26",
    "issue": 48,
    "stage": "planned",
    "behavior": "在 Appearance 配置正文和代码块字号，聊天与 Markdown 标题按角色缩放，行内代码跟随所在文字并支持长内容换行，浏览器刷新后保留设置。",
    "verification": "npm run test:typography",
    "state": "passing",
    "evidence": {
      "command": "npm run test:typography",
      "verifiedAt": "2026-12-16T19:01:58.418Z",
      "exitCode": 0
    }
  },
  {
    "id": "F29",
    "issue": 54,
    "stage": "paused",
    "behavior": "已暂停/移除（#144）：原 macOS arm64 独立 CLI 安装包、更新与卸载流程已退役，产品全面转向 macOS Desktop App（F54）与 Homebrew App cask（F58）；Bun 单文件二进制仅作为桌面 sidecar 保留（F43）。",
    "verification": "npm run test:distribution",
    "state": "passing",
    "evidence": {
      "command": "npm run test:distribution",
      "verifiedAt": "2026-12-15T02:52:05.088Z",
      "exitCode": 0
    }
  },
  {
    "id": "F30",
    "issue": 56,
    "stage": "active",
    "behavior": "AI 回复中的 Mermaid 流程图、时序图和思维导图默认预览，可逐图缩放，支持切换和复制源码。生成期间延迟渲染，停止或预览失败时源码仍可见。图表在本地安全渲染，适配明暗主题和窄屏。",
    "verification": "npm run test:mermaid",
    "state": "passing",
    "evidence": {
      "command": "npm run test:mermaid",
      "verifiedAt": "2026-12-03T16:09:55.713Z",
      "exitCode": 0
    }
  },
  {
    "id": "F32",
    "issue": 55,
    "stage": "active",
    "behavior": "聊天文件抽屉为 Input 和 Output 提供独立标签、文件数量和键盘切换。支持来源定位、快照预览、下载、缺失提示、会话隔离和窄屏操作；macOS 桌面 App 中工作区输出文件改为 Open Folder 在 Finder 中显示，上传、具名文本、团队交接与图片保留 Download。",
    "verification": "npm run test:session-files",
    "state": "passing",
    "evidence": {
      "command": "npm run test:session-files",
      "verifiedAt": "2026-12-23T15:53:14.255Z",
      "exitCode": 0
    }
  },
  {
    "id": "F35",
    "issue": 61,
    "stage": "planned",
    "behavior": "分别保存聊天和 Team 工具轮次上限，默认不限，旧会话后续运行采用当前设置。",
    "verification": "npm run test:turn-limits",
    "state": "passing",
    "evidence": {
      "command": "npm run test:turn-limits",
      "verifiedAt": "2026-12-03T17:31:33.414Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F31",
    "stage": "planned",
    "behavior": "按轮展开聊天过程，核对工具摘要、实际状态、最终答复和历史记录。",
    "verification": "npm run test:turn-process",
    "state": "passing",
    "evidence": {
      "command": "npm run test:turn-process",
      "verifiedAt": "2026-12-23T15:53:05.747Z",
      "exitCode": 0
    }
  },
  {
    "id": "F33",
    "issue": 59,
    "stage": "active",
    "behavior": "独立配置生图模型，授权的 CodeMode Profile 可生成、预览和下载图片，重启后保留交付物。",
    "verification": "npm run test:image-model",
    "state": "passing",
    "evidence": {
      "command": "npm run test:image-model",
      "verifiedAt": "2026-12-03T17:36:07.742Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F34",
    "issue": 60,
    "stage": "active",
    "behavior": "独立配置决策模型，授权的 CodeMode Profile 可按需分类，返回结构化结果和可用用量。",
    "verification": "npm run test:decision-model",
    "state": "passing",
    "evidence": {
      "command": "npm run test:decision-model",
      "verifiedAt": "2026-12-03T17:36:16.599Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F36",
    "issue": 62,
    "stage": "active",
    "behavior": "Profile 与 Team 解耦工作区绑定，支持跨工作区复用、严格技能与文件边界隔离及旧版作用域配置幂等迁移。",
    "verification": "npm run test:profile-workspace",
    "state": "passing",
    "evidence": {
      "command": "npm run test:profile-workspace",
      "verifiedAt": "2026-12-08T10:29:36.932Z",
      "exitCode": 0
    }
  },
  {
    "id": "F37",
    "issue": 64,
    "stage": "active",
    "behavior": "Plugins → MCP servers 仅展示配置目录与已发现工具，重载只重新发现配置，不显示连接状态或提供连接操作。默认和自定义智能体均仅挂载 MCP 标签页明确选中的服务。支持编辑与删除 ohmyagent 配置的 stdio/http 服务，编辑不回传明文凭据并刷新已有挂载，删除清理工具，外部 Pi 配置保持只读（#107）。",
    "verification": "npm run test:mcp-edit-delete",
    "state": "passing",
    "evidence": {
      "command": "npm run test:mcp-edit-delete",
      "verifiedAt": "2026-12-23T15:53:19.588Z",
      "exitCode": 0
    }
  },
  {
    "id": "F38",
    "issue": 66,
    "stage": "active",
    "behavior": "Chat 顶栏会话标题支持 hover 内联编辑与失焦放弃；侧栏会话操作仅在 hover/键盘焦点/菜单展开时显示，并将删除替换为包含重命名与删除的 ... 下拉菜单。",
    "verification": "npm run test:session-rename-actions",
    "state": "passing",
    "evidence": {
      "command": "npm run test:session-rename-actions",
      "verifiedAt": "2026-12-08T09:56:24.407Z",
      "exitCode": 0
    }
  },
  {
    "id": "F39",
    "issue": 74,
    "stage": "delivered",
    "behavior": "可插拔 Theme 配色框架统一沿用 DeepSeek 字体与尺寸规范，支持 DeepSeek Harness、Meta、Pinterest 三套主题在 Light/Dark 模式切换并持久化。",
    "verification": "npm run test:themes",
    "state": "passing",
    "evidence": {
      "command": "npm run test:themes",
      "verifiedAt": "2026-12-16T19:22:15.404Z",
      "exitCode": 0
    }
  },
  {
    "id": "F40",
    "stage": "active",
    "behavior": "Settings → Conversation 支持配置 LLM 瞬时错误自动重试与指数退避策略（默认启用、最多 10 次重试、初始 2s、上限 60s）及可选单次请求超时，复用 Pi Durable 持久化退避动态生效并在聊天区展示实时重试状态，非瞬时配额/鉴权错误仍快速失败且配置跨 Host 重启保留。",
    "verification": "npm run test:retry-policy",
    "state": "passing",
    "evidence": {
      "command": "npm run test:retry-policy",
      "verifiedAt": "2026-12-11T18:51:21.828Z",
      "exitCode": 0
    }
  },
  {
    "id": "F41",
    "stage": "active",
    "behavior": "自动发现 Pi Home、已安装 Pi npm 包与工作区 .pi/extensions 中的社区 Pi Extension，在 Plugins → Extensions 只读展示兼容状态、工具清单与重载；通过 Pi Durable 兼容桥接器执行工具、持久化 appendEntry 状态与拦截钩子，并在 Profile 新建/编辑弹窗的 Extensions 标签页统一配置授权且跨 Host 重启生效。",
    "verification": "npm run test:pi-extensions",
    "state": "passing",
    "evidence": {
      "command": "npm run test:pi-extensions",
      "verifiedAt": "2026-12-24T09:56:11.567Z",
      "exitCode": 0
    }
  },
  {
    "id": "F42",
    "stage": "active",
    "behavior": "Plugins → Skills 与 Plugins → Extensions 卡片支持点击隐藏/恢复图标，Reload 旁提供默认关闭的 Show hidden 开关；隐藏项默认不在 Plugins 列表和 Profile 新建/编辑选择器中展示，仅影响可见性而不禁用已有 Profile 或会话的运行能力，且跨 Host 重启保留。",
    "verification": "npm run test:catalog-visibility",
    "state": "passing",
    "evidence": {
      "command": "npm run test:catalog-visibility",
      "verifiedAt": "2026-12-11T19:25:41.527Z",
      "exitCode": 0
    }
  },
  {
    "id": "F43",
    "issue": 80,
    "stage": "active",
    "behavior": "Bun 编译生成的单文件 Host sidecar（供 Omatelier.app 内置启动）提供 `oma webui` 与最小启动参数（`--port`、`--host`、`--no-open`、`--data-dir`、`--print-json`、`--help`、`--version`，已移除独立 CLI 的 `install`/`update`/`uninstall` 子命令），不依赖源码仓库或 Node 运行时即可启动本机回环 Host 并完整运行嵌入式前端、Pi Durable SQLite、CodeMode QuickJS Worker 与外部社区 Pi Extension。",
    "verification": "npm run test:sidecar",
    "state": "passing",
    "evidence": {
      "command": "npm run test:sidecar",
      "verifiedAt": "2026-12-23T16:05:07.403Z",
      "exitCode": 0
    }
  },
  {
    "id": "F44",
    "stage": "active",
    "behavior": "建立 SemVer 2.0.0 单一事实来源版本与发布体系：支持稳定版与预发布版（`-rc.N`/`-beta.N`/`-alpha.N`）精确比较与升版、`scripts/release.mjs` 自动同步 `package.json`/`package-lock.json`/`CHANGELOG.md` 并生成 annotated tag 与 Release Notes，并与 CI/Tag 桌面 dmg 发布工作流解耦。",
    "verification": "npm run test:release-system",
    "state": "passing",
    "evidence": {
      "command": "npm run test:release-system",
      "verifiedAt": "2026-12-23T16:16:14.389Z",
      "exitCode": 0
    }
  },
  {
    "id": "F45",
    "issue": 84,
    "stage": "active",
    "behavior": "Agent Profile 支持显式启用/关闭持久化 Memory 及发现模式（默认 `deferred` 经 `search_tools` 按需发现，零首轮 Schema 冗余，亦支持 `direct` 直接加载）；关闭时不注册记忆工具且不产生任何读写；启用后通过受控动宾工具（`search_memory`、`read_memory`、`save_memory`、`delete_memory`）实现跨会话与跨 Host 重启的记忆读写并严格按 Profile 隔离；仅保留本地 `local`（Markdown + `MEMORY.md` + SQLite FTS5）方案（#158 移除外部 `mem0` REST 适配并兼容迁移旧偏好配置），提供 `Settings → Memory` 本地存储状态/索引自检与全量记忆管理界面及 `Profiles` 卡片快捷管理入口。",
    "verification": "npm run test:profile-memory",
    "state": "passing",
    "evidence": {
      "command": "npm run test:profile-memory",
      "verifiedAt": "2026-12-24T10:16:47.971Z",
      "exitCode": 0
    }
  },
  {
    "id": "F46",
    "issue": 92,
    "stage": "active",
    "behavior": "侧栏提供 Evaluations 一级入口，支持评测数据集与用例 CRUD、从聊天 Trace 与赞/踩反馈（F20）一键沉淀为评测用例、确定性/轨迹/决策模型（F34）三类多维度 Grader、在隔离内部子会话中持久化批量运行（不污染主聊天侧栏、支持停止与 Host 重启恢复）及重启后零模型/工具调用的只读报告与 Trace 查看。",
    "verification": "npm run test:evaluations",
    "state": "passing",
    "evidence": {
      "command": "npm run test:evaluations",
      "verifiedAt": "2026-12-23T15:54:13.592Z",
      "exitCode": 0
    }
  },
  {
    "id": "F47",
    "issue": 91,
    "stage": "active",
    "behavior": "Agent Evaluations 全生命周期能力：支持基线管理、只读跨配置回归对比、可比性校验与 Pairwise Judge（#91）；HuggingFace Datasets Hub 浏览/字段映射抽样导入、精选 Benchmark 模板与 JSONL/CSV 互通（#94）；多 Trial 可靠性指标（pass@k / pass^k、P50/P95）、Matrix 矩阵实验与可复用 Grader 库（#95）；独立 Chat Judge 模型配置与批量评测预算/并发熔断护栏（#96）；隔离工作区副本/Worktree、Outcome Grader 与人工覆写/一致率校准（#97）；以及 Harness² 风格 Propose–Probe–Compose 递归优化与反思日志（#98）。",
    "verification": "npm run test:evaluations-lifecycle",
    "state": "passing",
    "evidence": {
      "command": "npm run test:evaluations-lifecycle",
      "verifiedAt": "2026-12-15T08:27:28.356Z",
      "exitCode": 0
    }
  },
  {
    "id": "F48",
    "issue": 85,
    "stage": "active",
    "behavior": "提供可插拔的 OS 级 Sandbox（`SandboxBackend` / `SandboxedExecutionEnv`），首期支持 macOS Seatbelt（`macos-seatbelt`）并在 `Settings → Sandbox` 提供全局开关、文件系统模式（`workspace-write`/`workspace-strict`）、网络开关、敏感环境变量剥离、按 Workspace/Profile 覆盖策略与实时 `Test sandbox` 自检；启用后内置 `bash` 与文件工具（`read`/`write`/`edit`/`ls`/`find`/`grep`）允许活动工作区操作，内核级拒绝未授权路径写入与敏感/跨工作区/`PI_DATA_DIR` 读取，关闭网络时阻断出口与环回访问，后端不可用或启动失败时严格 fail-closed 报错且绝不静默回退到宿主执行。",
    "verification": "npm run test:os-sandbox",
    "state": "passing",
    "evidence": {
      "command": "npm run test:os-sandbox",
      "verifiedAt": "2026-12-28T08:04:05.298Z",
      "exitCode": 0
    }
  },
  {
    "id": "F49",
    "issue": 112,
    "stage": "active",
    "behavior": "三个模型标签页共享自定义服务商与凭据，按类型拉取、编辑和选择模型，重启后保留选择，删除后清理引用。",
    "verification": "npm run test:custom-provider-models",
    "state": "failing",
    "evidence": {
      "command": "npm run test:custom-provider-models",
      "verifiedAt": "2026-12-18T16:44:33.135Z",
      "exitCode": 1
    }
  },
  {
    "id": "F50",
    "issue": 86,
    "stage": "active",
    "behavior": "支持会话绑定 Git worktree（新建托管或挂载已有 worktree，Profile 可设默认新建），在 OS Sandbox 下自动放行关联 `.git` 公共目录并支持按全局/工作区/Profile 配置 Git/SSH 凭据模式（`off`/`ssh-agent`/`host`）；重启保留绑定，缺失/失效路径严格报错不静默回退主工作树，清理时保护未提交改动；在 Developer mode（Cordis 热开关）下提供新建对话 Worktree 选择器、顶栏分支标识与右侧抽屉 Git 面板（状态、改动文件、最近提交、宿主侧推送与安全清理）。",
    "verification": "npm run test:git-worktree",
    "state": "passing",
    "evidence": {
      "command": "npm run test:git-worktree",
      "verifiedAt": "2026-12-23T15:54:48.805Z",
      "exitCode": 0
    }
  },
  {
    "id": "F51",
    "issue": 88,
    "stage": "active",
    "behavior": "禁用 Bash 的 Agent Profile（覆盖普通对话、定时任务、Team 与 `delegate_agent` 子代理）无需启用 `bash` 或额外工具即可获取准确当前本地日期、时间（ISO-8601 + UTC 偏移 + 星期）与 IANA 时区，正确处理跨午夜与多时区/DST 并保持系统提示词和历史轮次字节稳定以保护 Prompt/KV Cache，且不扩大 Bash、环境变量或宿主文件访问权限，也不污染前端对话气泡、侧栏标题与排队预览/编辑。",
    "verification": "npm run test:runtime-time-context",
    "state": "passing",
    "evidence": {
      "command": "npm run test:runtime-time-context",
      "verifiedAt": "2026-12-16T18:10:10.992Z",
      "exitCode": 0
    }
  },
  {
    "id": "F52",
    "issue": 108,
    "stage": "active",
    "behavior": "统一扩展注册中心：在项目根目录 registry/ 统一维护 Skills、Commands、MCP servers、Extensions、Agents 五类官方 JSON 索引并支持自定义 HTTP(S) JSON 索引源（官方 Extensions 索引使用 npm Pi 包 payload 安装 `pi-lens`、`@narumitw/pi-goal`、`@juicesharp/rpiv-todo` 到 Pi npm 目录并登记 `settings.json` `packages`，同时保留自定义索引的内联扩展安装）；Plugins 四标签页与 Profiles 页提供一致的 Installed / Discover 视图，支持安装前来源与内容预览确认、安全边界（MCP 默认全局注册不自动挂载 Profile）、版本记录与升级（检测本地改动与已安装更高版本不静默覆盖/降级）、按类卸载不影响同类型其他条目，以及网络失败/条目损坏/同名冲突的明确非阻塞提示。",
    "verification": "npm run test:resource-registry",
    "state": "passing",
    "evidence": {
      "command": "npm run test:resource-registry",
      "verifiedAt": "2026-12-24T17:11:06.327Z",
      "exitCode": 0
    }
  },
  {
    "id": "F53",
    "issue": 118,
    "stage": "active",
    "behavior": "聊天 Composer 模型选择弹层提供离散推理深度滑块，已声明能力的模型使用其档位，未声明的自定义模型默认使用 Pi 枚举；支持会话持久化、模型切换后显示实际合法等级、Provider 请求和 Trace 一致。",
    "verification": "npm run test:thinking-level",
    "state": "passing",
    "evidence": {
      "command": "npm run test:thinking-level",
      "verifiedAt": "2026-12-21T10:35:46.282Z",
      "exitCode": 0,
      "tests": 4,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F54",
    "issue": 119,
    "stage": "active",
    "behavior": "macOS 桌面应用 Omatelier.app 与 .dmg 内置 Bun 单文件 oma sidecar：使用 overlay 标题栏让内容铺满窗口并将 macOS 交通灯对齐到侧栏顶部，双击安装启动后自动拉起本地 Host 并加载完整 WebUI，关闭窗口 / Cmd+Q 完全停止 sidecar，重复启动只保留一个实例；使用 ~/Library/Application Support/ohmyagent 保存会话、Profile、Workspace 与设置，卸载 App 保留数据，并保留 --print-json 启动握手与 ad-hoc 签名说明。Library 与 Chat files 对工作区文件提供 Open Folder，经 Host 路径校验与桌面壳 reveal_path 在 Finder 中显示文件。",
    "verification": "npm run test:desktop",
    "state": "passing",
    "evidence": {
      "command": "npm run test:desktop",
      "verifiedAt": "2026-12-23T16:06:00.054Z",
      "exitCode": 0
    }
  },
  {
    "id": "F55",
    "issue": 134,
    "stage": "active",
    "behavior": "提供仓库内 ops.sh 开发运维脚本：ops.sh build 从当前分支/工作树构建 macOS 应用并在构建前默认清理历史构建产物与缓存（支持 --no-clean）；ops.sh clean 清理本工作树的 dist、Tauri target、binaries、生成目录与 Vite 缓存，并清理同一仓库已注册 git worktree 的历史 dist/release 与 Tauri release bundle、反注册被删除副本的 LaunchServices 记录，保留源码、node_modules、用户数据与已安装应用（--installed 才卸载已安装应用）；构建产物通过 .metadata_never_index 排除 Spotlight 索引且删除中间 Tauri .app，确保只有 /Applications/Omatelier.app 被 Launchpad/Spotlight 索引；ops.sh install 在 macOS 上校验签名后将 dist/release/Omatelier.app 一键替换安装到 /Applications/Omatelier.app，并拒绝覆盖正在运行或缺失的构建。",
    "verification": "npm run test:ops",
    "state": "passing",
    "evidence": {
      "command": "npm run test:ops",
      "verifiedAt": "2026-12-21T16:04:53.840Z",
      "exitCode": 0,
      "tests": 7,
      "pass": 7,
      "fail": 0
    }
  },
  {
    "id": "F56",
    "issue": 127,
    "stage": "active",
    "behavior": "Chat Composer 下方底部统计栏显示当前会话上下文占用百分比（环形图标）；点击打开 Context usage 弹层，展示 Context used 百分比、紧凑格式的已用 / 上下文窗口、进度条及系统提示词 / 工具定义 / 对话消息分解。Host 从 Pi Durable 活跃上下文、系统和工具声明与消息估算投影并按三项之和计算总量，随消息、模型切换、Provider 上下文配置和 Host 重启更新；缺少上下文窗口显示 N/A，无估算数据隐藏入口，超过 100% 显示实际百分比并钳制进度条，支持中英文、键盘可达、Escape/点击外部关闭与 390px 窄屏布局。",
    "verification": "npm run test:context-usage",
    "state": "passing",
    "evidence": {
      "command": "npm run test:context-usage",
      "verifiedAt": "2026-12-23T15:55:01.470Z",
      "exitCode": 0
    }
  },
  {
    "id": "F57",
    "issue": 126,
    "stage": "active",
    "behavior": "Chat Composer 下方底部统计栏显示当前会话累计轮次/步数与输出速度入口（会话统计图标）；点击打开 Session stats 弹层，展示当前会话累计的轮次/步数、模型用时、工具调用用时、首 token 平均（TTFT）与输出速度（TPS）。Host 从会话条目与模型消息记录聚合统计，并在真实流式事件到达时持久化首 token 延迟；TTFT/TPS 无数据时显示 N/A 而非 0，空会话隐藏入口，刷新、Host 重启与切换会话保持一致，支持中英文、键盘可达、Escape/点击外部关闭与 390px 窄屏布局。",
    "verification": "npm run test:session-stats",
    "state": "passing",
    "evidence": {
      "command": "npm run test:session-stats",
      "verifiedAt": "2026-12-23T15:55:10.614Z",
      "exitCode": 0
    }
  },
  {
    "id": "F58",
    "issue": 120,
    "stage": "active",
    "behavior": "Homebrew tap wyf0931/homebrew-omatelier 只发布 Omatelier App cask（不提供 CLI formula）；Casks/omatelier.rb 引用同一 Tag Release 的 ohmyagent-<version>-darwin-arm64.dmg 与 .dmg.sha256，版本与校验和由 tap workflow 从最新稳定版 Release 自动更新并拒绝校验不一致或预发布，缺少 dmg 的临时 Release 在定时同步时跳过；cask caveats 说明 ad-hoc 未公证签名、Gatekeeper 处理与 --no-quarantine 风险；brew uninstall --cask 保留 ~/Library/Application Support/ohmyagent，--zap 才清理 App 数据、缓存与日志；发布 workflow 与本地 --local-publish 产出 dmg 并在稳定版发布后派发 tap 更新。",
    "verification": "npm run test:homebrew",
    "state": "passing",
    "evidence": {
      "command": "npm run test:homebrew",
      "verifiedAt": "2026-12-23T16:16:14.868Z",
      "exitCode": 0
    }
  },
  {
    "id": "F59",
    "issue": 115,
    "stage": "active",
    "behavior": "分阶段模型编排（pi durable + extension + Cordis UI）：Settings → Models → Orchestration 仅配置全局默认规划/执行/可选验证模型与推理深度及最大重规划次数，无全局开关或继承；Agents → Model 按智能体设置默认 Provider/Model 与默认关闭的编排开关，开启时配置该智能体的 Planner/Executor/可选 Verifier 并覆盖全局默认（仅全局默认存在时回退全局）；Default 与新建智能体默认关闭，旧 inherit/off 迁移为关闭、旧 custom 保留开启。Chat 模型弹层与 Provider 列表共用滚动区并显示 Orchestration 分组及角色摘要；新建对话默认采用智能体开关，选择任一普通模型只覆盖该对话并退出编排；已有会话可按对话开关。规划阶段使用只读工具与 submit_plan 产出含步骤和验收标准的计划，执行阶段使用完整工具并通过 request_replan 在预算内升级重规划，可选验证模型通过 submit_for_verification/request_fix/approve_result 复核并回到执行修复；阶段切换通过结构化 handoff 传递原请求、计划、验收标准与证据且内部 handoff 不显示为用户气泡；禁用或配置不完整时回退单一/智能体默认模型且不新增调用；Trace 标注阶段与所用模型并按时段汇总 Token，聊天显示阶段卡片，重启保留配置。",
    "verification": "npm run test:stage-routing",
    "state": "passing",
    "evidence": {
      "command": "npm run test:stage-routing",
      "verifiedAt": "2026-12-23T15:55:18.376Z",
      "exitCode": 0
    }
  },
  {
    "id": "F60",
    "issue": 136,
    "stage": "active",
    "behavior": "Scheduled tasks 支持编辑已创建任务（名称、Workspace、重复间隔、Prompt 与 Agent Profile），弹窗预填当前值，保存后列表与持久化数据更新并跨 Host 重启保留；保留任务 ID、启用状态与 lastSession/lastError 运行记录，启用的任务仅在间隔变更时按当前时间重算 nextAt，未变更间隔及暂停任务保留原 nextAt；进行中的 Run 使用派发时配置快照，编辑不创建会话、不触发运行；Host 按任务指定 Profile 解析并创建自动化会话（instructions/tools/skills/memory/MCP 按该 Agent 生效），Profile 缺失时保存返回可读 4xx 且调度失败记录到失败原因与 lastError，不静默回退其它 Agent；旧任务缺少 profileId 迁移为 Default；列表展示 Agent 列，新建/编辑弹窗使用共享 SelectMenu 选择 Agent（桌面 Agent 与 Repeat every 为 1 行 2 列等宽同高并排，560px 以下单列，Agent 触发器撑满列宽并保留完整名称 title），Profile 加载失败显示错误并禁用提交，错误提示位于两列行下方；支持中英文、焦点恢复、重复提交 busy 防护、390px 布局与 Chrome/WebKit 回归。",
    "verification": "npm run test:automation-edit",
    "state": "passing",
    "evidence": {
      "command": "npm run test:automation-edit",
      "verifiedAt": "2026-12-24T14:59:24.148Z",
      "exitCode": 0,
      "tests": 6,
      "pass": 6,
      "fail": 0
    }
  },
  {
    "id": "F61",
    "issue": 139,
    "stage": "active",
    "behavior": "Agents 页面 Installed / Discover 卡片、Extensions Installed、Teams 与 Registry Discover 五类资源卡片统一采用 Surface over Border 视觉：无外边框、background 为 --surface、圆角为 --radius-box、hover（仅 hover: hover 设备）切换 --surface-hover，不再继承 .control-card 的 1px 边框与 --input 底色；Skills / MCP servers / Commands 列表卡片共享同一 .surface-card 语义类，弹窗、表单字段集、tooltip、team-artifact 与评测容器保留有边界的 .control-card。Light / Dark 与 Meta / Pinterest / Apple 三套 palette 下对比度与 hover 正常，390px 窄屏不溢出，Agents 编辑/删除/记忆/展开详情及 Discover 安装/升级/卸载/来源管理不回归。",
    "verification": "npm run test:surface-cards",
    "state": "passing",
    "evidence": {
      "command": "npm run test:surface-cards",
      "verifiedAt": "2026-12-22T04:46:41.755Z",
      "exitCode": 0,
      "tests": 3,
      "pass": 3,
      "fail": 0
    }
  },
  {
    "id": "F62",
    "issue": 141,
    "stage": "active",
    "behavior": "Plugins → MCP servers 的 Installed 列表使用与 Skills / Extensions / Commands 一致的 .control-grid，容器 ≥620px 时 1 行 2 列、窄屏与 390px 回落 1 列，gap 10px；长名称、长工具名与展开的工具列表在 2 列和 390px 下不溢出卡片或页面，编辑/删除操作可见可用，hint/错误/空态仍在网格外，现有添加/编辑/删除/Reload/工具展开功能不回归。",
    "verification": "npm run test:plugins-layout",
    "state": "passing",
    "evidence": {
      "command": "npm run test:plugins-layout",
      "verifiedAt": "2026-12-22T06:17:33.123Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F63",
    "issue": 142,
    "stage": "active",
    "behavior": "Plugins → Extensions 卡片将可折叠 Details 入口移动到 tools/hooks/commands 统计同一行右侧，统计在左、Details + chevron 在右两端对齐，卡片高度减少一行；展开后 Entry/Tools/Commands/Skipped APIs 在卡片内完整显示并占满卡片宽度，不破坏两列网格，保持原生 details/summary 键盘 Tab/Enter/Space 与语义；无 commands 或较短统计、extension.error 错误态及 390px 窄屏下 Details 仍可点击且不与错误文案重叠；不改变 Agents / Teams 等复用 .profile-details 的卡片布局，三种 palette 与 Light/Dark 对齐正常。",
    "verification": "npm run test:plugins-layout",
    "state": "passing",
    "evidence": {
      "command": "npm run test:plugins-layout",
      "verifiedAt": "2026-12-22T06:17:46.212Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F64",
    "issue": 143,
    "stage": "active",
    "behavior": "快捷键绑定：参考 DSH macOS 桌面默认键位但只保留 Omatelier 已有功能，提供可编辑快捷键（新会话 ⌘N、搜索会话 ⌘K、添加工作区 ⌘O、重命名会话 ⌥⌘G、左侧栏 ⌘B、文件面板 ⌥⌘B、设置 ⌘,、快捷键速查 ⌘/）与固定只读动作（消息输入 Enter/Shift+Enter/⌘Enter 或 ⌃Enter 互补 Queue/Steer、`/` 命令菜单、500ms 内双击 Esc 停止生成，增大/减小字号，菜单 ↑/↓/Enter/Esc）；Settings → Shortcuts 展示全部分组，支持录制新组合键、冲突与缺少修饰键校验、单项/全部重置、修改标记与 localStorage 持久化，固定动作用 Fixed 标记且不可编辑；不存在对应功能的 DSH 动作不显示；Web/Windows/Linux 将 Mod 映射为 Ctrl。",
    "verification": "npm run test:shortcuts",
    "state": "passing",
    "evidence": {
      "command": "npm run test:shortcuts",
      "verifiedAt": "2026-12-23T06:07:11.767Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F65",
    "issue": 135,
    "stage": "active",
    "behavior": "Chat detail 回复操作行新增分叉（Fork）按钮：在最新已完成 assistant 回复的操作组内提供分支图标按钮（中英文 aria-label/tooltip：分叉到新对话 / Fork into a new chat），点击调用 POST /api/sessions/:id/fork 基于 Pi Durable Conversation.fork() 创建独立新会话并自动打开；新会话拥有独立 session ID、完整继承截至锚点的历史消息与模型/Profile/workspace/worktree 配置、标题按 (1) 递增去重并出现在左侧 Sidebar 同一工作区（与源会话相邻），记录 forkedFrom 元数据并在继承历史与新消息之间显示分支分隔行（以上为继承的历史消息 / Inherited history above，可点击跳回源会话）；后续对话与源会话完全隔离，支持重命名/置顶/删除与重启持久化；运行中、Team、自动化、委派内部会话及非法锚点返回可读错误且不产生半成品会话。",
    "verification": "npm run test:session-fork",
    "state": "passing",
    "evidence": {
      "command": "npm run test:session-fork",
      "verifiedAt": "2026-12-24T04:08:58.264Z",
      "exitCode": 0
    }
  },
  {
    "id": "F66",
    "issue": 160,
    "stage": "active",
    "behavior": "在 Agents / Plugins Discover 安装或升级 Agent 时，Host 在创建/更新 Profile 前自动解析并安装绑定推荐 Skills / MCP servers / Extensions：已安装或手动放置的无来源元数据同名本地 Skill 复用且保留原目录，缺失依赖按官方索引优先、自定义源其次、skills.sh 唯一精确同名匹配自动复用现有单资源安装路径（含官方 payload、skills.sh npx、MCP 占位配置、npm Extension 与 extensions.reload）并写入 registryInstalls；skills.sh 多个同名来源返回候选由确认弹窗显式选择，未解析或同名不同来源冲突在未确认前阻止创建 Profile（不静默覆盖，遵循 #151 来源/409 策略），用户显式确认后可跳过并在 UI 标明；单个依赖安装失败返回包含类型/名称/原因的错误且不产生半成品 Profile，重试幂等复用已成功依赖；MCP 仅保存 ${ENV_VAR} 占位并提示仍需填写的凭据变量，不保存明文凭据。Discover 卡片与弹窗以分组清单展示已安装/将自动安装/歧义/无法解析/冲突状态与来源，成功 notice 汇总安装/复用数量及凭据提示；中英文与 390px 布局同步，升级新增推荐依赖自动补装绑定，重启 Host 后绑定与 Catalog 状态保持正确。",
    "verification": "npm run test:resource-registry",
    "state": "passing",
    "evidence": {
      "command": "npm run test:resource-registry",
      "verifiedAt": "2026-12-24T11:04:03.248Z",
      "exitCode": 0,
      "tests": 7,
      "pass": 7,
      "fail": 0
    }
  },
  {
    "id": "F67",
    "issue": 210,
    "stage": "active",
    "behavior": "支持插件式接入本机第三方 CLI 智能体（Antigravity / Codex / Claude Code / Pi）：在 Agents 页新增 Local CLIs 标签页，自动发现本机已安装 CLI（含 ~/.local/bin、~/.nvm、/opt/homebrew/bin 等 GUI PATH）、版本、登录态与模型，提供默认权限（默认工作区写入 workspace-write，可切换只读 read-only 与带告警的完全访问 full-access）、单引擎开关/命令路径/模型/推理强度/权限覆写/额外参数 Chip（如 --no-skills、--no-lens 及快捷建议）/脱敏环境变量与一键 Test connection；启用的本地 CLI 自动进入唯一委派通道 list_agents 与 delegate_agent（支持可选 resume_session_id 返工续聊）及 Team 成员选择器（Local CLIs 分组），执行严格限定在会话工作区或 Worktree，剥离 Omatelier 宿主内部环境变量并对全部输出与工具参数脱敏，取消/超时通过进程组终止确保零孤儿进程，流式步骤与用量同步投影至 Trace 与 TeamProgressTree（显示 CLI 标识），并注册到 DesktopActivity；覆盖 en/zh-CN i18n、浅/深色与 390px 窄屏无横向溢出。",
    "verification": "npm run test:external-agents",
    "state": "passing",
    "evidence": {
      "command": "npm run test:external-agents",
      "verifiedAt": "2026-12-27T04:23:13.077Z",
      "exitCode": 0
    }
  }
]
```
