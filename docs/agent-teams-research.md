# Agent Teams 编排调研

## 产品证据

| 产品 | 已公开的团队能力 |
| --- | --- |
| Pi-Harness | Workspace 的 Agents 控制台提供可复用队伍和角色模板。任务有负责人、优先级、依赖和复核门槛，支持手动、顺序或按依赖并行派发。下游任务接收前序结果和产物，另有工作树、成本和失败重试等运行管理。此次基于公开文档及 `77b2016` 源码快照核对。 [团队说明](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/README.md#multi-agent) · [更新记录](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/CHANGELOG.md#L987-L995) |
| 腾讯 WorkBuddy | 专家中心提供可选择的专家团卡片，展示成员、适用领域和任务示例。选好专家团再进入对话，由团长拆解需求、并行派发并整合结果。另有面向人类成员的项目任务分享和接续流程，以及企业侧的专家团管理入口。 [专家使用](https://cloud.tencent.com/document/product/1831/134393#核心概念) · [项目任务协作](https://cloud.tencent.cn/document/product/1831/138797) · [企业控制台更新](https://cloud.tencent.com/document/product/1831/134327) |
| Hermes Agent | `delegate_task` 给父会话派生独立子会话并返回结果，支持成批并行以及停止、继续等控制。跨具名 Profile 的 Kanban 提供 SQLite 持久任务、依赖、审核和结构化交接。依赖任务完成时，下游能收到摘要和元数据。Hermes 市场的 Teammates 另提供具名专业成员配置。 [委派](https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation) · [Kanban](https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban) · [Teammates](https://hermes-agent.nousresearch.com/marketplace/hermes-teammates) |
| DeepSeek Harness | Team 模式把共享任务板绑定到根会话及其子会话树。任务板负责依赖、负责人和任务状态，子会话工具负责成员发现、消息和中断。Team 插件按根会话模式提供任务工具。 [Team 包](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/team/README.md) · [Team 工具](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/team/tool-agent-team/README.md) |

## 对 ohmyagent 的设计依据

- 用 WorkBuddy 的团队入口组织用户体验。New chat 选择一个可复用 Team，在提交时绑定队伍名称、Leader、成员及各自的 Profile。多个角色可选同一个 Default Profile，仍各有职责与会话。
- 顺序交接与并行汇总都能以明确的角色和产物来配置。顺序成员读取前序交接；并行成员从同一上游任务起步，由 Leader 汇总结果。会话视图应能区分产物的生成者、接收者和完成状态。
- Pi Durable 有任务拥有的子会话、持久等待和结构化工具结果。运行时可保存任务归属与交接，前端继续由 Cordis 插槽承载配置入口和会话视图。 [Pi Durable 前台子会话](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/test/examples/21-subagent-foreground.ts) · [Pi Durable 并行子任务](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/test/examples/42-parallel-children.ts)
