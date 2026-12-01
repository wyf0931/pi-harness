# 项目进度

## 2026-12-01 · Web MVP

- F01 已验收。Host 的两项集成测试覆盖开发入口、工作区配置、流式消息、工具、请求去重、停止、SSE 重连和 Host 被强制终止后的恢复。
- F02 已验收。Chrome 测试覆盖 DeepSeek Harness 风格的主要尺寸、明暗配色、工具结果、发送和停止、刷新、窄屏会话切换。已检查桌面与窄屏页面截图。
- 真实模型验证使用 DeepSeek V4.1 Flash。它通过 Pi coding tools 的 `read` 工具读取合成文件，并返回预期内容。
- 类型检查、Oxlint 和生产构建均通过。验证器写入的结果见 [功能清单](docs/features.md)。

## 下一步

- F03 工具审批待实现，验收要求见 [TASKS.md](TASKS.md)。
- 主题抽离和独立视觉已登记为 [GitHub issue #1](https://github.com/wyf0931/pi-harness/issues/1)。
