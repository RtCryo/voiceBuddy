import { useCallback, useState } from 'react'
import { token } from './api.ts'
import { SettingsPage } from './SettingsPage.tsx'
import { SignIn } from './SignIn.tsx'

export function App() {
  const [signedIn, setSignedIn] = useState(() => token.get() !== null)
  const signOut = useCallback(() => {
    token.clear()
    setSignedIn(false)
  }, [])
  return signedIn ? <SettingsPage onSignOut={signOut} /> : <SignIn onSignedIn={() => setSignedIn(true)} />
}
