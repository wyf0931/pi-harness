# 启动契约

| 操作 | 命令 |
| --- | --- |
| 安装 | `npm ci` |
| 本地开发 | `npm run dev` |
| 生产构建及启动 | `npm run build && npm start` |
| 类型检查 | `npm run check` |
| 静态规则检查 | `npm run lint` |
| Host 集成验证 | `npm run verify:feature -- F01` |
| Chrome 端到端验证 | `npm run verify:feature -- F02` |
| 设置、MCP、自动化和主题验收 | `npm run verify:feature -- F04` |

开发浏览器入口为 `http://127.0.0.1:4317`。Chrome 验证默认寻找 macOS 的 Google Chrome，也支持通过 `CHROME_BIN` 指定已安装的 Chromium 或 Chrome。验证启动临时 Host、真实 MCP 文件读取服务及 SQLite 数据库，随后清理。会话测试调用真实 Qwen 3.8 Flash，读取本机 Pi 的千问 profile。未安装该 profile 时，需要先在运行测试的环境中导出 Qwen Token Plan Team CN 密钥。若系统限制 Chrome 子进程，使用能够启动 Chrome 的终端运行同一命令。

服务器要求 Node.js ≥22.19，锁文件为 `package-lock.json`。开发与生产均使用同一 Host 和 SSE API。开发模式保留 Vite 前端热更新，修改 Host 或适配器后需要重启开发进程。更换模型可在 `.env` 中配置，详见 [README.md](README.md)。

- `apps/web` 包含会话页面、样式及 Cordis 插槽。
- `apps/server` 提供同源 HTTP API、SSE 与前端资源。
- `packages/protocol` 定义 UI 与 Host 的数据类型。
- `packages/pi-adapter` 封装模型注册、运行时、SQLite 和会话投影。
- `scripts/verify-feature.mjs` 执行已登记的功能验证，并原子更新功能清单。
