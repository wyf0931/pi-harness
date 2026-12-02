# Trace 与自动化执行历史

## 公开产品设计

| 产品 | 核对结果 |
| --- | --- |
| DeepSeek Harness | 可选 Developer tools bundle 将 Statistics 加在 Chat 和 Trajectory 旁边，提供轮次和步骤的耗时、上下文、缓存和工具指标。Session Inspector 提供可分页的事件与 Chat 分组，支持从步骤定位原始节点。NodeJS Inspector 属于另一块调试面板，启用后可执行本地代码并采集未脱敏的网络内容。 [Inspector Profile](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/experimental/inspector-profile/README.md) · [Statistics](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/experimental/client-ui-stats/README.md) · [Session Inspector](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/experimental/session-inspector/README.md) |
| Pi-Harness | Control Plane 合并实时观察和从 Pi 会话重建的历史。Runs 是归因单位，关联模型、Token、成本、步骤和派生事件。追加的 Run Compare、诊断、保留策略和事件上限适合在基础归因稳定后扩展。 [发布记录与运行历史](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/CHANGELOG.md#L970-L1012) |
| Hermes Agent | Cron 在派发前登记每次执行，单独保存计划触发时刻，有明确的终态和可查询的运行历史。重启后的不确定执行保留作审计，消息交付与执行结果独立记录。 [Cron execution history](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#execution-history) |

## ohmyagent 的设计建议

- **会话层。** 从 Chat 旁进入只读 Trace，先看运行和状态，再展开同一轮的工具、模型和产物证据。以持久会话数据作为重启后的依据，实时状态复用现有会话通道。展示可归因的耗时与用量，缺少证据的指标使用空状态。 [能力审查与 Pi Durable 对照](competitive-capability-audit.md)
- **自动化层。** 在任务内展示运行历史，区分定时与手动触发，显示开始时间、可知的结束与状态，并链接已创建的会话。派发成功和会话执行成功分开判断。重启后通过底层会话证据确认结果，缺少会话关联的未结案记录标记为中断。 [Hermes Cron 的派发与历史](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#execution-history)
- **首版边界。** 借鉴 Inspector 的入口和信息层级。Host 仅投影必要的运行元数据，避免把网络头、凭据、原始提示与调试执行能力暴露给浏览器。后续可在运行身份稳定后补比较、保留策略和脱敏导出。 [DeepSeek Inspector 捕获边界](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/experimental/inspector/README.md)
