import type { ReactNode } from 'react'

// The shared stroke style; the symbols are those of calendarBuddy and voiceBuddy's own destinations.
const icon = (path: ReactNode) => function Icon({ size = 20 }: { size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{path}</svg>
}

export const MicIcon = icon(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></>)
export const ConversationIcon = icon(<path d="M4 5h16v11H9l-5 4Z" />)
export const ProductsIcon = icon(<path d="M4 4h7v7H4ZM13 4h7v7h-7ZM4 13h7v7H4ZM13 13h7v7h-7Z" />)
export const CostsIcon = icon(<path d="M5 20V11M12 20V4M19 20v-6" />)
export const SignOutIcon = icon(<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10" />)
export const SidebarIcon = icon(<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>)
