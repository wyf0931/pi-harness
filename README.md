# Pi Harness

基于 Pi durable 的本地 Web 编程工作台。使用浏览器管理会话，查看模型流式回答和工具结果。会话与运行状态由 Pi durable 保存在 SQLite 中。

## 启动

需要 Node.js 22.19 或更新版本。

```sh
npm ci
PI_PROVIDER=faux npm run dev
```

打开 [本地工作台](http://127.0.0.1:4317)。演示模式无需密钥，会运行真实的工作区文件列表工具并返回模拟回答。使用实际模型时，在本地环境或从 [.env.example](.env.example) 复制的 `.env` 中提供 `DEEPSEEK_API_KEY` 或 `OPENAI_API_KEY`。可用 `PI_PROVIDER=deepseek` 或 `PI_PROVIDER=openai` 显式选择。默认模型分别为 `deepseek-flash` 和 `gpt-5.4-mini`，可通过 `PI_MODEL` 覆盖。已经创建的会话保留创建时选定的模型。

`PI_WORKSPACES` 可配置多个根目录，macOS 和 Linux 用冒号分隔，Windows 用分号。开发模式默认使用启动时的工作目录。若需要编辑、写入或终端执行工具，将 `PI_ENABLE_CODING=1` 后创建新的模型会话。这些工具以 Host 账户运行，工作区是起始目录。本机对文件和进程的限制由 Host 的运行权限决定。

```sh
npm run build
npm start
```

Host 监听 `127.0.0.1`。默认数据目录为 `.pi-harness/`，可用 `PI_DATA_DIR` 覆盖。更多命令见 [BOOTSTRAP.md](BOOTSTRAP.md)，架构见 [DESIGN.md](DESIGN.md)。

Web 布局和配色源于 DeepSeek Harness 的开源 Web 实现。相关许可见 [DeepSeek Harness MIT](licenses/deepseek-harness.txt)。
