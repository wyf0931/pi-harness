# Data Collector Tool Recipes

Copy-paste recipes tailored to the locally installed toolset (`curl`, `curl-cffi`, `jq`, `pup`, `defuddle`, `trafilatura`, `scrapling`, `pandoc`, `uv`, `pandas`, `duckdb`, `sqlite3`, `node`).

## 1. HTTP + JSON (`curl` / `curl-cffi` + `jq`)

```bash
# Standard JSON API -> JSONL
curl -sS -H "Accept: application/json" "https://api.example.com/items?page=1" \
  | jq -c '.items[] | {id, title, url, published_at}' >> raw/items.jsonl

# Browser-impersonated GET when standard curl gets 403/TLS-blocked
curl-cffi get "https://example.com/api/list" Accept:application/json \
  | jq -c '.data[]' > raw/list.jsonl

# Deduplicate JSONL by URL and export CSV with jq
jq -s 'unique_by(.url)' raw/items.jsonl > processed/items.json
jq -r '["id","title","url"], (.[] | [.id, .title, .url]) | @csv' processed/items.json > processed/items.csv
```

## 2. Static HTML Extraction (`curl-cffi` + `pup` / `defuddle` / `trafilatura`)

```bash
# Extract structured elements with pup CSS selectors
curl-cffi get "https://example.com/blog" > raw/blog.html
cat raw/blog.html | pup 'article.post json{}' | jq -c '.[] | {title: (.children[0].text // ""), href: (.children[0].href // "")}'

# Extract clean article Markdown with defuddle
defuddle parse "https://example.com/article" --md -o processed/article.md

# Extract clean JSON with metadata using trafilatura
trafilatura -u "https://example.com/article" --output-format json --with-metadata > raw/article.json

# Discover all URLs in a sitemap with trafilatura
trafilatura --sitemap "https://example.com" --list > raw/urls.txt
```

## 3. Adaptive & Anti-Bot Scraping (`scrapling`)

```bash
# Lightweight HTTP extraction to Markdown (always use --ai-targeted)
scrapling extract get "https://example.com/docs" processed/docs.md --ai-targeted

# Filtered CSS selector extraction
scrapling extract get "https://example.com/pricing" processed/pricing.md -s "main table" --ai-targeted

# JS-rendered page via StealthyFetcher
scrapling extract fetch "https://spa.example.com/catalog" processed/catalog.md --ai-targeted
```

Python script via `uv` (no global installs):
```bash
uv run --with "scrapling[all]" python - <<'PY'
from scrapling.fetchers import Fetcher
page = Fetcher.get("https://example.com", stealthy_headers=True)
for link in page.css("a::attr(href)").getall():
    print(link)
PY
```

## 4. Document Conversion (`pandoc`)

```bash
# HTML -> GitHub-Flavored Markdown (strip raw HTML noise)
pandoc raw/page.html -f html -t gfm --wrap=none -o processed/page.md

# DOCX -> Markdown with extracted media
pandoc raw/report.docx -t gfm --extract-media=processed/media -o processed/report.md

# Markdown -> DOCX / HTML / EPUB
pandoc processed/report.md -o processed/report.docx
```

## 5. Cleaning & Export (`uv` + `pandas` + `openpyxl`)

```bash
uv run --with pandas --with openpyxl python - <<'PY'
import pandas as pd

df = pd.read_json("raw/items.jsonl", lines=True)
df = df.drop_duplicates(subset=["source_url"]).reset_index(drop=True)

# CSV with UTF-8 BOM for seamless Chinese Excel compatibility
df.to_csv("processed/items.csv", index=False, encoding="utf-8-sig")

# Multi-sheet XLSX with summary
summary = pd.DataFrame({
    "metric": ["total_rows", "unique_sources", "columns"],
    "value": [len(df), df["source_url"].nunique(), ", ".join(df.columns)],
})
with pd.ExcelWriter("processed/items.xlsx", engine="openpyxl") as writer:
    df.to_excel(writer, sheet_name="data", index=False)
    summary.to_excel(writer, sheet_name="summary", index=False)
print(f"Exported {len(df)} rows.")
PY
```

## 6. Large Dataset Conversion & SQL (`duckdb` / `sqlite3`)

```bash
# Convert JSONL -> Parquet or CSV using DuckDB (handles millions of rows fast)
duckdb -c "COPY (SELECT DISTINCT * FROM read_json_auto('raw/items.jsonl')) TO 'processed/items.parquet' (FORMAT PARQUET);"

# Quick quality audit on any CSV/JSONL/Parquet with DuckDB
duckdb -c "SUMMARIZE SELECT * FROM read_csv_auto('processed/items.csv');"

# Load CSV into SQLite for portable relational storage
sqlite3 processed/data.sqlite ".mode csv" ".import processed/items.csv items"
```

## 7. Node.js (v24) Quick Scraper / Transformer

```bash
node --input-type=module -e '
import { writeFile } from "node:fs/promises";
const res = await fetch("https://api.example.com/items");
const data = await res.json();
const lines = data.map(row => JSON.stringify({ ...row, collected_at: new Date().toISOString() }));
await writeFile("raw/items.jsonl", lines.join("\n") + "\n", "utf8");
'
```
