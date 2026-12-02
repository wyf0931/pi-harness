# GitHub Issues 审查

审查于 2026-12-02。GitHub 上 #1–#6 均为开放议题。本页根据现有正文、本地功能验收及竞品一手资料细化范围和验收。启动顺序见 [TASKS.md](TASKS.md)，统一词义见 [能力术语表](capability-terminology.md)。下列拆分是仓库中的候选议题标题。编号引用现有 GitHub Issue。

| 现有议题 | 模糊点 | 建议 |
| --- | --- | --- |
| [#1 抽离 Web 主题并设计独立视觉](https://github.com/wyf0931/pi-harness/issues/1) | 组件令牌兼容性和品牌视觉评审各有完成条件，标题仍使用旧项目称呼 | 拆为「Web 主题语义令牌」和「ohmyagent 独立 Web 主题」，品牌标识交给 #2 |
| [#2 设计原创 Logo 与 favicon](https://github.com/wyf0931/pi-harness/issues/2) | 交付清楚，缺小尺寸和实装预览的检查位置 | 单独保留，补齐验收 |
| [#3 会话运行详情与只读回放](https://github.com/wyf0931/pi-harness/issues/3) | 现有文字把 F10 已交付内容和扩展诊断、历史回放混为一个完成项 | 登记 F09/F10 为基线，拆「Trace 诊断与用量」和「只读回放」 |
| [#4 工具与 MCP 治理、耐久审批和预算边界](https://github.com/wyf0931/pi-harness/issues/4) | 单次批准、访问策略和次数或费用上限属于不同决策 | 收敛成「工具审批（F03）」，拆「工具访问策略」和「运行预算」 |
| [#5 会话分支、检查点与安全恢复](https://github.com/wyf0931/pi-harness/issues/5) | `Recovery` 同时指进程恢复、继续、派生和重新运行；聊天锚点与文件还原也被放在一起 | 先做「命名检查点和会话分支」。将 Continue、忙时输入、上下文压缩、Rerun 各自验收，文件还原单独评估 |
| [#6 确定性评估、回归基线与运行对比](https://github.com/wyf0931/pi-harness/issues/6) | “评估”没有确定的输入与比较口径，持久证据和回归对比也有先后关系 | 先做「验证证据」，再做「回归基线和验证结果对比」 |

## #4 工具审批 · 当前可启动

- **工具审批（F03）**。在 Web 展示需要审批的单次工具调用，绑定最终调用参数和稳定的审批 ID。覆盖同意、拒绝、过期、Host 重启、并发决策。用可见文件写入或受控本地工具证明所批准的调用至多执行一次。进程在副作用边界中断时，界面能显示结果未知。验收命令登记见 [TASKS.md](TASKS.md)。
- **工具访问策略**。定义可信配置如何决定 Workspace 与 Profile 的工具/MCP 可见性和运行授权。以两个不同 Workspace 验证被限制的工具无法发现或执行，并验证直接调用、嵌套调用及出现拒绝时的解释。先明确同一调用在策略与审批两层如何判定。
- **运行预算**。以可信的单次运行计量为依赖。先选择工具调用次数或时长一种指标，在已定义边界阻止超限后的新一步并展示原因。Token 和金额各自定义计量与缺失值；金额在价格可归因时展示估算。

[Pi Durable 工具门控示例](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/test/examples/44-approval-gate.ts) · [Pi-Harness 策略引擎](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/policy/policy-engine.ts)

## #3 运行观测

- **Trace 诊断与用量**。F10 已提供稳定 Run ID、模型和工具步骤、已有 Token、团队交接与只读历史。下一项补实际记录的重试尝试与阶段状态，按可归因的运行展示用量；存在供应商价格证据才展示估算。验收需要两次不同结果的运行，以及历史刷新和 Host 重启后证据一致。刷新检查必须覆盖模型和工具调用计数。
- **只读回放**。从保存的事件按原顺序浏览一次运行，显示事件来源和证据完整度。验收区分齐全记录和旧数据的有限重建；浏览、筛选、前进和后退期间，模型和工具调用计数保持为零。Trace 导出可按需要另开，单独处理字段允许名单和敏感信息。Rerun 见 #5。

[本项目 Trace 设计](trace-product-spec.md) · [Pi-Harness ReplayService](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/replay/replay-service.ts) · [DeepSeek Harness Inspector](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/experimental/inspector-profile/README.md)

## #5 会话操作

| 候选议题 | 验收 |
| --- | --- |
| **命名检查点和会话分支** | 对已有消息/条目锚点命名。Fork 生成新 Session，可打开来源和锚点。测试原会话和文件保持原状，分支继承约定的上下文与配置 |
| **Continue** | 停止或边界中断后，由用户在原 Session 提交继续。测试它使用该会话最新已提交上下文、保留已完成工具的记录，且恢复状态清晰 |
| **忙时输入** | Follow-up 排入后续处理，Steering 在 Pi 支持的执行边界影响当前运行。验收区分两种输入的处理次序、取消和停止结果 |
| **上下文压缩** | 先展示真实压缩状态和最近一次结果。若开放手动触发，验收涵盖压缩后可继续对话、历史可查和失败反馈 |
| **Rerun** | 用户明确启动新的 Run，保存父 Run 引用。工具可能重新执行时，界面解释影响并再次走当前工具访问策略与审批。应覆盖已知失败和结果未知两种来源 |

进程重启后的任务恢复已有 F01 证据。文件快照和还原需单独定义授权、冲突及预览行为。 [Pi Durable 会话分支与失败恢复](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md) · [Hermes Checkpoints](https://hermes-agent.nousresearch.com/docs/user-guide/checkpoints-and-rollback)

## #6 验证与回归

- **验证证据**。从可信注册表显式运行一项已有检查，保存 Feature ID、可选 Run ID、源码版本、命令、退出码、时间和受限输出。验收覆盖通过、失败、取消以及重启后查阅。继续由验证器维护功能状态；查看证据只读。
- **回归基线和验证结果对比**。选取一条合格证据作为基线。按相同的检查定义和可比的执行条件展示差异；命令改变、缺失结果或上下文不相同时展示原因。验收覆盖已有基线、无基线和不可比结果。模型评判独立评估。

[本项目验收脚本](../scripts/verify-feature.mjs) · [Pi-Harness EvaluationService](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/evaluation/evaluation-service.ts) · [Pi-Harness RegressionService](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/src/main/harness/regression/regression-service.ts)

## #1、#2 主题和品牌

- **Web 主题语义令牌**。收敛颜色、字型、间距及控件状态的公共语义。既有深浅色及 Warm canvas 通过同一入口，受控的 Cordis 组件可消费公共令牌。验收包含聊天、工具、导航与焦点状态。
- **ohmyagent 独立 Web 主题**。在令牌可消费后交付可选主题和应用截图。检查浅色、深色、宽窄屏及键盘焦点。用 F02 验证选用主题后的主流程。
- **ohmyagent 品牌标识与 favicon**。保留 #2 的可编辑矢量、单色及 16/32px 输出。实装后检查侧栏、浏览器标签页和 README；同时查看默认浅色、深色及 Warm canvas 的小尺寸可辨性。

[界面文案与操作指南](ui-copy.md) · [Web 设计](DESIGN.md)
