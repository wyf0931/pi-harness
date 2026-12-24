# AGENTS.md

Omatelier 是基于 Pi Durable 的本地优先私人 Agent 工作台。Host 使用 Fastify 和 SQLite，浏览器使用 React、Vite、Tailwind、daisyUI 与 Cordis。

项目文档集中在 [docs/](docs/)，根目录提供 [README.md](README.md) 和 AGENTS.md 两个入口。

## 接手

分支和 worktree 按 [并行开发与发布](docs/git-workflow.md) 执行。每个 bug fix / feature 使用独立分支和 worktree 开发；完成实现与自测后，由当前任务负责人自动合入本地 `develop` 供用户进行 UAT 验证；待人工确认 UAT 后推进 `main`。

1. 运行 `git status --short --branch`，核对当前工作树和发布基线。读 [项目进度](docs/PROGRESS.md) 获取交接状态，再从 [任务清单](docs/TASKS.md) 选择一个功能项。
2. 按 [启动与验收](docs/BOOTSTRAP.md) 启动和验证。修改前在受控工作区复现目标流程。已存在的本地改动按当前任务范围处理。
3. 结束前在任务分支完成静态检查（`npm run check`、`npm run lint`、`npm run build`、`git diff --check`）与**直接受影响**的功能自测（多文件自测用 `npm run build && OMA_SKIP_BUILD=1 node --test tests/a.test.mjs tests/b.test.mjs` 一次构建跑完，避免重复 `vite build`）。**默认不打包**：普通功能/缺陷任务完成自测并合入本地 `develop` 即结束，不要执行 `build:sidecar`、`build:desktop`、`test:sidecar` 或 `test:desktop` 打包（用户会自行打包）；仅当任务本身涉及打包/分发/桌面壳/sidecar/构建链路（`apps/desktop/`、`release/`、`scripts/build-*.mjs`、`scripts/release.mjs`、`.github/workflows/`、`ops.sh` 或 Bun 打包依赖）时，才按需跑对应打包与 `test:sidecar` / `test:desktop` 验证。自测全部通过后，自动以 `git merge --no-ff` 合入 `develop`：无冲突合入只需复跑 `npm run check`、`npm run lint`、`git diff --check` 与**本次改动直接对应的核心验证器**（多 ID 用 `npm run verify:feature -- <ID1> <ID2>` 一次构建跑完）；仅在合入解决冲突时补跑冲突相关测试。随后更新 [项目进度](docs/PROGRESS.md)（写清合入 SHA、已验证范围与未验证条件），交付用户在 `develop` 做 UAT。

## 实现约定

- HTTP 数据形状定义在 `packages/protocol`，Pi Durable 私有类型留在 `packages/pi-adapter`。运行与恢复逻辑先复用 Pi Durable。 [架构](docs/DESIGN.md) [设计决策](docs/DECISIONS.md)
- 新增内置工具统一采用 `snake_case` 动宾形式（`verb_noun`，如 `publish_artifact`、`list_skills`、`generate_image`）；核心编码/文件短词保留 `read`、`write`、`edit`、`bash`、`ls`、`find`、`grep`。
- 一个 Host 对应一个数据目录。验证用临时工作区和数据库。示例及测试保护用户文件、凭据和原始诊断载荷。模型端到端验证使用真实 Provider。
- 通用真实推理测试可选已配置的 SenseNova `sensenova-6.9-flash` 或 `sensenova-6.8-flash-lite`，无需等待 Qwen 凭据。按 [真实模型测试](docs/BOOTSTRAP.md#真实模型测试) 显式选择，记录实际模型；指定 Provider 或模型能力的验收不得用其他模型替代。
- 模型服务商遵循 [BYOK 决策](docs/DECISIONS.md#byok)。禁止按厂商写死必选、常驻或不可移除的服务商。DeepSeek Harness 是界面与架构参考，历史测试使用的模型也不决定产品默认值。
- UI 复用 Cordis 插槽、共享 React 控件和 DeepSeek Harness 主题令牌。标签页使用统一的共享样式。新增页面按 [视觉布局约定](docs/DESIGN.md#视觉) 使用共享内容宽度。用户名称与行为含义统一使用 [能力术语表](docs/capability-terminology.md) 和 [界面文案指南](docs/ui-copy.md)。

## 分发与桌面应用

产品已统一通过 macOS Desktop App 分发（独立 CLI 通道已在 #144 移除），用户数据默认保存在 `~/Library/Application Support/ohmyagent`。同一数据目录同时只允许一个 Host 运行。

| 通道 | 产物 | 载体 |
| --- | --- | --- |
| macOS App | `ohmyagent-<version>-darwin-arm64.dmg`（Tauri v2 壳 `apps/desktop/` + 内置 Bun 单文件 `oma` sidecar） | `npm run build:desktop`（`scripts/build-desktop.mjs`） |
| Homebrew | cask 引用同名 dmg（仅发布 App） | tap 仓库 `wyf0931/homebrew-omatelier`，`Casks/omatelier.rb` 由 workflow 自动更新（[#120](https://github.com/wyf0931/pi-harness/issues/120)） |

- 桌面壳只做包装：运行时仍是 `scripts/build-distribution.mjs` 产出的单文件 sidecar 二进制，壳不得复制或绕过 Guardrails、Sandbox（Seatbelt）与工作区边界。**禁止启用 App Sandbox**：Host 需要执行 `sandbox-exec`、`git`、worktree 与 `ssh-agent`。
- 资产命名是跨仓库契约（`ohmyagent-<version>-darwin-arm64.dmg`）。改名必须同步 Homebrew cask 与发版 workflow。Apple Silicon dmg 必须由 GitHub Actions 的 `macos-15`（arm64）runner 构建；release workflow 验证 `uname -m arm64`、dmg / `.dmg.sha256`、`hdiutil verify` 与 `desktop bundle layout` 测试，CI 的 `desktop-dmg` job 守护同一条构建链路。
- **当前没有 Apple Developer ID**：默认走 ad-hoc 签名（`codesign -s -`）与 Hardened Runtime，不发布公证版本。dmg/README 必须写明 Gatekeeper 处理（右键 → 打开，或 `xattr -dr com.apple.quarantine`），文档与 Release Notes 不得声称已公证；README 与 cask caveats 需说明 `--no-quarantine` 的风险。签名与公证已预留 `APPLE_SIGNING_IDENTITY` 与公证凭据环境变量（见 [apps/desktop/README.md](apps/desktop/README.md)），取得 Developer ID 后改用签名路径并同步本节。
- 升级与卸载不得删除用户数据：`brew uninstall --cask` 保留数据目录，`brew uninstall --cask --zap` 才清理。
- 桌面构建产物不得被 Launchpad / Spotlight 索引：`npm run build:desktop` 在 `dist/` 与 `apps/desktop/src-tauri/target/` 写入 `.metadata_never_index` 并在复制签名后删除 Tauri 中间 `.app`；并行 worktree 开发后执行 `./ops.sh clean` 清理各已注册 worktree 的历史 `dist/release` 与 Tauri release bundle 并反注册 LaunchServices 记录。系统中只应有 `/Applications/Omatelier.app` 一个可被索引的应用副本。

## 功能验收

- [功能清单](docs/features.md) 记录可观察行为、验收命令、状态和证据。任务可在独立 worktree 并行开发，合入 `develop` 后按功能项串行运行验证器并提交证据，避免并发覆盖共享验收记录。
- 新功能先登记行为和验收命令，初始状态为 `pending`。实现可运行测试后，在 `scripts/verify-feature.mjs` 注册命令。
- 通过 `npm run verify:feature -- <ID> [ID2 ...]` 提交验收（支持一次传多个 ID 串行运行并只执行一次前端构建）。验证器更新状态和证据。状态和证据由验证器专管。

## 版本与发布

- 遵循 [版本管理与发布规范](docs/RELEASE.md)（SemVer 2.0.0 + Keep a Changelog + Tag 驱动发布）。`package.json`（与 `package-lock.json`）是唯一版本事实来源，与发布 Tag `vX.Y.Z` 严格一致。
- 普通功能与缺陷任务**禁止修改 `package.json` 版本号**；提交信息遵循 Conventional Commits（`feat` / `fix` / `perf` / `refactor` / `docs` / `test` / `ci` / `chore`），面向用户的显著变更同步记入 [CHANGELOG.md](CHANGELOG.md) 的 `## [Unreleased]`。
- 仅在人工确认 UAT 并推进 `main` 后，通过 `npm run release -- <patch|minor|major|preminor|prerelease|graduate|X.Y.Z>` 统一执行升版、冻结日志、打标与发布，随后将 release 提交同步回 `develop`。
- 发布资产由 Tag 驱动：`dmg`、`.dmg.sha256`、`SHA256SUMS.txt` 必须来自同一 Tag。Homebrew tap（[#120](https://github.com/wyf0931/pi-harness/issues/120)）仅发布 App cask，其版本与校验和也须同源，并由 tap workflow 自动提交，不手工改版本号。
