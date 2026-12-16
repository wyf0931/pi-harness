# OS 级 Sandbox 方案对比、边界与设计（#85）

本文记录 ohmyagent 为 Agent 工具执行引入 OS 级隔离的技术调研、后端选型、权限边界、配置模型与分阶段演进路线。此能力与 #19 的 CodeMode QuickJS 64MB 脚本内存沙箱互补，并与 #99 应用层 Guardrails 构成纵深防御。

---

## 1. 候选方案对比

| 维度 | macOS Seatbelt (`sandbox-exec`) | NVIDIA OpenShell (`openshell`) | Gondolin (`@earendil-works/gondolin`) | Linux `bubblewrap` / Landlock |
| --- | --- | --- | --- | --- |
| **支持平台** | 仅 macOS（arm64 / x86_64，实测通过 macOS 26.5.2 / Darwin 25.5.0） | Linux 原生（Landlock + seccomp）；macOS 依赖 Docker/Podman/MicroVM；Windows 实验性 WSL2 | macOS（Apple Silicon `libkrun` / QEMU）与 Linux（KVM / QEMU） | 仅 Linux |
| **隔离层级** | XNU 内核 MAC（与宿主共享内核，独立文件系统写/读与网络内核规则） | Linux 内核 LSM + seccomp / 容器 / MicroVM + 默认拒绝网络代理 | 硬件虚拟化 Linux MicroVM（独立 guest 内核 + 宿主 VFS 与 HTTP 代理） | Linux Mount / Net / PID 命名空间 + Landlock |
| **外部依赖** | **零依赖**（`/usr/bin/sandbox-exec` 随 macOS 内置） | 需用户安装 `openshell` CLI/daemon + macOS 上需 Docker/Podman 运行时 | 需下载 Linux kernel + rootfs 镜像（50–200 MB+）与 `libkrun` / `qemu` 运行时 | 需系统安装 `bwrap` 或 Linux >= 5.13 内核支持 Landlock |
| **分发成本（对齐 `oma` 单文件 ~26 MB）** | **0 KB 增量**；Node 开发态与 Bun 单文件 `oma` 开箱即用 | 无法打入单文件二进制，依赖外部守护进程与容器生态 | 镜像与原生 hypervisor 体积过大，只适合按需下载的可选后端 | 仅 Linux 包管理器依赖，无法服务 macOS 首期主力平台 |
| **单次命令启动开销** | ~5–15 ms | 秒级网关/沙箱准备 + 容器开销 | < 1 s MicroVM 冷启动（复用 VM 时毫秒级） | ~5–20 ms |
| **网络与凭据能力** | 支持内核级 `network-outbound` / `network-inbound` 开关（含环回 Host API 阻断）；无域名白名单代理 | 原生默认拒绝网络代理 + 域名白名单 + 宿主侧凭据注入 + SMT 策略校验 | 原生宿主侧 HTTP 域名白名单 + 宿主侧凭据代理注入 | 支持 `--unshare-net` 断网；域名白名单需额外代理 |
| **维护风险** | Apple man 手册标注 deprecated，但 Apple 自身及 Chromium / Nix / Codex CLI / Claude Code 在 macOS 26 仍长期依赖；必须对路径做 `realpath` 规范化并防范 SBPL 字符串注入 | 外部 CLI 与策略格式演进较快，需跟踪守护进程兼容性 | 与 Pi Durable 同属 Earendil Works 生态，长期契合度极高，但 guest 镜像与原生库分发运维重 | 需处理不同 Linux 发行版 unprivileged userns 限制 |

### 选型结论

1. **先抽象可插拔 `SandboxBackend` + `SandboxedExecutionEnv`（`packages/pi-adapter/sandbox.ts`）**：所有内置文件与 Shell 工具统一经由 Pi Durable `HarnessOptions.env` 获取执行环境，避免与任何单一后端耦合。
2. **首期（#85）交付 `macos-seatbelt`（macOS 原生零依赖内核沙箱）**：
   - 完美契合当前首期分发平台（`darwin-arm64` Bun 单文件 `oma`）与零外部依赖约束；
   - 在内核层强制限制文件写权限、敏感路径/跨工作区/Host 数据目录读权限、网络出口与环回 Host API 访问；
   - 同时在 `SandboxedExecutionEnv` 层为 Pi Durable 的 `read` / `write` / `edit` / `ls` / `find` / `grep` 补齐严格的工作区规范路径边界校验。
3. **多平台与强虚拟化后端拆分为独立后续 Issue**：
   - **Linux (`bubblewrap` / Landlock) 与 Windows/WSL2**：见 [#104](https://github.com/wyf0931/pi-harness/issues/104)
   - **Gondolin MicroVM 与 OpenShell / 容器强隔离后端（含域名白名单代理与凭据注入）**：见 [#105](https://github.com/wyf0931/pi-harness/issues/105)

---

## 2. 隔离边界（隔离对象 vs. 宿主侧组件）

采用**按工具执行环境隔离（`ExecutionEnv`）**，而非将整个 Host 进程放入沙箱：

| 组件 | 是否在 OS Sandbox 内执行 | 边界说明 |
| --- | --- | --- |
| **`bash` 工具及其全部子进程** | ✅ 是（内核级） | 通过 `sandbox-exec -p <sbpl> /bin/bash -c ...` 执行；子 shell、Python/Node/Git/编译产物均受同一内核规则约束，无法通过 symlink 或子进程绕过 |
| **内置文件工具（`read`/`write`/`edit`/`ls`/`find`/`grep`）** | ✅ 是（`SandboxedExecutionEnv` 边界） | 所有路径经 `realpath` 规范化校验（含未创建目标的最近存在祖先解析），禁止越出活动工作区与显式授权路径；始终禁止访问 `PI_DATA_DIR`；允许读取本沙箱生成的 `bash` spill 输出日志 |
| **Team 成员、`delegate_agent` 子代理与 Eval 评测会话** | ✅ 是（自动继承） | 均通过 `HarnessOptions.env(target, context)` 构建环境，自动按所属 `workspaceId` + `profileId` 解析生效策略 |
| **CodeMode（#19）** | ✅ 双层隔离 | JS 逻辑运行于 QuickJS WASM 64MB 内存沙箱；脚本内部发起的嵌套 `bash` / 文件工具调用仍路由至 `SandboxedExecutionEnv` |
| **Host 进程、SQLite（`sessions.sqlite`）、`preferences.json`、Memory 索引** | ⛔ 留在 Host（受沙箱保护） | 沙箱策略在最后一条显式叠加 `(deny file-read-data (subpath "<PI_DATA_DIR>"))` 与 `(deny file-write* (subpath "<PI_DATA_DIR>"))`，即使 `PI_DATA_DIR` 位于工作区子目录（如开发态 `.pi-harness`）也不可读写 |
| **LLM Provider 请求与凭据** | ⛔ 留在 Host | 模型推理请求由 Host 进程发起，API Key 绝不暴露给沙箱；启用 `sanitizeEnv`（默认开启）时自动从 `bash` 子环境剥离常见 `*_API_KEY`/`*_TOKEN`/`*_SECRET` 等宿主环境变量 |
| **MCP Servers（`stdio` / `http`）与 Pi Extensions** | ⛔ 留在 Host（当前边界） | 继续按宿主进程 / Host 派生子进程运行，受 #99 Guardrails 与后续 #7 MCP 工作区隔离约束；将 `stdio` MCP 子进程纳入 OS Sandbox 留待 #105 评估 |

### 文件系统与网络模式

- **`workspace-write`（推荐默认）**：
  - **写操作**：内核默认全拒绝（`(deny file-write*)`），仅放行活动工作区、每次命令独占的隔离 `TMPDIR`（命令结束立即清理）、标准设备节点（`/dev/null` 等）及用户配置的 `extraWritePaths`。
  - **读操作**：允许读取系统与开发工具链（`/usr`、`/bin`、`/opt/homebrew` 等），内核明确拒绝读取 `PI_DATA_DIR`、其他已注册工作区、敏感凭据目录（`~/.ssh`、`~/.aws`、`~/.gnupg`、`~/.kube`、`~/.docker`、`~/.config/gh`、`~/.npmrc`、`~/.netrc`、`~/.git-credentials`、`~/Library/Keychains`、`~/.pi` 等）以及个人目录（`~/Desktop`、`~/Documents`、`~/Downloads`、`~/Mail`、`~/Messages` 等；若活动工作区位于其下，仅放行工作区子树）。
- **`workspace-strict`**：
  - 在 `workspace-write` 基础上，额外拒绝读取整个 `$HOME`、`/private/tmp` 与宿主 `$TMPDIR`（仅放行活动工作区、隔离 `TMPDIR` 与显式配置的 `extraReadPaths`），并设置 `GIT_CONFIG_GLOBAL=/dev/null` 保证 `git` 可用。
- **网络开关（`networkMode`）**：
  - `off`（默认）：内核强制 `(deny network-outbound)` 与 `(deny network-inbound)`，同时阻断公网访问与对本机 `127.0.0.1` Host API 的自篡改请求。
  - `on`：允许沙箱内命令发起网络请求（例如 `npm install`、`git fetch`、`git push`）。
- **Git Worktree 关联 `.git` 目录与 `gitCredentials` 凭据模式（#86）**：
  - **Worktree 公共 `.git` 自动放行**：当会话绑定在 Git worktree（含 `<PI_DATA_DIR>/worktrees/...` 托管目录）时，Seatbelt 仅自动放行该 worktree 目录及其关联的 `git-common-dir`（`.git` 元数据目录），主工作树源码、`PI_DATA_DIR` 中的 `preferences.json`/`sessions.sqlite`/`memories/` 以及其他 worktree 继续保持内核级隔离。
  - **`gitCredentials` 三档策略**（支持全局、Workspace、Profile 覆盖）：
    - `off`（默认）：完全屏蔽 `~/.ssh` 与 `~/.config/gh`；需要推送时可使用聊天右侧抽屉 `Git` 标签页的宿主侧 **Push branch** 按钮。
    - `ssh-agent`（推荐）：仅只读放行 `~/.ssh/known_hosts`、`~/.ssh/config`、`~/.ssh/config.d`、`~/.ssh/*.pub` 与 Git 全局配置，通过宿主 `SSH_AUTH_SOCK` 完成签名，**私钥文件始终不可读**（需先在宿主终端执行 `ssh-add --apple-use-keychain` 加载密钥；`Settings → Sandbox` 与自检会实时提示已加载数量）。
    - `host`：只读放行 `~/.ssh`、`~/.config/gh`、`~/.git-credentials` 与 `~/Library/Keychains`（写入仍严格限制在当前 worktree），适合希望 `git push` 与 `gh` CLI 零配置全自动运行的编码 Profile。

---

## 3. 配置模型与 Fail-Closed 语义

- **配置入口（三处联动，单一事实来源）**：
  - **全局基线与例外总览**：`Settings → Sandbox`（`GET/POST /api/settings/sandbox`、`POST /api/settings/sandbox/test`），聚焦全局策略，并以稀疏列表仅展示实际偏离全局默认的 `Overrides (N)`（支持 `+ Add override` 与一键恢复继承）。
  - **工作区就地配置**：左侧边栏工作区 `…` 菜单 → **`Workspace settings`** 弹窗（`POST /api/settings/sandbox/workspace/:id`），顶部展示当前继承的全局默认基线并支持按工作区覆盖与恢复继承。
  - **智能体就地配置**：`Profiles → New / Edit profile → Sandbox` 标签页（`POST /api/settings/sandbox/profile/:id`），支持新建/编辑时一站式设置该智能体的覆盖策略；存在覆盖时在卡片元信息轻提示摘要。
  - **会话状态透明**：当当前会话解析出的有效沙箱策略为启用时，聊天顶栏在工作区信息旁显示轻量盾牌图标与生效策略提示（支持中英文 i18n）。
  - 所有配置持久化在 `preferences.json` 的 `sandboxPolicy` 字段，保存后对下一次工具调用立即生效（无需重启 Host）。
- **多层覆盖优先级**：
  `全局默认（SandboxPolicy）` → `Workspace 覆盖（workspaceOverrides[workspaceId]）` → `Profile 覆盖（profileOverrides[profileId]）`
  - 既支持全局开启、针对个别受信任工作区关闭或放开网络，也支持全局关闭、仅针对特定工作区或高风险 Profile 强制开启隔离。
- **严格 Fail-Closed（绝不静默回退）**：
  - 只要某次会话解析出的有效策略为 `enabled: true`，而当前平台无可用后端、`/usr/bin/sandbox-exec` 缺失/不可执行（支持通过 `PI_SANDBOX_EXEC_PATH` 覆盖以做故障验证）或预检探针失败，则直接抛出 `SandboxUnavailableError` 并返回工具错误结果，**绝不静默回退到宿主 `NodeExecutionEnv`**。
- **在线自检（Test sandbox）**：
  - `Settings → Sandbox` 提供 **Test sandbox** 按钮，在临时隔离目录内实时验证 5 项核心约束（工作区读写放行、越权写拒绝、越权读 `PI_DATA_DIR`/相邻工作区拒绝、文件工具边界拒绝、以及 `networkMode: 'off'` 下网络阻断）。
