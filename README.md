# ohmyagent

运行在自己电脑上的 AI 编程工作台。用浏览器和模型协作，让它在指定工作区读写文件、执行命令，并查看工具调用和运行记录。基于 Pi Durable。

## 快速开始

1. **安装** · Apple Silicon Mac 用户可从 [GitHub Releases](https://github.com/wyf0931/pi-harness/releases) 下载 `ohmyagent-<版本>-darwin-arm64.tar.gz`。安装包自带 Node.js。首个安装包发布前，可[从源码启动](#从源码启动)。
2. **启动** · 解压安装包，在解压出的目录中运行：

   ```sh
   ./ohmyagent install
   ~/.local/bin/ohmyagent
   ```

3. **开始聊天** · 打开 [本地工作台](http://127.0.0.1:4317)，在 **Settings → Models** 配置模型和自己的 Provider 凭据，再用 **New chat** 选择工作区并发送消息。

如果 `~/.local/bin` 已加入 PATH，可直接运行 `oma` 或 `ohmyagent`。如果本地已有同名的 `oma`，安装会保留它。端口冲突时可用 `~/.local/bin/ohmyagent --port 4320`，按 Ctrl+C 停止。

## 使用

- **Profiles / Teams** · 为不同任务配置指令、工具和技能，也可以组织多个角色协作。
- **Plugins** · 管理插件、技能和 MCP 服务。
- **Library / Automations** · 查看产物和自动化历史。启用 Developer tools 后，可通过 Trace 查看运行细节。

### CodeMode 辅助模型

在 **Settings → Models** 添加 Provider 并配置凭据，再分别选择并启用 **Image generation** 或 **Decision model**。可选模型来自 Pi 1.7.0 的对应类型目录。OpenRouter 的 `black-forest-labs/flux.2-klein-4b` 和 `typesafe/jev-1.14` 已分别完成文本生图和文本分类验证。实际可用性取决于 Provider、模型和账户权限。

在 **Profiles → Tools** 勾选 `codemode` 和需要的 **Image generation** 或 **Decision model**，然后新建聊天。CodeMode 可按请求调用 `tools.generate_image({ prompt })` 或 `tools.classify({ state, questions })`。分类返回 choice、score 或 bool 的结构化估计。应用的对话模型仍按聊天配置使用。

所选 Provider 会收到生图提示词，或分类的文本数据和问题，并可能收取费用。Trace 显示模型、可用 token 用量及 Provider 报告金额或目录估算，实际费用以 Provider 账单为准。图片保存在 Host 数据目录内的会话数据库中，可在聊天、Chat files 和 Library 预览和下载。

两项能力默认关闭。关闭配置会阻止后续调用，修改 Profile 工具权限对新聊天生效。停止或超时会取消本地等待，Provider 仍可能完成并计费。重启时 Durable 复用已经提交的嵌套结果，执行中断的调用报告错误，不自动重发。重新发起请求可能产生新的费用。

## 更新与卸载

先停止正在运行的服务，再按需执行：

| 操作 | 命令 |
| --- | --- |
| 查看版本 | `~/.local/bin/ohmyagent --version` |
| 更新 | `~/.local/bin/ohmyagent update` |
| 卸载 | `~/.local/bin/ohmyagent uninstall` |

更新和卸载会保留数据库、Provider 配置和工作区。数据默认位于 `~/Library/Application Support/ohmyagent/`，也可通过 `PI_DATA_DIR` 指定安装目录以外的位置。

## 从源码启动

需要 Node.js 22.19.0 或更新版本。

```sh
git clone https://github.com/wyf0931/pi-harness.git
cd pi-harness
npm ci
npm run dev
```

打开 [本地工作台](http://127.0.0.1:4317)。开发配置和测试见[启动与验收](docs/BOOTSTRAP.md)，贡献流程见 [AGENTS.md](AGENTS.md)。问题或建议请提交到 [GitHub Issues](https://github.com/wyf0931/pi-harness/issues)。

## 许可

项目原创代码采用 [PolyForm Noncommercial 1.0.0](LICENSE.md)，商用须另行获得版权所有者授权。源自 DeepSeek Harness 的代码保留 [MIT 许可](licenses/deepseek-harness.txt)，其余第三方组件适用各自的许可。
