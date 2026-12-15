# Chat Trace 与自动化执行记录设计

状态 · 首版已实现，验证状态见 [功能清单](features.md)

## Goal

用户能从 Scheduled tasks 确认每次任务是否实际跑完，并从结果跳到对应聊天的一次执行。开发者能在同一个 Chat 的 Trace 标签查看模型、工具和团队交接如何得到这一结果。竞品对照见 [Trace 调研](trace-research.md)。

## Scope

### Chat → Trace

Trace 是 Cordis 的可选开发者视图。入口放在聊天标题区，打开后先显示当前会话的运行列表，默认选中最新一次。每条列出来源、状态、开始时间、耗时和可用 Token。点开可查看按顺序排列的模型步骤、工具结果、团队成员及其产物。工具行显示工具名称、耗时和结果状态。产物沿用 Library 的 ID。执行中的视图按生命周期变化刷新。

采用与现有聊天一致的视觉和会话导航。切换标签保留输入草稿。自动化历史在 Developer tools 未启用时仍能查看，并可打开其来源聊天。启用 Developer tools 后增加直接定位 Trace 的入口。

首版是只读运行诊断。选择历史行、搜索及刷新均不发起推理或工具调用。Host 使用字段允许名单，仅公开结构化状态和标准化错误原因。网络载荷、凭据、原始推理、工具输入输出和上游错误详情留在运行环境。进一步的步骤比较、脱敏导出和更细的运行时遥测留给后续迭代。

### Scheduled tasks → Run history

每张计划任务卡有 Run history。每次手动或定时触发产生独立记录，显示触发方式、计划时刻（定时才有）、实际开始与结束、状态、可公开的失败原因与来源聊天。Run now 被 Host 接受和模型正常完成是两个不同的状态节点。

| 状态 | 证据 |
| --- | --- |
| Queued / Starting | Host 已登记执行，正在创建源会话或提交任务 |
| Running | Pi Durable 已开始处理对应提交，Team 由持久任务开始记录确认 |
| Succeeded | 对应 `input` 提交结算为 `done`，可归属的收尾任务也已结束。Team 以负责人回复和编排终态为准。回复已提交时可单独标注该进度 |
| Failed / Stopped | 调度失败，或会话进入失败、用户停止终态。界面显示具体类别 |
| Interrupted / Unknown | 重启发现登记后未成功派发则标注中断。证据不足或旧记录用 Unknown |

暂停只停止未来的定时派发。删除计划任务后，原记录仍保留在账本中。已删除的来源聊天显示不可打开，执行终态仍取账本中的安全摘要。上线前核对现有删除语义。

## Implementation plan

1. **把请求和执行身份分开。** 在接受请求时持久记录 `requestId`、`submissionId`、收件时间和来源。普通聊天与自动化使用同一个 Pi Durable `admit` 路径。由 ohmyagent 分配稳定 Run ID，运行边界确认后再绑定原生的 `LiveRun.first`、`inputs` 和持久结算。原生 generation task ID 可随同一运行的步骤变化，作为步骤引用。每次 Team 执行绑定父会话的团队任务 ID，开始和终态记录补充时间与请求关联。一次共享运行中的多条输入共用一次用量。
2. **从 SQLite 证据做安全投影。** 使用公开的 `Storage.scanSubmissions`、`Conversation.entries` 及 `tx.task` 或 `scanTasks` 获取结算、条目和任务状态。以起止条目限定同一轮，凭原始 tool-call ID 或任务归属关联工具与 Team 子任务。模型用量取保存的 assistant usage，工具时长取 ToolResult 的 `durationMs`。Submission 没有开始和结束时间字段，耗时应依据任务记录或可靠事件，缺失显示空值。重试只有在确实有事件时逐项列出。Team 子任务只返回摘要与产物指针，保持现有的子会话可见边界。
3. **把自动化登记放到派发前。** 在现有偏好存储同一次原子更新内，按任务 ID + 计划时刻领取定时执行，推进 `nextAt` 并写入带独立 UUID 的执行记录。手动触发使用独立身份。SQLite 会话创建时原子绑定该 UUID，发送复用 UUID 作为幂等请求键。Host 重启后，先按会话绑定及原生提交恢复已开始的执行，再处理新的触发。登记存在但没有已接纳提交时，记录中断。缺少明确证据时保持 Unknown，禁止仅凭记录缺失重新派发。首版上限为每任务最新 100 条已结束记录，处理中记录独立保留，界面标明历史范围。
4. **先交付一条闭环，再加深检查。** 首个纵切片是 Automation Run history → 来源聊天 → 对应 Trace。之后加入直接从 Chat 浏览的步骤明细、工具与 Team 产物关联。两个入口用同一个运行投影。列表分页并按结构返回摘要，服务端核对源会话归属及可见性。
5. **区分旧数据和新增记录。** 旧聊天可以用已有时间戳、原生条目边界与提交状态重建基础时间线，标明 Reconstructed。只有 `lastSession` 的旧自动化可展示“旧版记录”链接，时间和触发原因保持未知，其终态仅在找到可归因的持久提交时填充。

## Files to touch

- `packages/protocol` 定义运行引用、Trace 摘要和自动化记录。
- `packages/pi-adapter` 记录接受提交与 Team 任务绑定，构建只读运行投影。
- `apps/server` 写入自动化派发日志、恢复跨存储引用及供前端读取。
- `apps/web/src` 添加可选 Cordis Trace 与任务运行历史，并复用 Library、Chat 定位和现有主题。
- `tests` 通过真实模型与工具验证来源关联、状态和重启后的读取。

## VERIFY

实现时登记 F09、F10，并在验证器中分别映射测试命令。运行 `npm run check`、`npm run lint`、`git diff --check`，再执行 `npm run verify:feature -- F09`、`npm run verify:feature -- F10` 和现有 `npm run verify:feature -- F02`。

- 自动化测试覆盖定时领取去重、连续手动触发、启动失败或 Stop、旧版 lastSession 和计划删除后的查阅。分别在创建会话前、创建后提交前、提交后账本更新前中断 Host，检查恢复与去重。会话已创建时仍显示 Starting。进入派发及结算后的状态必须由对应证据推进。
- Trace 测试覆盖两轮聊天、一个真实工具调用及一组 Team 交接。核对 ID、耗时和来源；同一执行能从两个入口到达同一 Trace。刷新后证据一致，读取历史前后模型与工具调用计数不变。
- 增加焦点、草稿、窄屏与安全投影验收。确认工具参数、提示、推理和密钥不出现在 Trace API 的响应中。

## References

- [DeepSeek Inspector Profile](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/experimental/inspector-profile/README.md)
- [Pi-Harness 运行历史](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/CHANGELOG.md#L970-L1012)
- [Hermes Cron 执行记录](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#execution-history)
- [Pi Durable 会话与任务](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md)

## 首版运行契约

- **Automations → Run history** 随时可用。手动运行可用于已暂停的计划，不会更改下一次定时时间。历史每页 25 条。
- **Settings → General → Developer tools**（默认开启）可控制 Chat Trace 和运行记录的 View trace 入口。会话切换标签时保留输入草稿。产物按 Library ID 打开原有预览。
- 运行列表分页，所选运行展示实际记录的 Token 合计（含 Team 与 `delegate_agent` 子代理展开步骤的汇总）。模型和工具步骤使用保存的 Pi 消息及其耗时；Guardrail 触发记录投影为 `guardrail` 步骤并支持按类型筛选。
- 支持通过 Trace 面板 `Export` 按钮或只读端点 `GET /api/sessions/:id/trace/export?run=<id>&format=jsonl|json` 下载脱敏轨迹（零模型/工具调用），并支持通过 `Settings → General → OpenTelemetry (OTLP) export` 或 `OTEL_EXPORTER_OTLP_*` 环境变量异步上报 OTLP/HTTP Span。操作指南见 [使用手册](guardrails-and-observability-guide.md)。
- 历史终态由已保存的提交和任务结果支撑。早期仅有 `lastSession` 的记录使用 Unknown。未接纳的恢复记录使用 Interrupted，避免重新派发可能已经产生副作用的任务。
