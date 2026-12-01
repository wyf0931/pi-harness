# 项目进度

## 2026-12-01 · ohmyagent 首版

- Pi durable 提供 SQLite 会话、流式回复、停止与重启恢复。产品默认调用 Qwen 3.8 Flash，复用本机 Pi 的千问 Token Plan 配置。真实推理经过工作区工具和本地 MCP 的端到端验证。
- 底部设置提供 Pi AI Provider 目录、凭据配置、默认模型和外观。侧栏提供工作区搜索与创建、内置 Cordis 插件、Pi 技能、MCP 和自动化。
- 通过真实密钥保存检查和一分钟调度验收。密钥未出现在模型设置响应中，定时器自行创建会话并收到 Qwen 回复。
- 默认采用 DeepSeek Harness Web 明暗配色。Warm canvas 可从设置切换。独立主题工程见 [Issue #1](https://github.com/wyf0931/pi-harness/issues/1)，原创 Logo 见 [Issue #2](https://github.com/wyf0931/pi-harness/issues/2)。
- 类型检查、Oxlint、生产构建和状态门控记录见 [功能清单](docs/features.md)。

## 下一步

[竞品能力审查](docs/competitive-capability-audit.md) 将 32 项能力归并为可验收交付。优先做 [运行详情与只读回放](https://github.com/wyf0931/pi-harness/issues/3) 和 [F03 工具与 MCP 治理](https://github.com/wyf0931/pi-harness/issues/4)，再交付 [分支与恢复](https://github.com/wyf0931/pi-harness/issues/5) 和 [验证证据与回归](https://github.com/wyf0931/pi-harness/issues/6)。
