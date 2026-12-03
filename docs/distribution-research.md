# Distribution investigation (#54)

## Initial local probe

On macOS arm64, with Bun 1.3.14 and the project's installed dependencies:

```sh
bun build apps/server/index.ts --compile --outfile /tmp/ohmyagent-issue54-probe
PI_DATA_DIR=/tmp/ohmyagent-issue54-probe-data /tmp/ohmyagent-issue54-probe
```

Compilation succeeded, but startup failed with `No such built-in module: node:sqlite`. This is an observed result for this Bun version, not a conclusion about all versions or deployment targets. No browser, provider, update, or clean-machine acceptance was possible with this executable.

The existing production host resolves `dist/web` relative to its source location, dynamically imports Vite in development mode, and defaults its data directory relative to the project root. A distribution must explicitly address those paths, retain Pi Durable's runtime dependencies and dynamic resources, and place user data outside the installation directory.

One alternative to evaluate is an archive containing a supported Node runtime, production dependencies, server sources and built frontend assets. This would avoid requiring a separately installed Node, but its dependency closure, licensing, platform-specific runtime, update integrity, and clean-install behavior still require verification. No release platform has yet been validated.

References: [Bun standalone executables](https://bun.sh/docs/compiler/executables), [Codex CLI](https://developers.openai.com/codex/cli/), [Claude Code setup](https://code.claude.com/docs/en/setup).
