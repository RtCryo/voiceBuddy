import { useCallback, useState } from 'react'
import { SessionGate } from './SessionGate.tsx'
import { SettingsPage } from './SettingsPage.tsx'
import { SignInCallback } from './SignInCallback.tsx'

export function App() {
  // The callback is told apart by its path, before anything reads the hash as a section: authBuddy
  // puts the code there.
  const [callback, setCallback] = useState(() => window.location.pathname === '/auth/callback')
  const signedIn = useCallback(() => setCallback(false), [])
  if (callback) return <SignInCallback onSignedIn={signedIn} />
  return <SessionGate><SettingsPage /></SessionGate>
}
