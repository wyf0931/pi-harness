# ohmyagent Web 设计

## 会话路径

```text
React 工作台 → Fastify 命令 → Pi adapter → Pi durable → SQLite / 模型 / 工具
React 工作台 ← SSE 快照    ← 会话投影 ← Pi durable Watch
```

浏览器用 POST 创建会话、发消息和停止运行。消息携带请求 ID，Host 把发送和首条消息生成的会话标题写进同一次 durable 提交。工作区选择是 Host 配置的目录 ID。会话的 workspace、模型和运行历史由服务端存储。

SSE 连接先发送 watch 的当前快照，随后发送新的快照。连接断开时浏览器重新连接，首帧覆盖旧投影，因此局部文本和持久回答以 Host 状态收敛。历史超过 watch 窗口时，通过历史端点向前加载较早记录。慢连接只缓冲最新待发送快照，心跳用于保持连接。

## 扩展入口

浏览器启动时将内置功能作为 Cordis 插件挂载。插件通过 `ctx.uiSlots.register()` 向 `workspace.picker`、`composer.context`、`transcript.tool` 注册 React 组件，注册函数返回清理回调。新增组件可沿用 [builtins.tsx](apps/web/src/builtins.tsx) 的方式由 `ctx.effect()` 管理生命周期。

运行时扩展在 Pi durable registry 中安装。平台工具由可信 Host 配置和授予。内置管理入口同样通过 Cordis 注册。插件页面以运行时注册表为数据源。外部插件安装以及工具审批属于后续功能。

## 视觉

沿用 DeepSeek Harness Web 的 280px 会话栏、空会话居中的工作区和编辑器、会话开始后的底部编辑器，以及随系统切换的明暗配色。会话正文和编辑器共享宽度轴，工具输出以可展开行展示。窄屏通过抽屉切换会话。应用显示名为 ohmyagent。默认沿用 DeepSeek Harness 色板，Warm canvas 使用可选暖色配色。

## 设置与资源

- Pi AI 的内置 Provider 目录和凭据解析由 SDK 提供。本机指定的千问 profile 作为额外 Provider 保留 Pi 配置的请求协议。应用保存的凭据优先，在 Host 解析，接口仅返回状态。
- 新会话采用当前默认模型，已有会话保留初始模型。前版模拟模型会话可查看历史，下一次发送时切到当前真实模型。
- 用户级 Pi MCP 配置默认以断开状态列出。用户连接后发现的工具注册到 Pi durable，已启用服务在重启时重连。HTTP 使用 Streamable HTTP 和自定义请求头，stdio 使用独立 argv 与显式环境变量。普通项目配置、OAuth 登录与外部插件安装留待扩展。
- 自动化的下一次到期时间保存在 Host，启动后处理已到期的单次调度。调度进度在提交前推进，避免意外退出后重复派发。SQLite 负责提交后的会话运行恢复。
