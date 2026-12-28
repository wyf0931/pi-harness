# Settings, Sandbox, Themes & i18n

## Sub-features

- BYOK Models & Custom Providers (no hardcoded mandatory vendors)
- OS Sandbox global baseline & per-workspace / per-agent overrides (orphan cleanup on agent delete)
- Usage analytics (`/?page=settings&section=usage`: 7D/30D/12M, Agent/Workspace/Team/Model breakdown)
- macOS Notifications & Keep Awake settings (graceful browser fallback)
- Themes (Light/Dark × 4 palettes passing 19-token WCAG rules) & `en`/`zh-CN` i18n parity
- Narrow viewport (`390×844`) zero horizontal overflow

## How to get to it (user POV)

- Click `Settings` in the sidebar, or open `/?page=settings&section=<section>`.
- Toggle language and appearance in `Settings → General` (or sidebar color mode switch).

## Driving it with Playwright / Chrome DevTools MCP

- Settings dialog: `getByRole('dialog', { name: 'Settings' })` (or `设置` in `zh-CN`)
- Static gates: `npm run validate:themes`, `npm run lint` (`scripts/check-ui-quality.mjs`)
- Related automated suites: `tests/i18n.test.mjs`, `tests/themes.test.mjs`, `tests/os-sandbox.test.mjs`, `tests/usage-stats.test.mjs`, `tests/notifications.test.mjs`, `tests/keep-awake.test.mjs`

## Gotchas

- Never introduce raw `<select>`, unauthorized `<dialog>`, or raw hex literals outside token blocks (`check-ui-quality.mjs` will fail lint).
- English display strings must not leak internal terms `profile` / `profiles` (use `agent` / `agents`); `tests/i18n.test.mjs` enforces full `en` ↔ `zh-CN` key and placeholder parity.
- In `zh-CN`, built-in tool labels must never expose raw `snake_case` IDs in visible text (keep raw IDs in `title` only).
