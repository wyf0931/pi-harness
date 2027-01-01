# Official Extension Registry (`registry/`)

`registry/` is the single source of truth for ohmyagent's built-in official discovery indexes across all six installable resource types:

| File | Resource Kind | Install Target |
| --- | --- | --- |
| [`skills.json`](./skills.json) | `skill` | `~/.agents/skills/<slug>/SKILL.md` or `<workspace>/.agents/skills/<slug>/SKILL.md` |
| [`commands.json`](./commands.json) | `command` | Host `preferences.json` (`commands[]`) |
| [`mcp-servers.json`](./mcp-servers.json) | `mcp` | Host `preferences.json` (`mcp[name]`, installed disconnected by default) |
| [`extensions.json`](./extensions.json) | `extension` | `~/.pi/agent/extensions/<slug>/` or `<workspace>/.pi/extensions/<slug>/` |
| [`agents.json`](./agents.json) | `agent` | Host `preferences.json` (`profiles[]`, immediately available as an Agent Profile) |
| [`teams.json`](./teams.json) | `team` | Host `preferences.json` (`teams[]`, resolves portable agent names to local Profile UUIDs) |

## Index Envelope Format

Every index file (both official files in `registry/` and third-party HTTP(S) JSON registries) follows the same schema:

```json
{
  "schemaVersion": 1,
  "kind": "skill | command | mcp | extension | agent | team",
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
- **`extension`**: either an inline module `{ "filename": "index.js", "content": "<JavaScript or TypeScript Pi extension module>" }` or an npm-backed Pi package `{ "packageName": "pi-lens", "version": "4.7.0" }` (installed into `~/.pi/agent/npm` and registered in `~/.pi/agent/settings.json` `packages` as `npm:<packageName>`).
- **`agent`**: `{ "instructions": "<system instructions>", "tools": ["read", "grep", ...], "memory": { "enabled": false, "mode": "deferred" }, "recommendedSkills": [], "recommendedMcpServers": [], "recommendedExtensions": [] }`
- **`team`**: `{ "mode": "sequential | parallel | orchestrator", "leader": "<portable agent name>", "leaderRef": "official/agent-... ", "workflow": "<coordination instructions>", "members": [{ "agent": "<portable agent name>", "role": "<unique role>", "artifact": "<deliverable>", "handoff": "<summary/pointer rule>" }], "recommendedAgents": [] }` (never hardcode local Profile UUIDs; `validate-registry.mjs` rejects UUIDs in `leader` / `members[].agent`).

## Official Content Sources

- Self-authored Product, Design, Engineering, Data, and Research skills in `skills.json` mirror <https://github.com/wyf0931/skills>; mature external skills are discovered and installed through the `skills.sh` source and are not duplicated here. Skills Discover lists only the official index until a search term is entered; `skills.sh` is queried only for non-empty searches.
- `agents.json` holds portable Agent Profiles following a layered **thin-harness + frontier-model + specialized-skill** architecture: Profile `instructions` stay concise (role taste, hard boundaries, handoff contract, and skill routing) without stuffing general domain knowledge the model already knows, while exact schemas, formulas, thresholds, and execution checklists live in on-demand `SKILL.md` entries.
- The official **Product Delivery Studio** (`official/team-product-delivery-studio@2.0.1`, formerly `Agent & RAG Delivery Studio`) and **Engineering Squad** (`official/team-engineering-squad@2.0.1`, formerly `Engineering & RAG Squad`) use `orchestrator` (Hub-and-Spoke) mode with generalized, stack-agnostic roles (`Chief of Staff@2.0.1`, `Researcher@1.1.1`, `Product Manager@1.5.0`, `UI/UX Designer@1.4.1`, `Project Manager@1.5.0`, `coder@2.0.1`, `QA & Eval Engineer@2.0.1`) using `shared-context-protocol`. Vertical domains and stacks (Web, macOS/Desktop, Python/FastAPI, Java/Groovy/JVM, AI/Agent/RAG) and specialized protocols (such as `autonomous-experiment-loop@1.0.0` for automated-metric optimization loops with a lean 6-field `program.md` template and untracked `results.tsv`) live in on-demand `SKILL.md` entries rather than being hardcoded into Agent or Team personas. Default official budgets are `30m` duration, `10,000,000` total tokens, and `100` turns per worker (`16` delegations for Studio, `10` for Squad). Uninstalling a team never deletes its referenced Agent Profiles.
- `Chat` (`official/agent-chat@1.1.0`) is the default general-purpose Agent (internally mapped to the reserved `default` slot for backward compatibility with existing sessions, automations, evaluations, and teams). Installing or upgrading `Chat` from Discover updates the default Agent profile in place while preserving user model, routing, and worktree preferences; it cannot be uninstalled while active as the default Agent.
- Research roles are explicitly separated: `Researcher` (`official/agent-researcher@1.1.1`) handles general open-ended Deep Research and exploratory inquiry using `deep-research-protocol` and `deep-research-synthesis` (Strong Opinions, Weakly Held + ACH + red-team audit), collaborating with `Data Collector` for bulk extraction; `Standardization Researcher` (`official/agent-standardization-researcher@1.1.0`) remains dedicated to standardization, quality/branding, and CSSCI empirical/policy manuscripts.
- The delivery roles form a closed loop with independent verification: `Product Manager` (`jtbd-odi-opportunity`, `agent-requirement-clarification`, `product-discovery-prd`, `product-prototype-blueprint`) → `UI/UX Designer` (`ui-ux-design-spec`) & `Project Manager` (`user-story-delivery`, `agent-project-delivery`) → `coder` (`software-architecture-design`, `principal-engineer-delivery`, `verify-app-builder`; stack/vertical skills such as `macos-app-engineering`, `jvm-java-groovy-engineering`, `python-uv-fastapi-service`, `sqlite-fts5-vector-rag`, and AI framework skills loaded on demand via the routing matrix) → `QA & Eval Engineer` (`qa-eval-verification`, `verify-app-builder`). Each profile requests minimal-privilege tools for its role.
- `mcp-servers.json` entries must be portable: no personal paths, credentials, cookies, or user-specific query parameters. Use environment placeholders such as `${DEEPSEEK_API_KEY}` (see the UI's `mcp.env` hint) for required secrets.
- `commands.json` contains generic prompt commands only (including `/zpd-daily` for daily ZPD blind-spot briefings); personal blog publishing commands remain local.
- `Learning Buddy` (`official/agent-learning-buddy@1.0.0`) provides adaptive companion learning via `adaptive-learning-companion` (mandatory starting-level diagnosis: Primer Mode for novices, `InteractiveCanvas` guided practice for intermediates, strict Socratic/adversarial tutoring for advanced learners) and `zpd-blindspot-briefing` (compatible with `/zpd-daily` and Scheduled Tasks/Automations). It enables deferred Persistent Memory and binds `deepseek-tools` MCP for grounded verification without requesting `bash` or system-admin tools; competing same-name external packs on `skills.sh` (`socratic-tutor`, `teach`, `wait-what`, `grill-me`) are referenced only as optional external skills so 1-click official installs remain unambiguous.

## Validation & Security

- Run `npm run validate:registry` to verify all official index files against the schema before committing. It also rejects personal absolute paths, known credential patterns, and `aihot_actor` user-specific parameters.
- These JSON files are imported statically by the Host and embedded into the standalone `oma` CLI binary so official discovery works offline.
- Third-party HTTP(S) registries can use the exact same JSON format (legacy `skills` array format is also accepted for Skills).
- Installing any resource requires explicit user review of its source, destination, and content preview. MCP servers are always installed disconnected (`enabled: false`), and upgrades never silently overwrite locally modified resources.
