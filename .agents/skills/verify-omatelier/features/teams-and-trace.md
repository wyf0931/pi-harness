# Teams, Trace & Governance Log

## Sub-features

- Official Teams Discover & install (`Engineering & RAG Squad` 3-agent streamlined squad; `Agent & RAG Delivery Studio` 7-agent studio)
- Orchestrator, Sequential, and Parallel team execution modes
- Live `TeamProgressTree` (single-line desktop stats, mobile wrap safety, clickable file chips)
- `TeamBudget` soft-landing (`maxTotalTokens`, `maxDurationMs`, `maxDelegations`, `maxChildTurns`)
- Harness Lab: `Trace`, `Evaluations → Governance Log`, versioned rollback

## How to get to it (user POV)

- Navigate to `/?page=teams` (or click `Teams` in sidebar) for `Installed` / `Discover`.
- Enable `Harness Lab` under `Settings → General` to reveal `Evaluations` (including `Governance Log`) and chat `Trace`.

## Driving it with Playwright / Chrome DevTools MCP

- Team Discover cards: `locator('article').filter({ hasText: 'Engineering & RAG Squad' })`
- Install confirmation: `getByRole('dialog', { name: /Review & install/ })`
- Progress rows: `.team-progress-row`, `.team-progress-tool`, `.team-progress-end`
- Related automated suites: `tests/registry-validation.test.mjs`, `tests/team-registry.test.mjs`, `tests/team-budget.test.mjs`, `tests/team-trace-and-progress.test.mjs`, `tests/agent-delegation.test.mjs`, `tests/governance-event-bus.test.mjs`

## Gotchas

- Uninstall of a Team MUST preserve all referenced Agent profiles.
- `tests/teams.test.mjs` has a pre-existing Playwright strict-mode collision on `getByRole('button', { name: 'New team' })` (two buttons after `EmptyState` was added); check `tests/team-registry.test.mjs` and `tests/team-trace-and-progress.test.mjs` separately until that test is fixed.
- Enable `developer-tools` (`Harness Lab`) in test setup when verifying `Trace` or `Governance Log`.
