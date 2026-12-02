# 从需求到 develop 的 Agent 团队

探索草案。第一轮用一个项目经理、一个本地调度器、一个 Codex worker 和一个串行集成人跑通。每个 issue 是独立交付单元，GitHub 记录范围与结果，本地 SQLite 记录运行状态。开发完成与发布分别以 `develop` 合入和人工 UAT 为准。 [并行开发与发布](git-workflow.md)

## 一条需求怎么走完

| 环节 | 执行者 | 交付或决策 |
| --- | --- | --- |
| 需求分诊 | 项目经理 agent，可以用 Codex 交互会话 | 读 `develop` 的源码、任务清单和既有 issue。复述用户目标，检查重复、可行性与依赖。根据授权登记 issue，写清实际与预期行为、范围、可执行验收、优先级和需人工决定的事项 |
| 开工 | 本地调度器 | 认领带 `agent-ready` 的开放 issue，检查依赖，从最新 `origin/develop` 建立 `feat-<编号>-<主题>` 或 `fix-<编号>-<主题>` worktree |
| 实现与自测 | Codex worker | 在任务 worktree 复现、实现、执行静态检查和对应功能测试。交付变更摘要、测试证据和提交 SHA。由调度器登记一条目标为 `develop` 的 PR |
| 审查与集成 | 集成人，必要时调用独立只读 reviewer | 检查需求覆盖与回归风险。在最新 `develop` 上构造实际合入候选，复跑受影响验收，验证功能清单证据。通过后串行推进 `develop` |
| 关闭与发布 | 调度器记录结果，人工发布者做 UAT | 核对远端合入事实，回填 PR、合入 SHA 和验收摘要，然后关闭 issue。你确认一个 UAT SHA 后推进 `main` |

项目经理负责把自然语言变成可执行的需求。对证据充分、范围明确的小修复，可以授权项目经理直接标为 `agent-ready`。需求含义不清、验收依赖人工判断或涉及发布权限时，先留在待澄清状态。一个 issue 可以由不同执行器接手，验收契约仍以 issue 为准。

GitHub 只在 PR 目标为默认分支时解释关闭关键字。当前默认分支是 `main`，所以指向 `develop` 的 PR 用明确的 issue 引用，确认已合入后由调度器显式关闭。若远端合入成功、回写失败，下一轮先修复回写。 [GitHub 的关联与关闭规则](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)

## 调度与合入约定

- **先轮询，再加事件。** 本地进程定时查开放 issue 和在途 PR，关机期间任务留在 GitHub。若以后接 webhook，创建或标签事件只唤醒同一轮对账。以仓库和 issue ID 去重，认领前重读当前标签、状态和依赖。未授权开工的新 issue 仍可由项目经理分诊。
- **运行可以恢复。** 本地 SQLite 保存 issue ID、尝试次数、认领租约、worktree、分支、PR、HEAD SHA、验收状态及阻塞原因。逾期后先查旧进程、分支和 PR，确认旧执行者已停止后才重新认领。明确失败可按预算有限返工，需求冲突、凭据缺失或预算耗尽就回到阻塞状态。
- **自动合入绑定验证过的提交。** 集成人以当前远端 `develop` 和 PR head 生成候选，运行验收后推进这个候选提交。远端基线或 PR head 变化时重新验证，推送使用普通快进更新。共享功能清单的验证器由集成人串行运行。验证结果附在 PR 上，状态和证据仍按仓库现有约定由验证器维护。 [功能清单](features.md)
- **模型执行与 GitHub 写入分开。** Issue 正文和评论用于理解任务。调度器按既定动作和校验过的参数写 GitHub。worker 在隔离环境运行，共享 GitHub 凭据和个人 Host 数据留在执行环境外。合入身份的写入范围限于开发流程，`main` 由人工发布。

## 社区实践带来的设计选择

- Composio 的作者把 backlog 拆解、派工和 worktree 连起来，用合并队列处理分支过期，把 CI 和评审反馈交回 worker，自己主要看 PR。我们的项目经理可承担范围判断，合入条件由可复跑的检查决定。 [HN · Agent Orchestrator](https://news.ycombinator.com/item?id=47219229)
- Optio 作者描述了从 GitHub Issues 到自动合并和关闭的闭环。评论对人工介入的位置有分歧。Broccoli 团队保留人工看 PR，复杂需求先与编码 agent 多轮讨论。试跑时可先自动化明确任务，记录哪些需求必须回到项目经理或人工决定。 [HN · Optio](https://news.ycombinator.com/item?id=47520220) · [HN · Broccoli](https://news.ycombinator.com/item?id=47865642)
- Foremerge 作者遇过不同 worktree 修改同一接口含义、却没有行级冲突的情况。项目经理应在 issue 标出共享接口和依赖，集成人结合最新代码一起验收。以上是维护者和参与者的实践分享。 [HN · Foremerge](https://news.ycombinator.com/item?id=49789356)

## Codex 与 Pi 各承担什么

首轮可以在本机调用 `codex exec` 完成一次有边界的实现或返工，调度器保管状态和测试证据。需要连续会话、实时事件或操作员接管时，评估 Codex App Server。Symphony 的参考实现已经展示了 GitHub Issues 轮询、每 issue 一个 workspace 和 App Server 的组合，可用它对照调度设计。 [Codex 非交互模式](https://learn.chatgpt.com/docs/non-interactive-mode) · [Symphony 参考实现](https://github.com/openai/symphony/blob/main/elixir/README.md)

本仓库的 Pi Durable 已有团队顺序与并行交接、自动化运行记录和 Trace。它适合承接项目经理对话、审阅证据和呈现执行记录。当前自动化围绕 Host 内的 Pi 提交对账，GitHub issue 认领、外部 Codex 进程和 Git 合入仍需要自己的持久状态。以后可给 Pi 增加同一套 worker 接口，沿用 worktree、测试和交付契约。 [团队执行](../packages/pi-adapter/team.ts) · [自动化调度](../apps/server/automations.ts) · [Trace 设计](trace-product-spec.md)

## 试跑顺序

1. 手动挑一个验收清晰的小修复。项目经理写 issue，运行单次调度，在独立 worktree 跑通复现、自测、PR 与验收记录。第一单由人工触发合入，记录实际卡点。
2. 启用定时轮询和一次自动返工。验证重复扫描、进程重启、测试失败和合入后回写失败。之后对范围明确且候选检查通过的任务启用自动合入。
3. 增到两个独立 worker。用两个互不依赖的 issue 验证并行、共用文件冲突和过期测试重跑。合入继续串行。观察到轮询延迟或常驻机器约束后，再决定是否接 webhook 或迁移执行器。

首轮成功的标准是同一个 issue 从需求进入，留下可核对的测试与 PR，出现在 `develop`，关闭记录可从 GitHub 查到。UAT 发布仍走人工流程。
