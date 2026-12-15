import { useEffect, useMemo, useState } from 'react'
import type {
  EvalBenchmarkTemplate,
  EvalDataset,
  EvalHfPreview,
  EvalHfSplit,
  EvalSettings,
  ModelChoice,
  ModelSettings,
} from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { DialogActions, errorText, Overlay } from './control-ui.tsx'

export function HuggingFaceImportDialog({ datasets, close, imported }: {
  datasets: EvalDataset[]
  close: () => void
  imported: (datasetId: string) => Promise<void>
}) {
  const [templates, setTemplates] = useState<EvalBenchmarkTemplate[]>([])
  const [repo, setRepo] = useState('openai/gsm8k')
  const [splits, setSplits] = useState<EvalHfSplit[]>([])
  const [config, setConfig] = useState('main')
  const [split, setSplit] = useState('test')
  const [preview, setPreview] = useState<EvalHfPreview>()
  const [offset, setOffset] = useState(0)
  const [limit, setLimit] = useState(10)
  const [promptCol, setPromptCol] = useState('question')
  const [expectedCol, setExpectedCol] = useState('answer')
  const [titleCol, setTitleCol] = useState('')
  const [contextCol, setContextCol] = useState('')
  const [targetDatasetId, setTargetDatasetId] = useState('')
  const [newDatasetName, setNewDatasetName] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void controls.evalTemplates().then(setTemplates).catch(() => {})
  }, [])

  async function loadSplits(datasetName = repo) {
    setError('')
    setLoadingPreview(true)
    try {
      const list = await controls.evalHfSplits(datasetName)
      setSplits(list)
      if (list.length) {
        setConfig(list[0].config)
        setSplit(list[0].split)
      }
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoadingPreview(false)
    }
  }

  async function loadPreview(cfg = config, spl = split, ds = repo) {
    setError('')
    setLoadingPreview(true)
    try {
      const data = await controls.evalHfPreview({ dataset: ds, config: cfg, split: spl, offset, length: Math.min(limit, 20) })
      setPreview(data)
      if (data.columns.length) {
        if (!data.columns.includes(promptCol)) setPromptCol(data.columns[0])
        if (expectedCol && !data.columns.includes(expectedCol)) setExpectedCol('')
      }
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoadingPreview(false)
    }
  }

  function applyTemplate(tpl: EvalBenchmarkTemplate) {
    setRepo(tpl.hfDataset)
    setConfig(tpl.config)
    setSplit(tpl.split)
    setPromptCol(tpl.mapping.prompt)
    setExpectedCol(tpl.mapping.expectedOutput ?? '')
    setTitleCol(tpl.mapping.title ?? '')
    setContextCol(tpl.mapping.context ?? '')
    setNewDatasetName(tpl.name)
    void loadPreview(tpl.config, tpl.split, tpl.hfDataset)
  }

  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await controls.evalHfImport({
        dataset: repo,
        config,
        split,
        offset,
        limit,
        ...(targetDatasetId ? { targetDatasetId } : { newDatasetName: newDatasetName.trim() || `${repo} (${split})` }),
        mapping: {
          prompt: promptCol,
          ...(titleCol ? { title: titleCol } : {}),
          ...(contextCol ? { context: contextCol } : {}),
          ...(expectedCol ? { expectedOutput: expectedCol } : {}),
        },
      })
      await imported(result.dataset.id)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title="Import from HuggingFace Datasets Hub" close={close} className="eval-case-dialog">
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      {templates.length > 0 && <div className="eval-templates-row">
        <span className="eval-section-label">Curated benchmark templates</span>
        <div className="eval-chip-row">
          {templates.map(tpl => <button key={tpl.id} type="button" className="btn btn-xs eval-soft-btn"
            title={tpl.description} onClick={() => applyTemplate(tpl)}>{tpl.name}</button>)}
        </div>
      </div>}

      <div className="eval-inline-fields">
        <label>HuggingFace dataset ID
          <input className="input input-sm" value={repo} required placeholder="e.g. openai/gsm8k"
            onChange={event => setRepo(event.target.value)} />
        </label>
        <div className="eval-hf-actions">
          <button type="button" className="btn btn-sm eval-soft-btn" disabled={loadingPreview || !repo.trim()}
            onClick={() => void loadSplits()}>Fetch splits</button>
          <button type="button" className="btn btn-sm eval-soft-btn" disabled={loadingPreview || !repo.trim() || !config || !split}
            onClick={() => void loadPreview()}>Preview rows</button>
        </div>
      </div>

      <div className="eval-inline-fields">
        <label>Subset / Config
          {splits.length > 0 ? <select className="select select-sm" value={config}
            onChange={event => setConfig(event.target.value)}>
            {[...new Set(splits.map(s => s.config))].map(c => <option key={c} value={c}>{c}</option>)}
          </select> : <input className="input input-sm" value={config} required onChange={event => setConfig(event.target.value)} />}
        </label>
        <label>Split
          {splits.length > 0 ? <select className="select select-sm" value={split}
            onChange={event => setSplit(event.target.value)}>
            {splits.filter(s => s.config === config).map(s => <option key={s.split} value={s.split}>{s.split}</option>)}
          </select> : <input className="input input-sm" value={split} required onChange={event => setSplit(event.target.value)} />}
        </label>
        <label>Offset
          <input className="input input-sm" type="number" min={0} value={offset} onChange={event => setOffset(Number(event.target.value) || 0)} />
        </label>
        <label>Rows to import (max 100)
          <input className="input input-sm" type="number" min={1} max={100} value={limit}
            onChange={event => setLimit(Math.max(1, Math.min(100, Number(event.target.value) || 10)))} />
        </label>
      </div>

      <div className="eval-inline-fields">
        <label>Prompt column *
          <input className="input input-sm" value={promptCol} required placeholder="question"
            onChange={event => setPromptCol(event.target.value)} />
        </label>
        <label>Expected answer column
          <input className="input input-sm" value={expectedCol} placeholder="answer (optional)"
            onChange={event => setExpectedCol(event.target.value)} />
        </label>
        <label>Title column
          <input className="input input-sm" value={titleCol} placeholder="id (optional)"
            onChange={event => setTitleCol(event.target.value)} />
        </label>
        <label>Context column
          <input className="input input-sm" value={contextCol} placeholder="context (optional)"
            onChange={event => setContextCol(event.target.value)} />
        </label>
      </div>

      {preview && <div className="eval-hf-preview">
        <span className="control-muted">
          Columns: {preview.columns.join(', ')} {preview.numRowsTotal !== undefined ? `· ${preview.numRowsTotal.toLocaleString()} total rows` : ''}
        </span>
        <pre className="eval-output-pre">{JSON.stringify(preview.rows.slice(0, 2), null, 2)}</pre>
      </div>}

      <div className="eval-inline-fields">
        <label>Destination
          <select className="select select-sm" value={targetDatasetId} onChange={event => setTargetDatasetId(event.target.value)}>
            <option value="">Create new dataset</option>
            {datasets.map(d => <option key={d.id} value={d.id}>Append to: {d.name}</option>)}
          </select>
        </label>
        {!targetDatasetId && <label>New dataset name
          <input className="input input-sm" value={newDatasetName} placeholder={`${repo} (${split})`}
            onChange={event => setNewDatasetName(event.target.value)} />
        </label>}
      </div>

      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Add" busy={busy} disabled={busy || !repo.trim() || !promptCol.trim()} />
    </form>
  </Overlay>
}

export function FileImportDialog({ datasetId, close, imported }: {
  datasetId: string
  close: () => void
  imported: () => Promise<void>
}) {
  const [format, setFormat] = useState<'jsonl' | 'csv'>('jsonl')
  const [content, setContent] = useState('')
  const [promptCol, setPromptCol] = useState('prompt')
  const [titleCol, setTitleCol] = useState('title')
  const [expectedCol, setExpectedCol] = useState('expectedOutput')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await controls.evalImportFile(datasetId, {
        format,
        content,
        mapping: {
          prompt: promptCol,
          ...(titleCol.trim() ? { title: titleCol.trim() } : {}),
          ...(expectedCol.trim() ? { expectedOutput: expectedCol.trim() } : {}),
        },
      })
      await imported()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title="Import JSONL / CSV cases" close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="eval-inline-fields">
        <label>Format
          <select className="select select-sm" value={format} onChange={event => setFormat(event.target.value as 'jsonl' | 'csv')}>
            <option value="jsonl">JSONL (one JSON object per line)</option>
            <option value="csv">CSV (with header row)</option>
          </select>
        </label>
        <label>Prompt field *
          <input className="input input-sm" value={promptCol} required onChange={event => setPromptCol(event.target.value)} />
        </label>
        <label>Title field
          <input className="input input-sm" value={titleCol} onChange={event => setTitleCol(event.target.value)} />
        </label>
        <label>Expected output field
          <input className="input input-sm" value={expectedCol} onChange={event => setExpectedCol(event.target.value)} />
        </label>
      </div>
      <label>Paste {format.toUpperCase()} content
        <textarea className="textarea" rows={6} required value={content}
          placeholder={format === 'jsonl' ? '{"title":"Case 1","prompt":"Say hello","expectedOutput":"hello"}' : 'title,prompt,expectedOutput\nCase 1,Say hello,hello'}
          onChange={event => setContent(event.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Add" busy={busy} disabled={busy || !content.trim()} />
    </form>
  </Overlay>
}

export function EvalSettingsDialog({ close }: { close: () => void }) {
  const [settings, setSettings] = useState<EvalSettings>()
  const [models, setModels] = useState<ModelSettings>()
  const [judgeKey, setJudgeKey] = useState('')
  const [hfToken, setHfToken] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void Promise.all([controls.evalSettings(), controls.models()]).then(([s, m]) => {
      setSettings(s)
      setModels(m)
      setJudgeKey(s.defaultJudgeModel ? `${s.defaultJudgeModel.provider}:${s.defaultJudgeModel.modelId}` : '')
    }).catch(cause => setError(errorText(cause)))
  }, [])

  const availableModels = useMemo(() => {
    if (!models) return []
    return models.providers
      .filter(p => p.enabled && p.configured)
      .flatMap(p => p.models.map(m => ({
        key: `${p.id}:${m.id}`,
        label: `${p.name} · ${m.name}`,
        choice: { provider: p.id, modelId: m.id } as ModelChoice,
      })))
  }, [models])

  async function save() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const chosen = availableModels.find(item => item.key === judgeKey)?.choice ?? null
      await controls.saveEvalSettings({
        defaultJudgeModel: chosen,
        ...(clearToken ? { hfToken: null } : hfToken.trim() ? { hfToken: hfToken.trim() } : {}),
      })
      close()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Overlay title="Evaluation settings" close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void save() }}>
      <label>Default LLM-as-a-Judge model (any enabled Chat provider)
        <select className="select" value={judgeKey} disabled={busy} onChange={event => setJudgeKey(event.target.value)}>
          <option value="">Use F34 Decision Model (default fallback)</option>
          {availableModels.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label>
      <label>HuggingFace Access Token (optional, for private / gated datasets)
        <input className="input" type="password" value={hfToken} disabled={busy || clearToken}
          placeholder={settings?.hfTokenConfigured ? 'Token saved (enter new token to replace)' : 'hf_...'}
          onChange={event => setHfToken(event.target.value)} />
      </label>
      {settings?.hfTokenConfigured && <label className="eval-checkbox-row">
        <input type="checkbox" checked={clearToken} onChange={event => setClearToken(event.target.checked)} />
        <span>Remove saved HuggingFace token</span>
      </label>}
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Save" busy={busy} disabled={busy} />
    </form>
  </Overlay>
}
