# Distribution investigation (#54 → #80)

## Initial probe (#54)

On macOS arm64 with Bun 1.3.14, compiling `apps/server/index.ts` directly failed at startup with `No such built-in module: node:sqlite` because `@earendil-works/pi-durable/storage/sqlite/node` uses Node's built-in `node:sqlite`. The initial #54 release therefore shipped a macOS arm64 archive bundling the official Node 22 binary, server sources, runtime `node_modules`, and `dist/web`.

## Single-file Bun sidecar architecture (#80 → #144)

> **Update (#144, 2026-12-23):** The standalone CLI distribution channel (`scripts/install.sh`, `oma install`/`update`/`uninstall`, `.tar.gz` release archive) has been retired. The Bun single-file binary built by `scripts/build-distribution.mjs` is now used exclusively as the embedded Host sidecar inside `Omatelier.app`.

To compile the embedded Host runtime into a single self-contained executable with fast startup and minimal bundle size (~26 MB vs ~55 MB with bundled Node), we solved all four Bun standalone executable constraints cleanly while preserving 100% Node 22/24 compatibility for development:

1. **SQLite (`packages/pi-adapter/sqlite.ts`)**: Added a runtime-selecting `openSqliteStorage()` factory. Under Node it continues using `@earendil-works/pi-durable/storage/sqlite/node`; under Bun it wraps `bun:sqlite` in a `SqliteDatabase` implementation matching `@earendil-works/chord/sqlite` (serial queue, 256-entry LRU prepared statement cache, `BEGIN IMMEDIATE` transactions, WAL mode + `wal_checkpoint(TRUNCATE)` on close). Database files are 100% interchangeable between Node and Bun.
2. **Embedded WebUI assets (`apps/server/host.ts` + `scripts/build-distribution.mjs`)**: `scripts/build-distribution.mjs` builds `dist/web` with Vite, generates a temporary build entry importing every asset with Bun's `with { type: 'file' }` loader plus SHA-256 ETags and MIME metadata, and `startHost()` serves them directly from memory/bunfs with `ETag`/`304` and immutable asset caching—zero temp extraction on disk.
3. **CodeMode QuickJS WASM + Worker (`packages/pi-adapter/codemode-worker.ts`)**: Embeds `quickjs-wasi/quickjs.wasm` via `with { type: 'file' }`, passes it to `loadQuickJSWasm(path)`, and compiles `codemode-worker.ts` as a second Bun entrypoint (`new URL('./codemode-worker.js', import.meta.url)`), keeping QuickJS execution in a true worker thread off the host event loop.
4. **Community Pi Extensions (`packages/pi-adapter/pi-extension-bridge.ts`)**: Under Bun, registers all Pi/TypeBox compatibility shims once via `Bun.plugin` (`build.module(specifier, () => ({ exports, loader: 'object' }))`) and loads user `.ts`/`.js` extensions natively from disk without requiring `jiti` or disk shim files. Under Node, `jiti` is lazily imported as before.

## Verified platform

- **Verified platform**: macOS Apple Silicon (`darwin-arm64`) with Bun 1.3.14.
- **Unverified cross-compile targets**: `darwin-x64`, `linux-x64`, `linux-arm64` are wired in `scripts/build-distribution.mjs` but not claimed as officially supported until end-to-end verified on those platforms.
