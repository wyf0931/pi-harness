# ohmyagent

基于 Pi Durable 的本地 Web 编程工作台。通过浏览器在指定工作区与模型协作，查看工具结果、团队交付和执行记录。

## 安装与启动

首版安装包面向 Apple Silicon Mac。从 [GitHub Releases](https://github.com/wyf0931/pi-harness/releases) 下载当前版本的 `ohmyagent-<版本>-darwin-arm64.tar.gz`，解压后进入目录：

```sh
./ohmyagent install
~/.local/bin/ohmyagent
```

安装包包含 Node.js 和运行依赖。命令会显示本机的 Web 地址，默认是 `http://127.0.0.1:4317`。端口被占用时可加 `--port 4320`。按 Ctrl+C 停止，重新运行可继续使用原来的数据。

首次启动会创建自己的数据库和默认工作区。通过 **Settings → Models** 设置可用的模型和自己的 Provider 凭据。远程 Provider 和版本更新需要联网。数据默认保存在 `~/Library/Application Support/ohmyagent/`，也可用 `PI_DATA_DIR` 指定安装目录之外的位置。

安装时也会提供短命令 `oma`。若已将 `~/.local/bin` 加入 PATH，可直接用 `oma` 或 `ohmyagent`，两者支持相同的参数。如果 `~/.local/bin/oma` 已被占用，安装会保留现有文件。用早期测试包升级后，可运行一次 `~/.local/bin/ohmyagent install` 补上短命令。停止 Host 后，用 `~/.local/bin/ohmyagent update` 从 GitHub 更新，或用 `~/.local/bin/ohmyagent uninstall` 删除程序。两者均保留数据库、Provider 配置和工作区。

## 从源码开发

需要 Node.js ≥22.19.0。

```sh
npm ci
npm run dev
```

打开 [本地工作台](http://127.0.0.1:4317)。默认模型为 Qwen 3.8 Flash。从 **Settings → Models** 配置 Provider 与默认模型。Host 可复用本机指定的 Pi 千问配置，并读取 Pi 用户级 MCP 配置。配置项、测试环境和生产构建见 [启动与验收](docs/BOOTSTRAP.md)。

## 产品入口

- **Workspaces / New chat** 选择目录和模型，首条消息建立会话。可查阅历史、展开工具结果及停止运行。
- **Profiles / Teams** 配置新聊天使用的指令与资源。支持团队顺序交接、独立并行和负责人汇总。
- **Plugins** 的三个标签页管理 UI 插件、技能和 MCP 服务器。
- **Library / Automations** 浏览具名产物和自动化执行历史。安装 Developer tools 后可从聊天或运行历史打开 Trace。

Host 为本地单用户模式。执行功能通过受控工作区验证，用户权限边界见 [Web 设计](docs/DESIGN.md)。UI 布局和默认主题沿用 DeepSeek Harness 的开源 Web 实现。 [许可证](licenses/deepseek-harness.txt)

## 接手开发

从 [AGENTS.md](AGENTS.md) 进入，查看 [当前进度与本地/远端基线](docs/PROGRESS.md)、[下一项任务](docs/TASKS.md) 和 [功能验收](docs/features.md)。


## 许可

ohmyagent 原创代码采用 [PolyForm Noncommercial License 1.0.0](LICENSE.md)。可按该许可进行非商业使用、修改和分发。商用须另行获得版权所有者授权。

源自 DeepSeek Harness 的代码继续适用 [DeepSeek MIT 许可](licenses/deepseek-harness.txt)。其他第三方组件分别适用其原有许可。
