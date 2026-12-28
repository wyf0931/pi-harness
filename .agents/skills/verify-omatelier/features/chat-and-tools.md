# Chat, Composer & Tool Approval

## Sub-features

- First-run inline onboarding & starter chips
- Composer uploads (drag-and-drop / paste, `@` workspace file & skill mentions, IME safety)
- Turn process summary (collapsed by default, expandable tool inputs/outputs)
- Interactive tool approval (`F03`: allow / deny / persist across restart)
- Sandboxed `InteractiveCanvas` preview (`html` / `svg` artifacts with desktop & 390px view)

## How to get to it (user POV)

- Default landing view (`/`), or click `New chat` in the sidebar.
- For `InteractiveCanvas`, open a fenced `html`/`svg` block, `Chat files`, or `Library`.

## Driving it with Playwright / Chrome DevTools MCP

- Composer input: `getByRole('textbox', { name: 'Message' })`
- Send button: `getByRole('button', { name: 'Send message' })`
- Turn process toggle: `locator('button.turn-process-toggle')`
- Related automated suites: `tests/browser.test.mjs`, `tests/tool-approval.test.mjs`, `tests/w1-composer-onboarding.test.mjs`, `tests/w3-canvas-and-explorer.test.mjs`, `tests/ime.test.mjs`

## Gotchas

- `tests/host.mjs` `configureTestModel(host)` enables real-model tests only when `PI_TEST_MODEL` is set (e.g., `sensenova-6.9-flash`).
- Never claim `InteractiveCanvas` is secure without verifying `<iframe sandbox="allow-scripts">` has no `allow-same-origin`.
