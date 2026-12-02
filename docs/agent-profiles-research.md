# Agent Profiles 调研与设计依据

调研日期为 2026-12-02。检查了竞品官方文档，以及与上游 main 一致的 wangmiaozero/pi-harness 源码快照 `77b2016`。对照的是从新聊天选择的专业角色，包含同一组指令、Skills 与 MCP。

## 竞品怎么做

| 项目 | 已公开的配置与选择方式 |
| --- | --- |
| Pi-Harness | **Settings → Instructions** 按全局或项目配置，**Settings → MCP** 也按全局或项目管理。**Settings → Subagents** 的可复用模板包含角色、指令、模型、思考级别和工具，供子任务或团队启动。查阅的新会话与设置路径中，未发现把指令、Skills 和 MCP 绑定成一个可从 New Chat 选择的会话 Profile。 [Agent settings](https://github.com/wangmiaozero/pi-harness/blob/77b201623fc38da2884166016d5727ff6f77f118/docs/agent-settings.md#instructions--指令) |
| DeepSeek Harness | **Agent Preset** 使用稳定 ID 声明一组 Cordis 子插件。插件组成决定会话的指令、技能和工具。Web 提供预设卡片、新聊天选择器以及默认预设。活跃 Agent 的组合保持稳定。会话记录预设 ID，重启后按该 ID 解析当前定义。 [Web Preset](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-agent-preset/README.md) · [Preset Registry](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/preset/agent-preset-registry/README.md) |
| Hermes Agent | `hermes profile create <name>` 创建独立 Hermes home，可从现有配置克隆。每个 home 有自己的 `SOUL.md`、配置、Skills、会话与记忆，MCP 配置也属于该角色。适合在同一台机器上运行多个长期 Agent。 [Profiles](https://hermes-agent.nousresearch.com/docs/user-guide/profiles) |

## ohmyagent 的设计

- **选择时机。** Profiles 位于 Plugins 上方，显示内置 Default 和用户创建的卡片。New chat 在 Workspace 旁选择 Profile，发送第一条消息时才将选择写入会话。聊天模型仍由已有选择器管理。
- **角色构成。** Profile 保存名称、描述、补充指令和选定的 Skills、MCP 服务。Workspace 仍负责工作目录与可用的项目技能。Default 沿用原有会话行为，兼容旧会话与未传 Profile 的调用。
- **持久化与执行。** 复用 Pi Durable 的会话级 `pi.agent`，由 Host 在 `createConversation` 设置 instructions 和精确选择的 extensions。会话记录 Profile 身份和技能选择，`list_skills` 与 `load_skill` 按该选择筛选当前可读技能。每个选中的 MCP 服务使用自己的扩展，连接状态仍由 Integrations 决定。Profile 的资源配置独立于模型 Provider 凭据与 MCP 凭据。 [Pi Durable 会话配置](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#per-conversation-agent)
- **作用范围。** Profile 的 MCP 选择决定 agent 能看见和调用的 MCP 工具。宿主进程、工作区文件与终端仍受现有 Host 权限约束。技能按所选工作区解析。若引入延迟加载，在模型侧提供技能描述，并由 Host 按会话选择限制可读取的技能内容。 [Pi Durable 工具过滤](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/durable/README.md#who-may-call-a-tool) · [Pi Skills](https://github.com/earendil-works/pi/blob/7a534dd19c631df1e8788f807d61423406e9aa50/packages/coding-agent/docs/skills.md#understand-how-skills-load)
