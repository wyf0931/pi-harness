# ohmyagent 能力术语与竞品对照

产品文案和 Issue 使用下列术语。竞品资料用于确认概念和边界。当前交付以 [功能清单](features.md) 的验收证据为准。

## 会话、运行与观测

| 统一用语 | 含义与边界 |
| --- | --- |
| **Chat / 会话、Session** | 界面称 Chat，应用 API 中的 `Session` 保存会话元数据。Pi Durable 的 `Conversation` 是适配器的会话对象。使用全名区分运行时。社区的 **Pi-Harness** 使用 **Pi Coding Agent**，ohmyagent 使用 **Pi Durable**。 [产品协议](../packages/protocol/index.ts) · [Pi-Harness 能力表](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/README.md#pi-vs-pi-harness) · [Pi Durable](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md) |
| **Run / 单次运行** | 按稳定 Run ID 标识的一次执行，归属于会话，可含多个模型步骤和工具调用。模型尝试、工具调用、团队成员任务各按自己的身份关联。 |
| **Trace / 运行轨迹** | 读取一次运行的步骤、状态、用量和诊断摘要。浏览器投影按字段允许名单展示。DeepSeek 的 Developer tools 包提供 Statistics、Session log 与 Inspector，WorkBuddy Managed Agents 的会话追踪使用 Session 与 Trace 两层并可下钻原始执行详情。两者的可见字段各有范围。 [ohmyagent Trace](trace-product-spec.md) · [DeepSeek Inspector](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/experimental/inspector-profile/README.md) · [WorkBuddy 会话追踪](https://cloud.tencent.com/document/product/1831/140304) |
| **Replay / 只读回放** | 按顺序重现已保存或可重建的历史事实。模型和工具的调用计数维持原值。现有 Trace 可读取历史步骤，逐事件回放的范围单独写入验收。 [Pi-Harness Replay 实现](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/replay/replay-service.ts#L27) |
| **Rerun / 重新运行、Retry / 重试** | Rerun 由用户明确发起，产生新的 Run ID 和来源关系，可以发起推理及工具调用。Retry 写明重试的是模型尝试、工具调用还是整次运行，并定义身份与副作用语义。 [Pi-Harness 重跑入口](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/harness-runtime.ts#L453) · [Pi Durable 失败与恢复](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#failures-and-recovery) |
| **Scheduled task / 定时任务、Run history / 运行历史** | 定时任务是可暂停的调度配置。Run history 每行是一次手动或定时触发的结果，可关联 Chat 和 Trace。结果和调度各自维护状态。Hermes Cron 同样单列任务配置和执行账本，独立记录计划时刻与领取时间。 [ohmyagent 自动化契约](trace-product-spec.md#scheduled-tasks--run-history) · [Hermes Cron 运行历史](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#execution-history) |

## 治理、分支与恢复

| 统一用语 | 含义与边界 |
| --- | --- |
| **Tool policy / 工具访问策略** | 根据工作区、会话、调用者和工具决定工具可见性及实际调用边界，可涵盖已连接 MCP 的作用域。Plugins 只管理 MCP 配置，Profile 决定挂载范围。 [Pi-Harness Policy 实现](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/policy/policy-engine.ts) · [Pi Durable 调用者过滤](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#who-may-call-a-tool) |
| **Tool approval / 工具审批** | 对最终参数下的一次具体工具调用作出允许、拒绝或超时决定。待审状态和决定持久化，终态由调用结果和已知证据确认。治理需求注明是策略结果还是人工审批。 [Pi Durable 工具前门控](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#gates-before-a-tool-runs) |
| **Run budget / 运行预算** | 按 Run 聚合的资源边界，写清计量、阈值、生效边界与超限行为。已能观测的用量或底层工具轮次配置应以各自名称记录。 [Pi-Harness 预算检查](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/runs/run-registry.ts#L624) · [Pi Durable 用量与成本](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#usage-and-cost) |
| **Checkpoint / 会话检查点、Fork / 会话分支** | Checkpoint 命名一条持久的会话锚点。Fork 从指定条目派生独立会话，保留父会话和来源关系。文件快照与文件回滚单独命名和验收。Hermes 的 Checkpoints 使用影子 Git 存储文件版本。 [Pi Durable Fork](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#more-conversations-and-forks) · [Hermes Checkpoints and rollback](https://hermes-agent.nousresearch.com/docs/user-guide/checkpoints-and-rollback) |
| **Host recovery / Host 恢复、Continue / 继续会话** | Host 恢复处理已持久的任务、提交和外部结果状态。Continue 是用户在当前上下文上发起新的执行，可以在没有新消息时继续处理待回应的消息或工具结果。遇到结果不确定的外部操作时保留证据状态。 [Pi Durable 失败与恢复](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#failures-and-recovery) · [Pi Durable 继续及忙时输入](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#busy-conversations) |
| **Steering / 运行中引导、Follow-up / 排队追问** | Steering 在本轮工具阶段后进入当前运行。Follow-up 在当前运行回答后进入并开始下一次运行。Issue 写清输入接受和放置的时机。 [Pi Durable 忙时输入](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#busy-conversations) |
| **Compaction / 上下文压缩** | 生成较早上下文的摘要，压缩模型后续看到的内容，持久会话条目仍可查看。 [Pi Durable Compaction](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#compaction) |

## 配置、交付与验证

| 统一用语 | 含义与边界 |
| --- | --- |
| **Agent Profile / Agent 配置、Team / 团队** | Profile 是创建会话时选择的指令和资源配置。Team 在此基础上配置 Leader、成员和交接方式。Hermes Profile 是独立运行目录，含凭据、记忆、会话等状态。WorkBuddy 用专家与专家团区分角色和协作。 [ohmyagent Profile 调研](agent-profiles-research.md) · [Hermes Profiles](https://hermes-agent.nousresearch.com/docs/user-guide/profiles) · [WorkBuddy 专家](https://cloud.tencent.com/document/product/1831/134393) |
| **Subagent delegation / 子代理委派、Task DAG / 任务依赖图** | 子代理委派涉及父子会话和结果回传。任务依赖图增加显式依赖与可独立推进的任务状态。将 Team 的顺序与并行成员编排、动态委派、任务依赖图按各自契约验收。 [DeepSeek Team 包](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/team/README.md) · [Hermes 委派](https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation) · [Hermes Kanban](https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban) · [Pi-Harness 多 Agent 编排](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/README.md#multi-agent-orchestration) |
| **Handoff / 交接、Artifact / 产物、Library / 产物库** | Handoff 传递给后续成员或会话的上下文，可引用 Artifact。Artifact 是有来源的一项交付，如团队输出或文件快照。Library 是浏览和预览产物的界面。Pi Durable 的上下文 reset 也可携带 handoff 说明，涉及该语义时写明「上下文交接」。 [产品协议](../packages/protocol/index.ts) · [Pi Durable Reset and Handoff](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#reset-and-handoff) · [WorkBuddy 产物文件](https://cloud.tencent.com/document/product/1831/140305) |
| **Verification evidence / 验证证据、Baseline / 基线** | 验证证据记录可归属的检查、输入版本和结果。基线是选定用于后续比较的证据快照。验证结果对比显示两份证据的差异与可比性。模型评判使用独立术语和验收口径。 [ohmyagent 功能验证器](../scripts/verify-feature.mjs) · [Pi-Harness Evaluation](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/evaluation/evaluation-service.ts) · [Pi-Harness Regression](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/regression/regression-service.ts) |
| **Plugin / 插件、Pi extension / Pi 扩展** | 侧栏 **Plugins** 页是 Agent 运行时扩展的统一入口，直接包含 **Extensions**（Pi 扩展：运行时注册的工具、钩子和命令）、**Skills**、**MCP servers** 与 **Commands**。前端内部使用 Cordis `uiSlots` 组织界面插槽，但不再对外暴露为独立的 UI 插件目录。提到安装时写明安装对象和来源。 [ohmyagent 设计](DESIGN.md#扩展入口) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) · [Pi Durable Extensions](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#extensions) |

写 Issue 时先明确对象和动作。「恢复」写出 Host 恢复、继续会话或文件回滚。读取历史用 Replay，显式新增运行用 Rerun。「治理」「评估」「任务」补上具体边界，例如工具审批、验证证据或定时任务。竞品原词可放在参考链接旁。
