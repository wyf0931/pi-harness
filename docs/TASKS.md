# 任务与验收顺序

当前优先项为 **F03 工具审批**，状态为 `pending`。接手时以 [PROGRESS.md](PROGRESS.md) 确认工作树，以 [功能清单](features.md) 确认状态与验收命令。以下顺序用于选择下一项，独立任务可按 [并行开发与发布](git-workflow.md) 并行开发，验收记录逐项更新。

## 1. 工具审批（F03）

交付一个 Web 用户闭环。需要确认的工具调用在产生副作用前等待决定，界面显示 Workspace、调用动作、目标和安全参数摘要。决定附着于同一调用及其最终参数。

验收覆盖：

- 同意后执行，拒绝或超时后退出等待。用受控工作区中的可检查副作用验证执行次数。
- 重启 Host 后可继续处理同一待审批请求。重复或并发提交决定只生效一次。
- 中断发生在工具副作用边界时，如缺少可靠结果则显示“结果未知”。恢复流程保留该状态。
- 补齐 `npm run test:approval` 并注册 F03，再用 `npm run verify:feature -- F03` 记录证据。

[Issue #4](https://github.com/wyf0931/pi-harness/issues/4) 的工具访问策略与运行预算各自有独立验收。实现依据见 [Issue 审查](issue-review.md)。

## 2. 观察与会话操作

按 [Issue 审查](issue-review.md) 选取独立交付项，入场时登记功能 ID 和验收命令。

| 顺序 | 交付项 | 可验证结果 |
| --- | --- | --- |
| 2a | Trace 诊断与用量 | 从稳定 Run ID 查证已记录的尝试、耗时和用量。缺失信息可见并可解释。 [Issue #3](https://github.com/wyf0931/pi-harness/issues/3) |
| 2b | 工具访问策略 | 工作区和 Profile 的工具/MCP 范围在发现及执行时一致，覆盖直接与嵌套调用。 [Issue #4](https://github.com/wyf0931/pi-harness/issues/4) |
| 2c | 命名检查点和会话分支 | 从指定消息锚点派生独立会话，可核对来源、继承的上下文及配置。 [Issue #5](https://github.com/wyf0931/pi-harness/issues/5) |
| 2d | 验证证据，再做回归基线 | 通过已登记验证命令写持久证据。基线和对比建立在可比的验证结果上。 [Issue #6](https://github.com/wyf0931/pi-harness/issues/6) |

`Continue`、忙时输入、上下文压缩、`Rerun`、只读回放与运行预算在 Issue 审查中分别定义。主题令牌和独立视觉见 [Issue #1](https://github.com/wyf0931/pi-harness/issues/1)，品牌资产见 [Issue #2](https://github.com/wyf0931/pi-harness/issues/2)。 [能力术语表](capability-terminology.md)
