# 并行开发与发布

## 分支与职责

| 分支 | 用途 | 写入者 |
| --- | --- | --- |
| `main` | 已通过本地 UAT 的发布版本 | 人工发布者 |
| `develop` | 已集成的迭代版本 | 当轮集成人，可由一个指定 agent 担任 |
| `feat-*`、`fix-*` | 从 `develop` 切出的单个故事或修复 | 任务负责人，每个任务独立 worktree |

多人或多 agent 可以同时开发。共享协议、数据库迁移、锁文件、功能清单等共同修改点提前约定负责人或合入顺序。有依赖的任务等前置变更进入 `develop` 后再切分支。 [调研记录](git-workflow-research.md)

## 开发与集成

1. 集成人在独立 worktree 持有 `develop`。开工前核对 `git status --short --branch` 和 `git worktree list`，从最新集成提交创建任务 worktree，例如 `git worktree add -b feat-f03-approval ../pi-harness-f03 develop`。
2. 任务负责人在自己的 worktree 提交代码、验收命令与结果，交付分支名和提交 SHA。需要同时启动多个 Host 时，为每个实例设置不同的 `PORT`、`PI_DATA_DIR` 和受控 `PI_WORKSPACES`。 [启动与验收](BOOTSTRAP.md)
3. 集成人逐次把任务分支合到 `develop`，使用 `git merge --no-ff <任务分支>` 留下故事边界。冲突交回任务负责人在任务分支处理。合入后复跑静态检查与受影响功能的验收，由集成人串行运行登记的验证器，提交生成的证据，检查通过后再共享集成结果。失败时先修复或撤回该次合入，再继续集成。 [功能清单](features.md)
4. 确认任务分支已合入且 worktree 干净后，用 `git worktree remove <路径>` 清理，再从 `develop` 用 `git branch -d <任务分支>` 删除已合入的本地分支。

## 本地 UAT 与人工发布

1. 修复通过任务验收后，由任务负责人依照集成流程直接合入本地 `develop`。合入后的检查通过后，记录候选提交 SHA、变更范围和检查结果。用户默认在 `develop` 上进行人工 UAT。需要让候选保持固定时，可从候选 SHA 创建独立验收 worktree，并使用独立 Host 数据目录。
2. 人工确认具体 SHA。UAT 发现问题时，开 `fix-*` 分支修复并合入 `develop`，再以新 SHA 建立候选。UAT 期间可以继续集成，后续提交留待下一轮确认。
3. 人工发布者在干净的 `main` worktree 获取远端状态，先以 `git merge --ff-only origin/main` 对齐，再用 `git merge --ff-only <已确认SHA>` 推进本地 `main`。推送前核对 `git rev-parse HEAD` 等于已确认 SHA，并检查 `git log --oneline origin/main..HEAD` 是本轮发布范围。推送 `main`；若快进失败或远端已有推进，先复核候选与发布基线。

## 首次启用

当前发布分支的工作树有未提交改动，包含产品代码及文档迁移。先审查现有差异并确定哪些内容进入首轮集成。在保留这些修改的前提下，从当前发布提交创建 `develop`，将选定改动提交在 `develop`。待原工作树干净后，再安排 `main`、`develop` 和任务 worktree。 [当前进度](PROGRESS.md)
