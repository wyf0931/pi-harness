import { useEffect, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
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
import { useI18n } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

export function HuggingFaceImportDialog({ datasets, close, imported }: {
  datasets: EvalDataset[]
  close: () => void
  imported: (datasetId: string) => Promise<void>
}) {
  const { t, formatNumber } = useI18n()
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
  const [mappingOpen, setMappingOpen] = useState(false)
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
        setMappingOpen(true)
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

  return <Overlay title={t('evals.hf.title')} close={close} className="eval-case-dialog">
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      {templates.length > 0 && <div className="eval-templates-row">
        <span className="eval-section-label">{t('evals.hf.templatesLabel')}</span>
        <div className="eval-chip-row">
          {templates.map(tpl => <button key={tpl.id} type="button" className="btn btn-xs eval-soft-btn"
            title={tpl.description} onClick={() => applyTemplate(tpl)}>{tpl.name}</button>)}
        </div>
      </div>}

      <div className="eval-inline-fields">
        <label>{t('evals.hf.datasetId')}
          <input className="input input-sm" value={repo} required placeholder="e.g. openai/gsm8k"
            onChange={event => setRepo(event.target.value)} />
        </label>
        <div className="eval-hf-actions">
          <button type="button" className="btn btn-sm eval-soft-btn" disabled={loadingPreview || !repo.trim()}
            onClick={() => void loadSplits()}>{t('evals.hf.fetchSplits')}</button>
          <button type="button" className="btn btn-sm eval-soft-btn" disabled={loadingPreview || !repo.trim() || !config || !split}
            onClick={() => void loadPreview()}>{t('evals.hf.previewRows')}</button>
        </div>
      </div>

      <details className="surface-disclosure" open={mappingOpen} onToggle={event => setMappingOpen(event.currentTarget.open)}>
        <summary className="surface-disclosure-summary">
          <span className="surface-disclosure-heading">
            <span>{t('evals.hf.mappingTitle')}</span>
            <span className="control-muted">
              {`${config} / ${split} · ${offset}–${offset + limit} · ${promptCol}${expectedCol ? ` → ${expectedCol}` : ''}`}
            </span>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="surface-disclosure-body">
          <div className="eval-inline-fields">
            <div className="control-form-field">
              <span className="control-form-label">{t('evals.hf.subsetConfig')}</span>
              {splits.length > 0 ? <Select size="sm" ariaLabel={t('evals.hf.subsetConfig')} value={config}
                onChange={value => setConfig(value)}>
                {[...new Set(splits.map(s => s.config))].map(c => <option key={c} value={c}>{c}</option>)}
              </Select> : <input className="input input-sm" aria-label={t('evals.hf.subsetConfig')} value={config} required onChange={event => setConfig(event.target.value)} />}
            </div>
            <div className="control-form-field">
              <span className="control-form-label">{t('evals.hf.split')}</span>
              {splits.length > 0 ? <Select size="sm" ariaLabel={t('evals.hf.split')} value={split}
                onChange={value => setSplit(value)}>
                {splits.filter(s => s.config === config).map(s => <option key={s.split} value={s.split}>{s.split}</option>)}
              </Select> : <input className="input input-sm" aria-label={t('evals.hf.split')} value={split} required onChange={event => setSplit(event.target.value)} />}
            </div>
            <label>{t('evals.hf.offset')}
              <input className="input input-sm" type="number" min={0} value={offset} onChange={event => setOffset(Number(event.target.value) || 0)} />
            </label>
            <label>{t('evals.hf.rowsToImport')}
              <input className="input input-sm" type="number" min={1} max={100} value={limit}
                onChange={event => setLimit(Math.max(1, Math.min(100, Number(event.target.value) || 10)))} />
            </label>
          </div>

          <div className="eval-inline-fields">
            <label>{t('evals.hf.promptCol')}
              <input className="input input-sm" value={promptCol} required placeholder="question"
                onChange={event => setPromptCol(event.target.value)} />
            </label>
            <label>{t('evals.hf.expectedCol')}
              <input className="input input-sm" value={expectedCol} placeholder={t('evals.hf.expectedPlaceholder')}
                onChange={event => setExpectedCol(event.target.value)} />
            </label>
            <label>{t('evals.hf.titleCol')}
              <input className="input input-sm" value={titleCol} placeholder={t('evals.hf.titlePlaceholder')}
                onChange={event => setTitleCol(event.target.value)} />
            </label>
            <label>{t('evals.hf.contextCol')}
              <input className="input input-sm" value={contextCol} placeholder={t('evals.hf.contextPlaceholder')}
                onChange={event => setContextCol(event.target.value)} />
            </label>
          </div>
        </div>
      </details>

      {preview && <div className="eval-hf-preview">
        <span className="control-muted">
          {t('evals.hf.columnsPreview', { columns: preview.columns.join(', ') })}
          {preview.numRowsTotal !== undefined ? t('evals.hf.totalRows', { count: formatNumber(preview.numRowsTotal) }) : ''}
        </span>
        <pre className="eval-output-pre">{JSON.stringify(preview.rows.slice(0, 2), null, 2)}</pre>
      </div>}

      <div className="eval-inline-fields">
        <div className="control-form-field">
          <span className="control-form-label">{t('evals.hf.destination')}</span>
          <Select size="sm" ariaLabel={t('evals.hf.destination')} value={targetDatasetId} onChange={setTargetDatasetId}>
            <option value="">{t('evals.hf.createNewDataset')}</option>
            {datasets.map(d => <option key={d.id} value={d.id}>{t('evals.hf.appendTo', { name: d.name })}</option>)}
          </Select>
        </div>
        {!targetDatasetId && <label>{t('evals.newDatasetName')}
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
  const { t } = useI18n()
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

  return <Overlay title={t('evals.file.title')} close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="control-form-field">
        <span className="control-form-label">{t('evals.file.format')}</span>
        <Select size="sm" ariaLabel={t('evals.file.format')} value={format} onChange={value => setFormat(value as 'jsonl' | 'csv')}>
          <option value="jsonl">{t('evals.file.formatJsonl')}</option>
          <option value="csv">{t('evals.file.formatCsv')}</option>
        </Select>
      </div>
      <label>{t('evals.file.pasteContent', { format: format.toUpperCase() })}
        <textarea className="textarea" rows={6} required value={content}
          placeholder={format === 'jsonl' ? '{"title":"Case 1","prompt":"Say hello","expectedOutput":"hello"}' : 'title,prompt,expectedOutput\nCase 1,Say hello,hello'}
          onChange={event => setContent(event.target.value)} />
      </label>
      <details className="surface-disclosure">
        <summary className="surface-disclosure-summary">
          <span className="surface-disclosure-heading">
            <span>{t('evals.file.mappingTitle')}</span>
            <span className="control-muted">{[promptCol, titleCol, expectedCol].filter(Boolean).join(' · ')}</span>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="surface-disclosure-body">
          <div className="eval-inline-fields">
            <label>{t('evals.file.promptField')}
              <input className="input input-sm" value={promptCol} required onChange={event => setPromptCol(event.target.value)} />
            </label>
            <label>{t('evals.file.titleField')}
              <input className="input input-sm" value={titleCol} onChange={event => setTitleCol(event.target.value)} />
            </label>
            <label>{t('evals.file.expectedField')}
              <input className="input input-sm" value={expectedCol} onChange={event => setExpectedCol(event.target.value)} />
            </label>
          </div>
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Add" busy={busy} disabled={busy || !content.trim()} />
    </form>
  </Overlay>
}

export function EvalSettingsDialog({ close }: { close: () => void }) {
  const { t } = useI18n()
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

  return <Overlay title={t('evals.settings.title')} close={close}>
    <form className="control-form" onSubmit={event => { event.preventDefault(); void save() }}>
      <div className="control-form-field">
        <span className="control-form-label">{t('evals.settings.defaultJudge')}</span>
        <Select ariaLabel={t('evals.settings.defaultJudge')} value={judgeKey} disabled={busy} onChange={setJudgeKey}>
          <option value="">{t('evals.settings.judgeFallback')}</option>
          {availableModels.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </Select>
      </div>
      <label>{t('evals.settings.hfToken')}
        <input className="input" type="password" value={hfToken} disabled={busy || clearToken}
          placeholder={settings?.hfTokenConfigured ? t('evals.settings.hfTokenSavedPlaceholder') : 'hf_...'}
          onChange={event => setHfToken(event.target.value)} />
      </label>
      {settings?.hfTokenConfigured && <label className="eval-checkbox-row">
        <input type="checkbox" checked={clearToken} onChange={event => setClearToken(event.target.checked)} />
        <span>{t('evals.settings.removeHfToken')}</span>
      </label>}
      {error && <p role="alert">{error}</p>}
      <DialogActions close={close} action="Save" busy={busy} disabled={busy} />
    </form>
  </Overlay>
}
