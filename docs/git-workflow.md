# 并行开发与发布

## 分支与职责

| 分支 | 用途 | 写入者 |
| --- | --- | --- |
| `main` | 已通过本地 UAT 的发布版本 | 人工发布者（或在用户确认 `uat ok` 后由授权 PM 推进） |
| `develop` | 已自测并集成的 UAT 候选版本 | 任务负责人（完成自测后自动合入，串行更新） |
| `feat-*`、`fix-*` | 从 `develop` 切出的单个功能或缺陷修复 | 任务负责人，每个任务独立 worktree |

多人或多 agent 可以同时开发。共享协议、数据库迁移、锁文件、功能清单等共同修改点提前约定负责人或合入顺序。有依赖的任务等前置变更进入 `develop` 后再切分支。 [调研记录](git-workflow-research.md)

## Bug Fix / Feature 开发与自动合入 SOP

1. **创建任务分支与 worktree**：开工前核对 `git status --short --branch` 和 `git worktree list`，从最新 `develop` 创建独立任务分支和 worktree，例如 `git worktree add -b feat-f03-approval ../pi-harness-f03 develop` 或 `fix-<主题>`。使用已有个人任务 worktree 时，先核对其基线并在合入前同步最新 `develop`。
2. **实现与自测门禁**：任务负责人在独立 worktree 复现问题、完成代码/测试修改，并跑通最小必要自测门禁后提交代码：
   - 静态与构建检查：`npm run check`、`npm run lint`、`npm run build`（默认 `--logLevel warn`，并支持 `OMA_SKIP_BUILD=1` 复用已有 `dist/web`）、`git diff --check`
   - **仅跑直接受影响**的功能专项测试；多文件自测建议 `npm run build && OMA_SKIP_BUILD=1 node --test tests/a.test.mjs tests/b.test.mjs` 一次构建跑完（同时启动多个 Host 时，为每个实例设置不同的 `PORT`、`PI_DATA_DIR` 和受控 `PI_WORKSPACES`，见 [启动与验收](BOOTSTRAP.md)）。
   - **默认不打包**：普通功能/缺陷任务不执行 `build:sidecar`、`build:desktop`、`test:sidecar` 或 `test:desktop` 打包（用户会自行打包）；仅当任务本身涉及打包/分发/桌面壳/sidecar/构建链路时，才按需执行对应打包与验证。
3. **自测通过后自动合入 `develop`**：所有自测与静态检查通过后，任务负责人直接将任务分支合入本地 `develop`，无需额外人工审批：
   - 确认 `develop` worktree 干净，使用 `git merge --no-ff <任务分支>` 留下功能/修复边界。
   - 若遇合并冲突，先在任务分支同步最新 `develop` 解决冲突并重跑冲突相关测试，再重新合入。
   - 合入 `develop` 后复跑 `npm run check`、`npm run lint`、`git diff --check`（无冲突合入无需重复全量回归或打包）；若涉及 [功能清单](features.md) 登记项，在 `develop` 串行运行直接对应的核心验证器（支持批量：`npm run verify:feature -- <ID1> <ID2>`，一次构建跑完）并提交生成的证据，同时更新 [项目进度](PROGRESS.md)，写明合入 SHA、变更范围、已验证范围与未验证条件。
   - 若合入后检查失败，立即修复或撤回该次合入，保持 `develop` 始终处于可 UAT 状态。
4. **清理临时 worktree（按需）**：确认任务分支已合入且 worktree 干净后，临时 worktree 用 `git worktree remove <路径>` 清理，再从 `develop` 用 `git branch -d <任务分支>` 删除已合入的本地分支；长期复用的个人 worktree 可保留。并行 worktree 构建过桌面应用的，合入前或合入后执行 `./ops.sh clean`（可在任意 worktree 运行，会清理所有已注册 worktree 的旧 `dist/release` 与 Tauri release bundle 并反注册 LaunchServices 记录，保留源码、依赖、用户数据与 `/Applications/Omatelier.app`）；只允许 `/Applications/Omatelier.app` 被 Launchpad / Spotlight 索引。

## 本地 UAT 与发布

1. 用户默认直接在本地 `develop` 分支进行人工 UAT。需要让候选版本保持固定时，可从候选 SHA 创建独立验收 worktree，并使用独立端口与 `PI_DATA_DIR`。
2. UAT 发现问题时，从 `develop` 切 `fix-*` 分支修复，完成自测后同样自动合入 `develop`，由用户在新 SHA 上复验。UAT 期间可以继续集成其他任务，后续提交留待下一轮确认。
3. 人工确认具体 SHA（或明确表示 `uat ok`）后，在干净的 `main` worktree 获取远端状态，先以 `git merge --ff-only origin/main` 对齐，再用 `git merge --ff-only <已确认SHA>` 推进本地 `main`。推送前核对 `git rev-parse HEAD` 等于已确认 SHA，并检查 `git log --oneline origin/main..HEAD` 为本轮发布范围后推送 `main`（参见 [项目参考](MEMORY.md) 的协作约定）；若快进失败或远端已有推进，先复核候选与发布基线。
4. **正式发版与回合并**：按 [版本管理与发布规范](RELEASE.md) 在 `main` 执行 `npm run release -- <target> --push`（或队列拥堵时 `--local-publish`）完成 SemVer 升版、`CHANGELOG.md` 冻结与 Tag 驱动发布（推送 `main` 本身不再自动发版）；发版后立即将 `chore(release): vX.Y.Z` 合回 `develop` 并推送，保持双分支版本一致。
