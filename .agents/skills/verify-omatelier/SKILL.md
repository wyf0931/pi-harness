---
name: verify-omatelier
description: Project-local verification harness for Omatelier (Web UI + Fastify Host + SQLite + Pi Durable). Use when launching an isolated test Host, driving real browser flows, verifying persistence across restarts, or proving UI/backend behavior before merging.
---

# Verify Omatelier (Local-First Harness)

Use this skill to prove Omatelier behavior against a real running Host and headless Chrome — never rely on "typecheck passed" or mock-only guesses.

## Safety Boundary

- **NEVER** drive or write to `~/Library/Application Support/ohmyagent` or port `4317` (the user's live desktop Host).
- Always run verification against an ephemeral port and isolated temp `PI_DATA_DIR` + `PI_WORKSPACES`.

## 1. Launch (Isolated Host)

Build once upfront, then start an isolated Host (either via `tests/host.mjs` `fixture()` or directly):

```sh
npm run build
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/verify-omatelier.XXXXXX")"
mkdir -p "$TMP_ROOT/data" "$TMP_ROOT/ws"
PORT=4399 PI_DATA_DIR="$TMP_ROOT/data" PI_WORKSPACES="$TMP_ROOT/ws" OMA_SKIP_BUILD=1 node apps/server/index.ts &
HOST_PID=$!
```

Wait until usable (not just listening):

```sh
for i in $(seq 1 20); do
  if curl -sf "http://127.0.0.1:4399/api/health" >/dev/null && curl -sf "http://127.0.0.1:4399/api/profiles" >/dev/null; then
    break
  fi
  sleep 0.5
done
```

For automated multi-file suites, reuse the built `dist/web` once:

```sh
npm run build && OMA_SKIP_BUILD=1 node --test tests/<a.test.mjs> tests/<b.test.mjs>
```

## 2. Doctor (Read-Only Check)

Run before driving flows or when anything looks off:

```sh
curl -sf "http://127.0.0.1:${PORT}/api/health"
curl -sf "http://127.0.0.1:${PORT}/api/profiles" | head -c 400
npm run validate:registry && npm run validate:themes && npm run check && npm run lint
```

Expected: HTTP `200` on `/api/health` and `/api/profiles`; `validate:registry`, `validate:themes`, `check`, and `lint` exit `0` with 0 warnings/errors and 0 UI quality violations.

## 3. Drive (Real User Surface)

Use existing `playwright-core` (with local Chrome or `CHROME_BIN`) or Chrome DevTools MCP against the isolated URL. Prefer stable semantic handles:

- **Navigation**: `getByRole('button', { name: 'Agents', exact: true })`, `/?page=teams`, `/?page=settings&section=usage`, `getByRole('button', { name: 'Settings', exact: true })`
- **Agent full-page editor**: `section.profile-full-editor`, capability tabs (`Tools`, `Skills`, `MCP`, `Extensions`), tool groups `getByRole('group', { name: <Group> })`
- **Teams & Discover**: `getByRole('tab', { name: 'Discover' })`, `article` cards, confirmation `getByRole('dialog', { name: /Review & install/ })`
- **Responsive check**: always test `1280×800` and `390×844` (`document.documentElement.scrollWidth <= document.documentElement.clientWidth`)
- **Theme & i18n**: verify Light/Dark and `en`/`zh-CN` when UI copy or styles change

See [features/README.md](features/README.md) for the user-POV feature map.

## 4. Evidence

Capture proof under a dedicated surviving directory (e.g. `$TMPDIR/verify-omatelier-proof-<run>/`):

- Real user path action + observed UI state (screenshots or DOM/ARIA assertions)
- Durable side effects: API response, saved `preferences.json` / SQLite persistence across reload or Host restart
- Zero unexpected console errors or failed network requests (ignoring deliberate failure-isolation fixtures)
- For `Blocker`/`Major` claims, record exact command, actual output, and violated invariant

## 5. Cleanup

Kill only the PID you started — **never** `killall` or touch `/Applications/Omatelier.app`:

```sh
kill "$HOST_PID" 2>/dev/null || true
wait "$HOST_PID" 2>/dev/null || true
rm -rf "$TMP_ROOT"   # remove scratch data/ws; KEEP the separate proof directory!
```

If desktop packaging was triggered during a packaging task, finish with `./ops.sh clean` so duplicate `.app` bundles are never indexed by Spotlight/Launchpad.

## 6. Helpers

- `npm run verify:feature -- <ID1> [ID2 ...]` — serial feature verification with single shared build (updates `docs/features.md`)
- `npm run validate:registry` — validates official `registry/*.json` invariants and cross-file refs
- `npm run validate:themes` — validates 19-token Light/Dark palettes & WCAG contrast
- `node scripts/check-ui-quality.mjs` — enforces 0 raw `<select>`, 0 unauthorized `<dialog>`, 0 raw hex literals
- `tests/host.mjs` — reusable isolated `fixture()` / `json()` / `eventUntil()` harness
