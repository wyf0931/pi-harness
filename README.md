# <img src="apps/web/public/omatelier.svg" width="36" alt=""> Omatelier

Omatelier 是本地优先的私人 AI Agent 工作台。在 macOS App 或浏览器里为不同任务组合模型、技能、工具和 MCP 服务，设置沙箱权限，再用评估用例比较效果。从修改代码到整理研究资料，都可以使用自己的模型密钥。

[ohmyagent.ai](https://ohmyagent.ai) · [品牌与图标](docs/brand.md)

## 产品原则与路线

- **BYOK（自带密钥，不绑定厂商）** · 不预置或强制绑定任何模型服务商，也不经由中转服务。用户按需接入内置或自定义 Provider，凭据仅存于本机，随时可自由切换或移除。
- **本地优先，macOS 优先** · 会话记录、凭据、工作区文件与运行 Trace 全部保存在本机，服务默认仅监听本机回环地址。当前优先打磨 **macOS（Apple Silicon）** 的端到端体验，其余平台在完成独立验收后再逐步支持。
- **macOS App 优先，Bun 单文件内核** · 通过 Bun 编译为单一可执行文件，内置服务端、WebUI 资源与运行时，无需 Node.js 或源码仓库；App 提供 dmg 与 Homebrew cask（仅 app，不发布 CLI formula），独立 CLI 仍通过一键脚本与 `oma update` 分发。

## 快速开始

当前已验证平台为 **macOS Apple Silicon（`darwin-arm64`）**。桌面 App 与 CLI 共用 `~/Library/Application Support/ohmyagent/`，会话、Profile、Workspace 与设置可互通。

1. **安装**

   **macOS App（Homebrew cask，仅 App）** · Homebrew 通道只发布 App cask，不提供 CLI formula。首个包含 `ohmyagent-<版本>-darwin-arm64.dmg` 的稳定版 Release 发布后，可这样安装与升级：

   ```sh
   brew tap wyf0931/omatelier
   brew install --cask omatelier
   brew upgrade --cask omatelier
   ```

   > `v0.5.0` 及更早 Release 只有 CLI 产物；在包含 dmg 的稳定版发布前请使用下方 dmg 安装方式。发布流水线在 `macos-15` Apple Silicon（arm64）runner 上构建并校验 `Omatelier.app` 与 dmg，Release 会同时上传 `tar.gz` 与 dmg；CI 也会在每次 push/PR 构建并验证 dmg。cask 的版本与 SHA-256 由 tap 仓库 workflow 从同一 Tag Release 自动生成，不手工修改。

   **macOS App（dmg）** · 从 [GitHub Releases](https://github.com/wyf0931/pi-harness/releases/latest) 下载 `ohmyagent-<版本>-darwin-arm64.dmg`。打开后把 `Omatelier.app` 拖入「应用程序」即可双击使用，无需终端。应用内置同一份 `oma` sidecar，首次启动自动拉起本地 Host 并在窗口中加载完整工作台；关闭窗口或 `Cmd+Q` 会停止 sidecar，重复双击只会聚焦已有窗口。App 与 CLI 共用数据目录，卸载 App（未使用 `--zap`）不会删除该目录；App 更新通过新版 dmg 或 `brew upgrade --cask` 完成，`oma update` 只更新 `~/.local/share/ohmyagent` 中的 CLI，两者版本可能不同。

   当前桌面构建使用 ad-hoc 签名与 Hardened Runtime（未启用 App Sandbox，也未公证）。如果 macOS 首次打开提示未验证开发者，请右键点击 `Omatelier.app` 选择「打开」并确认，或执行：

   ```sh
   xattr -dr com.apple.quarantine /Applications/Omatelier.app
   ```

   `brew install --cask --no-quarantine omatelier` 会跳过 Gatekeeper 隔离检查，存在安全风险，仅在信任发布来源时使用。`brew uninstall --cask omatelier` 保留用户数据；`brew uninstall --cask --zap omatelier` 会删除与 CLI 共用的 `~/Library/Application Support/ohmyagent` 以及 `~/Library/Logs/Omatelier` 等 App 缓存与日志，执行前请确认。

   **独立 CLI（可选）** · 桌面 App 已内置同一份服务；如需要在终端使用 `oma`，通过官方安装脚本获取最新稳定版单文件 CLI（Bun 编译，内置服务端、前端资源与运行时，无需 Node.js 或源码仓库）：

   ```sh
   curl -fsSL https://raw.githubusercontent.com/wyf0931/pi-harness/main/scripts/install.sh | sh
   ```

   如需安装指定版本或预发布版本（如 `rc` / `beta`）：

   ```sh
   OMA_VERSION=0.2.0 curl -fsSL https://raw.githubusercontent.com/wyf0931/pi-harness/main/scripts/install.sh | sh
   OMA_PRERELEASE=1 curl -fsSL https://raw.githubusercontent.com/wyf0931/pi-harness/main/scripts/install.sh | sh
   ```

   也可以直接从 [GitHub Releases](https://github.com/wyf0931/pi-harness/releases/latest) 手动下载 `ohmyagent-<版本>-darwin-arm64.tar.gz`，解压后运行 `./ohmyagent/oma install`。

2. **开始使用** · 双击 `Omatelier.app`；或在终端运行 `oma webui` 启动本机回环 WebUI（默认 `http://127.0.0.1:4317`），输出地址并自动在默认浏览器中打开页面，按 `Ctrl+C` 优雅停止服务。
3. **开始聊天** · 在 App 窗口或浏览器打开 [本地工作台](http://127.0.0.1:4317)，在 **Settings → Models** 配置模型和自己的 Provider 凭据，再用 **New chat** 选择工作区并发送消息。

如果 `~/.local/bin` 尚未加入 `PATH`，可直接运行 `~/.local/bin/oma webui` 或 `~/.local/bin/ohmyagent webui`（若本地已有非本项目的 `oma`，安装会保留原文件并提示使用 `ohmyagent`）。`oma` 与 `ohmyagent` 参数完全一致，无子命令运行 `oma` 等同于 `oma webui`。

### 常用 CLI 命令

| 命令 | 说明 |
| --- | --- |
| `oma webui` | 启动本地 WebUI 并自动打开浏览器（默认 `http://127.0.0.1:4317`） |
| `oma webui --port 4320` | 指定监听端口（传 `0` 由系统分配空闲端口） |
| `oma webui --no-open` | 仅启动并输出地址，不自动打开浏览器（也支持 `OMA_NO_OPEN=1`） |
| `oma webui --host localhost` | 指定回环监听地址（仅允许 `127.0.0.1` 或 `localhost`） |
| `oma webui --data-dir <dir>` | 指定独立用户数据目录（默认读取 `PI_DATA_DIR`） |
| `oma webui --print-json` | 在启动输出中额外打印 `{"url":"http://127.0.0.1:<port>"}` 握手行（桌面壳使用） |
| `oma webui --help` / `oma --help` | 查看命令与参数说明 |
| `oma --version` | 查看当前 CLI 版本 |

> 平台说明：当前已实际验证并发布的平台为 **macOS Apple Silicon（`darwin-arm64`）**。构建脚本同时预留了 `darwin-x64`、`linux-x64`、`linux-arm64` 的 Bun 交叉编译目标，但未在这些平台完成端到端验收前不作为正式支持平台承诺。

## 使用

- **Profiles / Teams / 动态子代理** · 为不同任务配置指令、工具、技能与可选 Memory；支持在 `Profiles → Discover` 从官方或自定义注册中心发现、安装、升级与卸载预置 Agent（安装后立即可用于新建会话、Team 与动态委派）；既可在 `Teams` 可视化编排串行/并行团队，也可在普通聊天中通过 `list_agents` / `delegate_agent` 动态拉起多个 Profile 协同执行。
- **Git Worktree 与开发者模式** · 在 `Settings → General` 开启 **Developer mode**（Cordis 热开关，关闭即为精简普通模式）后，Git 仓库会话支持新建托管 worktree 或挂载已有 worktree 并行开发（可在 Profile 中设为默认自动隔离）、顶栏显示分支状态、右侧抽屉切换 `Files / Git` 查看改动文件/提交并执行宿主侧安全推送与防丢改动清理。
- **OS Sandbox（macOS Seatbelt）** · 在 `Settings → Sandbox`、工作区设置与 Profile 中按需启用内核级文件与网络隔离，自动适配 Git worktree 的 `.git` 公共目录，并支持按需配置 `Git / SSH credentials`（`off` / `ssh-agent` 免私钥暴露 / `host` 只读 `~/.ssh` 与 `gh`）。详见 [OS 级 Sandbox 设计](docs/os-sandbox.md)。
- **Plugins & 统一扩展注册中心** · 管理 **Extensions**、**Skills**、**MCP servers** 与 **Commands**，全部内置 `Installed` / `Discover` 视图，支持官方索引（统一维护于 [`registry/`](registry/README.md)）、`skills.sh`（Skills）及自定义 HTTP(S) JSON 注册中心；安装与升级前强制展示来源、目标路径与内容预览确认，MCP 全局注册后不自动挂载到任何 Profile，升级自动检测本地改动避免静默覆盖。
- **Evaluations** · 管理评测数据集与多维度 Grader，执行持久化批量与矩阵回归对比。
- **Guardrails & Observability** · 默认启用宽松自主的 Guardrails 护栏（防宿主破坏、防密钥泄漏、Doom-loop 自动纠偏与熔断），全部事件进入 **Trace**；支持一键导出脱敏 JSONL/JSON 及接入 **OpenTelemetry（OTLP/HTTP）**。详细操作见 [多 Agent 委派、自主 Guardrails 与可观测性使用手册](docs/guardrails-and-observability-guide.md)。
- **Library / Automations** · 查看 Markdown/代码/图片交付物与定时任务运行历史。
- **能力对标审查** · 与 OpenAI Agents SDK 的逐项查漏补缺见 [能力对标审查表](docs/openai-agents-sdk-audit.md)（同源 [CSV](docs/openai-agents-sdk-audit.csv)，最近审查时间：**2026-12-15**）。

### CodeMode 辅助模型

在 **Settings → Models → Chat** 添加 Provider 并配置凭据，再到 **Image** 或 **Decision** 选择并启用对应模型。可选模型来自 Pi 1.8.0 的对应类型目录。OpenRouter 的 `black-forest-labs/flux.2-klein-4b` 和 `typesafe/jev-1.14` 已分别完成文本生图和文本分类验证。实际可用性取决于 Provider、模型和账户权限。

在 **Profiles → Tools** 勾选 `codemode` 和需要的 **Image generation** 或 **Decision model**，然后新建聊天。CodeMode 可按请求调用 `tools.generate_image({ prompt })` 或 `tools.classify_text({ state, questions })`。分类返回 choice、score 或 bool 的结构化估计。应用的对话模型仍按聊天配置使用。

所选 Provider 会收到生图提示词，或分类的文本数据和问题，并可能收取费用。Trace 显示模型、可用 token 用量及 Provider 报告金额或目录估算，实际费用以 Provider 账单为准。图片保存在 Host 数据目录内的会话数据库中，可在聊天、Chat files 和 Library 预览和下载。

两项能力默认关闭。关闭配置会阻止后续调用，修改 Profile 工具权限对新聊天生效。停止或超时会取消本地等待，Provider 仍可能完成并计费。重启时 Durable 复用已经提交的嵌套结果，执行中断的调用报告错误，不自动重发。重新发起请求可能产生新的费用。

## 更新与卸载

先停止正在运行的服务，再按需执行：

| 操作 | 命令 |
| --- | --- |
| 升级 App（Homebrew） | `brew upgrade --cask omatelier` |
| 卸载 App（保留数据） | `brew uninstall --cask omatelier` |
| 卸载 App 并清理数据、缓存与日志 | `brew uninstall --cask --zap omatelier` |
| 查看 CLI 版本 | `oma --version` |
| 更新 CLI 到最新稳定版 | `oma update` |
| 更新 CLI 到最新预发布版 | `oma update --pre` |
| 卸载 CLI | `oma uninstall` |

App 通过新版 dmg 或 Homebrew 升级；CLI 的更新和卸载会保留数据库、Provider 配置与工作区，App 的普通卸载同样保留数据，只有 `--zap` 会清理与 CLI 共用的 `~/Library/Application Support/ohmyagent/`。版本变更记录见 [CHANGELOG.md](CHANGELOG.md)，发版流程见 [版本管理与发布规范](docs/RELEASE.md)。macOS 默认数据目录为 `~/Library/Application Support/ohmyagent/`，也可通过 `PI_DATA_DIR` 或 `--data-dir` 指定安装目录以外的位置。

## 从源码启动

需要 Node.js 22.19.0 或更新版本（本地打包独立 CLI 额外需要 [Bun](https://bun.sh) 1.3+）。

```sh
git clone https://github.com/wyf0931/pi-harness.git
cd pi-harness
npm ci
npm run dev
```

如需从源码自行构建单文件 CLI 并在本地直接体验：

```sh
npm run build:cli
./dist/release/oma webui
```

如需在 macOS 上从源码构建桌面应用（额外需要 Rust 工具链与 Bun；图标已随仓库提供），可使用一键开发运维脚本：

```sh
./ops.sh clean      # 清理本工作树与已注册 worktree 的历史构建副本、缓存（并反注册被删除副本的 LaunchServices 记录）
./ops.sh build      # 默认先 clean，再从当前分支构建 App 与 dmg（--no-clean 可跳过清理）
./ops.sh install    # 校验签名后替换安装到 /Applications/Omatelier.app
```

也可以直接运行 `npm run build:desktop`。临时查看构建产物可执行 `open dist/release/Omatelier.app`。构建产物为 `dist/release/Omatelier.app` 与 `dist/release/ohmyagent-<版本>-darwin-arm64.dmg`（附带 `.sha256`）。`dist/` 与 `apps/desktop/src-tauri/target/` 会写入 `.metadata_never_index`，且 Tauri 中间 `.app` 在复制后清理，因此只有 `/Applications/Omatelier.app` 会被 Launchpad / Spotlight 索引。`ops.sh clean` 不会删除已安装应用、源码、`node_modules` 或用户数据；需要移除已安装应用时使用 `./ops.sh clean --installed`。桌面壳源码与签名说明见 [apps/desktop/README.md](apps/desktop/README.md)，验收命令为 `npm run test:desktop` 与 `npm run test:ops`。

打开 [本地工作台](http://127.0.0.1:4317)。开发配置和测试见[启动与验收](docs/BOOTSTRAP.md)，贡献流程见 [AGENTS.md](AGENTS.md)。问题或建议请提交到 [GitHub Issues](https://github.com/wyf0931/pi-harness/issues)。

## 许可

项目原创代码采用 [PolyForm Noncommercial 1.0.0](LICENSE.md)，商用须另行获得版权所有者授权。源自 DeepSeek Harness 的代码保留 [MIT 许可](licenses/deepseek-harness.txt)，其余第三方组件适用各自的许可。
