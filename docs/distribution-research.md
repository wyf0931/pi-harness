# Distribution investigation (#54)

## Initial local probe

On macOS arm64, with Bun 1.3.14 and the project's installed dependencies:

```sh
bun build apps/server/index.ts --compile --outfile /tmp/ohmyagent-issue54-probe
PI_DATA_DIR=/tmp/ohmyagent-issue54-probe-data /tmp/ohmyagent-issue54-probe
```

Compilation succeeded, but startup failed with `No such built-in module: node:sqlite`. This is an observed result for this Bun version, not a conclusion about all versions or deployment targets. No browser, provider, update, or clean-machine acceptance was possible with this executable.

The existing production host resolves `dist/web` relative to its source location, dynamically imports Vite in development mode, and defaults its data directory relative to the project root. A distribution must explicitly address those paths, retain Pi Durable's runtime dependencies and dynamic resources, and place user data outside the installation directory.

The distribution uses a macOS arm64 archive containing the official Node 22 runtime, the Host sources, runtime dependencies from the project lockfile, and the built Web assets. The build checks the pinned Node archive digest. The app starts on the bundled runtime so Fastify's file serving, SQLite, and Pi Durable's runtime imports work as they do in development.

The updater reads the latest published version and the asset digest from the GitHub API. It checks the archive before extraction, stages the new version beside the existing installation, then switches the executable with an atomic rename. The database, preferences and default workspace live under a separate data path.

References: [Bun standalone executables](https://bun.sh/docs/compiler/executables), [Codex CLI](https://developers.openai.com/codex/cli/), [Claude Code setup](https://code.claude.com/docs/en/setup).
