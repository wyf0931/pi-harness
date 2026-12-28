# Issue 质量审计：功能、缺陷与「首轮没做好」的返工

审计日期：2026-12-25 · 范围：`wyf0931/pi-harness` #1–#174 · 数据源：`gh issue list --state all`（157 closed / 17 open）

这份审计不按 GitHub label 分类，而按**根因**分类：如果一个 issue 在第一次实现时就按人类最佳实践与参考实现做，它是否还会存在？

- 会，而且需要新能力 → **F 功能需求**
- 不会，现状是坏的行为、报错或数据错误 → **B 缺陷**
- 不会，只是没对齐设计/文案/布局/平台惯例/产品语义 → **Q 首轮质量返工**（本次重点）
- 与产品行为无关的工程、构建、依赖、文档治理 → **E 工程/治理**

## 0. 结论先行

| 类别 | 数量 | 占比 | 状态 |
| --- | ---: | ---: | --- |
| F 功能需求 | 90 | 51.7% | 75 closed / 15 open |
| **Q 首轮质量返工** | **56** | **32.2%** | **55 closed / 1 open** |
| B 缺陷 | 17 | 9.8% | 16 closed / 1 open |
| E 工程/治理 | 11 | 6.3% | 11 closed |
| 合计 | 174 | 100% | 157 closed / 17 open |

**核心发现**

1. **接近三分之一（56/174）的 issue 不是「要新东西」，而是「第一次没做好」。** 其中纯字体、文案、布局、组件一致性、主题令牌类共 **47 条，占全部 issue 的 27.0%**。
2. 如果把 7 条「平台/环境型缺陷」（WKWebView、⌘V、sidecar 模块解析、Spotlight、PATH、403 错误文案、IME）也算进来，可沉淀为 Agent 经验的返工类共 **63 条，占 36.2%**。
3. 返工高度集中在四类：**组件交互一致性 16、文案信息层级 14、布局栅格 11、排版字体 5**。这说明问题不是零散审美，而是**缺少可执行的共享契约**。
4. 质量债几乎已全部关闭（55/56），但每条都代表一次「实现 → 人眼发现 → 再修」的完整循环；真正贵的是返工过程，不是修复本身。
5. 规则其实已经补进了 `docs/DESIGN.md` 与 `docs/ui-copy.md`，而且非常细。**缺的不是文档，而是「实现时执行 + 提交前自动拦截」。**
6. 现有标签体系无法支撑这个判断：**86/174（49.4%）没有类型标签**（25 条无标签、61 条只有 p0–p2）；标了 `bug` 的 17 条里有 5 条其实是质量返工（#78 #133 #137 #140 #149），另有 5 条真缺陷没标 `bug`（#47 #52 #61 #111 #132）。

> 口径边界：Q 判定的是「根因属于首轮实现质量」，不否认少数 issue 同时包含产品判断演进（如 #107 MCP 授权模型、#165 默认 Agent 合并）。这类仍归 Q，因为触发点是「第一次的语义没想清楚」，而不是「后来要加新能力」。

## 1. 总览：四类各是什么

| 类别 | 判定 | 子类 | 代表 issue |
| --- | --- | --- | --- |
| F 功能需求 | 新增可观察能力、页面、集成或产品面 | Agent 运行时 25 / 工作台 27 / 治理与可观测 22 / 分发与集成 5 / Registry 与内容 9 / 设计系统 2 | #19 CodeMode、#85 Sandbox、#92 Evaluations、#164 HITL |
| Q 首轮质量返工 | 能力已存在，但视觉/文案/布局/交互/默认值/平台惯例不达标 | 组件一致性 16 / 文案层级 14 / 布局栅格 11 / 排版 5 / 产品语义 4 / 功能完成度 3 / 平台惯例 2 / 主题令牌 1 | #48 字体、#116 行内代码、#137 标题文案、#150 关闭窗口 |
| B 缺陷 | 功能路径坏掉、报错、数据错误、安全/权限错误 | 运行时与数据 11 / 平台兼容 5 / UI 状态 1 | #174 Bun close、#111 BYOK、#154 IME |
| E 工程/治理 | 构建、依赖、架构重构、范围清理 | 文档与范围 4 / 架构与命名 3 / 构建分发 2 / 依赖工具链 2 | #144 移除 CLI、#146 rustfmt、#72 工具命名 |

## 2. Q 类分布：返工到底贵在哪

| 子类 | 数量 | 一句话根因 |
| --- | ---: | --- |
| Q4 组件交互一致性 | 16 | 平行实现，而不是复用共享控件与操作模式 |
| Q3 文案信息层级 | 14 | 文案/信息层级没有被当作验收项，规范也未从事前约束 |
| Q2 布局栅格 | 11 | 页面各自排版，没有共享栅格与「对象列表=表格」约定 |
| Q1 排版字体 | 5 | 一个令牌服务多种语义，或局部写死字号/字重/颜色 |
| Q6 产品默认与语义 | 4 | 默认值与 UI 因果凭直觉，没问「首次使用会破坏什么」 |
| Q8 功能完成度 | 3 | 只做 happy path，「能跑」被当成「完成」 |
| Q7 平台惯例 | 2 | 桌面壳直接照搬 Web 惯例 |
| Q5 主题令牌 | 1 | 新主题只换色板，没有覆盖全部控件状态 |

## 3. Q 类逐条：首轮问题与可沉淀规则

下面 56 条全部列出。每条都给出「首轮问题 / 缺失的人类最佳实践」与「可沉淀规则」，后者是可以直接写进 `AGENTS.md`、`DESIGN.md` 或自动门禁的句子。

### Q1 排版字体（5）

字号/行高/字重/代码与表格排版。根因通常是「一个令牌服务多种语义」或「只给局部写死值」。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#48](https://github.com/wyf0931/pi-harness/issues/48) | 字体体系对齐 DeepSeek：markdown 标题 21/19/18 + role 可配置字号（content 默认 14 非 16） | Markdown 标题 scale 与 role 字号未令牌化；甚至误判正文为 16px（实际已 14px） | 排版按 role 建令牌：content 14、h1-3 21/19/18、行高 24，随字号联动 |
| [#116](https://github.com/wyf0931/pi-harness/issues/116) | Chat Markdown 行内代码字号过小，需要与正文比例协调（排版升级） | pre 与 code 共用 --code-font-size(11px)，行内代码被当代码块 | 一个语义一个令牌：行内代码 0.875em 跟随正文，代码块才用代码字号 |
| [#131](https://github.com/wyf0931/pi-harness/issues/131) | 对齐 DeepSeek Harness 的 Markdown 表格渲染方案（Chat detail / Artifact 预览） | 表格是浏览器默认外观套粗边框 | Markdown 元素全部走 --markdown-* 令牌；表格用线框编辑式 |
| [#149](https://github.com/wyf0931/pi-harness/issues/149) | Settings → Models → Orchestration 的「Maximum re-plans / fix loops」标签字号/颜色不符合统一表单字段风格 | 局部表单标签字号/颜色偏离统一字段风格 | 表单字段标签统一 12px/500/muted，禁止局部特例 |
| [#152](https://github.com/wyf0931/pi-harness/issues/152) | 对齐 DeepSeek Harness Chat detail Markdown 文字样式，并抽出主题无关的 Markdown 排版令牌 | Markdown 文字样式未抽令牌 | 抽出主题无关 --markdown-* 令牌 |

### Q2 布局栅格（11）

宽度、列数、行内对齐、信息密度。根因是页面各自实现布局，没有共享栅格与「对象列表=表格」的约定。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#11](https://github.com/wyf0931/pi-harness/issues/11) | Scheduled tasks 操作行统一：Open last run 与 Run now/Pause 同行 | Run history 掉到第二行，行内操作被拆散 | 对象行的动作必须同行右对齐；表格行操作列统一 |
| [#23](https://github.com/wyf0931/pi-harness/issues/23) | Automations 页面表格化布局（协调 #17） | 卡片堆叠，扫读效率低 | 高密度对象列表用表格（对齐 Scheduled tasks） |
| [#25](https://github.com/wyf0931/pi-harness/issues/25) | 统一内容宽度：以 Scheduled tasks 为标准，覆盖 Plugins/Library/Profiles/Teams 与 chat detail | 各页宽度观感不一致 | 共享 --page-width；例外必须记录理由 |
| [#33](https://github.com/wyf0931/pi-harness/issues/33) | Trace timeline 表格化 + turn 分组（自主优化设计，替换 card list） | Trace 用 card list，冗长难扫读 | 高密度时间线用表格+turn 分组 |
| [#41](https://github.com/wyf0931/pi-harness/issues/41) | Trace 页单独加宽至 1080（开发者高密度，共享 960 宽度的显式例外） | 共享 960 宽对开发者高密度页偏挤 | 开发者页可显式例外加宽，但必须记录理由 |
| [#42](https://github.com/wyf0931/pi-harness/issues/42) | Library 表格化：名称/Workspace/日期/大小/Actions（对齐 Scheduled tasks） | Library 卡片列表信息密度低 | 对象列表表格化（名称/工作区/日期/大小/操作） |
| [#46](https://github.com/wyf0931/pi-harness/issues/46) | Teams New dialog 组织形态可视化：串行管线/并行树添加 member，dialog 加宽 | Team dialog 形态平淡、偏窄 | 组织关系可视化；dialog 宽度随内容 |
| [#75](https://github.com/wyf0931/pi-harness/issues/75) | Settings → Appearance 字号滑块改为 1 行 2 列布局 | 两个字号滑块竖排 | 成组字段 1 行 2 列，窄屏回落 |
| [#141](https://github.com/wyf0931/pi-harness/issues/141) | Plugins → MCP servers Installed 列表改为与其他 Plugins 一致的 1 行 2 列网格布局 | MCP 列表 1 列，其他 Plugins 2 列 | 同资源列表统一 control-grid（≥620 两列） |
| [#142](https://github.com/wyf0931/pi-harness/issues/142) | Plugins → Extensions 卡片将 Details 折叠入口移到 tools/hooks/commands 统计同一行右侧，节省一行空间 | Details 单独占一行 | 短统计与 Details 同行右侧，节省垂直空间 |
| [#166](https://github.com/wyf0931/pi-harness/issues/166) | New / Edit automation 弹窗的 Agent 与 Repeat every 字段改为 1 行 2 列布局并对齐控件样式 | Agent 与 Repeat 各占一行 | 弹窗成组字段 1 行 2 列，等宽同高 |

### Q3 文案信息层级（14）

标题、标签、说明、确认文案、i18n 覆盖。根因是信息不分层、文案规范未被当作验收项。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#13](https://github.com/wyf0931/pi-harness/issues/13) | 破坏性操作确认文案规范：确认按钮动词化（Delete/Remove） | 基线文案规范自身写成 Delete chat/Delete task，后经人类改为纯动词 | 确认按钮只写动词 Delete/Remove；文案规范必须引外部标准并人工确认 |
| [#17](https://github.com/wyf0931/pi-harness/issues/17) | Scheduled tasks 细节：移除 All runs 全局记录，Paused 状态灰点 | 全局 All runs 与任务级历史混淆；Paused 仅文字 | 列表页只保留对象级视图；状态用色点+文字 |
| [#22](https://github.com/wyf0931/pi-harness/issues/22) | Sidebar 整合：Plugins 多 tab（Plugins/Skills/MCP servers），移除 Skills/Integrations 入口 | Skills/Integrations 独立入口与 Plugins 内容重复 | 导航按资源类型收敛；同类资源只留一个入口 |
| [#57](https://github.com/wyf0931/pi-harness/issues/57) | 聊天过程信息按轮折叠并显示易读工具摘要 | 工具内部名逐行显示，淹没最终答复 | 按轮折叠、动作摘要、失败/停止可见 |
| [#76](https://github.com/wyf0931/pi-harness/issues/76) | Settings → General → Default workspace 保存按钮文案改为 Save workspace | 泛化 Save 按钮在多区块页有歧义 | 按钮文案带对象：Save workspace |
| [#77](https://github.com/wyf0931/pi-harness/issues/77) | Settings → Skills 四个默认目录增加 ？ 图标与路径说明 Tooltip | 路径说明只靠行级 title | 易混/高风险设置用 ? + tooltip，不只 title |
| [#81](https://github.com/wyf0931/pi-harness/issues/81) | 审查 Cordis Plugins 标签页：区分 WebUI 插件与 Pi Extensions | WebUI 插件与 Pi Extensions 混称 | 同名概念必须区分或改名，避免误判 |
| [#87](https://github.com/wyf0931/pi-harness/issues/87) | 优化 New Profile 的 Tools 标签页：按功能分组展示 | Tools 平铺无分组 | 按用户任务分组（Read/Write/...），默认勾选最小权限 |
| [#109](https://github.com/wyf0931/pi-harness/issues/109) | Settings 沙箱设置页纳入 i18n（中英文） | i18n 首期漏掉 Sandbox 设置页 | 新增 i18n 必须按页面清单验收；硬编码文案 lint |
| [#129](https://github.com/wyf0931/pi-harness/issues/129) | Chat detail 回复时间格式：当天仅显示 24 小时制时间（如 22:39） | 回复时间中英文都带 AM/PM、当天也显示日期 | 当天仅时间、24 小时制；locale 化但不出现 AM/PM |
| [#137](https://github.com/wyf0931/pi-harness/issues/137) | Plugins 页面 MCP / Commands 默认标题缺少 Available/可用 前缀，统一四个资源页文案风格 | MCP/Commands 标题缺 Available 前缀 | 同类资源页标题同构（Available/Discover + 资源名） |
| [#159](https://github.com/wyf0931/pi-harness/issues/159) | Settings 的 Guardrail mode 与 Sandbox 四个 select 选项文案过长被截断：选项仅保留简洁模式名，并在字段旁用 ? 帮助提示解释各模式 | select 选项塞长说明被截断 | 选项只留模式名，说明进 ?；390px 不截断 |
| [#162](https://github.com/wyf0931/pi-harness/issues/162) | Settings 文案信息分层与降噪：收敛 General / Conversation / Sandbox 长段说明与标签备注，将补充说明迁入共享 ? 帮助提示（复用 FieldHelp） | Settings 长段说明铺在页面形成噪音 | 分层：标题/字段/当前值可见，定义/原因/示例进 ? |
| [#163](https://github.com/wyf0931/pi-harness/issues/163) | Agent Tools 分组与默认工具优化：解散 System 分组并将 5 个内置工具归入 Read/Write/Delegation，New agent 默认勾选 Read 全部 + codemode + publish_artifact，缩短 Discovery 描述 | System 分组按实现来源而非用户任务 | 分组按用户任务；默认值最小权限 |

### Q4 组件交互一致性（16）

选择器、弹窗、卡片、图标按钮、hover/focus、空态。根因是平行实现而不是复用共享控件。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#10](https://github.com/wyf0931/pi-harness/issues/10) | Plugins 页分组展示（Built-in / Installed），移除动作统一 trash icon | 首轮把 built-in/installed 混排，卸载用红色文字按钮，破坏性操作样式各页不同 | 卡片操作统一 icon + 分组；新页面先套共享列表/卡片/操作模式 |
| [#12](https://github.com/wyf0931/pi-harness/issues/12) | MCP 状态圆点样式，Disconnect 改为 icon（或 icon+文案）按钮 | 状态只有绿色文字，连接/断开用文字按钮 | 状态=圆点+文字；连接/断开=icon+aria-label |
| [#24](https://github.com/wyf0931/pi-harness/issues/24) | 统一 delete/uninstall trash icon：默认普通色、hover 红、无额外背景 | 三处 trash 样式/位置/显隐不一致 | 统一 destructive-trigger：32px、默认正文色、hover 红、无背景 |
| [#26](https://github.com/wyf0931/pi-harness/issues/26) | Settings Skill discovery 开关化：Pi/Agents/Workspace 默认目录 switch + VI 优化 | 默认目录用自由文本 textarea，缺少可理解控件 | 布尔开关用 switch；路径用受控字段+帮助 |
| [#27](https://github.com/wyf0931/pi-harness/issues/27) | Settings Appearance 优化：颜色模式三卡片带 icon（参考 DeepSeek AppearanceRow） | 互斥选项用原生 select，无预览 | 互斥选项用带 icon 卡片，选中态可见 |
| [#30](https://github.com/wyf0931/pi-harness/issues/30) | Scheduled tasks 表格 Actions 列 icon 化（Run/Pause/Resume/History，含无障碍名称） | 文字按钮挤占列宽 | icon-only + aria-label + title；表格行操作 icon 化 |
| [#31](https://github.com/wyf0931/pi-harness/issues/31) | Sidebar 移除 chat session 标题前的装饰 icon（保持清爽，对齐 DeepSeek） | 会话标题前多一个装饰 icon | 侧栏条目纯文本；克制装饰 |
| [#49](https://github.com/wyf0931/pi-harness/issues/49) | Chat 顶栏 meta 一致性：profile 补 icon、profile/workspace 统一灰黑不可选 | 顶栏 meta 缺 icon、颜色层级不一致 | 同类元信息同 icon/色阶/间距 |
| [#50](https://github.com/wyf0931/pi-harness/issues/50) | Plugins 卸载 trash：右下角 + hover 显现 + 红色（对齐 destructive-trigger） | 卸载按钮右上角常显、不变红 | 卡片破坏性操作右下角、hover/focus 显现 |
| [#67](https://github.com/wyf0931/pi-harness/issues/67) | Sidebar 会话操作仅在 hover 显示，并将删除图标改为 ... 下拉菜单（重命名 / 删除） | focus-within 导致按钮常显；缺重命名入口 | 行操作 hover/focus 显现；... 菜单承载低频操作 |
| [#82](https://github.com/wyf0931/pi-harness/issues/82) | 统一 New Chat 与 Chat detail 的 Profile / Workspace 顺序 | New Chat 与 Chat detail 的 Profile/Workspace 顺序相反 | 同一信息在多页同序 |
| [#83](https://github.com/wyf0931/pi-harness/issues/83) | 评估 Sidebar 会话置顶图标是否应采用更常见的斜置样式 | pin 图标垂直，辨识度存疑 | 图标符合大众认知；必要时用斜置 pin |
| [#122](https://github.com/wyf0931/pi-harness/issues/122) | Sidebar 菜单 / Workspace / Session 悬停只改背景色，统一常规与悬停文字颜色 | Sidebar hover 文字跳色 | 交互项 hover 只改背景，文字色稳定 |
| [#133](https://github.com/wyf0931/pi-harness/issues/133) | Chat detail Trace 页 Run 选择器使用原生 select，未统一为共享 SelectMenu 组件 | Trace Run 选择器仍用原生 select | 所有选择器统一 SelectMenu |
| [#139](https://github.com/wyf0931/pi-harness/issues/139) | Agents 页面 Installed / Discover 卡片为边框模式，与 Plugins 其他 Tab 的 Surface over Border 风格不一致 | Agents 卡片用边框，与 Surface over Border 不一致 | 列表卡片统一 Surface over Border |
| [#140](https://github.com/wyf0931/pi-harness/issues/140) | Chat detail 右上角 Chat files 抽屉开关点击/关闭后出现蓝色/主题色粗边框（focus ring 风格不统一） | 抽屉开关出现蓝色/主题色粗 focus ring | 指针打开抑制 focus-visible，键盘保留主题环 |

### Q5 主题令牌（1）

主题只覆盖了部分控件状态。根因是「新主题=换色板」，没有把控件状态纳入令牌验收。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#78](https://github.com/wyf0931/pi-harness/issues/78) | Theme 适配漏掉下拉框（select）展开/聚焦边框颜色，仍显示黑色边框 | 主题漏掉 select 展开/聚焦边框 | 组件状态必须消费语义令牌；新主题覆盖全部控件状态 |

### Q6 产品默认与语义（4）

默认值、只读/可编辑、配置与生效的因果关系。根因是凭直觉定默认值，没有问「首次使用会破坏什么」。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#14](https://github.com/wyf0931/pi-harness/issues/14) | 活动会话顶栏 workspace 改为只读展示 | 顶栏 workspace 可切换且切换即退出会话 | 已绑定上下文的元信息只读；可操作控件不得有破坏性副作用 |
| [#45](https://github.com/wyf0931/pi-harness/issues/45) | 默认 workspace 路径配置（Settings）：专用默认目录，生成文件不混入当前项目 | 默认 workspace=process.cwd()，生成文件污染用户项目 | 默认值必须有安全落点；新默认值先问“首次使用会破坏什么” |
| [#107](https://github.com/wyf0931/pi-harness/issues/107) | Plugins → MCP servers 改为纯目录展示：移除连接状态与 connect / disconnect，挂载统一归 Profile | MCP 页面用连接状态暗示“连接即可用”，实际授权在 Profile | 配置≠挂载；UI 不得提供无效动作或暗示错误因果 |
| [#165](https://github.com/wyf0931/pi-harness/issues/165) | 将默认 Agent 从 Default 改为 Chat：审查优化并合并本地两个通用 Agent，迁移默认身份，发布 Chat 到官方 Registry | Default 与 Chat 两个通用 Agent 重复 | 产品概念去重；默认身份唯一且可迁移 |

### Q7 平台惯例（2）

桌面壳照搬 Web 惯例。根因是只在浏览器验收，没有平台行为矩阵。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#130](https://github.com/wyf0931/pi-harness/issues/130) | macOS App：Library 与 Chat files 抽屉将 Download 改为 Open Folder（原生打开所在文件夹） | 桌面端仍用 Web 的 Download 语义 | 桌面用 Open Folder/reveal；平台能力替换 Web 惯例 |
| [#150](https://github.com/wyf0931/pi-harness/issues/150) | macOS 关闭主窗口应隐藏到后台并保持 Host/任务运行，仅在显式退出（⌘Q/菜单 Quit）时确认并优雅停止 | 关闭窗口直接退出并杀 Host | macOS 惯例：关闭隐藏、⌘Q 退出、活跃任务确认 |

### Q8 功能完成度（3）

功能只做了 happy path，未端到端闭环或未对标基准指标。根因是「能跑」被当成「完成」。

| Issue | 标题 | 首轮问题 / 缺失的人类最佳实践 | 可沉淀规则 |
| --- | --- | --- | --- |
| [#70](https://github.com/wyf0931/pi-harness/issues/70) | Team 模式附件上传端到端补全与真模型验证 | Team 附件只做了一半：图片不可见、抽屉/重启/真模型未验证 | 功能必须端到端（输入→模型→抽屉→重启→真模型）才算完成 |
| [#112](https://github.com/wyf0931/pi-harness/issues/112) | Models 设置：生图与决策模型 tab 支持自定义 Provider 与拉取模型（复用 Chat tab 能力） | 辅助模型 tab 未复用 Chat tab 的自定义 Provider/拉取能力 | 同类配置页复用同一组件与能力，禁止平行实现 |
| [#128](https://github.com/wyf0931/pi-harness/issues/128) | 优化现有 Token 用量统计：缓存命中率、缓存读取、未缓存输入与输出 | Token 指标缺缓存维度、口径未聚合 | 对标基准的核心指标一次做全；缺失值 N/A 不伪造 |

### 3.9 八个反复出现的根因模式

把 56 条 Q 与相关缺陷按「同一个错误为什么会重复」聚合，得到 8 个模式。它们比单条规则更值得写进 Agent 的长期记忆。

| 模式 | 表现 | 涉及 issue | 对策 |
| --- | --- | --- | --- |
| P1 令牌缺位 / 一词多义 | 一个令牌服务多种语义，或局部写死字号/颜色 | #48 #116 #149 #78 #152 #131 #25 | 一个语义一个令牌；字面量 lint |
| P2 平行实现不复用 | 同类控件/页面各写一套，修一处漏一处 | #133 #112 #123 #154 #24 #50 | 先找共享组件，找不到先抽象 |
| P3 状态矩阵不全 | 只做默认态，hover/focus/disabled/空/错漏 | #78 #140 #122 #67 #12 | 状态清单纳入 DoD 与视觉回归 |
| P4 规范自写、缺外部基准 | 实现者同时定义标准，把直觉固化成文档 | #13 #48 | 规范必须引 GOV.UK/Carbon/WCAG/参考实现，并经人工确认 |
| P5 只测 happy path、无平台矩阵 | 浏览器能跑就交付，桌面/窄屏/输入法全没测 | #121 #123 #124 #148 #150 #154 #130 #132 | 平台矩阵 + WebKit 冒烟 |
| P6 默认值 / 语义凭直觉 | 默认 workspace、连接按钮、默认 Agent、硬上限 | #45 #14 #107 #165 #61 | 新默认值三问；UI 动作必须真实生效 |
| P7 信息层级与文案未当验收项 | 长说明铺页面、标题不同构、选项被截断 | #57 #162 #159 #137 #76 #129 #109 | 文案模板 + i18n 扫描 + 390px 检查 |
| P8 「能跑」即完成 | 附件/指标/辅助配置只做了一半 | #70 #112 #128 #167 | 端到端定义完成：输入→模型→UI→重启→真模型 |

> 这 8 个模式里，P1–P4 是**实现方法**问题，P5–P8 是**完成定义**问题。前者靠组件与令牌治理，后者靠验收模板与流程。

## 4. 证据链：这些返工是怎么发生的

不是猜测，以下都能在仓库历史里复核。

1. **规范本身是 Agent 自写的，且写错了。** 基线 `33a53c6:docs/ui-copy.md` 规定「确认按钮用 `Delete chat` 或 `Delete task`」；#13 才把它纠正为纯动词 `Delete` / `Remove`，并注明 GOV.UK 依据。现在 `docs/ui-copy.md` 已改为「确认按钮仅用动词」。这说明：**让实现者同时定义标准，会把它的直觉固化成规范。**
2. **一个令牌服务多种语义。** #116 修复前 `styles.css` 是 `pre, code { font-size: var(--code-font-size) }`（11px），行内代码与代码块共用同一个令牌，行内代码自然变成「注脚」。
3. **同一逻辑写了两份，只修了一份。** #154 修复前 `App.tsx:164` 的全局键盘处理已有 `event.isComposing` 守卫，但发送路径 `App.tsx:940` 只检查 `event.nativeEvent.isComposing`；中文输入法回车直接发送。
4. **平台惯例缺一整块。** #123 修复前 Tauri 菜单只有 Open in Browser / Reveal Data Folder / Copy Local URL / Quit，没有标准 Edit 子菜单（Undo/Cut/Copy/Paste/Select All），所以 ⌘V 在 WKWebView 里失效。
5. **连「参考实现的现状」也会误判。** #48 正文先纠正自己：「DeepSeek content 默认 = 14px，不是 16」。首轮凭印象对标，连基准值都记错。
6. **人眼评审发生在交付后一小时。** 基线 `33a53c6` 提交于 2026-12-02 03:09Z，#10–#14 五条 UI/UX issue 于 04:18Z 提出。说明首轮交付没有视觉/交互自检，靠人第一时间兜底。
7. **桌面端是 Web 假设的重灾区。** #121（WKWebView 下拉不可点）、#123（⌘V）、#148（GUI 启动找不到 npx）、#150（关闭窗口直接退出）、#154（IME）——五条都是「浏览器能跑」直接搬到桌面壳。
8. **UI 动作与真实因果不一致。** #107 的 MCP 页面提供 connect/disconnect，但真正挂载授权在 Profile；用户会以为「在这里连接=会话可用」。这不是样式问题，是**可供性说谎**。
9. **默认值污染用户环境。** #45 修复前 `PI_WORKSPACES ?? [process.cwd()]`，默认 workspace 就是 Host 运行目录，聊天生成的文件直接落进用户项目。
10. **产品概念没有去重。** #165 发现同时存在 `Default` 与 `Chat` 两个通用 Agent，且 `Default` 是不可见的特殊槽位。首轮为了「先跑通」造了两个概念，后面要花一整个 issue 做迁移与兼容。

## 5. 把返工变成 Agent 经验：可执行方案

### 5.1 AGENTS.md 增加「UI 变更 Definition of Done」

现有 AGENTS.md 已要求复用插槽、共享控件与主题令牌，但缺少**逐项可勾选**的验收清单。建议直接加入下面 10 条；不满足就不算完成。

```text
UI 变更完成前必须逐项自检：
1. 令牌：颜色、字号、行高、间距、圆角只用语义令牌；diff 中不得新增 hex/rgb/font-size 字面量。
2. 组件：选择器用 SelectMenu/Select，弹窗用 Overlay，卡片用 surface-card，破坏性图标用 destructive-trigger。
3. 状态：default / hover / focus-visible / active / disabled / loading / empty / error 全部覆盖；指针与键盘分开验证。
4. 主题：light、dark × DeepSeek、Meta、Pinterest 三套 palette 无残留边框/跳色。
5. 响应式：390px、768px、1280px 无横向溢出；成组字段 1 行 2 列在窄屏回落。
6. i18n：en / zh-CN 全部文案与 aria-label 走资源；切换语言不刷新、不残留英文。
7. 可访问性：可聚焦、有 name/role、Esc 可关、关闭后焦点回到触发控件、点击区 ≥32px。
8. 平台：桌面端补 WebKit 冒烟（选择器点击、⌘V、IME 回车、关闭窗口、GUI PATH）。
9. 文案：按钮=动词+对象；确认按钮只写 Delete/Remove；补充说明进 FieldHelp 的 ?。
10. 证据：提交 before/after 截图，覆盖三主题 + 390px + 键盘焦点；PR 描述写明复用的令牌与组件。
```

### 5.2 新增任何默认值前，先回答三个问题

1. **首次使用会写到哪里？**（#45：cwd 污染项目）
2. **失败时用户看到什么？**（#63、#153：吞错或直接抛 curl 原文）
3. **这个 UI 动作真的会生效吗？**（#107：连接按钮不决定挂载）

默认值不是「先随便定一个」，而是产品契约的一部分。

### 5.3 自动化门禁（按 ROI 排序）

| 优先级 | 门禁 | 实现方式 | 拦截的历史问题 |
| --- | --- | --- | --- |
| P0 | 令牌字面量检查 | stylelint：color/font-size/line-height 只允许 `var()`/`calc()`/`0`；按目录白名单 | #48 #116 #149 #78 |
| P0 | 原生控件禁用 | oxlint `no-restricted-syntax` / `react/forbid-elements`：禁 `<select>`、裸 `<dialog>` | #133 #27 #78 |
| P0 | i18n 硬编码扫描 | 扫描 JSX 文本、`aria-label`、`title`、`placeholder`，未走 `t()` 即失败 | #109 #137 #159 |
| P1 | 视觉回归矩阵 | Playwright 截图：6 个核心页 × 390/768/1280 × light/dark × 3 palette | #25 #122 #139 #140 #141 #142 #166 |
| P1 | a11y 与焦点审计 | axe-core + Tab 顺序 + `:focus-visible` 快照 + 32px 点击区 | #140 #30 #55 #77 |
| P1 | 桌面 WebKit 冒烟 | `test:desktop` 覆盖选择器点击、⌘V、IME、关闭/退出、GUI PATH | #121 #123 #148 #150 #154 |
| P2 | 错误文案检查 | 禁止把 `error.message`/`curl` 原文直接渲染；统一映射 + 回归用例 | #63 #153 #167 |
| P2 | 重复逻辑检测 | 对键盘/发送/格式化等共享逻辑做单点函数 + 引用检查 | #154 #52 |

> 建议先做 P0 三项：成本低、误报少、直接覆盖 47 条视觉/文案返工中的大多数。

### 5.4 流程改造

- **Issue 模板**新增四个必填：① 类型（新能力/缺陷/质量返工）② 外部基准链接或截图 ③ 验收矩阵（390px/键盘/主题/i18n/平台）④ 是否属于第一次实现遗漏。
- **PR 模板**新增：使用了哪些令牌/共享组件；是否新增默认值；哪些平台未验证。
- **UAT 前置**：UI 变更必须附 before/after + 三主题 + 窄屏 + 键盘截图，否则不合入 `develop`。
- **每月质量债复盘**：按 `root-cause/*` 聚合，重复出现的根因必须升级为文档规则或自动门禁；只修个案不算闭环。

### 5.5 度量

| 指标 | 当前 | 目标 |
| --- | ---: | ---: |
| 返工率 `Q / (F + Q)` | 56 / 146 = **38.4%** | < 10% |
| 纯视觉/文案/布局占比 | 47 / 174 = **27.0%** | < 8% |
| 有类型标签的 issue | 88 / 174 = **50.6%** | 100% |
| 功能交付后 14 天内产生的 Q issue | 未统计（建议从下一版开始） | 逐季下降 |
| 同一根因重复次数 | 8 类反复出现（见 §3.9） | 每类 ≤1 |

## 6. 建议的标签体系

不需要一次打满，先加 `kind/*` 与 `root-cause/*` 就能让复盘自动化。

| 维度 | 标签 | 用途 |
| --- | --- | --- |
| 类型 | `kind/feature` `kind/bug` `kind/quality-debt` `kind/chore` | 区分「新增」与「返工」，直接支撑返工率 |
| 领域 | `area/typography` `area/layout` `area/copy` `area/consistency` `area/theme` `area/default` `area/platform` `area/parity` | 对应 Q1–Q8 |
| 根因 | `root-cause/token-gap` `root-cause/duplicated-logic` `root-cause/state-matrix` `root-cause/no-reference` `root-cause/happy-path` `root-cause/default-value` | 月度复盘与规则沉淀 |
| 平台 | `platform/web` `platform/desktop` `platform/sidecar` | 平台矩阵缺口 |

本次 174 条的现成映射在 [`issue-taxonomy.csv`](issue-taxonomy.csv)：`bucket` + `subcategory` 可直接转成 `kind/*` + `area/*`。

## 7. 附录

### 7.1 非 Q 类清单（按子类）

| 类别 | 子类 | 数量 | Issue |
| --- | --- | --- | --- |
| 功能需求 | F1 Agent 运行时 | 25 | #16 #18 #19 #20 #21 #53 #59 #60 #62 #64 #68 #71 #73 #84 #86 #88 #90 #103 #106 #110 #115 #118 #164 #172 #173 |
| 功能需求 | F2 工作台 | 27 | #28 #29 #35 #36 #37 #38 #39 #43 #44 #51 #55 #56 #58 #66 #69 #74 #79 #100 #101 #102 #114 #125 #126 #127 #135 #136 #143 |
| 功能需求 | F2 设计系统 | 2 | #1 #2 |
| 功能需求 | F3 会话恢复 | 1 | #5 |
| 功能需求 | F3 可观测 | 4 | #3 #34 #40 #93 |
| 功能需求 | F3 权限 | 2 | #7 #8 |
| 功能需求 | F3 治理 | 6 | #4 #85 #99 #104 #105 #113 |
| 功能需求 | F3 预算 | 1 | #9 |
| 功能需求 | F3 验证 | 8 | #6 #91 #92 #94 #95 #96 #97 #98 |
| 功能需求 | F4 分发与集成 | 5 | #54 #80 #117 #119 #147 |
| 功能需求 | F5 Registry 与内容 | 9 | #89 #108 #155 #160 #161 #168 #169 #170 #171 |
| 缺陷 | B1 运行时与数据 | 11 | #47 #52 #61 #63 #111 #132 #151 #153 #156 #167 #174 |
| 缺陷 | B2 平台兼容 | 5 | #121 #123 #124 #148 #154 |
| 缺陷 | B3 UI 状态 | 1 | #65 |
| 工程/治理 | E1 构建与分发 | 2 | #120 #134 |
| 工程/治理 | E2 依赖与工具链 | 2 | #145 #146 |
| 工程/治理 | E3 架构与命名 | 3 | #15 #32 #72 |
| 工程/治理 | E4 文档与范围清理 | 4 | #138 #144 #157 #158 |

### 7.2 使用方式

- 逐条明细（标题、状态、标签、根因、规则）：[`issue-taxonomy.csv`](issue-taxonomy.csv)
- 本报告是叙事与建议；CSV 是事实源。两者由同一份分类生成，数量一致（174 条）。
- 建议先做三件事：① 按 CSV 批量补 `kind/*` 标签；② 把 §5.1 的 10 条清单写进 `AGENTS.md`；③ 落地 P0 的三项自动门禁。

