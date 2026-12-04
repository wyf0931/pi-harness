# 会话文件抽屉调研

## DeepSeek Harness

- 聊天在助手消息结束后将 Markdown 文件链接交给当前会话的右侧边栏。相对路径按会话工作区解析，重复打开复用同一文件标签，文件缺失时在预览内显示错误。右侧边栏还提供独立的工作区文件树，可在保留对话的同时切换内容。 [聊天文件链接](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-chat/README.md#reference-previews) · [右侧边栏](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sidebar-right.md)
- 已完成轮次区分变更文件汇总与通过 `present` 显式声明的交付物。路径来源包括已记录的变更、成功的文件操作和显式交付。存在歧义的同名引用保持为普通代码文本。交付卡打开文件预览，轮次审查展示当时的变更快照。Host 重启后，未持久保存的变更汇总可能无法恢复。 [交付物与变更记录](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-deliverables/README.md)

## Codex

- 桌面端公开文档确认有工作区文件树、文件搜索、并排视图和 Git 审查面板。审查范围包括工作区变更、暂存变更和最近一轮助手变更，文件名也可在所选编辑器中打开。 [桌面端快捷键](https://learn.chatgpt.com/docs/reference/commands#keyboard-shortcuts) · [代码审查](https://learn.chatgpt.com/docs/code-review#what-changes-it-shows)
- iOS 发布说明确认可以从已发送的提示词打开附件，也可以从文件链接进入预览并关闭返回原任务。公开资料覆盖这些单独入口，当前会话统一的 Input / Output 清单尚未获得证实。 [ChatGPT 与 Codex 发布说明（2026 年 11 月）](https://learn.chatgpt.com/docs/changelog#november-2026)

## ohmyagent 的取舍

- 宽屏在聊天旁显示抽屉，窄屏覆盖在聊天上。文件条目提供预览或下载，并保留返回来源消息或交付记录的入口。单个会话的已存记录定义列表范围，工作区文件导航属于独立入口。
- 工作区交付物按会话内记录的规范路径保留最新写入，目录区分同名文件。预览使用已保存的写入快照，下载读取当前工作区文件。上传按文件名和字节去重，下载使用原始字节。具名文本按标题保留最新版本，团队交接保留各自的记录。缺失的当前文件仍可展示已有快照，下载沿用 Library 的工作区边界检查。
- 旧版 Web 聊天只接收文本。历史 Durable 用户消息若仍保有受支持的内嵌图片字节，列表显示通用文件名。其他历史内容通过已有交付记录恢复。
