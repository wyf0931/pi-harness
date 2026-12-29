# Agents, Tool Groups & MCP

## Sub-features

- Full-page Agent editor (`section.profile-full-editor`) with collapsible `Advanced settings`
- 8 built-in tool groups (`Read`, `Write`, `Skills & MCP`, `Delegation`, `Script`, `Models`, `Governance`, `System`)
- 17-tool baseline defaults on `Chat`, unset `tools`, and `New agent` (including `list_skills`, `load_skill`, `codemode`, `search_tools`, `list_mcp_servers`)
- Skills / MCP / Extensions per-agent mounting and unavailable-item cleanup
- MCP runtime diagnostics (`list_mcp_servers`, BM25 `search_tools`, `mcp-status` alerts, child `modelTools` isolation)
- Agents Discover install/upgrade and Local CLIs tab (`agy` / `codex` / `claude` / `pi`)

## How to get to it (user POV)

- Click `Agents` in the sidebar navigation.
- Click `New agent` (or the edit pencil on `Chat` / custom agents) to open `section.profile-full-editor`.
- Switch capability tabs (`Tools`, `Skills`, `MCP`, `Extensions`) or top tabs (`Installed`, `Local CLIs`, `Discover`).

## Driving it with Playwright / Chrome DevTools MCP

- Editor container: `locator('section.profile-full-editor')`
- Tool group container: `getByRole('group', { name: 'Skills & MCP', exact: true })`, `getByRole('group', { name: 'Governance', exact: true })`, etc.
- Persistence check: reload page and/or restart isolated Host, then inspect `GET /api/profiles`.
- Related automated suites: `tests/profile-tools-groups.test.mjs`, `tests/mcp-diagnostics.test.mjs`, `tests/agent-management.test.mjs`, `tests/resource-registry.test.mjs`, `tests/external-agents.test.mjs`

## Gotchas

- Saved profiles with explicit `tools` arrays are intentionally preserved and are NOT silently widened when baseline defaults evolve.
- `tests/profiles.test.mjs` has known pre-existing failures (`worktreeDefault: undefined` comparison and legacy dialog selector); do not confuse those with new regressions.
- `search_tools` enabled by default means MCP servers mount in deferred mode (`agent.deferred` + `agent.callable`).
