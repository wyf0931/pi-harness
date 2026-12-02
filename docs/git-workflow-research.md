# Git 开发流程调研

## Hacker News 的实践

- 有团队从 GitFlow 改为主干开发，结合短分支、持续检查和按需切出发布线，报告发布频率和可预测性改善。评论还提到测试投入和功能开关，改善来自整套变更。另一位参与者使用 `develop` 构建测试版本，把生产发布单独处理。 [HN · How I learned to stop worrying and push to master](https://news.ycombinator.com/item?id=29583792)
- 有团队把功能分支先合入 `develop` 供 QA，再逐个合入 `main`。讨论指出，这会让 QA 测试的代码组合与实际发布的组合不同。由此推导，本仓库应把人工 UAT 绑定到一个提交 SHA，整批推进同一 SHA。 [HN · Trunk-Based Development: Game Changers](https://news.ycombinator.com/item?id=34733805)
- 有开发者以 issue 为起点，为每项任务创建一个 worktree 和分支，再在那里启动 agent。另一个团队报告，多份应用同时在一台机器上运行需要独立端口，机器资源也会限制同时运行的实例数。这些是个人和团队的使用经验。 [HN · wt](https://news.ycombinator.com/item?id=46765489) [HN · Boxes.dev](https://news.ycombinator.com/item?id=48399358)

## Git 的行为

- Worktree 可以在同一 Git 仓库中并行检出多个分支。每个 worktree 有独立的工作目录、索引和 HEAD，分支引用等仓库元数据由各 worktree 共享。Git 默认拒绝把同一分支检出到第二个 worktree，支持通过 `git worktree add --detach` 检出固定提交供 UAT。 [Git · git-worktree](https://git-scm.com/docs/git-worktree)
- 当当前分支是目标提交的祖先时，`git merge --ff-only <SHA>` 可以把当前分支指向该提交。历史分叉时命令失败。发布时还应核对更新后的 `main` 与批准 SHA 一致，因为目标已经是当前分支祖先时，Git 会报告已是最新状态。 [Git · git-merge](https://git-scm.com/docs/git-merge)
