import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react'
import type { SettingsView, UsageView } from '../../shared/types.ts'
import { api, RequestError } from './api.ts'
import { AppShell, type Page } from './AppShell.tsx'
import { BrowserVoiceField } from './BrowserVoiceField.tsx'

const LANGUAGES = [['auto', 'Automatic'], ['en', 'English'], ['de', 'German'], ['ru', 'Russian']]
const usd = (value: number) => `$${value.toFixed(value !== 0 && value < 0.1 ? 3 : 2)}`

type Run = (request: () => Promise<SettingsView>, done: string) => Promise<boolean>

const currentPage = (): Page => window.location.hash === '#/usage' ? 'usage' : 'settings'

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

  async function test() {
    setError('')
    setNotice('')
    try {
      const result = await api<{ ok: boolean; message: string }>('POST', '/api/settings/test', {})
      if (result.ok) setNotice(result.message)
      else setError(result.message)
    } catch (failure) {
      fail(failure)
    }
  }

  return (
    <AppShell page={page} onSignOut={onSignOut}>
      <header className="page-heading">
        <div>
          <h1>{page === 'usage' ? 'Usage' : 'Voice settings'}</h1>
          <p>{page === 'usage' ? 'What the conversations are estimated to cost.' : 'One place for the voice of every homeBuddy tool.'}</p>
        </div>
      </header>
      {error && <div role="alert" className="notice notice-error">{error}</div>}
      <div role="status" aria-live="polite" className={notice ? 'notice notice-success' : 'sr-only'}>{notice}</div>
      {!view || !usage ? <p className="hint">Loading…</p> : page === 'usage' ? <Costs usage={usage} /> : (
        <div className="stack">
          <Keys view={view} run={run} onTest={test} />
          <General key={view.settings.version} view={view} run={run} fieldErrors={fieldErrors} />
          <Products view={view} run={run} />
          <Prices view={view} run={run} />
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

const capitalize = (text: string) => text[0]!.toUpperCase() + text.slice(1)

function CredentialSource({ provider }: { provider: Provider }) {
  const { instruction, url } = provider.credential
  return <>{instruction}{url && <> <a className="underline" href={url} target="_blank" rel="noopener">More about it</a></>}</>
}

/** What is different for a provider without speech of its own. */
function SpeechNotes({ provider }: { provider: Provider }) {
  if (provider.speech !== 'browser') return null
  return (
    <ul className="hint list-disc pl-5">
      <li>{provider.name} works with text. The browser of each device turns speech into text and reads the answers aloud, so quality and voice depend on the device.</li>
      <li>The browser may send the audio to its manufacturer.</li>
      <li>The list shows the voices of the browser you are using now. A saved voice applies to every device that has it; other devices keep their own.</li>
      <li>With the answer language “Automatic”, only the language of the browser is recognized and spoken. Choose a language if people speak another one.</li>
    </ul>
  )
}

function Keys({ view, run, onTest }: { view: SettingsView; run: Run; onTest: () => void }) {
  const [value, setValue] = useState('')
  const provider = view.providers.find((entry) => entry.id === view.settings.provider)!
  const { name } = provider.credential

  async function save(event: FormEvent) {
    event.preventDefault()
    if (await run(() => api('PUT', `/api/settings/keys/${provider.id}`, { key: value }), `The ${name} is saved.`)) setValue('')
  }

  return (
    <Section title={`${provider.name} ${name}`}>
      <p className="hint">
        {provider.key.set ? `The saved ${name} ends in ${provider.key.last4}. It cannot be shown again.` : `Voice control is not set up: no ${name} is saved.`}
      </p>
      <p className="hint"><CredentialSource provider={provider} /></p>
      <form className="actions" onSubmit={save}>
        <label className="field">
          <span>{provider.key.set ? `Replace the ${name}` : capitalize(name)}</span>
          <input type="password" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} />
        </label>
        <button type="submit" className="button button-primary" disabled={!value}>Save {name}</button>
      </form>
      {provider.key.set && (
        <div className="actions">
          <button type="button" className="button button-secondary" onClick={onTest}>Test {name}</button>
          <button type="button" className="button button-danger" onClick={() => void run(() => api('DELETE', `/api/settings/keys/${provider.id}`), `The ${name} is removed.`)}>
            Remove {name}
          </button>
        </div>
      )}
    </Section>
  )
}

function General({ view, run, fieldErrors }: { view: SettingsView; run: Run; fieldErrors: Record<string, string> }) {
  const [draft, setDraft] = useState(view.settings)
  const provider = view.providers.find((entry) => entry.id === draft.provider)!
  const set = (change: Partial<typeof draft>) => setDraft({ ...draft, ...change })

  const field = (name: string, label: string, control: (props: { 'aria-invalid': boolean }) => ReactNode) => (
    <label className="field">
      <span>{label}</span>
      {control({ 'aria-invalid': name in fieldErrors })}
      {fieldErrors[name] && <span className="field-error">{fieldErrors[name]}</span>}
    </label>
  )
  const select = (name: 'provider' | 'model' | 'voice' | 'language', label: string, options: string[][]) =>
    field(name, label, (props) => (
      <select {...props} value={draft[name]} onChange={(event) => {
        if (name !== 'provider') return set({ [name]: event.target.value })
        const next = view.providers.find((entry) => entry.id === event.target.value)!
        set({ provider: next.id, model: next.models[0], voice: next.voices[0] })
      }}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    ))
  const number = (name: 'silenceTimeoutSeconds' | 'maxDurationSeconds' | 'dailyLimitUsd', label: string) =>
    field(name, label, (props) => (
      <input {...props} type="number" min="0" step={name === 'dailyLimitUsd' ? '0.1' : '1'} value={draft[name]}
        onChange={(event) => set({ [name]: Number(event.target.value) })} />
    ))

  return (
    <Section title="Voice control">
      <form className="stack" noValidate onSubmit={(event) => {
        event.preventDefault()
        void run(() => api('PUT', '/api/settings', draft), 'Saved. It applies to the next conversation.')
      }}>
        <label className="check-label">
          <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
          Voice control is on
        </label>
        <div className="form-grid">
          {select('provider', 'Provider', view.providers.map((entry) => [entry.id, entry.name]))}
          {select('model', 'Model', provider.models.map((model) => [model, model]))}
          {provider.speech === 'browser' ? (
            <BrowserVoiceField language={draft.language} preferred={draft.browserVoices}
              error={fieldErrors.browserVoices ?? fieldErrors.voice} onChange={(browserVoices) => set({ browserVoices })} />
          ) : select('voice', 'Voice', provider.voices.map((voice) => [voice, voice]))}
          {select('language', 'Answer language', LANGUAGES)}
          {number('dailyLimitUsd', 'Daily spending limit (USD)')}
          {field('timeZone', 'Time zone of the limit', (props) => (
            <input {...props} value={draft.timeZone} onChange={(event) => set({ timeZone: event.target.value })} />
          ))}
          {number('silenceTimeoutSeconds', 'End after silence (seconds)')}
          {number('maxDurationSeconds', 'Longest conversation (seconds)')}
        </div>
        <SpeechNotes provider={provider} />
        {provider.id !== view.settings.provider && !provider.key.set && (
          <p className="hint">After saving, enter the {provider.credential.name} for {provider.name}. <CredentialSource provider={provider} /></p>
        )}
        <div className="actions"><button type="submit" className="button button-primary">Save</button></div>
      </form>
    </Section>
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
  const provider = view.providers.find((entry) => entry.id === view.settings.provider)!
  const model = view.settings.model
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

function Costs({ usage }: { usage: UsageView }) {
  return (
    <>
      <dl className="metrics">
        <div className="surface metric"><dt>Today</dt><dd>{usd(usage.todayUsd)}</dd></div>
        <div className="surface metric"><dt>Daily limit</dt><dd>{usd(usage.dailyLimitUsd)}</dd></div>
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
