# Evaluations / Harness² 评估模块设计审查

> 审查日期：2026-12-16  
> 状态：结论记录，尚未实施调整  
> 范围：`packages/pi-adapter/evals.ts`、`eval-judge.ts`、`eval-datasets.ts`、`apps/server/evals.ts`、`apps/web/src/EvaluationsPage.tsx`、`EvalCompareTab.tsx`、`SaveToEvalDialog.tsx`、`ReplyActions.tsx`，以及 `docs/PROGRESS.md` 中 #91–#98 / F46–F47 的实现记录。基于代码静态审查，未做运行时验证。

## 1. 现状：模块由什么组成

产品中称为 **Evaluations（评估）**，“Harness 进化”对应 #98 的 **Propose–Probe–Compose** 闭环。当前实现分为五层：

| 层 | 实现 |
| --- | --- |
| 样本来源 | 手动建 Case；从会话回复 / Trace 一键 `Save to eval`；从点赞/点踩反馈收件箱导入；JSONL/CSV；HuggingFace 数据集与内置 Benchmark 模板 |
| Grader | `deterministic`（contains / not_contains / regex / json_schema / shell command）、`trajectory`（必需与禁用工具、零工具错误、最大轮次、时长、token）、`outcome`（文件存在 / 内容 / 命令退出码 / git diff 摘要）、`llm_judge`（bool / score / choice）；可复用 Grader 预设库 |
| 执行 | 隔离内部会话（不污染侧栏）、trials、并发、token/成本/时长预算、`none` / `temp_copy` / `git_worktree` 隔离、Matrix 实验（Profile/Team × Model）、Host 重启恢复 |
| 结论 | `passRate`、`pass@k`、`pass^k`、P50/P95 延迟、token 与成本、人工逐用例覆写与 Human–Judge 一致率、Baseline、双运行并排对比、Pairwise LLM Judge |
| 优化 | 从失败 Run 生成 Profile 指令改进提案（Propose）→ 以 `instructionsOverride` 跑 Probe → Apply / Save as new Profile（Compose）→ 写入 Reflection Log |

## 2. 它解决什么问题、价值定位

评估本身不产生价值，它服务于三个具体决策：

1. **这次改动能不能采用**：修改 Profile 指令、换模型、加 Skill/工具后，原来能完成的任务是否回归。对应 Baseline + 对比 + `pass^k`。
2. **失败是系统性的还是偶然的**：同类任务反复失败说明问题在指令、工具、Skills 或上下文工程。对应 trajectory / outcome grader + 失败报告。
3. **优化有没有效、代价多大**：改指令后通过率提升多少、token 和延迟增加多少、人工判断是否同意 Judge。对应 Compare、Pairwise、人工校准、预算。

它不应是刷 GSM8K 榜单；对本地优先、多 Agent、带工作区与沙箱的工作台，真正重要的是**少量高价值黄金用例做回归门禁和行为诊断**。当前骨架方向正确，但“用起来形成闭环”这一半没有接上。

当前能评的维度：最终答案、执行轨迹（工具/轮次/错误/成本）、工作区产物（文件/命令/diff）、主观质量（LLM Judge）。  
当前基本没评的维度：安全与护栏遵守（tripwire、审批请求是否正确、是否越界写文件）、澄清/拒答行为、记忆与上下文质量、Skill 发现与使用、委派与 Team 协作正确性、多轮鲁棒性、真实用户满意度。

## 3. 当前设计中的具体问题

### A. 正确性问题（会给出错误结论，优先修复）

1. **`skipped` 和零 Grader 会被判为通过。** `evals.ts` 中用例状态聚合为 `hasError ? 'error' : hasFailed ? 'failed' : 'passed'`。Judge 无凭据或模型不可用时返回 `skipped`，既不算 error 也不算 failed，用例直接变成 `passed`。更严重的是 `from-session` 导入时，如果会话未使用工具，`defaultGraders` 为 `[]`，该用例永远 100% 通过——评估在“假装成功”。
2. **`compareRuns` 只看 `trialIndex === 0`。** 多 Trial 的 `pass@k` / `pass^k` 在对比中完全丢失，1/5 稳定通过和 5/5 通过比出来一样。
3. **数据集任意增删导致历史基线全部不可比。** 增删一个 Case 都会 `dataset.version += 1`，`compareRuns` 直接判定整个比较不可比；迭代中不断补用例会让 Baseline 机制几乎不可用。应按 Case 集合做差异比较，而非全局版本号一刀切。
4. **`passRate` 分母包含 `error` / `stopped`。** `completed` 包含出错和停止的用例，`errored` / `stopped` 又不计入 `failed`，指标语义混乱；Human–Judge 一致率也把 `error` 当作 `failed` 参与计算，被基础设施故障污染。
5. **Judge 的 token 混入被测 Agent 的 `totalTokens` / `costUsd`。** 基线对比的 token 和成本随 Judge 配置变化而漂移，而可比性检查不检查 `judgeModel` 是否变化。
6. **默认隔离是 `none`。** `StartRunDialog` 默认 `isolation: 'none'`；`deterministic.command` 与 `outcome.command` Grader 直接在真实工作区执行 shell。编码类评估与带命令断言的评估默认会污染用户工作区，与文档中“零污染”的说法不一致。

### B. 可复现性问题（评估结果无法归因）

7. **Harness Snapshot 只是记录，不是执行依据。** `launchRunner` 调用 `resolveTarget(run.harness)` 时按**当前** Profile 实时解析，仅靠 `instructions !== activeTarget.profile.instructions` 的字符串比较决定是否套用 override。工具、Skills、MCP、上下文配置在 Run 创建后变化（或重启恢复）时，Run 实际测的不是快照中的 Agent；对比页却仍展示 “Harness Snapshot Diff”，造成误导。
8. **Case 没有环境 fixture。** `outcome` 与 `fileContains` 依赖运行那一刻的工作区状态，`temp_copy` 复制的是当前可变工作区；同一 Case 今天过、明天不过可能只是仓库变了，不是 Agent 变了。
9. **从会话导入丢失上下文。** 只带 `prompt + output + toolsUsed`，不带当时的 Profile 指令、模型、Skills、工具参数、错误/护栏事件、附件与文件变化；`context` 字段几乎不会自动填充。点赞的回复还把 **Agent 自己的输出**当作 `expectedOutput`，之后用 Judge 评其他模型时形成自我参照偏差。

### C. 优化闭环问题

10. **Propose 只改 Profile 的 instructions。** 只能针对 `profile`，不能改 Team 工作流、Skills、工具集、记忆、模型选择；而真实问题大量在工具/Skill/上下文，纯追加指令容易变成越写越长的补丁式提示词。模型不可用时还会静默走模板 fallback。
11. **训练集就是测试集。** 失败用例来自该数据集，Probe 仍在同一数据集验证，Compose 记录的 `passRateDelta` 也来自同一数据集，多轮优化必然过拟合，需要 dev / holdout 划分。
12. **Probe 和 Compose 没有门禁。** Probe 跑完无论结果好坏（甚至全 error / stopped）都把提案标为 `probed`；Compose 在 `proposed` 状态、没有 Probe、或 Probe 倒退时都能直接 Apply。Apply 之后没有 Profile 版本绑定，也没有一键回滚。
13. **Propose 的信号太薄。** 只拿到失败用例的输出和 grader reason，拿不到 Trace 中的工具错误详情、护栏触发、轮次/token 异常、委派记录；优化器看不到“为什么失败”，只看得到“没通过”。
14. **Reflection Log 是只写的。** 沉淀了失败尝试与理由，但下一次 Propose 不读取，无法避免重复提出已经失败过的修改。

### D. 与产品其他部分的连接缺失（闭环真正的缺口）

15. **没有任何自动触发。** 修改 Profile / Team / Skill、换模型、发布前都不会自动跑回归，只能在 Evaluations 页面手动点击 Run。评估结果不阻止任何决策，闭环断在这里。
16. **没有失败信号收件箱。** 点踩、护栏 tripwire、工具连续报错、审批被拒、上下文溢出、用户 fork 重跑或手动改结果——这些最有价值的真实失败信号，目前只有点赞/点踩被 `feedbackCandidates` 扫出来，还需人工到另一个弹窗导入；没有分诊状态、根因标签、转任务、关联原会话入口，护栏与工具错误甚至没有进入评估信号。
17. **评估结论不回写运行时。** 没有核心用例发布门禁、质量看板或告警，也没有把高价值 Case 作为运行时冒烟回归。
18. **性能问题。** `feedbackCandidates()` 每次请求全量扫描所有会话并对每条消息做 snapshot；`listRuns()` 每次完整读取每个 Run 文档（含全部输出）。数据一多评估页会明显变慢。Matrix 实验也只是并列 Run，没有聚合榜单视图。

## 4. 调整方向

### P0：先让评估不说谎、不伤工作区（可作为短期任务完成）

1. 重定义用例状态聚合：零 Grader 不能通过；`skipped` judge 不算通过（标 `incomplete` 或 `error`）；通过率分母剔除 `error` / `stopped`；一致率只统计真正有自动判定的用例。
2. `trajectory` / `outcome` / `command` 类 Grader 强制要求非 `none` 隔离，`none` 仅允许纯文本断言；`StartRunDialog` 检测到这些 Grader 时默认切到 `temp_copy` 或 `git_worktree`。
3. 冻结快照：Run 创建时把 Profile / Team / Skills / 工具 / 指令 / 模型配置完整快照进 Run，执行时按快照解析，并记录 Profile 修订号；移除基于字符串比较的 `instructionsOverride` 启发式。
4. 指标分离：`judgeTokens` / `judgeCost` 独立字段；`compareRuns` 把 `judgeModel` 纳入可比性检查；对比使用全部 Trial 的 `pass@k` / `pass^k`；把“数据集版本”改为逐 Case 差异（新增 / 删除 / 变更），不再因新增一个 Case 让全部历史失效。
5. `listRuns` 改为摘要索引分页；`feedbackCandidates` 改为按反馈索引查询或延迟加载。

### P1：把“进化闭环”真正闭合

6. **收件箱优先**：新增一等公民的 Failure Inbox，聚合点踩（带原因）、护栏触发、工具错误、审批拒绝、中断/预算熔断、人工 Review 改动；支持分诊状态、标签、关联原会话 Trace、一键转 Case。
7. **Case 结构化**：`tags`、`severity`（核心冒烟 / 一般）、`split`（dev / holdout）、`fixture`（工作区种子文件或 setup 命令）；从会话导入时冻结当时的指令 / 模型 / 工具 / Skill 快照与上下文，而不是把模型自己的输出当期望。
8. **自动回归门禁**：Profile / Team / Skill / Model 变更后自动跑 `severity=core` 的 Case；P0 核心集倒退时阻止保存/发布或强提示；支持定时巡检。Compose 也必须走同一门禁并在 holdout 上复核。
9. **Propose 升级**：支持指令 / Skills / 工具集 / 记忆四个可调面；输入包含 Trace 中的工具错误、护栏事件、成本异常与 Reflection Log；强制先 Probe 才能 Compose，且只有 dev 提升 + holdout 不倒退才允许 Apply；Apply 生成 Profile 修订并支持回滚。

### P2：让评估可运营

10. Judge 校准视图（按 Grader 统计一致率、sampling 与 rubric 版本）；Judge 结果缓存。
11. Matrix 聚合 Leaderboard（通过率 / `pass^k` / P95 / 成本，按目标聚合排序）。
12. 重组页面信息架构为三段式：**信号（Inbox / Datasets）→ 回归（Runs / Baseline / Compare / 门禁）→ 优化（Proposals / Reflections / 回滚）**。当前 Proposals 藏在 Compare 页签且入口过深，与“进化”定位不匹配。

## 5. 总结

当前实现把评估的“工具零件”做得相当齐全（Grader、隔离、预算、基线、多 Trial、人工校准、Propose–Probe–Compose），但本质上仍是一个**需要人主动打开、主动点击、结论只给人看的手动实验台**，并且存在以下会直接误导结论的问题：

- `skipped` 与零 Grader 判通过；
- 默认不隔离开真实工作区；
- 对比只看单 Trial；
- 历史基线易失效；
- 优化在训练集上自证；
- 快照不参与实际执行；
- 评估与运行时、护栏、反馈之间没有触发与门禁连接。

它真正应承担的价值是：**把线上真实失败沉淀成少量黄金用例，在任何 Harness 变更时自动跑回归，用通过率、一致性、成本定量决定能不能改，并在失败聚类上提出可回滚的最小改动**。当前缺的不是更多评估功能，而是“失败信号 → 黄金用例 → 自动门禁 → 受控优化 → 可回滚”这条链路的数据模型和触发机制。
