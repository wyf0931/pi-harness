import { useEffect, useId, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, Compass, GitCompareArrows, KeyRound, ListChecks, Scale, Sparkles } from 'lucide-react'
import type { ModelSettings, ProviderSummary } from '../../../packages/protocol/index.ts'
import { controls } from './control-api.ts'
import { errorText } from './control-ui.tsx'
import { useI18n } from './i18n/index.ts'
import type { MessageKey } from './i18n/index.ts'
import { Select } from './SelectMenu.tsx'

export function OnboardingCard({
  openModelSettings,
  onConfigured,
}: {
  openModelSettings: () => void
  onConfigured: () => void
}) {
  const { t } = useI18n()
  const headingId = useId()
  const [catalog, setCatalog] = useState<ModelSettings>()
  const [loading, setLoading] = useState(true)
  const [step, setStep] = useState<1 | 2>(1)
  const [providerId, setProviderId] = useState('')
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [modelId, setModelId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void controls.models()
      .then(data => {
        if (!active) return
        setCatalog(data)
        const preConfigured = data.providers.find(item => item.configured && item.models.length > 0)
        if (preConfigured) {
          setProviderId(preConfigured.id)
          setModelId(preConfigured.models[0]?.id ?? '')
        }
      })
      .catch(cause => {
        if (active) setError(errorText(cause))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const selectableProviders = (catalog?.providers ?? []).filter(
    provider => provider.fields.length > 0 || provider.configured,
  )
  const selectedProvider: ProviderSummary | undefined = selectableProviders.find(item => item.id === providerId)
  const secretFields = selectedProvider?.fields.filter(field => field.secret) ?? []
  const availableModels = selectedProvider?.models ?? []

  function chooseProvider(nextId: string) {
    setProviderId(nextId)
    setFieldValues({})
    setError('')
    const next = selectableProviders.find(item => item.id === nextId)
    setModelId(next?.models[0]?.id ?? '')
  }

  async function submitStep1(event: FormEvent) {
    event.preventDefault()
    if (!selectedProvider || busy) return
    const trimmedFields = Object.fromEntries(
      selectedProvider.fields
        .map(field => [field.id, (fieldValues[field.id] ?? '').trim()] as const)
        .filter(([, value]) => Boolean(value)),
    )
    const hasNewCreds = Object.keys(trimmedFields).length > 0
    if (!hasNewCreds && !selectedProvider.configured) {
      setError(t('onboarding.credentialsRequired'))
      return
    }
    setBusy(true)
    setError('')
    try {
      let updated = catalog
      if (hasNewCreds) {
        const isManaged = catalog?.managedProviders.includes(selectedProvider.id)
        updated = isManaged
          ? await controls.provider(selectedProvider.id, trimmedFields)
          : await controls.addProvider(selectedProvider.id, trimmedFields)
        setCatalog(updated)
      }
      const refreshedProvider = updated?.providers.find(item => item.id === selectedProvider.id)
      const firstModel = refreshedProvider?.models[0]?.id ?? ''
      setModelId(current => (refreshedProvider?.models.some(m => m.id === current) ? current : firstModel))
      setStep(2)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function submitStep2(event: FormEvent) {
    event.preventDefault()
    if (!selectedProvider || !modelId || busy) return
    setBusy(true)
    setError('')
    try {
      await controls.model({ provider: selectedProvider.id, modelId })
      onConfigured()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return <section className="onboarding-card" aria-labelledby={headingId}>
    <div className="onboarding-head">
      <div className="onboarding-title-group">
        <span className="onboarding-icon" aria-hidden="true">
          {step === 1 ? <KeyRound size={15} /> : <Sparkles size={15} />}
        </span>
        <div>
          <h2 id={headingId} className="onboarding-title">{t('onboarding.title')}</h2>
          <p className="onboarding-subtitle">
            {step === 1 ? t('onboarding.step1Title') : t('onboarding.step2Title')}
          </p>
        </div>
      </div>
      <span className="onboarding-step-pill" aria-live="polite">
        {t('onboarding.stepIndicator', { step })}
      </span>
    </div>

    {loading && <p className="onboarding-loading" role="status">{t('chat.loadingModels')}</p>}
    {error && <p className="onboarding-error" role="alert">{error}</p>}

    {!loading && step === 1 && <form className="onboarding-form" onSubmit={event => void submitStep1(event)}>
      <div className="onboarding-field">
        <span className="onboarding-label">{t('onboarding.providerLabel')}</span>
        <Select ariaLabel={t('onboarding.providerLabel')} value={providerId} disabled={busy} onChange={chooseProvider}>
          <option value="">{t('onboarding.chooseProvider')}</option>
          {selectableProviders.map(provider => (
            <option key={provider.id} value={provider.id}>
              {provider.name}{provider.configured ? ` · ${t('common.ready')}` : ''}
            </option>
          ))}
        </Select>
      </div>

      {selectedProvider && secretFields.map(field => (
        <label key={field.id} className="onboarding-field">
          <span className="onboarding-label">{field.label}</span>
          <input
            className="input onboarding-input"
            type="password"
            autoComplete="off"
            name={field.id}
            value={fieldValues[field.id] ?? ''}
            disabled={busy}
            placeholder={selectedProvider.configured ? t('models.keepExistingAuth') : t('onboarding.apiKeyPlaceholder')}
            onChange={event => setFieldValues(current => ({ ...current, [field.id]: event.target.value }))}
          />
        </label>
      ))}

      <div className="onboarding-footer">
        <button className="btn btn-ghost btn-sm onboarding-models-link" type="button" onClick={openModelSettings}>
          {t('chat.openModelsSettings')}
        </button>
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy || !selectedProvider}>
          {busy
            ? t('onboarding.savingProvider')
            : selectedProvider?.configured && Object.values(fieldValues).every(value => !value.trim())
              ? t('onboarding.useConfiguredProvider')
              : t('onboarding.continueToModel')}
          {!busy && <ArrowRight size={14} aria-hidden="true" />}
        </button>
      </div>
    </form>}

    {!loading && step === 2 && <form className="onboarding-form" onSubmit={event => void submitStep2(event)}>
      <div className="onboarding-field">
        <span className="onboarding-label">{t('onboarding.defaultModelLabel')}</span>
        <Select ariaLabel={t('onboarding.defaultModelLabel')} value={modelId} disabled={busy || !availableModels.length}
          onChange={setModelId}>
          {!availableModels.length && <option value="">{t('onboarding.noModelsForProvider')}</option>}
          {availableModels.map(model => (
            <option key={model.id} value={model.id}>{model.name}</option>
          ))}
        </Select>
      </div>

      <div className="onboarding-footer">
        <div className="onboarding-footer-left">
          <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => { setError(''); setStep(1) }}>
            <ArrowLeft size={14} aria-hidden="true" /> {t('common.back')}
          </button>
          <button className="btn btn-ghost btn-sm onboarding-models-link" type="button" onClick={openModelSettings}>
            {t('chat.openModelsSettings')}
          </button>
        </div>
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy || !modelId}>
          <Check size={14} aria-hidden="true" />
          {busy ? t('onboarding.savingModel') : t('onboarding.startChatting')}
        </button>
      </div>
    </form>}
  </section>
}

const STARTER_ITEMS: ReadonlyArray<{
  id: string
  labelKey: MessageKey
  promptKey: MessageKey
  Icon: typeof Compass
}> = [
  { id: 'explore', labelKey: 'chat.starterExploreLabel', promptKey: 'chat.starterExplorePrompt', Icon: Compass },
  { id: 'review', labelKey: 'chat.starterReviewLabel', promptKey: 'chat.starterReviewPrompt', Icon: GitCompareArrows },
  { id: 'plan', labelKey: 'chat.starterPlanLabel', promptKey: 'chat.starterPlanPrompt', Icon: ListChecks },
  { id: 'compare', labelKey: 'chat.starterCompareLabel', promptKey: 'chat.starterComparePrompt', Icon: Scale },
]

export function StarterChips({ onPick }: { onPick: (prompt: string) => void }) {
  const { t } = useI18n()
  return <div className="starter-chips" role="group" aria-label={t('chat.starterChipsAria')}>
    {STARTER_ITEMS.map(({ id, labelKey, promptKey, Icon }) => (
      <button key={id} type="button" className="starter-chip" onClick={() => onPick(t(promptKey))}>
        <Icon size={14} aria-hidden="true" />
        <span>{t(labelKey)}</span>
      </button>
    ))}
  </div>
}
