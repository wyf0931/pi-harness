# ohmyagent

基于 Pi durable 的本地 Web 编程工作台。会话、模型推理、工具运行和历史保存在 Pi durable 的 SQLite 数据库中。

## 启动

需要 Node.js 22.19 或更新版本。

```sh
npm ci
npm run dev
```

打开 [本地工作台](http://127.0.0.1:4317)。默认模型是 **Qwen 3.8 Flash**。Host 优先读取本机 Pi 的千问 Token Plan 配置 `cc-switch-qianwenai-token-plan`，使用它的 endpoint 和凭据。未安装该配置时，默认采用 Pi AI 内置的 Qwen Token Plan Team CN Provider。在底部 **Settings → Models** 可配置 API key、补充所需字段、刷新可用模型或选择新会话的默认模型。也可以通过 `PI_PROVIDER`、`PI_MODEL` 设置初始选项。设置中保存的默认模型优先于这些初始值。

- **Workspaces** 支持添加已有目录、创建目录，以及按工作区名和会话标题搜索。启动时也可通过 `PI_WORKSPACES` 预先配置目录。
- **Plugins** 显示当前内置的 Cordis UI 插件。**Skills** 读取本机 Pi 与工作区的技能文件，可将选中的技能载入新会话输入框。
- **Automations** 支持定时、暂停、恢复和立即运行。每次执行创建一个独立的耐久会话，本地 Host 进程负责调度。
- **MCP** 读取 Pi 用户级 `mcp.json`，支持新增 stdio 与 Streamable HTTP 服务器。连接后可在会话中调用已发现的工具。
- **Settings → Appearance** 支持 DeepSeek Harness、Warm canvas 和系统、明色、暗色模式。主题偏好保存在浏览器内。

```sh
npm run build
npm start
```

Host 监听 `127.0.0.1`。默认数据目录为 `.pi-harness/`，可用 `PI_DATA_DIR` 覆盖。应用保存的密钥在 Host 权限为 `0600` 的配置文件中。通用编码工具由 `PI_ENABLE_CODING=1` 启用。选择连接 stdio MCP 时，Host 会启动配置的本地程序。

启动、验收和系统边界见 [BOOTSTRAP.md](BOOTSTRAP.md) 及 [DESIGN.md](DESIGN.md)。默认 UI 布局与配色源于 DeepSeek Harness 的开源 Web 实现。[许可证](licenses/deepseek-harness.txt)
