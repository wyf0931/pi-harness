# Omatelier 界面文案与操作

## 文案

- **从用户要做的动作写起。** 英文按钮用 sentence case。列表标题已明确对象时，主按钮可写 `New` 或 `Add`，无障碍名称仍保留对象，例如 `New agent`。弹窗标题说明任务，例如 `New agent` 或 `Add MCP server`。 [GOV.UK Design System](https://design-system.service.gov.uk/components/button/)
- **每个动词对应一个结果。** `Create` 创建新的 Agent、Team 或定时任务，`Add` 把工作区、提供商或服务器加入配置，`Save` 提交编辑。一个区域同时处理凭据和默认模型时，使用 `Save credentials` 和 `Set default`。 [GOV.UK Design System](https://design-system.service.gov.uk/components/button/)
- **统一品牌与术语。** 面向用户的产品名称统一使用 `Omatelier`，不得在聊天输入、运行态、附件说明或通用设置文案中暴露 `Pi`（仅在扩展/技能发现目录、遥测 Span 等底层运行时协议说明处保留 `Pi Extensions`、`Pi Durable`、`~/.pi/...`）。面向用户的可复用智能体统一使用 `Agent` / `智能体`，不得暴露内部实现词 `profile` / `profiles`（仅代码标识符与协议键保留 `profile`）。
- **用用户在导航中看到的词。** 面向用户的会话叫 `chat`，技能预览用 `Use in new chat`，跳到来源会话用 `Open chat`。同一张卡片包含预览和跳转时，两项操作各有文字。
- **确认操作写明后果。** 不可逆的破坏性操作需要确认。弹窗标题和描述写明操作、对象与后果，确认按钮仅用动词 `Delete` 或 `Remove`。处理中用 `Saving…`、`Creating…` 等主动状态。失败提示放在对应弹窗或表单中，保留输入以供修正。 [GOV.UK Design System](https://design-system.service.gov.uk/components/summary-list/)

## 图标与布局

- 聊天顶栏的 Agent 与 Workspace 是只读信息，共用图标尺寸、灰色文本和间距。Agent 使用人物图标，Workspace 使用文件夹图标。
- 铅笔用于卡片上的编辑。图标按钮保持可见，带有无障碍名称、可见的键盘焦点，以及悬停和聚焦提示。Esc 可关闭提示，Enter 或 Space 激活按钮。桌面的标准点击区域为 32 × 32 CSS px。 [Carbon Tooltip](https://www.carbondesignsystem.com/building-blocks/core/components/tooltip/accessibility) [WCAG 2.2 Target Size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
- 建立连接和删除等操作保留清楚的文字或确认步骤。Scheduled tasks 表格行内的运行、暂停、恢复和历史操作可用纯图标按钮，提供含任务名的无障碍名称和悬停提示。插件卸载使用卡片右下角的垃圾桶图标，提供包含插件名称的无障碍名称和悬停提示。桌面在悬停卡片或键盘焦点进入卡片时显示，触屏常显。提示承担补充说明，常用入口在触屏上也能识别。HN 讨论中有用户提到图标有时难以猜测，也有用户强调固定操作模式对熟练使用的重要性。这些是讨论反馈。 [Hacker News 讨论](https://news.ycombinator.com/item?id=43348379)
- 删除和卸载的图标触发按钮使用 32 × 32 CSS px 的点击区，默认使用正文色。悬停时图标变红，背景保持透明，键盘焦点可见。
- Settings 的颜色模式用三个带图标的按钮显示互斥选择，选中态反映已保存的 Light、Dark 或 System 偏好。
- 列表页保持一个视觉主操作。Plugins、Agents、Teams 和 Skills 共用卡片网格，内容区够宽时两列，窄屏一列。弹窗表单底部将 `Cancel` 放在提交按钮左边，长表单滚动时可同时看到两项操作。关闭后焦点回到发起操作的控件。

## 操作反馈

- 复制成功后，在触发按钮附近显示 `Copied`，或将复制图标暂时切换为对勾。成功反馈显示 3 秒后恢复，重复成功从最近一次重新计时。使用常驻的 `role="status"` 区域播报结果，键盘焦点留在原控件。复制交互复用 [useClipboardFeedback](../apps/web/src/useClipboardFeedback.ts)。 [WAI-ARIA status](https://w3c.github.io/aria/#status)
- 复制失败时，在操作附近显示可读的错误并保留重试入口。错误保留到成功重试或离开当前界面。
- 需要在页面角落集中呈现的通知可使用 daisyUI `toast` 容器。容器负责定位和堆叠，显示时长及清理由 React 管理。 [daisyUI Toast](https://daisyui.com/components/toast/)

## 运行中发送

普通聊天运行时，`Steer` 在当前工具执行完成后把输入交给本轮模型，`Queue` 在本轮结束后开启下一轮。Settings → Conversation → Message delivery 可选择 Enter 和发送按钮使用的方式，Shift + Enter 换行。运行中输入为空时，主按钮显示停止图标。有可发送草稿时，同一位置显示常规发送箭头，悬停提示说明投递方式。是否正在运行以 Host 收到消息时的状态为准，浏览器尚未收到状态更新时也沿用已选择的模式。转录按实际投递方式显示 `Steer` 或 `Follow-up`。

队列位于输入框上方。每条消息单行显示，超出宽度用省略号，原文可在行内编辑器查看。单条直接显示，多条可折叠。鼠标悬停或键盘聚焦时显示行操作，编辑铅笔在最右侧。触屏始终显示行操作。编辑时 Enter 保存，Shift + Enter 换行，Esc 取消。

## 聊天过程

- 每轮以可展开的状态行汇总思考和工具调用。运行中显示最近活动，成功结束时显示完成与可用耗时。过程默认折叠，助手正文直接显示，失败、停止和无最终答复保留状态提示。
- 手动展开或收起在当前会话视图内持续生效。操作过程或向上滚动时保留阅读位置，滚回底部后继续跟随流式输出。重新进入会话时应用默认展开状态。
- 工具摘要使用动作和可安全显示的目标。缺少目标时仅显示动作。展开过程直接显示思考文本和紧凑的工具动作。展开工具行可查看原始名称和已脱敏的参数与输出。

## 维护检查

桌面、窄屏及键盘各检查一遍。核对按钮短到可快速扫描，仍能从标题或无障碍名称识别操作对象，且同一动作在不同页面使用相同词汇。
