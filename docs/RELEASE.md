# 版本管理与发布规范（Release Engineering）

ohmyagent 遵循 **[Semantic Versioning 2.0.0](https://semver.org/)** 与 **[Keep a Changelog 1.1.0](https://keepachangelog.com/)**，采用 **单一版本事实来源（SSOT）+ Tag 驱动发布** 机制，确保每次发布可追踪、可复现、可校验且不干扰稳定版用户。

## 1. 版本号规范（SemVer 2.0.0）

版本号格式为 `MAJOR.MINOR.PATCH`（稳定版）或 `MAJOR.MINOR.PATCH-<preid>.<N>`（预发布版，如 `0.3.0-rc.1`、`0.3.0-beta.2`）。

### 单一事实来源（SSOT）

- `package.json` 的 `version`（与 `package-lock.json` 同步）是代码仓库内唯一的版本定义。
- 正式发布的 Git Tag **必须**严格等于 `v${package.json.version}`。CI 与本地发版脚本在检测到任何不一致时直接阻断。
- **普通功能/缺陷任务禁止修改 `package.json` 的 `version`**；版本号仅在正式执行 `npm run release` 时变更。

### 递增规则（`0.x` 与 `1.0+`）

| 递增级别 | 适用场景（`0.x` 演进阶段） | 适用场景（`1.0.0+` 稳定阶段） |
| --- | --- | --- |
| **`PATCH`（`x.y.Z`）** | Bug 修复、UI/文案微调、性能优化、安全加固、文档更新 | 完全向后兼容的修复与优化 |
| **`MINOR`（`x.Y.0`）** | 新功能、新内置工具、CLI 命令/参数新增，或带迁移/升级说明的 `0.x` 受控变更 | 向后兼容的新功能与能力扩展 |
| **`MAJOR`（`X.0.0`）** | 升至 `1.0.0` 标志核心协议、CLI 契约与持久化格式进入长期稳定承诺 | 破坏性变更（协议、CLI 或数据不兼容） |

### 预发布通道（Pre-release）

高风险架构改动（如分发格式变化、Pi Durable 大版本升级、存储迁移）建议先走预发布验证：

- 标识符约定：`alpha`（早期尝鲜）→ `beta`（功能冻结）→ `rc`（发布候选，默认）。
- GitHub Releases 上所有带 `-` 后缀的版本自动标记为 **Pre-release**，**绝不覆盖 `Latest`（稳定版）**。
- 普通用户运行 `oma update` 或 `install.sh` 只跟踪稳定版；显式运行 `oma update --pre` 或 `OMA_PRERELEASE=1` 可体验预发布版，并在正式版发布后通过 `oma update` 自动平滑升级至稳定版（如 `0.3.0-rc.2` → `0.3.0`）。

## 2. 提交规范与变更日志

- **Conventional Commits**：提交信息推荐采用 `<type>(<scope>): <summary>`（`feat`、`fix`、`perf`、`refactor`、`docs`、`test`、`ci`、`chore`；破坏性变更使用 `feat!:` 或 `BREAKING CHANGE:`）。
- **`CHANGELOG.md` vs `docs/PROGRESS.md`**：
  - [CHANGELOG.md](../CHANGELOG.md) 面向用户与升级者，记录按版本归类的 `Added` / `Changed` / `Fixed` / `Breaking Changes`，并直接作为 GitHub Release Notes 来源。
  - [docs/PROGRESS.md](PROGRESS.md) 面向开发与 UAT 交接，记录合入 SHA、验证器证据与未验证条件。
- 显著面向用户的功能/修复可在合入 `develop` 时补充到 `CHANGELOG.md` 的 `## [Unreleased]` 区块；若发版时 `[Unreleased]` 为空，发版脚本会自动基于上个 Tag 以来的 Conventional Commits 生成分组草稿。

## 3. CI 与 Release 解耦

| 工作流 | 文件 | 触发条件 | 职责 |
| --- | --- | --- | --- |
| **CI 验证** | [.github/workflows/ci.yml](../.github/workflows/ci.yml) | `push` / `pull_request`（`develop`、`main`） | `ubuntu-latest` 执行 `check`、`lint`、`validate:themes`、`build`、`test:release-system`、`test:homebrew`；`macos-15`（Apple Silicon arm64）执行 `build:desktop` 并校验 `ohmyagent-<version>-darwin-arm64.dmg`；**绝不发版** |
| **Tag 发布** | [.github/workflows/release.yml](../.github/workflows/release.yml) | **仅** `push: tags: ['v*.*.*']` 或 `workflow_dispatch` | 校验 `tag === v${package.json.version}` → 在 `macos-15` arm64 runner 构建单文件 Bun CLI 与 macOS App/dmg 并校验 `uname -m arm64` / dmg SHA-256 / `hdiutil verify` / `desktop bundle layout` → 运行 `test:release-system` / `test:homebrew` / `test:cli` / `test:distribution` → 生成 `.sha256` 与包含 tar.gz + dmg 的 `SHA256SUMS.txt` → 提取 `CHANGELOG.md` 对应章节发布 GitHub Release（自动区分 `--prerelease` 与 `--latest`）→ 稳定版派发 Homebrew cask 更新 |

同一 Tag 的 GitHub Release 发布资产：

- `ohmyagent-<version>-darwin-arm64.tar.gz` 与 `.tar.gz.sha256`：独立 Bun 单文件 CLI，供 `install.sh` / `oma update`。
- `ohmyagent-<version>-darwin-arm64.dmg` 与 `.dmg.sha256`：macOS Apple Silicon（M 系列）桌面 App，由 `macos-15` arm64 runner 构建并验证签名、挂载内容与首启说明；当前为 ad-hoc 签名、未公证。
- `SHA256SUMS.txt`：同时列出 tar.gz 与 dmg 的校验和。

## 4. 标准发版 SOP（在 UAT 确认且 `main` 已对齐后执行）

先确认已在干净的 `main` 工作树对齐 `origin/main` 与目标 `develop` SHA：

```sh
# 1. 预演发版计划与 Release Notes（不改文件、不提交）
npm run release -- patch --dry-run
# 其他目标：minor | major | preminor | prerelease | graduate | 0.3.0-rc.1

# 2. 执行版本升级、验证、更新 CHANGELOG.md、提交并打 annotated tag，推送触发 CI 自动发布
npm run release -- patch --push
```

若 GitHub Actions `macos-15` 队列拥堵，可在本机 Apple Silicon macOS 上执行本地构建、验收并直接幂等发布同一套资产：

```sh
npm run release -- patch --local-publish
```

本地发布会在本机 Apple Silicon macOS 上同时构建并上传 `tar.gz` 与 `dmg`（含各自 `.sha256` 与 `SHA256SUMS.txt`），稳定版发布后尝试派发 tap 的 `release-published` 事件。

### Homebrew tap（App cask）

Homebrew 通道只发布 macOS App cask（`wyf0931/homebrew-omatelier` 的 `Casks/omatelier.rb`），不提供 CLI formula；CLI 继续由 `scripts/install.sh` 与 `oma update` 分发。cask 的 `version` 与 `sha256` 必须来自同一 Tag Release 的 `ohmyagent-<version>-darwin-arm64.dmg` 与 `.dmg.sha256` 资产，由 tap 仓库 `.github/workflows/update-cask.yml` 调用 `scripts/update-homebrew-cask.mjs` 自动生成并提交，禁止手工修改。

- 立即更新：在 `wyf0931/pi-harness` 配置 repository secret `HOMEBREW_TAP_TOKEN`（对 `wyf0931/homebrew-omatelier` 有 `Contents: write` 权限），稳定版 `release.yml` 发布成功后会派发 `repository_dispatch`。
- 兑底同步：tap workflow 每小时检查最新稳定版 Release，缺少 dmg 资产时跳过，不产生失败或手工提交。
- 预发布版本不会更新 cask；本地可用 `node scripts/update-homebrew-cask.mjs --tap-dir <tap 仓库> --tag vX.Y.Z` 手动重跑。

### 预发布典型生命周期示例

```sh
npm run release -- preminor --push        # 0.2.0 -> 0.3.0-rc.1（Pre-release）
npm run release -- prerelease --push      # 0.3.0-rc.1 -> 0.3.0-rc.2（Pre-release）
npm run release -- graduate --push        # 0.3.0-rc.2 -> 0.3.0（Stable Latest）
```

### 发版后必须同步回 `develop`

每次发版在 `main` 产生 `chore(release): vX.Y.Z` 提交后，立刻快进或合回 `develop` 并推送，保证 `develop` 的 `package.json`、`package-lock.json` 和 `CHANGELOG.md` 始终与 `main` 一致：

```sh
git checkout develop && git merge --no-edit main && git push origin develop
```

## 5. 紧急修复（Hotfix）与问题版本撤回

- **Hotfix**：若 `main` 线上稳定版出现严重回归且 `develop` 已有未就绪大改动，可从 `vX.Y.Z` 切 `fix-hotfix-*` 修复并自测 → 合入 `main` → 执行 `npm run release -- patch --push` → 将该提交合回 `develop`。
- **问题版本处理**：已发布的 Git Tag **禁止强推覆盖或复用版本号**。若某版本存在严重缺陷，在 GitHub Releases 将其标记为非 latest（或标注已知问题/撤回资产），修复后发布新 `PATCH` 版本（如 `v0.2.1`）。
