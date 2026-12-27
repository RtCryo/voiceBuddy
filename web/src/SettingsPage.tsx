import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react'
import type { SettingsView, UsageView } from '../../shared/types.ts'
import { api, RequestError } from './api.ts'

const LANGUAGES = [['auto', 'Automatic'], ['en', 'English'], ['de', 'German'], ['ru', 'Russian']]
const usd = (value: number) => `$${value.toFixed(value !== 0 && value < 0.1 ? 3 : 2)}`

type Run = (request: () => Promise<SettingsView>, done: string) => Promise<boolean>

export function SettingsPage({ onSignOut }: { onSignOut: () => void }) {
  const [view, setView] = useState<SettingsView>()
  const [usage, setUsage] = useState<UsageView>()
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState('')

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

  useEffect(() => { void load() }, [load])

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
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0">Voice settings</h1>
        <button className="button button-secondary" onClick={onSignOut}>Sign out</button>
      </header>
      {error && <p role="alert" className="error">{error}</p>}
      <p role="status" aria-live="polite" className={notice ? 'success' : 'sr-only'}>{notice}</p>
      {!view || !usage ? <p className="muted">Loading…</p> : (
        <>
          {view.settings.changedBy && (
            <p className="muted">
              Last changed by {view.settings.changedBy} on {new Date(view.settings.changedAt!).toLocaleString('en-GB')}.
            </p>
          )}
          <Keys view={view} run={run} onTest={test} />
          <General key={view.settings.version} view={view} run={run} fieldErrors={fieldErrors} />
          <Products view={view} run={run} />
          <Prices view={view} run={run} />
          <Costs usage={usage} />
        </>
      )}
    </main>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card space-y-4"><h2 className="m-0">{title}</h2>{children}</section>
}

function Keys({ view, run, onTest }: { view: SettingsView; run: Run; onTest: () => void }) {
  const [value, setValue] = useState('')
  const provider = view.providers.find((entry) => entry.id === view.settings.provider)!

  async function save(event: FormEvent) {
    event.preventDefault()
    if (await run(() => api('PUT', `/api/settings/keys/${provider.id}`, { key: value }), 'The key is saved.')) setValue('')
  }

  return (
    <Section title={`${provider.name} API key`}>
      <p className="muted m-0">
        {provider.key.set ? `A key ending in ${provider.key.last4} is saved. It cannot be shown again.` : 'Voice control is not set up: no key is saved.'}
      </p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={save}>
        <label className="min-w-0 flex-1">
          <span className="label">{provider.key.set ? 'Replace the key' : 'API key'}</span>
          <input className="input" type="password" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} />
        </label>
        <button className="button" disabled={!value}>Save key</button>
      </form>
      {provider.key.set && (
        <div className="flex flex-wrap gap-3">
          <button className="button button-secondary" onClick={onTest}>Test key</button>
          <button className="button button-secondary" onClick={() => void run(() => api('DELETE', `/api/settings/keys/${provider.id}`), 'The key is removed.')}>
            Remove key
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

  const field = (name: string, label: string, control: (props: { className: string; 'aria-invalid': boolean }) => ReactNode) => (
    <label className="block">
      <span className="label">{label}</span>
      {control({ className: 'input', 'aria-invalid': name in fieldErrors })}
      {fieldErrors[name] && <span className="mt-1 block text-[var(--color-danger)]">{fieldErrors[name]}</span>}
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
      <form className="space-y-4" noValidate onSubmit={(event) => {
        event.preventDefault()
        void run(() => api('PUT', '/api/settings', draft), 'Saved. It applies to the next conversation.')
      }}>
        <label className="flex min-h-11 items-center gap-3 font-medium">
          <input type="checkbox" className="size-5" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
          Voice control is on
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          {select('provider', 'Provider', view.providers.map((entry) => [entry.id, entry.name]))}
          {select('model', 'Model', provider.models.map((model) => [model, model]))}
          {select('voice', 'Voice', provider.voices.map((voice) => [voice, voice]))}
          {select('language', 'Answer language', LANGUAGES)}
          {number('dailyLimitUsd', 'Daily spending limit (USD)')}
          {field('timeZone', 'Time zone of the limit', (props) => (
            <input {...props} value={draft.timeZone} onChange={(event) => set({ timeZone: event.target.value })} />
          ))}
          {number('silenceTimeoutSeconds', 'End after silence (seconds)')}
          {number('maxDurationSeconds', 'Longest conversation (seconds)')}
        </div>
        <button className="button">Save</button>
      </form>
    </Section>
  )
}

function Products({ view, run }: { view: SettingsView; run: Run }) {
  return (
    <Section title="Products">
      {view.products.length === 0 && <p className="muted m-0">No product is connected.</p>}
      <ul className="m-0 list-none space-y-2 p-0">
        {view.products.map((product) => (
          <li key={product.name} className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5" checked={product.enabled} onChange={(event) => void run(
                () => api('PUT', `/api/settings/products/${product.name}`, { enabled: event.target.checked }), 'Saved.')} />
              {product.name}
            </label>
            <span className="muted">{product.reachable ? 'Reachable' : 'Not reachable'}</span>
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
    <details className="card">
      <summary className="cursor-pointer font-semibold">Prices used for estimates ({model})</summary>
      <p className="muted">USD per million tokens. Change them when {provider.name} changes its prices.</p>
      <form key={JSON.stringify(provider.prices[model])} className="grid gap-4 sm:grid-cols-3" onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const price = Object.fromEntries(Object.keys(PRICE_LABELS).map((name) => [name, Number(form.get(name))]))
        void run(() => api('PUT', `/api/settings/prices/${provider.id}/${model}`, price), 'Prices are saved.')
      }}>
        {Object.entries(PRICE_LABELS).map(([name, label]) => (
          <label key={name} className="block">
            <span className="label">{label}</span>
            <input className="input" name={name} type="number" min="0" step="any" required
              defaultValue={provider.prices[model]![name as keyof typeof PRICE_LABELS]} />
          </label>
        ))}
        <button className="button sm:col-span-3 sm:justify-self-start">Save prices</button>
      </form>
    </details>
  )
}

function Costs({ usage }: { usage: UsageView }) {
  return (
    <Section title="Costs (estimates)">
      <dl className="m-0 flex flex-wrap gap-8">
        <div><dt className="muted">Today</dt><dd className="m-0 text-xl font-semibold">{usd(usage.todayUsd)} of {usd(usage.dailyLimitUsd)}</dd></div>
        <div><dt className="muted">This month</dt><dd className="m-0 text-xl font-semibold">{usd(usage.monthUsd)}</dd></div>
      </dl>
      {usage.days.length === 0 ? <p className="muted m-0">No conversations this month.</p> : (
        <table className="w-full text-left">
          <thead><tr><th>Day</th><th>Product</th><th>Conversations</th><th className="text-right">Estimate</th></tr></thead>
          <tbody>
            {usage.days.map((row) => (
              <tr key={`${row.day}-${row.product}`} className="border-t border-[var(--color-border)]">
                <td className="py-2">{row.day}</td><td>{row.product}</td><td>{row.conversations}</td>
                <td className="text-right">{usd(row.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  )
}
