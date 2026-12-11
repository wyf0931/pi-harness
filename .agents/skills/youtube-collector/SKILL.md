---
name: youtube-collector
description: Collect YouTube (and yt-dlp supported video platforms) metadata, channel/playlist catalogs, subtitles/transcripts, chapters, comments, and media using yt-dlp, ffmpeg, jq, and Python/uv. Use when asked to scrape or archive YouTube videos, playlists, channels, extract video subtitles/transcripts into Markdown/JSONL/CSV/XLSX, or collect structured video datasets.
---

# YouTube & Video Data Collector (`yt-dlp`)

Use `yt-dlp` (installed locally alongside `ffmpeg`, `jq`, and `uv`) to collect structured metadata, transcripts, chapters, comments, and optional media from YouTube and other `yt-dlp`-supported platforms without downloading heavy video files unless explicitly requested.

## 1. Golden Rules

1. **Always pass `--skip-download`** when the user only needs metadata, catalog tables, transcripts, or comments.
2. **Throttle batch requests**: use `--sleep-requests 1 --sleep-interval 2 --max-sleep-interval 5` on playlists/channels to avoid HTTP 429 rate limits.
3. **Checkpoint batch runs**: pass `--download-archive raw/archive.txt` or append one JSON object per line to `raw/videos.jsonl` so interrupted jobs resume cleanly.
4. **Never commit cookies**: if a user supplies cookies for accessible personal/member content, reference `--cookies` or `--cookies-from-browser` transiently and never copy cookie files into workspace outputs.

## 2. Common Collection Workflows

### A. Single Video Full Metadata (JSON)
```bash
yt-dlp --skip-download --dump-json --no-warnings "<VIDEO_URL>" > raw/video.json

# Extract key fields with jq
jq '{
  id, title, channel, channel_id, uploader, upload_date,
  duration, view_count, like_count, comment_count,
  webpage_url, categories, tags, chapters, description
}' raw/video.json
```

### B. Channel or Playlist Catalog (Fast Enumeration)
Use `--flat-playlist` first to enumerate hundreds of videos in seconds without fetching each video page:

```bash
yt-dlp --flat-playlist --dump-json --no-warnings "<PLAYLIST_OR_CHANNEL_URL>" > raw/catalog.jsonl

# Inspect count and export clean CSV
wc -l raw/catalog.jsonl
jq -r '["id","title","url","duration","view_count","channel"],
  (. | [.id, .title, (.url // .webpage_url), .duration, .view_count, (.channel // .uploader)])
  | @csv' raw/catalog.jsonl > processed/catalog.csv
```

To enrich a curated subset with full metadata (`upload_date`, `description`, `tags`, `like_count`), pass a URL list file with `--batch-file`:
```bash
yt-dlp --skip-download --dump-json --no-warnings \
  --sleep-requests 1 --sleep-interval 2 --max-sleep-interval 5 \
  --batch-file raw/target_urls.txt >> raw/videos_full.jsonl
```

### C. Subtitles & Transcripts (Manual + Auto-Generated)

First inspect available subtitle languages if unsure:
```bash
yt-dlp --list-subs --skip-download "<VIDEO_URL>"
```

Download subtitles only (prefer human subs, fall back to auto-generated):
```bash
mkdir -p raw/subs
yt-dlp --skip-download --no-warnings \
  --write-subs --write-auto-subs \
  --sub-langs "zh-Hans,zh-CN,zh,en.*" \
  --sub-format "vtt/srt/best" \
  -o "raw/subs/%(id)s.%(ext)s" \
  "<VIDEO_URL>"
```

#### Clean VTT Subtitles into Readable Markdown & Timestamped JSONL
YouTube auto-captions (`.vtt`) contain overlapping rolling cues and inline `<c>` timestamp tags. Always clean and deduplicate them before archiving:

```bash
uv run python - <<'PY'
import glob, json, re
from pathlib import Path

def parse_vtt(path: Path):
    text = path.read_text(encoding="utf-8", errors="replace")
    blocks = re.split(r"\r?\n\r?\n", text)
    segments = []
    seen = set()
    for block in blocks:
        lines = [l.strip() for l in block.splitlines() if l.strip()]
        ts_idx = next((i for i, l in enumerate(lines) if "-->" in l), None)
        if ts_idx is None:
            continue
        ts = lines[ts_idx].split("-->")[0].strip().split(".")[0]
        body = " ".join(lines[ts_idx + 1:])
        body = re.sub(r"<[^>]+>", "", body)
        body = re.sub(r"\s+", " ", body).strip()
        if not body or body in seen:
            continue
        if segments and body.startswith(segments[-1]["text"]):
            segments[-1]["text"] = body
            seen.add(body)
            continue
        seen.add(body)
        segments.append({"time": ts, "text": body})
    return segments

Path("processed").mkdir(exist_ok=True)
for vtt in sorted(glob.glob("raw/subs/*.vtt")):
    p = Path(vtt)
    segs = parse_vtt(p)
    md = "\n".join(f"- [{s['time']}] {s['text']}" for s in segs)
    Path(f"processed/{p.stem}.md").write_text(md + "\n", encoding="utf-8")
    with open(f"processed/{p.stem}.jsonl", "w", encoding="utf-8") as f:
        for s in segs:
            f.write(json.dumps(s, ensure_ascii=False) + "\n")
    print(f"Cleaned {p.name}: {len(segs)} segments")
PY
```

### D. Comments Collection (Bounded)
Always bound comment count to avoid huge multi-minute fetches:
```bash
yt-dlp --skip-download --write-comments --dump-json --no-warnings \
  --extractor-args "youtube:max_comments=200,all,100,20;comment_sort=top" \
  "<VIDEO_URL>" > raw/video_with_comments.json

jq -c '.comments[] | {id, author, like_count, timestamp, text, parent}' \
  raw/video_with_comments.json > processed/comments.jsonl
```

### E. Audio / Video Download (Only When Requested)
```bash
# Audio-only (m4a / mp3 via ffmpeg, ideal for ASR/transcription)
yt-dlp -x --audio-format m4a --audio-quality 0 -o "raw/audio/%(id)s_%(title).80s.%(ext)s" "<VIDEO_URL>"

# Best MP4 video up to 1080p
yt-dlp -f "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/best" \
  -o "raw/video/%(id)s_%(title).80s.%(ext)s" "<VIDEO_URL>"
```

If a video has no subtitles and the user wants a transcript from audio, download audio with `yt-dlp -x` and check whether `deepseek-tools` (`deepseek_asr`) or a local ASR tool is available.

## 3. Recommended Output Schema (Dataset Persistence)

Combine with the `data-collector` skill to persist results into:
- **Catalog table** (`processed/videos.csv` & `processed/videos.xlsx`): `id`, `title`, `channel`, `upload_date`, `duration_sec`, `view_count`, `like_count`, `comment_count`, `tags`, `source_url`, `collected_at`.
- **Transcript archive** (`processed/transcripts/<id>.md`): YAML frontmatter (`video_id`, `title`, `channel`, `upload_date`, `source_url`, `lang`, `collected_at`) + chapters + cleaned transcript.
- **Provenance** (`manifest.json`): source channel/playlist URL, `yt-dlp` version, filter criteria, counts, and any skipped/unavailable videos.
