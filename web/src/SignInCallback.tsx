import { useEffect, useState } from 'react'
import { completeSignIn, signIn } from './session.ts'
import { SessionScreen } from './SessionScreen.tsx'

/** `/auth/callback`: exchanges the code and opens the requested section in place of itself. */
export function SignInCallback({ onSignedIn }: { onSignedIn: () => void }) {
  const [failedPath, setFailedPath] = useState<string | null>(null)

  useEffect(() => {
    let shown = true
    void completeSignIn().then((result) => {
      if (!shown) return
      if (!result.ok) return setFailedPath(result.returnPath)
      window.history.replaceState(window.history.state, '', `/${result.returnPath}`)
      onSignedIn()
    })
    return () => { shown = false }
  }, [onSignedIn])

  if (failedPath === null) return <SessionScreen title="Signing you in…" />

  return (
    <SessionScreen
      title="Signing in did not work"
      text="The sign-in could not be completed. Please start it again."
      onRetry={() => void signIn(failedPath)}
    />
  )
}
