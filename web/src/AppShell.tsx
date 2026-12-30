import { type ReactNode, useState } from 'react'
import { token } from './api.ts'
import { Brand } from './Brand.tsx'
import { IconButton } from './IconButton.tsx'
import { ConversationIcon, CostsIcon, MicIcon, ProductsIcon, SidebarIcon } from './Icons.tsx'
import { SignOutButton } from './SignOutButton.tsx'

export type Page = 'model' | 'conversation' | 'products' | 'costs'

const COLLAPSED_KEY = 'voicebuddy.sidebar-collapsed'

/** The choice is a convenience: a browser without storage simply starts expanded. */
const readCollapsed = () => {
  try { return localStorage.getItem(COLLAPSED_KEY) === 'yes' } catch { return false }
}
const storeCollapsed = (collapsed: boolean) => {
  try { localStorage.setItem(COLLAPSED_KEY, collapsed ? 'yes' : 'no') } catch { /* kept for this page only */ }
}

const LINKS = [
  { page: 'model', href: '#/', label: 'Voice model', Icon: MicIcon },
  { page: 'conversation', href: '#/conversation', label: 'Conversation', Icon: ConversationIcon },
  { page: 'products', href: '#/products', label: 'Products', Icon: ProductsIcon },
  { page: 'costs', href: '#/costs', label: 'Costs', Icon: CostsIcon },
] as const

type Props = {
  page: Page
  /** Whether a conversation could start now; unknown while the settings load. */
  ready?: boolean
  onSignOut: () => void
  children: ReactNode
}

export function AppShell({ page, ready, onSignOut, children }: Props) {
  const email = token.email()
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const toggle = () => { storeCollapsed(!collapsed); setCollapsed(!collapsed) }
  return <div className={`app-shell${collapsed ? ' collapsed' : ''}`}>
    <aside className="sidebar">
      <Brand />
      <p className="nav-caption">Workspace</p>
      <nav className="workspace-nav" aria-label="Main navigation">
        {LINKS.map(({ page: target, href, label, Icon }) => {
          const state = target === 'model' && ready !== undefined ? (ready ? 'ready' : 'not ready') : undefined
          return (
            <a key={target} href={href} className={`nav-link${page === target ? ' active' : ''}`}
              aria-current={page === target ? 'page' : undefined} title={state ? `${label} (${state})` : label}>
              <Icon />
              <span className="nav-label">{label}</span>
              {state && <>
                <span className={`nav-state${ready ? ' ready' : ''}`} aria-hidden="true" />
                <span className="sr-only"> ({state})</span>
              </>}
            </a>
          )
        })}
      </nav>
      <div className="sidebar-foot">
        {email && <span className="profile-email" title={email}>{email}</span>}
        <SignOutButton onSignOut={onSignOut} />
        <IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} icon={<SidebarIcon />} className="quiet collapse-toggle" onClick={toggle} />
      </div>
    </aside>
    <div className="workspace">
      <main className="main-content">{children}</main>
    </div>
  </div>
}
