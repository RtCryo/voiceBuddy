/** The sections of the settings are hashes; they are the only places that signing in returns to. */
const SECTIONS = ['#/', '#/conversation', '#/products', '#/costs']

export const DEFAULT_SECTION = '#/'

export function safeReturnPath(hash: string | null | undefined) {
  // The address of the former Usage page.
  if (hash === '#/usage') return '#/costs'
  return hash && SECTIONS.includes(hash) ? hash : DEFAULT_SECTION
}
