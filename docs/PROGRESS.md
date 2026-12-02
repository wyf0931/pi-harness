# 项目进度

## 2026-12-02 · PM 第二轮：UAT 关闭与工具能力扩充

#10–#14 经人工 UAT 确认，已核实 develop 落地并关闭。新增 issue：#17（Scheduled tasks 移除 All runs + Paused 灰点，p2）、#18（Profile Tools 选择配置，p1）、#19（CodeMode 接入，p1）、#20（grep/find/ls 基础工具，p1）、#21（tool_search 延迟发现，p2）。协作默契记入 [MEMORY.md](MEMORY.md)：用户说 "uat ok" 即人工验收完成，PM 核实 develop 后自行关闭。

核实出入：#15（plugins 空 catch / McpPage 裸 object）与 #16（coding 默认翻转）的代码改动截至 develop tip `035e58c` 尚未落地（#16 仅合入决策记录），保持 open 并已 comment 说明。

## 2026-12-02 · UI/UX 打磨第一批

UI/UX 修复 #10–#14 已在本地候选分支 `fix-14-session-workspace` 实现，范围包括插件分组与卸载图标、定时任务操作行、MCP 状态与连接图标、破坏性操作确认、已有会话的只读工作区。#11 按 issue 正文移动现有的 Run history 入口。

F02 的 3 项与 F04 的 4 项验证均通过，覆盖本机 Chrome、真实 Qwen、MCP 与 Host 重启。另有 2 项 Trace 回归通过。凭据确认测试使用临时 Host 数据和测试用凭据。下一步由集成人复验并合入 `develop`，人工 UAT 使用集成后的候选提交。 [功能清单](features.md)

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
