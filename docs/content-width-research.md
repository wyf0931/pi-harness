# 内容列宽度调研

## 结论

控制页继续使用 960px 作为主区域的桌面内容列上限。它与 DeepSeek Harness 的 Plugins 和 Scheduled tasks 内容列宽度一致，也给当前六列任务表留出超过其 740px 最小布局宽度的空间。窄屏继续按主区域宽度收缩，任务表的横向滚动留在表格区域内。

聊天列与控制页解耦：消息列使用 `min(100cqw - 64px, clamp(736px, 64cqw, 880px))`，输入卡使用 `min(100cqw - 32px, 消息列 + 32px)`。DeepSeek Harness 默认 1280px 窗口下消息列 680px、输入卡 712px 略窄；736px / 768px 对齐 Codex / ChatGPT 一类 768px 输入卡节奏，同时保留 880px / 912px 的最大宽度与输入卡单侧外扩 16px 的关系（默认窗口下消息列外缘 800px、输入卡外缘 800px，两者居中对齐）。

## 依据

- **DeepSeek Harness 参考快照。** Plugins 的多个内容区上限为 960px。Scheduled tasks 的外围盒子把两侧响应式内边距加到 960px 上，扣除内边距后仍是 960px 内容列。Chat 默认使用基于会话列宽的自适应公式，正文上限为 880px，可被用户偏好覆盖。ohmyagent 控制页沿用 960px，聊天列则采用更宽的 736px / 768px 默认值并保留 880px / 912px 上限。 [Plugins 样式](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-plugin-manager/src/client/PluginManagerPage.module.css#L39-L61) [Scheduled tasks 样式](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-schedule/src/client/TaskManagerPage.module.css#L37-L46) [Chat 样式](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css#L498-L507)
- **GOV.UK。** Frontend v5 主容器默认是 960px，现行布局指南给出 1020px，并建议多数页面用较窄的正文列控制行长。主容器尺寸可按应用内容调整。 [Frontend v5 Sass API](https://frontend.design-system.service.gov.uk/v5/sass-api-reference/#govuk-page-width) [布局指南](https://design-system.service.gov.uk/styles/layout/)
- **W3C。** WCAG 2.2 AA 的重排准则采用等效 320 CSS px 的窄屏条件，对需要二维布局的数据表允许局部双向滚动。AAA 的视觉呈现准则讨论让用户能将文本块调到每行最多 80 字符（中日韩 40 字形），它规定的是可调文本行长。 [重排](https://www.w3.org/WAI/WCAG22/Understanding/reflow) [视觉呈现](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html)
- **Hacker News。** 讨论中有人指出固定的字数行长规则套到不同屏幕会受字号、设备和阅读习惯影响，也有人分享了缩短行长后更容易跟读的经验。这些经验支持分别考虑正文行长和应用内容列，具体尺寸以产品布局和窄屏测试为准。 [Visual design rules you can safely follow](https://news.ycombinator.com/item?id=34684761) [Readability: The Optimal Line Length](https://news.ycombinator.com/item?id=32337863)
