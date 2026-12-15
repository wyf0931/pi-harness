# 项目参考

日常交接从 [AGENTS.md](../AGENTS.md) 进入。产品状态和验收证据由 [PROGRESS.md](PROGRESS.md) 与 [功能清单](features.md) 维护。

- Pi 参考快照 `7a534dd19c631df1e8788f807d61423406e9aa50`。Durable 文档与示例覆盖任务恢复、信号、子会话和工具门控。运行依赖以仓库锁文件为准。 [Pi Durable](https://github.com/earendil-works/pi/tree/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable)
- 模型配置遵循 [BYOK 决策](DECISIONS.md#byok)。参考仓库和验收时使用的模型均不构成厂商绑定。
- DeepSeek Harness 参考快照 `841f76d3c51966375ebed9b25512ebce4ac02079`。UI 插槽、Cordis 用法与视觉来源见源码和许可。 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079) [本仓库许可记录](../licenses/deepseek-harness.txt)
- 第三方证据留在 [竞品审查](competitive-capability-audit.md)、[Profiles 调研](agent-profiles-research.md)、[Teams 调研](agent-teams-research.md) 和 [Trace 调研](trace-research.md)。当前使用的词义见 [能力术语表](capability-terminology.md)。
- **本地参考仓库（coding worker 执行时可随时查阅，作补充信息）：**
  - Pi 源码：`/Users/scott/Documents/codes/opensource/pi`（快照 `7a534dd19`，与上文 Pi 参考一致；earendil-works/pi）。
  - DeepSeek Harness：`/Users/scott/Documents/codes/opensource/deepseek-harness`（快照 `841f76d3c5`；deepseek-ai/deepseek-harness）。UI/视觉参考如 `packages/client/ui-theme/src/client/AppearanceRow.tsx`（三卡片颜色模式）。
  - 竞品 pi-harness：`/Users/scott/Documents/codes/opensource/pi-harness`（快照 `77b20162`；wangmiaozero/pi-harness）。

## 协作约定

- **"uat ok" = 人工 UAT 确认完成。** 用户说 "uat ok"（或同义表述）即表示已人工验收通过。PM 自行核实对应改动已在 develop 落地后，直接关闭 issue 并更新状态，无需再次请示。关闭前以 develop 实际代码为准（避免旧 worktree 误判）；若代码未落地，如实说明并保持 open。
- **uat ok 后的发布流程。** 核实并关闭后：（可选）若相关代码尚未合入 develop 则先 merge；然后 push develop；再 merge develop→main（ff-only）并 push main。main 发布由本默契授权 PM 执行，不再仅限人工发布者。
- **现状核实以 develop 为准。** PM worktree 可能落后；判断完成状态、提交 issue 前先同步 develop。
- **本地文档更新及时 commit 并合入 develop。** 纯文档变更走 `--no-ff` 合入并推送；state/evidence 仍由验证器独占。
- **PM 不做具体开发。** 只接收需求、核实可行性、提交 issue（p0/p1/p2）与维护核心文档；产品代码改动交由开发侧。
- **上报 issue 保留用户截图。** 用户提供的截图作为需求 grounding 时，存入 `docs/issue-assets/` 并在 issue 正文/评论以仓库 raw 链接引用，避免开发过程信息失真。
