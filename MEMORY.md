# 项目记忆

- Pi 本地参考源码的提交为 `7a534dd19c631df1e8788f807d61423406e9aa50`，重点参考 `packages/durable/test/examples` 中的真实模型、工具、late join 和重启示例。
- DeepSeek Harness 本地参考源码的提交为 `841f76d3c51966375ebed9b25512ebce4ac02079`，重点参考 `docs/architecture.md`、`docs/cordis-primer.md` 和浏览器 renderer 插槽。
- 依赖发布包中 DeepSeek Flash 模型 ID 为 `deepseek-flash`。
- 本地演示由 Pi faux provider 驱动，可重复验证工具调用、流式回答和断点恢复。测试应使用合成工作区，避免把用户文件发送给模型。
- 会话和工作区信息写进同一个 durable 数据库。备份时先正常停止 Host，再复制数据目录。

- 产品显示名为 ohmyagent，原创 Logo 按 Issue #2 跟踪。
- 本机 Pi 的千问 profile ID 为 `cc-switch-qianwenai-token-plan`，模型为 `qwen3.8-flash`。本机凭据在 Pi 配置中读取，仓库只保留配置说明。
- 真实 Qwen 和 stdio 文件 MCP 服务通过了端到端工具调用。单独检查定时任务时，使用真实一分钟间隔、临时 Host 和合成工作区。
- 竞品审查及上游对照固定在 [docs/competitive-capability-audit.md](docs/competitive-capability-audit.md)。
