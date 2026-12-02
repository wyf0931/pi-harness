# 功能清单

向验证器提交一个功能 ID。验证器执行已登记的命令，并根据退出结果更新状态和证据。

```json
[
  {
    "id": "F01",
    "behavior": "在授权工作区创建会话。Pi durable 流式返回模型和工具结果，支持去重、停止以及 Host 异常重启后的恢复。",
    "verification": "npm test",
    "state": "passing",
    "evidence": {
      "command": "npm test",
      "verifiedAt": "2026-12-02T02:20:17.741Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F02",
    "behavior": "在 Chrome 中发送消息、展开工具结果、刷新恢复会话，在窄屏切换会话与工作区。Plugins 与 Skills 使用响应式卡片网格，侧栏 New chat 与品牌区分隔，控制面使用一致的按钮和弹窗。内置 UI 由 Cordis 插件挂载。",
    "verification": "npm run test:browser",
    "state": "passing",
    "evidence": {
      "command": "npm run test:browser",
      "verifiedAt": "2026-12-02T02:43:42.074Z",
      "exitCode": 0,
      "tests": 3,
      "pass": 3,
      "fail": 0
    }
  },
  {
    "id": "F03",
    "behavior": "对有副作用的工具操作显示审批请求，用户允许后执行，拒绝后在会话中记录结果。",
    "verification": "npm run test:approval",
    "state": "pending",
    "evidence": null
  },
  {
    "id": "F04",
    "behavior": "管理 Pi AI 供应商与默认模型、搜索和创建工作区、查看插件及技能、创建自动化、切换主题，并连接已有或新增的 MCP 工具。",
    "verification": "npm run test:control",
    "state": "passing",
    "evidence": {
      "command": "npm run test:control",
      "verifiedAt": "2026-12-02T02:57:19.727Z",
      "exitCode": 0,
      "tests": 4,
      "pass": 4,
      "fail": 0
    }
  },
  {
    "id": "F05",
    "behavior": "从侧栏创建 Agent Profile；在新聊天中选择它，生效的指令、Skills 与 MCP 范围由会话持久保存。",
    "verification": "npm run test:profiles",
    "state": "passing",
    "evidence": {
      "command": "npm run test:profiles",
      "verifiedAt": "2026-12-02T02:44:16.680Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F06",
    "behavior": "创建和选择 Team，按顺序或并行运行成员，以具名产物完成交接并由 leader 汇总。",
    "verification": "npm run test:teams",
    "state": "passing",
    "evidence": {
      "command": "npm run test:teams",
      "verifiedAt": "2026-12-02T02:44:06.890Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F07",
    "behavior": "在 Library 查找和预览聊天的具名交付、团队交接和工作区文件快照，并跳回来源会话。",
    "verification": "npm run test:artifacts",
    "state": "passing",
    "evidence": {
      "command": "npm run test:artifacts",
      "verifiedAt": "2026-12-02T02:42:08.652Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F08",
    "behavior": "设置 Skills 的用户和工作区扫描目录；保存后同步到浏览、Profile 选择和 Pi Durable 的技能加载。",
    "verification": "npm run test:skill-discovery",
    "state": "passing",
    "evidence": {
      "command": "npm run test:skill-discovery",
      "verifiedAt": "2026-12-02T02:42:12.267Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F09",
    "behavior": "Scheduled tasks 的运行记录弹窗显示触发来源、时间、执行状态和来源聊天，并在 Host 重启或计划删除后保留记录。",
    "verification": "npm run test:automation-runs",
    "state": "passing",
    "evidence": {
      "command": "npm run test:automation-runs",
      "verifiedAt": "2026-12-02T02:42:21.077Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F10",
    "behavior": "启用 Developer tools 后，聊天 Trace 显示可选择的执行和安全的模型、工具及交接证据。Scheduled tasks 可定位对应运行，切换标签保留草稿。",
    "verification": "npm run test:trace",
    "state": "passing",
    "evidence": {
      "command": "npm run test:trace",
      "verifiedAt": "2026-12-02T02:42:33.880Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  }
]
```
