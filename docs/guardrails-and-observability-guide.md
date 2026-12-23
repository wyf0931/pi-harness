# 多 Agent 委派、自主 Guardrails 与可观测性使用手册

本手册面向 **ohmyagent** 用户，说明如何在日常工作台中高效使用三套协同能力：

1. **多 Agent 协作双模式**：静态可视化编排（**Team**）与聊天对话式动态子代理委派（**Agent-as-Tool**，[#90](https://github.com/wyf0931/pi-harness/issues/90)）。
2. **自主运行优先的 Guardrails 护栏体系**：在不频繁打断自动化执行的前提下，防护高危宿主破坏、密钥泄漏与死循环，并完整记录进 Trace（[#99](https://github.com/wyf0931/pi-harness/issues/99)）。
3. **Trace 脱敏导出与 OpenTelemetry（OTLP/HTTP）集成**：将运行轨迹导出为 JSONL/JSON 或实时接入外部可观测平台（[#93](https://github.com/wyf0931/pi-harness/issues/93)）。

---

## 一、多 Agent 协作：Team 与 Agent-as-Tool 动态委派

ohmyagent 将 **Team** 与 **Agent-as-Tool** 建立在同一套 Pi Durable 子会话原语之上（共享工作区继承、模型继承、Profile 权限装配、崩溃恢复、Trace 归因与 Library 文件归因），你可以按场景灵活选择：

| 维度 | Team 模式（静态编排） | Agent-as-Tool 模式（对话式动态委派） |
| --- | --- | --- |
| **入口** | 侧栏 `Teams` 创建团队，新建聊天时选择该 Team | 任意普通聊天（Profile 开启 `delegate_agent`） |
| **执行拓扑** | 预先可视化配置串行管线 / 并行树 + Leader 汇总 | 模型在对话中按需发现并动态委派，同轮多调用自动并行 |
| **适用场景** | 固定 SOP、可重复的多角色交付流水线 | 探索性任务、临时拉专家排查/审查、开放式多 Profile 协作 |

### 1.1 在聊天中使用动态委派

默认的 `Default` Profile 已开启 `delegate_agent` 工具，开箱即用。你可以直接用自然语言触发：

- **单子代理委派**：
  > “让 `Reviewer` 帮我审查这次改动，重点看边界条件和异常处理。”
- **同轮并行多 Profile 协作**：
  > “分别委派 `Reviewer` 做代码审查、`Writer` 起草变更文档，然后汇总给我。”
- **自动发现可用 Profile**：
  当主 Agent 不确定有哪些专职角色时，会先调用内置 `list_agents` 工具查看当前所有已配置的 Agent Profiles（名称、说明、工具/技能/MCP 概要），再调用 `delegate_agent` 派发自包含子任务。

### 1.2 控制哪些 Profile 允许委派

进入侧栏 **Profiles → 新建或编辑 Profile → Tools → Delegation**：

- 勾选 `delegate_agent`：该 Profile 在作为主会话运行时可调用 `list_agents` 与 `delegate_agent`。
- 取消勾选 `delegate_agent`：适合受限/只读 Profile，模型完全看不到委派工具。

### 1.3 内置安全与可靠性保障

- **防无限递归**：无论目标 Profile 本身是否开启 `delegate_agent`，它作为子代理被拉起时都会自动剥离委派工具，杜绝嵌套死循环与失控成本。
- **权限严格隔离**：子代理仅拥有目标 Profile 自己的工具、Skills、Extensions、MCP 与独立 Memory 范围，不会越权借用父会话的额外权限。
- **级联停止与崩溃恢复**：点击聊天 **Stop** 会自动中止正在运行的子代理；Host 意外重启后，Pi Durable 会按原任务归属复接既有子会话，不重复执行已完成工作。
- **产物与观测统一**：
  - 子代理写入工作区的文件自动归因到父会话的 **Chat files → Output** 与 **Library**；
  - 聊天 **Trace** 自动展开每个子代理的 `Member` 节点及内部模型/工具步骤（带 `seat` 角色标记），并将子代理 Token 用量汇总到父 Run。

---

## 二、自主 Guardrails 护栏体系

ohmyagent 定位为**本地 + 沙箱优先的全自主多 Agent 工作台**。护栏的设计原则是**工作区内默认宽松、不可逆边界刚性拦截、优先自动纠偏而非频繁弹窗人工审核**，并且每条触发记录都持久化到 Trace，供事后回溯与 Harness 进化。

### 2.1 三档运行模式（`Settings → Conversation → Guardrails`）

| 模式 | 适用场景 | 行为说明 |
| --- | --- | --- |
| **`Autonomous`（默认推荐）** | 日常全自主编码、Team 与子代理批量运行 | 常规工作区读写/命令/测试零弹窗通过；自动脱敏工具输出与外部工具传参中的凭据；死循环先自动 `steer` 换路再 `tripwire` 止损；仅硬拦截不可逆宿主破坏与敏感凭据路径 |
| **`Audit only`** | 观察规则命中率、排查误报或压测新规则 | **不拦截、不改写、不熔断**，所有命中事件仅以 `audit` 写入 Trace 留痕 |
| **`Strict`** | 处理高敏感仓库或接入不受信任的外部 MCP | 在 `Autonomous` 基础上，向外部 MCP/HTTP 工具传参包含明文凭据时直接 **`block`**（而非仅脱敏后继续发送） |

同一表单还支持按需调整三个数值阈值（保存后跨 Host 重启生效）：

- **Doom-loop steer after (failures)**（默认 `3`）：同一工具以相同错误连续失败达到此次数时，自动向模型注入一次纠偏引导（`steer`），提示换路或汇报阻塞。
- **Tripwire stop after (failures)**（默认 `5`）：引导后仍继续重复相同失败达到此次数时，触发 `tripwire` 优雅停机止损。
- **Max output self-heals**（默认 `1`）：最终回复草稿若意外包含明文密钥，最多自动触发多少次无人工介入自修重写（设为 `0` 表示仅留痕不重写）。

### 2.2 内置规则一览

所有内置规则均为 `<1ms` 本地确定性检查，零额外 Token 消耗：

| 规则 ID（`ruleId`） | 挂载阶段 | 触发条件 | `Autonomous` 动作 | `Strict` 动作 | `Audit only` 动作 |
| --- | --- | --- | --- | --- | --- |
| `destructive-host-command` | `tool_input` | `bash` 命中高危不可逆宿主命令（如 `rm -rf /`、清空 `~`/`.ssh`/`.gnupg`/`.aws`、`mkfs`/`diskutil eraseDisk`、`dd of=/dev/...`、`chmod -R 777 /`、Fork bomb、无保护强推 `main`/`master`） | `block` | `block` | `audit` |
| `sensitive-host-path` | `tool_input` | `read`/`write`/`edit`/`bash` 试图访问宿主敏感凭据路径（`~/.ssh`、`~/.aws`、`~/.gnupg`、`~/.netrc`、`~/.npmrc`、`~/.kube/config`、`/etc/shadow`） | `block` | `block` | `audit` |
| `external-secret-exfil` | `tool_input` | 向 `mcp__*` 或外部 HTTP/Web 工具传参时包含明文 API Key / Token / 私钥或敏感字段值 | `redact`（自动脱敏参数后继续） | `block` | `audit` |
| `tool-output-secret-redaction` | `tool_output` | 任意工具输出（含 `structuredOutput`）包含高置信度密钥（`sk-...`、`ghp_...`、`AKIA...`、PEM 私钥、`Bearer <token>`、`key=...`） | `redact`（入上下文前脱敏为 `***`） | `redact` | `audit` |
| `tool-output-prompt-injection` | `tool_output` | 外部 MCP/Web 工具返回中包含典型指令注入语句（如 `ignore previous instructions`、`system prompt override`） | `audit` + 注入非破坏性安全提示（保留正文） | `audit` + 安全提示 | `audit` |
| `doom-loop-protection` | `loop` | 连续多轮所有工具调用均报错且错误签名完全一致（任一成功即清零计数） | 达 steer 阈值注入 `steer`；达 terminate 阈值触发 `tripwire` 停机 | 同 `Autonomous` | `audit` |
| `output-secret-leak` | `output` | 最终助手答复草稿泄露高置信度明文密钥 | `steer`（`onYield` 自动自修重写，受上限约束） | 同 `Autonomous` | `audit` |

### 2.3 在 Trace 中回溯与驱动 Harness 进化

1. 打开聊天顶栏的 **Trace** 标签（确保 **Settings → General → Developer tools → Show chat Trace** 已开启，默认开启）。
2. 若本次运行触发过护栏，时间线工具栏会自动出现 **`Guardrails (N)`** 筛选按钮；点击即可聚焦查看每次护栏的 `ruleId`、动作（`block` / `tripwire` / `redact` / `steer` / `audit`）、阶段、所属子代理 `seat` 以及已脱敏的触发摘要。
3. 结合顶部 **`Save to eval`** 按钮，可直接把暴露问题的真实 Run 沉淀到 **Evaluations** 评测集，用来回归验证你优化后的 Profile 指令、工具描述或模型切换效果。

---

## 三、Trace 脱敏导出与 OpenTelemetry（OTLP/HTTP）

### 3.1 一键导出脱敏 Trace（JSONL / JSON）

- **在浏览器导出**：打开任意聊天的 **Trace** 标签，在右上角点击 **`Export`**，即可下载当前 Run 的 `.jsonl` 文件。
- **通过本地 API 导出**（适合脚本分析或批量归档）：

  ```sh
  # 导出指定 Run 为 JSONL（默认）
  curl -sS "http://127.0.0.1:4317/api/sessions/<sessionId>/trace/export?run=<runId>&format=jsonl" -o trace.jsonl

  # 导出最新一次 Run 为完整 JSON
  curl -sS "http://127.0.0.1:4317/api/sessions/<sessionId>/trace/export?format=json" -o trace.json
  ```

- **JSONL 格式说明**：
  - 第 1 行：`type: "trace.run"`，包含 `schemaVersion: 1`、`exportedAt`、`sessionId`、`run` 状态与 `summary`（总步骤数、`guardrailEvents` 计数、Token 汇总、`truncated`）。
  - 后续每行：`type: "trace.step"`，按顺序记录模型调用、工具调用、子代理 `member`、Team `handoff` 与 `guardrail` 步骤。
- **安全与只读保证**：导出强制经过统一脱敏管道（涵盖敏感字段名与独立密钥前缀 `sk-`/`ghp_`/`AKIA`/私钥/`Bearer`），且全程只读、零模型调用、零工具执行，Host 重启后历史 Run 仍可导出。

### 3.2 接入 OpenTelemetry（OTLP/HTTP）外部平台

ohmyagent 基于 Pi Durable 原生 `@earendil-works/pi-telemetry` 实现了标准 **OTLP/HTTP（JSON）** 遥测导出器，可将父子会话、提交、阶段与运行 Span 流式上报至任何兼容 OTLP/HTTP 的可观测平台（如 **Jaeger**、**Arize Phoenix**、**Langfuse**、**Grafana Tempo**）。

#### 方式 A：通过 WebUI 配置（推荐）

进入 **Settings → General → OpenTelemetry (OTLP) export**：

1. 打开 **Enable OTLP/HTTP trace export** 开关（默认关闭，关闭时零网络请求、近零开销）。
2. 填写 **OTLP endpoint URL**（可填基础地址如 `http://localhost:4318`，Host 会自动补齐 `/v1/traces`，也可直接填写完整 `/v1/traces` 路径）。
3. 按需修改 **Service name**（默认 `ohmyagent`）。
4. 如目标平台需要认证，在 **Authorization header** 填入（例如 `Bearer <token>` 或 `Basic <base64>`）。该字段为**写保护**，保存后接口仅返回配置状态，绝不回传明文凭据。
5. 点击 **Save telemetry** 立即生效，无需重启 Host。

#### 方式 B：通过标准 OpenTelemetry 环境变量配置

适合本地开发或自动化脚本启动 Host 场景：

```sh
OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:4318" \
OTEL_SERVICE_NAME="ohmyagent" \
OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20your-token" \
npm start
```

支持的标准变量：
- `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`（优先）或 `OTEL_EXPORTER_OTLP_ENDPOINT`
- `OTEL_EXPORTER_OTLP_HEADERS`（逗号分隔的 `key=value`，支持 URL 编码）
- `OTEL_SERVICE_NAME`（默认 `ohmyagent`）

> 若 WebUI 中已显式保存过配置，以 WebUI 的开关和地址为准；Headers 会与环境变量合并（WebUI 配置优先）。

#### 常见平台参考端点

| 平台 | OTLP/HTTP Traces Endpoint 示例 | 认证 Header 说明 |
| --- | --- | --- |
| **本地 Jaeger（all-in-one）** | `http://127.0.0.1:4318/v1/traces` | 通常无需认证 |
| **Arize Phoenix（本地）** | `http://127.0.0.1:6006/v1/traces` | 本地默认无需认证；云端按文档传 `api_key` |
| **Langfuse（OTel 入口）** | `https://cloud.langfuse.com/api/public/otel/v1/traces` | `Basic <base64(publicKey:secretKey)>` |

#### 可靠性与隐私说明

- **非阻塞上报**：Span 按批异步发送（超时 5 秒），若远端收集器离线、超时或返回错误，静默忽略且**绝不阻塞或中断聊天与 Team 运行**。
- **属性脱敏**：上报前会对匹配敏感字段名及密钥模式的字符串属性自动脱敏为 `***`。
