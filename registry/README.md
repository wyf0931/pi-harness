# Official Extension Registry (`registry/`)

`registry/` is the single source of truth for ohmyagent's built-in official discovery indexes across all five installable resource types:

| File | Resource Kind | Install Target |
| --- | --- | --- |
| [`skills.json`](./skills.json) | `skill` | `~/.agents/skills/<slug>/SKILL.md` or `<workspace>/.agents/skills/<slug>/SKILL.md` |
| [`commands.json`](./commands.json) | `command` | Host `preferences.json` (`commands[]`) |
| [`mcp-servers.json`](./mcp-servers.json) | `mcp` | Host `preferences.json` (`mcp[name]`, installed disconnected by default) |
| [`extensions.json`](./extensions.json) | `extension` | `~/.pi/agent/extensions/<slug>/` or `<workspace>/.pi/extensions/<slug>/` |
| [`agents.json`](./agents.json) | `agent` | Host `preferences.json` (`profiles[]`, immediately available as an Agent Profile) |

## Index Envelope Format

Every index file (both official files in `registry/` and third-party HTTP(S) JSON registries) follows the same schema:

```json
{
  "schemaVersion": 1,
  "kind": "skill | command | mcp | extension | agent",
  "updatedAt": "2026-12-17",
  "entries": [
    {
      "name": "example-name",
      "description": "One-sentence summary of what this resource provides.",
      "maintainer": "author-or-org",
      "version": "1.0.0",
      "installRef": "org/example-name@1.0.0",
      "homepage": "https://example.com/optional",
      "tags": ["optional", "tags"],
      "payload": {}
    }
  ]
}
```

### Resource-Specific `payload` Shapes

- **`skill`**: `{ "content": "<SKILL.md markdown with YAML frontmatter>" }`
- **`command`**: `{ "body": "<prompt template with optional {{args}}>", "argumentHint": "<optional hint>" }`
- **`mcp`**:
  - `stdio`: `{ "transport": "stdio", "command": "npx", "args": ["-y", "..."], "env": {} }`
  - `http`: `{ "transport": "http", "url": "https://...", "headers": {} }`
- **`extension`**: `{ "filename": "index.js", "content": "<JavaScript or TypeScript Pi extension module>" }`
- **`agent`**: `{ "instructions": "<system instructions>", "tools": ["read", "grep", ...], "memory": { "enabled": false, "mode": "deferred" }, "recommendedSkills": [], "recommendedMcpServers": [], "recommendedExtensions": [] }`

## Validation & Security

- Run `npm run validate:registry` to verify all official index files against the schema before committing.
- These JSON files are imported statically by the Host and embedded into the standalone `oma` CLI binary so official discovery works offline.
- Third-party HTTP(S) registries can use the exact same JSON format (legacy `skills` array format is also accepted for Skills).
- Installing any resource requires explicit user review of its source, destination, and content preview. MCP servers are always installed disconnected (`enabled: false`), and upgrades never silently overwrite locally modified resources.
