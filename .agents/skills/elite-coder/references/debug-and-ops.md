# Debugging, Verification & Ops CLI Recipes

Fast, high-signal command patterns using tools installed on this machine (`rg`, `fd`, `jq`, `yq`, `curl`, `curl-cffi`, `uv`, `git`, `gh`, `sqlite3`, `duckdb`, `lsof`, `docker`, `playwright-cli`).

## 1. Fast Codebase Recon (`rg`, `fd`, `git`)

```bash
# Find files by name/extension while respecting .gitignore
fd -e ts -e tsx -e py

# Search symbol definitions or usages with context
rg -n -C 2 "functionName|ClassName" src/ packages/

# Trace when a bug or symbol was introduced
git log -S "suspectSymbol" --oneline -n 10
git log -L 10,40:path/to/file.ts -n 5

# Inspect staged/unstaged whitespace and conflict markers
git diff --check
```

## 2. API & Backend Debugging (`curl` + `jq` + `lsof`)

```bash
# Check what is listening on a port
lsof -i :4317 -P -n

# Inspect full HTTP status, headers, timing, and pretty JSON response
curl -sS -w "\n--- HTTP %{http_code} | total=%{time_total}s ---\n" \
  -H "Accept: application/json" "http://127.0.0.1:4317/api/health"

# Assert JSON fields with jq (-e exits non-zero on false/null)
curl -sS "http://127.0.0.1:4317/api/items" | jq -e '.items | length > 0'

# POST JSON payload cleanly
jq -n --arg name "demo" '{name: $name, enabled: true}' \
  | curl -sS -X POST -H "Content-Type: application/json" -d @- "http://127.0.0.1:4317/api/items" | jq .
```

## 3. Python Zero-Pollution Checks (`uv`)

```bash
# Lint, typecheck, and test without modifying global Python
uv run --with ruff ruff check .
uv run --with pytest pytest -q
pyright

# Run an existing project managed by pyproject.toml / uv.lock
uv run pytest -q --maxfail=3
```

## 4. Node / TypeScript / Frontend Checks

```bash
# Typecheck + lint + targeted test
npx tsc --noEmit
npm run lint
node --test tests/target.test.mjs

# Quick browser verification via playwright-cli
playwright-cli open http://127.0.0.1:4317
playwright-cli snapshot
playwright-cli console
playwright-cli network
playwright-cli close
```

## 5. Database & Config Inspection (`sqlite3`, `duckdb`, `yq`)

```bash
# Inspect SQLite schema & recent rows read-only
sqlite3 -readonly app.db ".tables"
sqlite3 -readonly -header -column app.db "SELECT id, status, created_at FROM jobs ORDER BY id DESC LIMIT 10;"

# Query JSON/YAML/CI configs
yq '.jobs | keys' .github/workflows/ci.yml
jq '{scripts, dependencies: (.dependencies | keys)}' package.json

# Analyze large JSONL/CSV logs with DuckDB
duckdb -c "SELECT status, count(*) FROM read_json_auto('logs/*.jsonl') GROUP BY 1 ORDER BY 2 DESC;"
```

## 6. Ops Script Hygiene

```bash
# Syntax-check bash scripts before running
bash -n scripts/deploy.sh

# Inspect Docker container logs & health
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
docker logs --tail 100 --timestamps <container>
```
