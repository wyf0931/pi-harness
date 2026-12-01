# 任务分解

## Task 1 · Durable Web Host（F01）

实现稳定的 HTTP 协议、SQLite、允许的工作区、流式会话、停止和重启恢复。通过 `npm run verify:feature -- F01` 验收。

## Task 2 · Cordis Web 工作台（F02）

提供会话列表和切换、工作区选择、键盘输入、工具结果、移动端抽屉。通过 `npm run verify:feature -- F02` 验收。

## Task 3 · 工具审批（F03）

设计待审批请求、稳定审批标识、重启恢复和拒绝路径。验收要求覆盖浏览器发起、用户允许/拒绝、进程重启，以及操作至多执行一次或报告结果不确定。

## 后续候选

在工具审批完成后，独立定义文件预览、模型切换和插件管理的授权边界及验收命令。

主题令牌抽离和独立视觉已登记为 [GitHub issue #1](https://github.com/wyf0931/pi-harness/issues/1)。

## Task 4 · 首版工作台控制面（F04）

提供 Provider 配置和默认模型、主题、工作区搜索与创建、插件和技能视图、MCP 连接与自动化。用真实 Qwen 会话与本地 MCP 服务验证。Logo 设计见 [Issue #2](https://github.com/wyf0931/pi-harness/issues/2)。
