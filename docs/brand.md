# Omatelier

![Meta 和 Pinterest 明暗背景下的标志、字标与 32、16 像素 PNG](omatelier-preview.png)

## 名字

**Oma** 与法语 **atelier**（创作工坊）共用一个 a，写作 **Omatelier**，读作「欧玛特列」。前半段保留了 Oh My Agent 的来历，后半段说出了人在这里做的事。你可以为代码审查和研究简报分别配好一位 Agent，留下自己的工具、权限和评估样例，下一次再继续改进。

产品名在中英文界面保持一致。域名用 `ohmyagent.ai`，终端入口用 `oma`。安装别名、归档名、数据目录和存储键沿用 `ohmyagent`，避免影响升级和已有工作区。名称尚未完成商标核查。

## 设计取舍

[Codex](https://openai.com/index/introducing-the-codex-app/) 把多个编码任务放进同一个工作台，[Antigravity](https://antigravity.google/docs/cli/commands/agents/) 让用户管理不同的 Agent。两者都提示我们把应用标志和单个 Agent 的头像分开。[DeepSeek Harness](https://www.deepseek.com/en/harness/) 的插件组合和 [Claude Cowork](https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude) 围绕文件与项目展开的任务，也让我们放弃了只指向编程的终端提示符。

蓝色的 O 围出一块留白，像一张属于用户的工作台。右上角的朱红嵌片转过 12°，像刚刚取出、准备更换的模块。外框始终留在原处，模型、技能、工具和权限可以独立调整。嵌片与外框之间的空隙让单色印刷也能保留这个动作。它是标志的一部分，不能用作通知或运行状态。

## 使用

- [可编辑 SVG](../apps/web/public/omatelier.svg) 以 64 × 64 为画布。浅色用靛蓝 `#414EE4` 和朱红 `#ED5029`，深色用 `#99AAFF` 和 `#FF8964`。SVG 根据宿主配色切换。侧栏显示 24 × 24 CSS px，新对话页显示 32 × 32 CSS px，字标沿用系统字体。
- [单色 SVG](../apps/web/public/omatelier-mono.svg) 适合印刷和模板。深底可将两部分一起反白。保持等比缩放，不填平缺口，不叠加外框。
- 标签页优先用 SVG。[16 px](../apps/web/public/favicon-16.png) 和 [32 px](../apps/web/public/favicon-32.png) 是透明浅色版 PNG 回退。修改母版后，在浅色模式下按目标尺寸直接栅格化，再检查右上角的两条间隙。
- 验收时运行 `npm run build && node --test tests/i18n.test.mjs`。另在 Meta 与暖色 Pinterest 中切换明暗，检查侧栏、新对话页和标签页。上图依次为 Meta 浅色、深色和 Pinterest 浅色、深色，右侧为固定色 PNG。
