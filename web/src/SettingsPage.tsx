import { type ReactNode, useCallback, useEffect, useId, useState } from 'react'
import { ASR_LANGUAGES, downloadMegabytes } from '../../shared/asr.ts'
import type { SettingsView, UsageView } from '../../shared/types.ts'
import { api, RequestError } from './api.ts'
import { AppShell, type Page } from './AppShell.tsx'
import { BrowserVoiceField } from './BrowserVoiceField.tsx'

const LANGUAGES = [['auto', 'Automatic'], ['en', 'English'], ['de', 'German'], ['ru', 'Russian']]
const MODES = { realtime: 'All in one', composed: 'Composed' } as const
const RECOGNITIONS = [['browser', 'The browser’s own'], ['tinyasr', 'TinyASR, on this device']]
const usd = (value: number) => `$${value.toFixed(value !== 0 && value < 0.1 ? 3 : 2)}`

type Run = (request: () => Promise<SettingsView>, done: string) => Promise<boolean>

const PAGES: Record<Page, { title: string; description: string }> = {
  model: { title: 'Voice model', description: 'Who listens, answers, and speaks in every homeBuddy tool.' },
  conversation: { title: 'Conversation', description: 'The language, and when a conversation ends.' },
  products: { title: 'Products', description: 'The tools that can be controlled by voice.' },
  costs: { title: 'Costs', description: 'What the conversations are estimated to cost, and how much they may cost.' },
}

const currentPage = (): Page => {
  const name = window.location.hash.slice(2)
  // The address of the former Usage page.
  if (name === 'usage') return 'costs'
  return name in PAGES ? name as Page : 'model'
}

export function SettingsPage({ onSignOut }: { onSignOut: () => void }) {
  const [page, setPage] = useState(currentPage)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    // A message belongs to the view it appeared on.
    const change = () => {
      setPage(currentPage())
      setNotice('')
      setError('')
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const [view, setView] = useState<SettingsView>()
  const [usage, setUsage] = useState<UsageView>()
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const fail = useCallback((failure: unknown) => {
    if (failure instanceof RequestError && failure.status === 401) return onSignOut()
    setFieldErrors(failure instanceof RequestError ? failure.fieldErrors : {})
    setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.')
  }, [onSignOut])

  const load = useCallback(async () => {
    try {
      const [settings, costs] = await Promise.all([
        api<SettingsView>('GET', '/api/settings'), api<UsageView>('GET', '/api/usage'),
      ])
      setView(settings)
      setUsage(costs)
    } catch (failure) {
      fail(failure)
    }
  }, [fail])

  // Conversations add to the usage while the page is open, so each view loads afresh.
  useEffect(() => { void load() }, [load, page])

  const run: Run = async (request, done) => {
    setError('')
    setNotice('')
    setFieldErrors({})
    try {
      setView(await request())
      setNotice(done)
      return true
    } catch (failure) {
      fail(failure)
      // Somebody else saved first: show their values.
      if (failure instanceof RequestError && failure.status === 409) await load()
      return false
    }
  }

  async function test(provider: string, model: string) {
    setError('')
    setNotice('')
    try {
      const result = await api<{ ok: boolean; message: string }>('POST', '/api/settings/test', { provider, model })
      if (result.ok) setNotice(result.message)
      else setError(result.message)
    } catch (failure) {
      fail(failure)
    }
  }

  // Ready when the next conversation could start: switched on, with a key for the saved mode.
  const ready = view && view.settings.enabled && providerOf(view, view.settings).key.set
  const form = view && { key: view.settings.version, view, run, fieldErrors }

  return (
    <AppShell page={page} ready={ready} onSignOut={onSignOut}>
      <header className="page-heading">
        <div>
          <h1>{PAGES[page].title}</h1>
          <p>{PAGES[page].description}</p>
        </div>
      </header>
      {/* Stays in sight: the buttons that lead to a message can be far down the page. */}
      {error && <div role="alert" className="notice notice-error sticky top-2 z-10">{error}</div>}
      <div role="status" aria-live="polite" className={notice ? 'notice notice-success sticky top-2 z-10' : 'sr-only'}>{notice}</div>
      {!view || !usage || !form ? <p className="hint">Loading…</p> : (
        <div className="stack">
          {page === 'model' && <VoiceModel {...form} onTest={test} />}
          {page === 'conversation' && <Conversation {...form} />}
          {page === 'products' && <Products view={view} run={run} />}
          {page === 'costs' && (
            <>
              <Costs usage={usage} limit={view.settings.dailyLimitUsd} />
              <Limit {...form} />
              <Prices view={view} run={run} />
            </>
          )}
          {view.settings.changedBy && (
            <p className="hint">
              Last changed by {view.settings.changedBy} on {new Date(view.settings.changedAt!).toLocaleString('en-GB')}.
            </p>
          )}
        </div>
      )}
    </AppShell>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="surface panel"><h2>{title}</h2>{children}</section>
}

type Provider = SettingsView['providers'][number]
type Values = SettingsView['settings']

/** The provider and model of the selected mode. */
const choiceOf = ({ mode, realtime, composed }: Values) =>
  mode === 'realtime' ? { provider: realtime.provider, model: realtime.model } : { provider: composed.assistant, model: composed.model }

const providerOf = (view: SettingsView, values: Values) =>
  view.providers.find((entry) => entry.id === choiceOf(values).provider)!

const capitalize = (text: string) => text[0]!.toUpperCase() + text.slice(1)

function CredentialSource({ provider }: { provider: Provider }) {
  const { instruction, url } = provider.credential
  return <>{instruction}{url && <> <a className="underline" href={url} target="_blank" rel="noopener">More about it</a></>}</>
}

/** A labelled control with its note and its error. */
function Field({ label, hint, error, className = '', children }: {
  label: string; hint?: ReactNode; error?: string; className?: string
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId()
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-invalid': error !== undefined, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      {error && <span className="field-error">{error}</span>}
    </div>
  )
}

function Select({ value, options, onChange, ...field }: {
  label: string; value: string; options: string[][]; onChange: (value: string) => void
  hint?: ReactNode; error?: string; className?: string
}) {
  return (
    <Field {...field}>
      {(props) => (
        <select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
        </select>
      )}
    </Field>
  )
}

/** The key or token of the provider that is selected, also before the selection is saved. */
function Credential({ provider, model, active, run, onTest }: {
  provider: Provider; model: string; active: boolean; run: Run; onTest: (provider: string, model: string) => void
}) {
  const [value, setValue] = useState('')
  const { name } = provider.credential

  async function save() {
    if (value && await run(() => api('PUT', `/api/settings/keys/${provider.id}`, { key: value }), `The ${name} is saved.`)) setValue('')
  }

  return (
    <div className="col-span-full grid gap-2" role="group" aria-label={`${provider.name} ${name}`}>
      <h3 className="m-0 text-[13px] font-semibold">{provider.name} {name}</h3>
      <p className="hint">
        {provider.key.set ? `The saved ${name} ends in ${provider.key.last4}. It cannot be shown again.`
          : active ? `Voice control is not set up: no ${name} is saved.` : `No ${name} is saved yet.`}
      </p>
      <p className="hint"><CredentialSource provider={provider} /></p>
      <div className="actions">
        <label className="field">
          <span>{provider.key.set ? `Replace the ${name}` : capitalize(name)}</span>
          {/* Enter saves the key, not the form around it. */}
          <input type="password" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              void save()
            }} />
        </label>
        <button type="button" className="button button-primary" disabled={!value} onClick={() => void save()}>Save {name}</button>
      </div>
      {provider.key.set && (
        <div className="actions">
          <button type="button" className="button button-secondary" onClick={() => onTest(provider.id, model)}>Test {name}</button>
          <button type="button" className="button button-danger" onClick={() => void run(() => api('DELETE', `/api/settings/keys/${provider.id}`), `The ${name} is removed.`)}>
            Remove {name}
          </button>
        </div>
      )}
    </div>
  )
}

type FormProps = { view: SettingsView; run: Run; fieldErrors: Record<string, string> }

/** A card with its own draft of the settings and one Save button. */
function SettingsForm({ title, draft, run, children }: { title: string; draft: Values; run: Run; children: ReactNode }) {
  return (
    <Section title={title}>
      <form className="stack" noValidate onSubmit={(event) => {
        event.preventDefault()
        void run(() => api('PUT', '/api/settings', draft), 'Saved. It applies to the next conversation.')
      }}>
        {children}
        <div className="actions"><button type="submit" className="button button-primary">Save</button></div>
      </form>
    </Section>
  )
}

function useDraft(view: SettingsView) {
  const [draft, setDraft] = useState(view.settings)
  return [draft, (change: Partial<Values>) => setDraft({ ...draft, ...change })] as const
}

function VoiceModel({ view, run, fieldErrors, onTest }: FormProps & { onTest: (provider: string, model: string) => void }) {
  const [draft, set] = useDraft(view)
  const { mode, realtime, composed } = draft
  const provider = providerOf(view, draft)
  const ofSpeech = (speech: Provider['speech']) => view.providers.filter((entry) => entry.speech === speech)
  const speaking = ofSpeech('provider')
  const assistants = ofSpeech('browser')
  const named = (entries: Provider[]) => entries.map((entry) => [entry.id, entry.name])
  const plain = (values: string[]) => values.map((value) => [value, value])
  const modes = [
    ...(speaking.length ? [['realtime', `${MODES.realtime} (${speaking.map((entry) => entry.name).join(', ')})`]] : []),
    ...(assistants.length ? [['composed', MODES.composed]] : []),
  ]
  const credential = (
    <Credential key={provider.id} provider={provider} model={choiceOf(draft).model} run={run} onTest={onTest}
      active={provider.id === choiceOf(view.settings).provider} />
  )

  return (
    <SettingsForm title="Voice control" draft={draft} run={run}>
      <label className="check-label">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
        Voice control is on
      </label>
      <div className="form-grid">
        <Select className="col-span-full" label="Mode" value={mode} options={modes} error={fieldErrors.mode}
          onChange={(value) => set({ mode: value as Values['mode'] })}
          hint={mode === 'composed' ? `${provider.name} works with text. Each device turns speech into text and reads the answers aloud with a voice of its browser, so quality and voice depend on the device.` : undefined} />
        {mode === 'realtime' ? (
          <>
            {speaking.length > 1 && (
              <Select label="Provider" value={realtime.provider} options={named(speaking)} error={fieldErrors.provider}
                onChange={(value) => {
                  const next = speaking.find((entry) => entry.id === value)!
                  set({ realtime: { provider: next.id, model: next.models[0]!, voice: next.voices[0]! } })
                }} />
            )}
            <Select label="Model" value={realtime.model} options={plain(provider.models)} error={fieldErrors.model}
              onChange={(model) => set({ realtime: { ...realtime, model } })} />
            {credential}
            <Select label="Voice" value={realtime.voice} options={plain(provider.voices)} error={fieldErrors.voice}
              onChange={(voice) => set({ realtime: { ...realtime, voice } })} />
          </>
        ) : (
          <>
            <Select className="col-span-full" label="Speech recognition" value={composed.recognition} options={RECOGNITIONS}
              error={fieldErrors.recognition}
              onChange={(value) => set({ composed: { ...composed, recognition: value as Values['composed']['recognition'] } })}
              hint={composed.recognition === 'tinyasr'
                ? `With TinyASR the audio stays on the device. Before its first conversation each device loads about ${downloadMegabytes(draft.language)} MB, once for each product. It knows English, Russian, Ukrainian, German, and French. Slow devices may not be able to use it.`
                : 'The browser’s recognition depends on each device’s browser, which may send the audio to its manufacturer.'} />
            <Select label="Assistant" value={composed.assistant} options={named(assistants)} error={fieldErrors.assistant}
              onChange={(value) => {
                const next = assistants.find((entry) => entry.id === value)!
                set({ composed: { ...composed, assistant: next.id, model: next.models[0]! } })
              }} />
            <Select label="Model" value={composed.model} options={plain(provider.models)} error={fieldErrors.model}
              onChange={(model) => set({ composed: { ...composed, model } })} />
            {credential}
            <div className="col-span-full grid gap-2">
              <BrowserVoiceField language={draft.language} preferred={draft.browserVoices}
                error={fieldErrors.browserVoices} onChange={(browserVoices) => set({ browserVoices })} />
              <p className="hint">The list shows the voices of the browser you are using now. A saved voice applies to every device that has it; other devices keep their own.</p>
            </div>
          </>
        )}
      </div>
    </SettingsForm>
  )
}

function NumberField({ label, name, draft, set, error }: {
  label: string; name: 'silenceTimeoutSeconds' | 'maxDurationSeconds' | 'dailyLimitUsd'
  draft: Values; set: (change: Partial<Values>) => void; error?: string
}) {
  return (
    <Field label={label} error={error}>
      {(props) => (
        <input {...props} type="number" min="0" step={name === 'dailyLimitUsd' ? '0.1' : '1'} value={draft[name]}
          onChange={(event) => set({ [name]: Number(event.target.value) })} />
      )}
    </Field>
  )
}

function Conversation({ view, run, fieldErrors }: FormProps) {
  const [draft, set] = useDraft(view)
  const { mode, composed } = draft
  const languages = mode === 'composed' && composed.recognition === 'tinyasr'
    ? LANGUAGES.filter(([code]) => code === 'auto' || code! in ASR_LANGUAGES) : LANGUAGES
  return (
    <SettingsForm title="Conversations" draft={draft} run={run}>
      <div className="form-grid">
        <Select className="col-span-full" label="Language" value={draft.language} options={languages} error={fieldErrors.language}
          onChange={(language) => set({ language })}
          hint={mode === 'composed'
            ? 'With “Automatic”, only the language of the browser is recognized and spoken. Choose a language if people speak another one.'
            : 'The language of the answers.'} />
        <NumberField label="End after silence (seconds)" name="silenceTimeoutSeconds" draft={draft} set={set}
          error={fieldErrors.silenceTimeoutSeconds} />
        <NumberField label="Longest conversation (seconds)" name="maxDurationSeconds" draft={draft} set={set}
          error={fieldErrors.maxDurationSeconds} />
      </div>
    </SettingsForm>
  )
}

function Limit({ view, run, fieldErrors }: FormProps) {
  const [draft, set] = useDraft(view)
  return (
    <SettingsForm title="Spending limit" draft={draft} run={run}>
      <div className="form-grid">
        <NumberField label="Daily spending limit (USD)" name="dailyLimitUsd" draft={draft} set={set} error={fieldErrors.dailyLimitUsd} />
        <Field label="Time zone of the limit" error={fieldErrors.timeZone}>
          {(props) => <input {...props} value={draft.timeZone} onChange={(event) => set({ timeZone: event.target.value })} />}
        </Field>
      </div>
    </SettingsForm>
  )
}

function Products({ view, run }: { view: SettingsView; run: Run }) {
  return (
    <Section title="Products">
      {view.products.length === 0 && <p className="hint">No product is connected.</p>}
      <ul className="product-list">
        {view.products.map((product) => (
          <li key={product.name}>
            <label className="check-label">
              <input type="checkbox" checked={product.enabled} onChange={(event) => void run(
                () => api('PUT', `/api/settings/products/${product.name}`, { enabled: event.target.checked }), 'Saved.')} />
              {product.name}
            </label>
            <span className={`status-badge ${product.reachable ? 'status-success' : 'status-neutral'}`}>
              {product.reachable ? 'Reachable' : 'Not reachable'}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

const PRICE_LABELS = {
  audioIn: 'Audio input', audioCached: 'Cached audio input', audioOut: 'Audio output',
  textIn: 'Text input', textCached: 'Cached text input', textOut: 'Text output',
} as const

function Prices({ view, run }: { view: SettingsView; run: Run }) {
  const provider = providerOf(view, view.settings)
  const { model } = choiceOf(view.settings)
  return (
    <details className="surface panel">
      <summary>Prices used for estimates ({model})</summary>
      <p className="hint">USD per million tokens. Change them when {provider.name} changes its prices.</p>
      <form key={JSON.stringify(provider.prices[model])} onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const price = Object.fromEntries(Object.keys(PRICE_LABELS).map((name) => [name, Number(form.get(name))]))
        void run(() => api('PUT', `/api/settings/prices/${provider.id}/${model}`, price), 'Prices are saved.')
      }}>
        <div className="form-grid three">
          {Object.entries(PRICE_LABELS).map(([name, label]) => (
            <label key={name} className="field">
              <span>{label}</span>
              <input name={name} type="number" min="0" step="any" required
                defaultValue={provider.prices[model]![name as keyof typeof PRICE_LABELS]} />
            </label>
          ))}
        </div>
        <button type="submit" className="button button-primary">Save prices</button>
      </form>
    </details>
  )
}

function Costs({ usage, limit }: { usage: UsageView; limit: number }) {
  return (
    <>
      <dl className="metrics">
        <div className="surface metric"><dt>Today</dt><dd>{usd(usage.todayUsd)}</dd></div>
        <div className="surface metric"><dt>Daily limit</dt><dd>{usd(limit)}</dd></div>
        <div className="surface metric"><dt>This month</dt><dd>{usd(usage.monthUsd)}</dd></div>
      </dl>
      {usage.days.length === 0 ? (
        <div className="surface empty-state"><h2>No conversations this month</h2><p className="hint">Use the voice button in a homeBuddy tool.</p></div>
      ) : (
        <div className="surface table-wrap">
          <table>
            <caption className="sr-only">Estimated cost per day and product</caption>
            <thead><tr><th>Day</th><th>Product</th><th>Conversations</th><th className="number">Estimate</th></tr></thead>
            <tbody>
              {usage.days.map((row) => (
                <tr key={`${row.day}-${row.product}`}>
                  <td>{row.day}</td><td>{row.product}</td><td>{row.conversations}</td><td className="number">{usd(row.usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
