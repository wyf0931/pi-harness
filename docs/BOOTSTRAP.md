# 启动与验收

## 本地启动

需要 Node.js ≥22.19.0 和 npm。在仓库根目录运行：

```sh
npm ci
npm run dev
```

打开 [本地工作台](http://127.0.0.1:4317)。Vite 会热更新浏览器代码。改动 Host 或 Pi adapter 后，退出旧 Host 并确认进程已关闭，再重启。生产构建用 `npm run build && npm start`。

| 设置 | 用途 |
| --- | --- |
| `PORT` | 默认 `4317`。Host 监听回环地址 |
| `PI_DATA_DIR` | 默认 `.pi-harness/`。每个 Host 用独立目录，包含 `sessions.sqlite` 和 `preferences.json` |
| `PI_WORKSPACES` | 启动时配置现有目录，用系统路径分隔符连接。未配置时保留启动目录供显式选择。默认新聊天使用 `<PI_DATA_DIR>/workspaces/default`，可在 Settings → Workspaces 中改路径 |
| `PI_ENABLE_CODING=0` | 关闭编码工具，包括文件导航工具及 CodeMode |
| `PI_PROVIDER`、`PI_MODEL` | 指定初始模型选项，已保存的默认模型优先 |
| `PI_CODING_AGENT_DIR` | Pi 用户配置根目录，默认 `~/.pi/agent` |
| `PI_MCP_CONFIG` | 显式指定 Host 读取的 MCP 配置文件 |

新会话默认启用 `read`、`write`、`edit`、`bash`、`grep`、`find`、`ls`。在 **Profiles → Tools** 可以为新会话选择工具，并单独启用 `codemode` 或 `search_tools`。启用工具搜索后，当前 Profile 选定的 MCP 工具由模型按需发现。文件导航工具只在当前工作区内搜索，`grep` 匹配文本，`find` 匹配路径 glob。

已保存的默认模型优先，其次使用启动选项。未指定时，初始候选为 Qwen 3.8 Flash。已在设置中移除的服务商不会因启动选项或初始候选而自动恢复，可在设置中重新添加。详见 [BYOK 决策](DECISIONS.md#byok)。

解析千问候选时，Host 优先识别 Pi 用户配置中的 `cc-switch-qianwenai-token-plan`，其次使用 Pi AI 的 Qwen Token Plan Team CN Provider。凭据可从 **Settings → Models** 配置。验收使用独立数据目录，临时 Host 读取现有 Pi 配置或测试环境中导出的 `QWEN_TOKEN_PLAN_TEAM_CN_API_KEY`。

备份时先停止 Host，再复制整个 `PI_DATA_DIR`。该目录包含本地保存的 Provider 和 MCP 凭据。

## 验收

开发时在独立任务 worktree 完成实现与自测，全部通过后自动合入 `develop`。用户默认在 `develop` 进行本地 UAT；如需固定某个候选提交，再从候选 SHA 创建独立 worktree 并使用单独的端口、工作区和数据目录启动 Host。 [并行开发与发布](git-workflow.md)

```sh
npm run check
npm run lint
npm run check:rust   # 改动桌面壳时执行；使用 apps/desktop/src-tauri/rust-toolchain.toml 固定的 Rust 1.91.1 + rustfmt
git diff --check
npm run verify:feature -- F02
```

按本次改动选用 [功能清单](features.md) 对应的 ID。F01 覆盖 Durable Host，F02 覆盖 Chrome 工作台，其他 ID 按功能分别验收。F03 的 `test:approval` 是规划中的命令，注册后才可运行。

`tests/host.mjs` 创建临时工作区、SQLite 和 stdio MCP 文件读取服务。在 macOS 默认查找 Google Chrome，也可通过 `CHROME_BIN` 指向已安装的 Chromium 或 Chrome。若环境限制启动浏览器，在可运行 Chrome 的环境执行同一验收。

### Homebrew 安装验收

tap 仓库为 `wyf0931/homebrew-omatelier`，只提供 App cask，不提供 CLI formula（CLI 仍走 `scripts/install.sh` 与 `oma update`）。在包含 dmg 资产的稳定版 Release 发布后执行：

```sh
brew tap wyf0931/omatelier
brew install --cask omatelier
brew upgrade --cask omatelier
brew uninstall --cask omatelier        # 保留用户数据
brew uninstall --cask --zap omatelier  # 清理 ~/Library/Application Support/ohmyagent 等
```

验收要点：GitHub Actions 的 `desktop-dmg` CI job 与 release workflow 均在 `macos-15` Apple Silicon（arm64）runner 构建 `Omatelier.app` 与 `ohmyagent-<version>-darwin-arm64.dmg`，发布资产同时包含 tar.gz、dmg、各自 `.sha256` 与包含两者的 `SHA256SUMS.txt`；确认 cask 的 `version` / `sha256` 与同一 Tag Release 的 `ohmyagent-<version>-darwin-arm64.dmg` / `.sha256` 一致；未公证 App 首次启动按 dmg 内 `READ ME.txt` 的 Gatekeeper 指引（右键打开或 `xattr -dr com.apple.quarantine /Applications/Omatelier.app`），不得声称已公证；`--no-quarantine` 会跳过隔离检查，只在信任发布来源时使用。发版后 tap workflow 自动更新 `Casks/omatelier.rb`：配置 `HOMEBREW_TAP_TOKEN` 可立即 `repository_dispatch`，否则由 tap 每小时定时同步。回归命令为 `npm run test:homebrew`。

### 真实模型测试

通用对话和工具调用可用已配置的 SenseNova 6.9 Flash 或 6.8 Flash Lite。确认 `SENSENOVA_API_KEY` 已在环境中设置，`~/.pi/agent/models.json`（或 `PI_CODING_AGENT_DIR` 下的 `models.json`）的 `providers.sensenova` 包含所选模型，使用 `openai-completions` 和 `https://token.sensenova.cn/v1`。以下命令任选一条，会产生真实推理调用：

```sh
PI_TEST_MODEL=sensenova-6.9-flash node --test --test-name-pattern='tool search loads' tests/profile-tools.test.mjs
PI_TEST_MODEL=sensenova-6.8-flash-lite node --test --test-name-pattern='tool search loads' tests/profile-tools.test.mjs
```

`PI_TEST_MODEL` 只影响显式调用 `tests/host.mjs` 中 `configureTestModel(host)` 的用例。新用例在临时 Host 首次启动后、创建会话前调用，结束时在 `finally` 中执行 `working.close()`。不设置时沿用原行为。不要把密钥、临时数据目录或原始响应写入仓库或验收记录。报告实际模型和验证范围；Qwen 配置等专项测试仍需对应凭据。

## 代码入口

| 路径 | 职责 |
| --- | --- |
| `apps/web/src` | Web 界面、样式和 Cordis 插槽 |
| `apps/server` | 同源 HTTP、SSE、工作区和自动化调度 |
| `apps/desktop` | Tauri v2 macOS 桌面壳、sidecar 生命周期与错误页 |
| `packages/protocol` | Host 与浏览器共享的数据类型 |
| `packages/pi-adapter` | 模型、Pi Durable、SQLite 和会话/Trace 投影 |
| `tests`、`scripts/verify-feature.mjs` | 临时 Host、真实端到端测试和功能验收入口 |
