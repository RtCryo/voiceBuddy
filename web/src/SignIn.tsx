import { type FormEvent, useState } from 'react'
import { api, RequestError, token } from './api.ts'
import { Brand } from './Brand.tsx'

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const answer = await api<{ token: string }>('POST', '/api/auth/login',
        { email: form.get('email'), password: form.get('password') })
      token.set(answer.token)
      onSignedIn()
    } catch (failure) {
      setError(failure instanceof RequestError && failure.status !== 401 ? failure.message : 'Email or password is wrong.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <section className="auth-form-panel">
          <Brand />
          <div className="auth-form-content">
            <p className="auth-eyebrow">WELCOME BACK</p>
            <h1>Sign in</h1>
            <p className="auth-description">Use your homeBuddy account to manage voice control.</p>
            <form className="form-stack" onSubmit={submit}>
              {error && <div role="alert" className="notice notice-error">{error}</div>}
              <label className="field"><span>Email address</span><input name="email" type="email" autoComplete="email" required /></label>
              <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required /></label>
              <button type="submit" className="button button-primary auth-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            </form>
            <div className="auth-footer">No account yet? Create one in calendarBuddy or finanzBuddy.</div>
          </div>
          <p className="auth-privacy">homeBuddy stores no audio and no transcript of your conversations.</p>
        </section>
        <aside className="auth-story" aria-label="About voiceBuddy">
          <div className="story-orbit" aria-hidden="true"><div className="story-card">Add dentist on Friday at three</div></div>
          <div className="story-copy"><h2>Say it, and it is done.</h2><p>Voice control for your family's homeBuddy tools.</p></div>
        </aside>
      </div>
    </main>
  )
}
