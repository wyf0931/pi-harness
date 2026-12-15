import { parse as parseCsv } from 'csv-parse/sync'
import type { EvalBenchmarkTemplate, EvalDataset, EvalHfPreview, EvalHfSplit } from '../protocol/index.ts'

export const EVAL_BENCHMARK_TEMPLATES: readonly EvalBenchmarkTemplate[] = [
  {
    id: 'gsm8k',
    name: 'GSM8K (Math Reasoning)',
    description: 'Grade-school math word problems testing multi-step reasoning and exact final answers.',
    hfDataset: 'openai/gsm8k',
    config: 'main',
    split: 'test',
    mapping: { prompt: 'question', expectedOutput: 'answer' },
    recommendedGrader: 'Deterministic contains / LLM Judge',
  },
  {
    id: 'humaneval',
    name: 'HumanEval (Code Generation)',
    description: 'Python function synthesis problems evaluated by unit test correctness.',
    hfDataset: 'openai/openai_humaneval',
    config: 'openai_humaneval',
    split: 'test',
    mapping: { title: 'task_id', prompt: 'prompt', expectedOutput: 'canonical_solution' },
    recommendedGrader: 'Outcome command / LLM Judge',
  },
  {
    id: 'bfcl',
    name: 'BFCL (Function Calling)',
    description: 'Berkeley Function Calling Leaderboard scenarios for tool selection and argument accuracy.',
    hfDataset: 'gorilla-llm/Berkeley-Function-Calling-Leaderboard',
    config: 'default',
    split: 'train',
    mapping: { title: 'id', prompt: 'question' },
    recommendedGrader: 'Trajectory requiredTools + zeroToolErrors',
  },
  {
    id: 'gaia',
    name: 'GAIA (General AI Assistants)',
    description: 'Multi-step real-world assistant tasks requiring reasoning, file inspection, and tool chaining.',
    hfDataset: 'gaia-benchmark/GAIA',
    config: '2023_level1',
    split: 'validation',
    mapping: { title: 'task_id', prompt: 'Question', expectedOutput: 'Final answer' },
    recommendedGrader: 'Deterministic contains + Trajectory + LLM Judge',
  },
]

function hfOrigin(): string {
  return (process.env.PI_HF_DATASETS_ORIGIN || 'https://datasets-server.huggingface.co').replace(/\/+$/, '')
}

function hfHeaders(token?: string): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : {}
}

async function fetchHfJson<T>(path: string, token?: string): Promise<T> {
  const response = await fetch(hfOrigin() + path, {
    headers: { accept: 'application/json', ...hfHeaders(token) },
    signal: AbortSignal.timeout(15_000),
  })
  const text = await response.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`HuggingFace Datasets Server returned non-JSON (HTTP ${response.status}).`)
  }
  if (!response.ok) {
    const errMsg = typeof parsed === 'object' && parsed !== null && 'error' in parsed && typeof parsed.error === 'string'
      ? parsed.error
      : `HuggingFace Datasets Server returned HTTP ${response.status}.`
    throw new Error(errMsg)
  }
  return parsed as T
}

export async function listHfSplits(dataset: string, token?: string): Promise<EvalHfSplit[]> {
  const query = new URLSearchParams({ dataset: dataset.trim() })
  const data = await fetchHfJson<{ splits?: EvalHfSplit[] }>(`/splits?${query}`, token)
  return data.splits ?? []
}

export async function previewHfRows(
  dataset: string,
  config: string,
  split: string,
  offset = 0,
  length = 20,
  token?: string,
): Promise<EvalHfPreview> {
  const safeOffset = Math.max(0, Math.floor(offset))
  const safeLength = Math.min(Math.max(1, Math.floor(length)), 100)
  const query = new URLSearchParams({
    dataset: dataset.trim(),
    config: config.trim(),
    split: split.trim(),
    offset: String(safeOffset),
    length: String(safeLength),
  })
  const data = await fetchHfJson<{
    features?: { name: string }[]
    rows?: { row?: Record<string, unknown> }[]
    num_rows_total?: number
  }>(`/rows?${query}`, token)
  const rows = (data.rows ?? []).map(item => item.row ?? {})
  const columns = data.features?.length
    ? data.features.map(feature => feature.name)
    : rows[0] ? Object.keys(rows[0]) : []
  return {
    dataset: dataset.trim(),
    config: config.trim(),
    split: split.trim(),
    columns,
    rows,
    numRowsTotal: data.num_rows_total,
  }
}

export function fieldToString(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

export function parseEvalImportRows(format: 'jsonl' | 'csv', content: string): Record<string, unknown>[] {
  const trimmed = content.trim()
  if (!trimmed) return []
  if (format === 'jsonl') {
    const rows: Record<string, unknown>[] = []
    const lines = trimmed.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        throw new Error(`Invalid JSON on line ${i + 1}.`)
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Expected JSON object on line ${i + 1}.`)
      }
      rows.push(parsed as Record<string, unknown>)
    }
    return rows
  }
  const records = parseCsv(trimmed, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as Record<string, unknown>[]
  return records
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`
  return value
}

export function exportDatasetContent(dataset: EvalDataset, format: 'jsonl' | 'csv'): { filename: string; mime: string; body: string } {
  const safeName = dataset.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'dataset'
  if (format === 'jsonl') {
    const body = dataset.cases.map(item => JSON.stringify({
      id: item.id,
      title: item.title,
      prompt: item.prompt,
      ...(item.context ? { context: item.context } : {}),
      ...(item.expectedOutput ? { expectedOutput: item.expectedOutput } : {}),
      graders: item.graders,
      source: item.source,
    })).join('\n') + (dataset.cases.length ? '\n' : '')
    return { filename: `${safeName}.jsonl`, mime: 'application/x-ndjson; charset=utf-8', body }
  }
  const header = ['id', 'title', 'prompt', 'context', 'expectedOutput', 'gradersCount']
  const lines = [
    header.join(','),
    ...dataset.cases.map(item => [
      item.id,
      item.title,
      item.prompt,
      item.context ?? '',
      item.expectedOutput ?? '',
      String(item.graders.length),
    ].map(escapeCsvCell).join(',')),
  ]
  return { filename: `${safeName}.csv`, mime: 'text/csv; charset=utf-8', body: lines.join('\n') + '\n' }
}
