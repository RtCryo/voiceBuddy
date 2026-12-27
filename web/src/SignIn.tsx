import { type FormEvent, useState } from 'react'
import { api, RequestError, token } from './api.ts'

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
    <main className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-1">voiceBuddy</h1>
      <p className="muted mb-6">Sign in with your homeBuddy account.</p>
      <form className="card space-y-4" onSubmit={submit}>
        {error && <p role="alert" className="error">{error}</p>}
        <label className="block">
          <span className="label">Email</span>
          <input className="input" name="email" type="email" autoComplete="username" required />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input className="input" name="password" type="password" autoComplete="current-password" required />
        </label>
        <button className="button w-full" disabled={busy}>Sign in</button>
      </form>
    </main>
  )
}
