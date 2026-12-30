import { IconButton } from './IconButton.tsx'
import { SignOutIcon } from './Icons.tsx'

export function SignOutButton({ onSignOut }: { onSignOut: () => void }) {
  return <IconButton label="Sign out" icon={<SignOutIcon />} className="quiet sign-out" onClick={onSignOut} />
}
