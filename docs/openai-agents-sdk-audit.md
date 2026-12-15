# OpenAI Agents SDK vs. pi-harness（ohmyagent）能力对标审查表

- **审查日期**：2026-12-15
- **审查基线**：`ohmyagent`（`pi-harness`）本地 `develop` 分支（`d3fadd8`） · 对照对象：**OpenAI Agents SDK**（`openai-agents-python` / `openai-agents-js` 官方核心原语与 2025–2026 扩展能力）
- **同源 CSV 文件**：[openai-agents-sdk-audit.csv](openai-agents-sdk-audit.csv)（UTF-8，可直接导入 Excel / Numbers / Notion 筛选）
- **状态口径**：`✅ 已支持` / `✅ 领先`（已合入 `develop`）、`⚠️ 部分支持`（存在边界缺口）、`📋 已立项`（已有开放 Issue 跟踪）、`❌ 缺失`（当前无实现且未立项）

---

## 审查摘要

经过 2026-12-15 密集交付（Agent-as-Tool `#90`、Profile Memory `#84`、全生命周期 Agent Evaluations `#91–#98`、自主 Guardrails `#99`、Tracing JSONL 导出与 OTLP 遥测 `#93`、Skills Registry `#89`、Bun 单文件 CLI `#80`），`ohmyagent` 在 **Pi Durable 崩溃恢复、忙时引导队列、可视化 Team + 动态子代理统一编排、本地长记忆、全生命周期 Eval 平台、自主护栏以及本地 Web 工作台交付体验** 上已具备显著优势。

当前仍需补齐的 **高价值真实缺口** 集中在：

1. **OS / 容器级 Sandbox 执行隔离**（`bash` 仍运行于宿主 `NodeExecutionEnv`，已立项 [#85](https://github.com/wyf0931/pi-harness/issues/85)）
2. **Structured Outputs（`output_type` JSON Schema 强约束输出）**（目前仅决策模型 F34 支持，已新立项 [#103](https://github.com/wyf0931/pi-harness/issues/103)）
3. **动态会话控制权 Handoffs（`transfer_to_<agent>`）**（已有 Team 与 `delegate_agent` 子代理，缺主会话控制权移交）
4. **运行预算熔断 & 工作区工具/MCP 隔离**（已立项 [#9](https://github.com/wyf0931/pi-harness/issues/9)、[#7](https://github.com/wyf0931/pi-harness/issues/7)）
5. **会话检查点/分支（Fork）& Git Worktree 并行开发**（已立项 [#5](https://github.com/wyf0931/pi-harness/issues/5)、[#86](https://github.com/wyf0931/pi-harness/issues/86)）
6. **运行时动态上下文注入与多模态图片直传**（[#88](https://github.com/wyf0931/pi-harness/issues/88)、[#68](https://github.com/wyf0931/pi-harness/issues/68)、[#70](https://github.com/wyf0931/pi-harness/issues/70)）

---

## 详细对标审查表（查漏补缺）

| 模块 | 功能（具体功能点） | OpenAI Agents SDK | pi-harness (ohmyagent) | 备注 |
| --- | --- | --- | --- | --- |
| 执行引擎与循环 | 标准 Agent Loop 与最大轮次限制（`max_turns`） | ✅ `Runner.run()` 内置循环与 `max_turns` | ✅ 已支持（Pi Durable GenerationTask + F35 独立 Chat/Team 轮次上限） | `Settings → Conversation` 可配，跨重启保留 |
| 执行引擎与循环 | 崩溃恢复与事务性持久化执行（Durable Execution） | ⚠️ 需借助 `RunState` 手动序列化或外部工作流引擎 | ✅ 领先（Pi Durable SQLite 事务、Host 重启自动恢复、幂等请求去重，F01） | 本地长时运行与崩溃恢复是核心优势 |
| 执行引擎与循环 | 瞬时错误自动重试与指数退避 | ⚠️ 依赖底层 HTTP 客户端重试 | ✅ 已支持（F40：可配最大重试、初始/上限退避、单次超时、聊天区实时提示） | 非瞬时鉴权/配额错误快速失败 |
| 执行引擎与循环 | 运行中引导（Steering）与排队追问（Follow-up Queue） | ❌ 无原生运行中队列坞与 Steer 注入 | ✅ 领先（F24/F25：忙时 Enter 切换 Steer/Queue、Durable 队列坞编辑/提权） | 适合长任务中途纠偏 |
| 执行引擎与循环 | 单次运行 Token / 费用 / 工具次数预算熔断 | ⚠️ 通过 Usage 统计与 `max_turns` 间接控制 | 📋 已立项（#9 / F14：普通会话预算待落地；Eval 已交付预算护栏 #96） | 建议复用 Eval 预算模型推进 #9 |
| Agent 定义与上下文 | Agent 静态指令、模型绑定与多 Provider 支持 | ✅ `Agent(instructions, model)`，支持 Responses/Chat/LiteLLM | ✅ 已支持（Agent Profile F05/F36、内置 + 自定义 OpenAI/Anthropic Provider F04） | Profile 跨工作区复用 |
| Agent 定义与上下文 | 动态指令与运行时依赖注入（`RunContextWrapper` / Dynamic Instructions） | ✅ 支持回调动态生成指令并注入类型化上下文 | ⚠️ 部分支持（静态 Profile 指令 + 自动注入 Skills/Delegation/Memory 提示） | 无通用运行时上下文注入；日期/时间见 #88 |
| Agent 定义与上下文 | 技能（Skills）、命令与社区扩展生态 | ❌ SDK 为纯代码框架，无内建 Skills/Extension 体系 | ✅ 领先（Skills 发现 + Official Index/`skills.sh` 应用内安装 #89、Slash 命令 F21/F22、Pi Extensions 桥接 F41） | 降低非代码配置门槛 |
| Agent 定义与上下文 | 结构化输出（`output_type` / JSON Schema 强约束与失败恢复） | ✅ 原生 Pydantic/Zod `output_type` + `invalid_final_output` 恢复 | 📋 已立项（#103；当前仅决策模型 F34 支持 `choice/score/bool`） | 优先用于 Profile / Team 交接与定时任务（P1） |
| 工具与协议 | 本地文件与 Shell 编码工具 | ✅ `ShellTool` / `ApplyPatchTool` | ✅ 已支持（`read`/`write`/`edit`/`bash`/`grep`/`find`/`ls`/`list_workspace_files`，F18） | 文件工具强制校验工作区边界 |
| 工具与协议 | 自定义函数工具与脚本编排（CodeMode） | ✅ `@function_tool` 自动生成 Schema | ✅ 已支持（Pi Extension `registerTool` + CodeMode QuickJS 64MB 沙箱编排 F17） | CodeMode 嵌套调用支持崩溃重放 |
| 工具与协议 | MCP（Model Context Protocol）客户端与延迟发现 | ✅ `MCPServerStdio` / `StreamableHttp` / `SSE` / `HostedMCPTool` | ✅ 已支持（stdio / Streamable HTTP 管理 F37 + `search_tools` 延迟发现 F19） | 暂缺 SSE 传输与按工作区隔离（#7） |
| 工具与协议 | Hosted 云端工具（内置 Web Search / File Search / Computer Use） | ✅ Responses API 原生 Hosted Tools | ❌ 缺失（需用户自行连接外部 MCP 服务） | 本地优先架构下可按需通过 MCP 补齐 |
| 工具与协议 | 多模态能力（生图 / 图片附件输入） | ✅ `ImageGenerationTool` + 多模态输入 | ⚠️ 部分支持（已支持生图辅助模型 F33；Chat/Team 图片附件直传模型待落地 #68/#70） | 建议优先完成 #68 |
| 多 Agent 协作 | 静态可视化团队编排（Sequential / Parallel Pipeline） | ⚠️ 需开发者手写 Python/TS 编排代码 | ✅ 领先（Team F06：串行管线/并行树可视化编辑、具名 Artifact 交接、Leader 汇总） | 适合固定 SOP 与团队交付 |
| 多 Agent 协作 | Agent-as-Tool 动态子代理委派（单调用 & 同轮并行） | ✅ `agent.as_tool()` | ✅ 已支持（#90：`list_agents` + `delegate_agent`，与 Team 共享 Pi Durable 子会话原语） | 支持防递归、崩溃恢复、Trace 展开与文件归因 |
| 多 Agent 协作 | 动态控制权交接（Handoffs：`transfer_to_<agent>`） | ✅ 原生 `handoffs` 移交主对话控制权与历史 | ❌ 缺失（仅支持子代理委派回传结果，不支持主会话移交控制权给另一 Profile） | 视多轮专家切换需求决定是否立项（P2） |
| 沙箱与隔离 | 脚本级内存沙箱 | ⚠️ 依赖 CodeInterpreter 或外部沙箱 | ✅ 已支持（CodeMode QuickJS WASM 64MB 内存隔离，F17） | 仅覆盖 CodeMode JS，不覆盖 `bash` |
| 沙箱与隔离 | OS / 容器级 Sandbox 执行隔离（文件/网络/快照/重建） | ✅ Sandbox Agents（支持 E2B / Daytona / Modal / Cloudflare / 自托管容器 + Manifest/Snapshot） | 📋 已立项（#85：当前 `bash` 运行于宿主 `NodeExecutionEnv`，无 OS 隔离） | **最高优先级安全缺口（P0/P1）**，优先验证 macOS 方案 |
| 沙箱与隔离 | Git Worktree 并行工作区隔离 | ❌ 无内置 Git Worktree 管理 | 📋 已立项（#86：Eval 已支持 `git_worktree` 隔离 #97，Coder 日常聊天待落地） | 可复用 Eval 的 worktree 隔离能力 |
| 沙箱与隔离 | 工作区工具白名单与 MCP 工作区隔离 | ⚠️ 由应用层构造 `Agent` 时自行控制 | 📋 已立项（#7 MCP 工作区隔离、F13 工作区工具白名单） | 当前以 Profile 粒度授权，缺工作区级策略 |
| 护栏与安全 | Tool Input / Output 自动护栏（防破坏 / 防泄漏 / 防注入） | ✅ `ToolInputGuardrail` & `ToolOutputGuardrail` | ✅ 已支持（#99：`ToolTask.beforeTool`/`afterTool` 拦截宿主破坏、凭据路径、外泄脱敏、注入提示） | 自主优先，`autonomous`/`audit`/`strict` 三档 |
| 护栏与安全 | Input / Output 护栏与自主自修（Self-Heal） | ✅ Input/Output Guardrails + Tripwire 熔断 | ✅ 已支持（#99：`GenerationTask.onYield` 输出防密钥泄漏自动自修；`redaction.ts` 全链路密钥脱敏） | 缺独立 Input Guardrail（本地单用户场景低优） |
| 护栏与安全 | 死循环检测与自动纠偏 / Tripwire 熔断 | ⚠️ 仅依赖 `max_turns` 硬停 | ✅ 领先（#99：`GenerationTask.afterTools` Doom-loop 检测，先 `steer` 换路再 `tripwire` 优雅止损） | 全自主运行关键稳定性保障 |
| 护栏与安全 | HITL 人工审批与暂停/恢复（`needsApproval` / `RunState`） | ✅ 原生 `needsApproval` + `RunState` 序列化恢复 | 📋 已立项（#4 / F03，基于 Pi Durable `beforeTool` `sleep` signal） | 建议降级为 Guardrail 极高危可选升级动作，不频繁打断自主运行 |
| 会话、记忆与状态 | 会话持久化与上下文压缩（Compaction） | ✅ `SQLiteSession` / `SQLAlchemySession` / Redis | ✅ 已支持（Pi Durable SQLite 会话持久化 + 自动 Compaction） | 原生事务一致 |
| 会话、记忆与状态 | 跨会话长期记忆（Long-term Memory） | ⚠️ 需接入外部 Memory 服务或自定义 Session | ✅ 领先（#84 / F45：Per-Profile 隔离、`deferred`/`direct` 模式、`local` Markdown+FTS5 与 `mem0` 双后端） | 具备完整 WebUI 管理与检索 |
| 会话、记忆与状态 | 会话检查点（Checkpoint）与分支（Fork） | ⚠️ 需手动复制 Session 历史 | 📋 已立项（#5 / F15；Pi Durable 底层已有 `fork()`，待接出 WebUI 与命名检查点） | 建议结合文件回滚评估 |
| 会话、记忆与状态 | 会话存储加密（`EncryptedSession`） | ✅ 内置 `EncryptedSession`（Fernet 加密） | ❌ 缺失（`sessions.sqlite` 明文存储；`preferences.json` 权限 `0600`） | 本地单用户场景低优，敏感部署按需评估 |
| 可观测性与 Tracing | 本地可视化 Trace 时间线与只读回放 | ✅ 依赖 OpenAI Hosted Traces Dashboard 或第三方平台 | ✅ 领先（F10 + #33/#34/#40/#41：本地零外发时间线、耗时分布、脱敏详情、子代理与 Guardrail 步骤展开） | 数据完全留存本地 |
| 可观测性与 Tracing | 脱敏结构化导出（JSON / JSONL） | ⚠️ 需自写 `TracingProcessor` | ✅ 已支持（#93：Trace 一键 `Export` + 只读 API 脱敏 JSONL/JSON 导出） | 零模型/工具调用，支持离线分析与分享 |
| 可观测性与 Tracing | OpenTelemetry（OTLP）开放遥测集成 | ✅ 支持自定义 `TracingProcessor` 对接 OTel / Langfuse / Arize | ✅ 已支持（#93：基于 `@earendil-works/pi-telemetry` 的 OTLP/HTTP 适配器，支持 WebUI 与 `OTEL_*` 环境变量） | 默认关闭零开销，远端异常非阻塞 |
| 生命周期钩子 | 细粒度运行与工具生命周期 Hooks | ✅ `RunHooks` / `AgentHooks` | ✅ 已支持（Pi Durable `beforeTool`/`afterTool`/`beforeRequest`/`afterTools`/`onYield`/`afterRun` + Pi Extension 桥接） | 支持持久化 Hook Task |
| 评估（Evaluations） | 评测数据集、多维 Grader 与 LLM-as-a-Judge | ⚠️ SDK 仅提供 Trace，评测需对接 OpenAI Evals 平台或第三方框架 | ✅ 领先（#92/#94/#96 / F46：本地 Datasets + HuggingFace/JSONL/CSV + 确定性/轨迹/结果/独立 Judge Grader） | 开箱即用，支持 Trace 与聊天反馈一键导入 |
| 评估（Evaluations） | 批量/矩阵回归、基线对比与 Harness 自动优化 | ⚠️ 依赖外部平台组装 | ✅ 领先（#91/#95/#97/#98 / F47：`pass@k`/`pass^k`、隔离运行、人工校准、基线并排对比、Harness² 递归优化） | 形成 Trace → Guardrail → Eval → Harness 进化闭环 |
| 语音与多模态交互 | 实时语音代理（Realtime / Voice STT & TTS） | ✅ 原生 Realtime Voice Agent（打断检测、低延迟语音） | ❌ 缺失 | 与本地编程工作台定位关联度低，暂不建议立项（P3） |
| 产品工作台与分发 | 独立 WebUI、交付物库、定时任务与单文件 CLI 分发 | ❌ 纯开发 SDK，无开箱产品界面 | ✅ 领先（Library 预览/Frontmatter/Mermaid、Chat Files、Scheduled Tasks、可插拔主题、Bun 单文件 `oma webui` #80） | 完整端到端本地 Agent 工作台 |

---

## 查漏补缺行动建议（按优先级）

1. **P0 / P1（核心架构与安全补齐）**：
   - 推进 **[#85 OS 级 Sandbox](https://github.com/wyf0931/pi-harness/issues/85)**：补齐 `bash` 与子进程的真实 OS/容器隔离，彻底夯实「本地 + Sandbox 全自主运行」定位。
   - 推进 **[#103 Structured Outputs（JSON Schema 输出契约）](https://github.com/wyf0931/pi-harness/issues/103)**：允许为 Profile、Team 成员交接节点与定时任务声明 JSON Schema，利用 `onYield` 自动校验并最多自修 1 次。
   - 推进 **[#9 运行预算](https://github.com/wyf0931/pi-harness/issues/9)** 与 **[#7 MCP 工作区隔离](https://github.com/wyf0931/pi-harness/issues/7)**：补齐普通会话的成本/权限边界。
2. **P1 / P2（开发流与交互完善）**：
   - 推进 **[#86 Git Worktree 并行开发](https://github.com/wyf0931/pi-harness/issues/86)**（可复用 Eval 已交付的 `git_worktree` 隔离能力）与 **[#5 会话检查点与分支](https://github.com/wyf0931/pi-harness/issues/5)**。
   - 推进 **[#68 图片附件直传模型](https://github.com/wyf0931/pi-harness/issues/68)**、**[#70 Team 附件完善](https://github.com/wyf0931/pi-harness/issues/70)** 与 **[#88 免 Bash 日期时间注入](https://github.com/wyf0931/pi-harness/issues/88)**。
   - **[#4 F03 人工审批](https://github.com/wyf0931/pi-harness/issues/4)**（已由 `p0` 调整为 `p2`）：收敛为 Guardrails 极高危规则的可选人工升级通道。
3. **P3（按需观望，暂不投入）**：
   - 动态控制权 Handoffs（`transfer_to_<agent>`）、`EncryptedSession` 数据库加密、Hosted Server-side Tools、Realtime / Voice 语音代理。
