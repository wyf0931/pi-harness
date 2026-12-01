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
      "verifiedAt": "2026-12-01T11:45:35.382Z",
      "exitCode": 0,
      "tests": 2,
      "pass": 2,
      "fail": 0
    }
  },
  {
    "id": "F02",
    "behavior": "在 Chrome 中发送消息、展开工具结果、刷新恢复会话，在窄屏切换会话与工作区。Web 沿用 DeepSeek Harness 的基础布局和明暗配色，内置 UI 由 Cordis 插件挂载。",
    "verification": "npm run test:browser",
    "state": "passing",
    "evidence": {
      "command": "npm run test:browser",
      "verifiedAt": "2026-12-01T11:45:16.663Z",
      "exitCode": 0,
      "tests": 1,
      "pass": 1,
      "fail": 0
    }
  },
  {
    "id": "F03",
    "behavior": "对有副作用的工具操作显示审批请求，用户允许后执行，拒绝后在会话中记录结果。",
    "verification": "npm run test:approval",
    "state": "pending",
    "evidence": null
  }
]
```
