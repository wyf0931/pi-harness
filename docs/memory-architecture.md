# Agent Profile Memory 架构与设计（Issue #84 / F45）

## 1. 背景与标杆调研

跨会话持久化记忆是长期编程与通用 Agent 的核心基础设施，但若处理不当极易带来四类问题：**上下文膨胀（Context Rot）**、**黑盒不可审（无法人工检查/纠错）**、**供应商锁定**与**多 Agent 记忆串扰**。

在设计 ohmyagent 的 Memory 体系前，我们对照了当前业界标杆产品的设计取舍：

| 标杆项目 | 核心范式 | 优点 | 需规避的短板 |
| --- | --- | --- | --- |
| **Claude Code (`MEMORY.md` + Anthropic Memory Tool + Tool Search)** | 文件系统即记忆 + 两层渐进式披露（Index → On-demand Details）+ `tool_search` 延迟加载 | 极低 upfront token 成本、人类可读可编辑、零上下文膨胀 | 纯目录扫描在大规模条目下缺少排序检索 |
| **OpenClaw** | Local-First Markdown（事实来源）+ 内嵌 SQLite FTS5 BM25 索引 | 零 Docker/云依赖、毫秒级本地检索、完全隐私可控 | 需兼顾中英文/代码标识符混合分词 |
| **Hermes Agent** | Per-Profile 独立目录与记忆命名空间 | 多长期 Agent 职责与记忆严格隔离，互不污染 | 目录化配置需提供统一 Web 管理界面 |
| **Letta (MemGPT)** | 显式受控的记忆读写工具（Agent 主动维护结构化记忆） | 边界清晰，避免无差别 dump 聊天记录 | 强依赖独立数据库服务 |
| **Mem0 / OpenMemory** | 成熟通用记忆层与标准 REST API v1 / MCP 生态 | 支持语义检索、跨工具共享与托管/自部署 | 不宜绑定为唯一后端，离线与零配置体验需兜底 |

## 2. ohmyagent Memory 架构

ohmyagent 综合上述标杆的最佳实践，采用 **可插拔后端 + Profile 级显式控制 + `search_tools` 延迟发现（渐进式披露）** 架构：

```text
Agent Profile (memory.enabled + memory.mode: deferred | direct)
      │
      ├─ enabled = false ──▶ 零内存工具注入、零提示词注入、运行时硬拒绝读写
      │
      └─ enabled = true
            ├─ mode = deferred（默认推荐）──▶ search_tools 按需发现加载 4 个记忆工具（零首轮 Schema 冗余）
            └─ mode = direct              ──▶ 首轮直接暴露 4 个记忆工具
                    │
                    ▼
        Host 受控记忆工具（snake_case 动宾命名）
          · search_memory  （Layer 1/2：返回 id/标题/分类/标签/摘要片段）
          · read_memory    （Layer 3：按 id 按需读取完整内容）
          · save_memory    （创建或更新记忆，标题同 Profile 内幂等更新）
          · delete_memory  （按 id 删除过期或错误记忆）
                    │  Host 从 Pi Durable ProfileScope 强制绑定 profileId（模型不可伪造）
                    ▼
        MemoryBackend 可插拔适配器（Settings → Memory 全局配置）
          ├─ local（默认，零配置）：<PI_DATA_DIR>/memories/<profileId>/*.md + MEMORY.md 索引
          │                      + <PI_DATA_DIR>/memory-index.sqlite（SQLite FTS5 BM25 + 中英文混合检索）
          └─ mem0（成熟方案集成）：Mem0 REST API v1（支持 Mem0 Platform 与本地自部署 OpenMemory）
                                 通过 agent_id = "ohmyagent:<profileId>" 与 user_id 隔离
```

### 2.1 渐进式披露与防冗余设计

1. **工具 Schema 零冗余**：开启 Memory 的 Profile 默认使用 `mode: 'deferred'`。四个记忆工具以 Pi Durable 原生 `deferred: true` 注册，并自动启用 `search_tools`（BM25 工具发现）。初始模型请求中 **不携带** 记忆工具的完整 JSON Schema；仅当 Agent 需要回忆或保存长期事实时，才通过 `search_tools` 按需加载并持久化到当前会话分支（跨上下文压缩与 Host 重启保留）。
2. **数据检索两层披露**：`search_memory` 仅返回精简卡片（`id`、分类、标题、标签与最多 240 字符的上下文摘要），避免单次搜索将大量全文倾倒进上下文；Agent 仅对相关条目调用 `read_memory(id)` 获取全文。
3. **关闭零开销**：未开启 Memory 的 Profile 不注册任何直接或延迟记忆工具，不注入任何记忆提示词，`search_tools` 也无法发现记忆工具。

## 3. 后端选型与配置方式

### 3.1 `local`（默认 · Local-First Markdown + SQLite FTS5）

- **事实来源**：`<PI_DATA_DIR>/memories/<profileId>/<entryId>.md`（带 YAML frontmatter 的人类可读 Markdown），同时自动维护 `<PI_DATA_DIR>/memories/<profileId>/MEMORY.md` 分类索引文件。用户可直接查阅或手工编辑 Markdown，下次检索时按 `mtime` 自动增量同步。
- **检索引擎**：`<PI_DATA_DIR>/memory-index.sqlite` 内嵌 SQLite FTS5（`unicode61` BM25 加权：标题 > 标签 > 正文）叠加中英文/标识符子串与 CJK bigram 评分，**零外部原生依赖**，同时原生兼容 Node >=22.19（`node:sqlite`）与 Bun 单文件产物（`bun:sqlite`）。
- **容量与边界**：单条内容上限 16,000 字符、标题 120 字符、最多 12 个标签、单 Profile 上限 500 条。

### 3.2 `mem0`（成熟方案集成 · Mem0 REST API v1 / OpenMemory）

- 在 **Settings → Memory** 中切换至 **Mem0 / OpenMemory (REST API)**：
  - **Endpoint URL**：默认 `https://api.mem0.ai`，亦可指向本地/自部署 OpenMemory 或 Mem0 服务（如 `http://localhost:8765`）；严格校验 `http(s)` 协议且禁止内嵌凭据、查询串与片段。
  - **User ID namespace**：默认 `local`，用于在共享 Mem0 实例中区分命名空间。
  - **API key**：持久化在 `<PI_DATA_DIR>/preferences.json`（文件权限 `0600`），接口响应仅返回 `mem0ApiKeyConfigured: boolean`，绝不向浏览器回传明文凭据。
  - **Timeout**：可配 1–60 秒（默认 10 秒）。
  - 提供 **Test connection** 连通性检测按钮，实时反馈 `Ready` / `Needs setup` / `Error`。
- **生态互补**：若用户希望直接以 MCP 协议挂载 OpenMemory MCP Server，也可继续在 **Plugins → MCP servers** 配置，与内置 Memory 后端互不冲突。

## 4. 权限边界、隔离语义与生命周期

- **Profile 强隔离**：
  - 创建普通会话及 Team 成员子会话时，Host 将 `{ profileId, memoryEnabled }` 写入 Pi Durable 会话级持久文档 `ProfileScope`。
  - 每次记忆工具执行时，Host 从会话 `ProfileScope` 解析 `profileId` 并校验 `memoryEnabled === true`。工具参数**不暴露** `profileId`，模型无法跨 Profile 探测、读取、修改或删除其他 Profile 的记忆。
  - `local` 后端通过 `PROFILE_ID_PATTERN` / `ENTRY_ID_PATTERN` 与 `resolve + relative` 路径边界校验彻底阻断路径穿越。
  - `mem0` 后端通过 `agent_id = "ohmyagent:<profileId>"` 隔离，并在单条 `get` / `update` / `delete` 时二次核验归属 `agent_id` 与 `metadata.ohmyagent_profile_id`。
- **生命周期与非破坏性开关**：
  - **关闭开关不丢数据**：在 Profile 编辑弹窗的 **Memory** 标签页关闭开关后，该 Profile 的新会话不再获得任何记忆工具或读写能力；历史已存记忆保留在后端，重新开启即可恢复，或在 **Settings → Memory** / Profile 卡片的 **Memories** 管理弹窗中主动编辑、单条删除或一键清空（需二次确认）。
  - **重命名 Profile 不丢数据**：记忆按不可变 `profile.id`（`default` 或 UUID）分区，修改 Profile 名称后记忆自动延续。
  - **已有会话隔离**：会话的 `memoryEnabled` 状态在会话创建时锁定于 `ProfileScope`，修改 Profile 开关影响新创建的会话，不会破坏历史会话的确定性重放与轨迹证据。
- **失败行为**：
  - Mem0 后端不可达、超时、鉴权失败或返回非 2xx 时，Host 绝不崩溃或阻塞聊天主循环；所有错误信息经脱敏过滤（抹除 API Key / `Token ...` / URL 凭据）后以工具错误结果返回给模型，并在管理界面以状态提示展示。

## 5. 管理与操作入口

1. **Per-Agent 开关与发现模式**：`Profiles → Edit / New profile → Memory` 标签页配置 `Enable persistent memory` 与 `Tool discovery`（`On-demand via search_tools` / `Always loaded`）。
2. **按 Profile 快速管理**：`Profiles` 卡片右上角 `Memories`（大脑图标）打开该 Profile 的专属记忆浏览器，支持搜索、按分类筛选、新增、编辑、单条删除与清空。
3. **全局后端与跨 Profile 管理**：`Settings → Memory` 统一配置后端（Local / Mem0）、测试连接，并切换任意 Profile 浏览与管理记忆。

## 6. 已知限制

- 首期提供 `local`（Markdown + SQLite FTS5）与 `mem0`（REST API v1）两套后端；本地向量嵌入（如 `sqlite-vec` / Ollama embedding）与后台自动摘要/Sleep-Time 记忆整理留待后续迭代按需扩展。
- 切换全局后端不会自动迁移旧后端中的历史数据（Local 的 Markdown 文件仍保留在 `<PI_DATA_DIR>/memories` 中，随时可切回读取）。
- 遵循单用户本地回环 Host 模型，敏感密钥与凭据不应写入记忆内容（工具描述已显式提示模型避免保存密钥）。
