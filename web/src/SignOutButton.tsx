import { IconButton } from './IconButton.tsx'
import { SignOutIcon } from './Icons.tsx'
import { signOut } from './session.ts'

/** Ends the sign-in of all products in this browser. */
export function SignOutButton() {
  return <IconButton label="Sign out" icon={<SignOutIcon />} className="quiet sign-out" onClick={() => void signOut()} />
}
