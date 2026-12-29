# Omatelier Verification Feature Map

This map indexes user-facing verification journeys for `.agents/skills/verify-omatelier/`.

| Feature | File | Primary Checks |
| --- | --- | --- |
| Chat, Composer & Tool Approval | [chat-and-tools.md](chat-and-tools.md) | Message send, attachments/`@` mentions, `InteractiveCanvas`, tool approval (`F03`), turn process |
| Agents, Tool Groups & MCP | [agents-and-mcp.md](agents-and-mcp.md) | Full-page editor, 8 tool groups & 17 baseline tools, MCP diagnostics (`list_mcp_servers`/`search_tools`), Discover install |
| Teams, Trace & Governance Log | [teams-and-trace.md](teams-and-trace.md) | 3-agent Squad & 7-agent Studio, Orchestrator/Sequential/Parallel, `TeamProgressTree`, `TeamBudget`, Governance Log |
| Settings, Sandbox, Themes & i18n | [settings-and-i18n.md](settings-and-i18n.md) | BYOK Models, OS Sandbox overrides, Usage stats, Notifications/KeepAwake, Light/Dark, `en`/`zh-CN`, 390px |

## Ground Rules

- Always drive the real user path against an isolated Host (`PI_DATA_DIR` + ephemeral port).
- Never weaken assertions or skip a broken flow to force a green check — report the exact failure or missing precondition in `Gotchas`.
- Update drifted entries in a dedicated maintenance pass, separate from unrelated feature work.
