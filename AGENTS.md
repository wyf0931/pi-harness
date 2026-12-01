# AGENTS.md

Pi Harness 是在本机运行的 Web 编程工作台。Host 使用 Fastify 和 Pi durable，浏览器使用 React、Vite、Tailwind 与 Cordis。

## 开始与交付

1. 从 [BOOTSTRAP.md](BOOTSTRAP.md) 获取当前命令，再读 [PROGRESS.md](PROGRESS.md)、[TASKS.md](TASKS.md) 和 [DECISIONS.md](DECISIONS.md)。
2. 只激活一个功能项。修改前检查目标功能及它依赖的流程，使用受控的本地测试工作区。
3. 结束前运行与改动有关的集成和浏览器检查，更新交接文档。验证失败或环境受限时记录具体证据。
4. 新增 HTTP 数据时更新共享协议。Pi durable 的内部类型留在适配器，浏览器仅接收产品协议。

## 功能清单规则

- 功能清单位于 [`/docs/features.md`](docs/features.md)。每次只激活一个功能项。
- 每个条目包含 ID、可观察行为、验证命令、状态和证据。功能项验证命令必须通过才能标为 `passing`。
- Agent 只能提交验证请求，例如 `npm run verify:feature -- F01`。由验证脚本自动更新状态和证据。禁止直接修改这两个字段。
- 新功能先登记行为与验收命令，初始状态为 `pending`。实现可运行的检查后将命令在验证器中显式登记。说明用户操作和完成条件时参考 [docs/user-story.md](docs/user-story.md)。
