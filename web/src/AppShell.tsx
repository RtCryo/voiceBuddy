import type { ReactNode } from 'react'
import { token } from './api.ts'
import { Brand } from './Brand.tsx'

export type Page = 'model' | 'conversation' | 'products' | 'costs'

const Icon = ({ path }: { path: string }) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d={path} /></svg>

const LINKS: { page: Page; href: string; label: string; icon: string }[] = [
  { page: 'model', href: '#/', label: 'Voice model', icon: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3' },
  { page: 'conversation', href: '#/conversation', label: 'Conversation', icon: 'M4 5h16v11H9l-5 4Z' },
  { page: 'products', href: '#/products', label: 'Products', icon: 'M4 4h7v7H4ZM13 4h7v7h-7ZM4 13h7v7H4ZM13 13h7v7h-7Z' },
  { page: 'costs', href: '#/costs', label: 'Costs', icon: 'M5 20V11M12 20V4M19 20v-6' },
]

type Props = {
  page: Page
  /** Whether a conversation could start now; unknown while the settings load. */
  ready?: boolean
  onSignOut: () => void
  children: ReactNode
}

export function AppShell({ page, ready, onSignOut, children }: Props) {
  const email = token.email()
  const name = LINKS.find((link) => link.page === page)!.label
  return <div className="app-shell">
    <aside className="sidebar">
      <Brand />
      <p className="nav-caption">Workspace</p>
      <nav className="workspace-nav" aria-label="Main navigation">
        {LINKS.map((link) => (
          <a key={link.page} href={link.href} className={`nav-link${page === link.page ? ' active' : ''}`}
            aria-current={page === link.page ? 'page' : undefined}>
            <Icon path={link.icon} />
            <span>{link.label}</span>
            {link.page === 'model' && ready !== undefined && (
              <span className={`nav-state ${ready ? 'ready' : ''}`} title={ready ? 'Ready' : 'Not ready'}>
                <span className="sr-only">{ready ? '(ready)' : '(not ready)'}</span>
              </span>
            )}
          </a>
        ))}
      </nav>
      <div className="sidebar-foot">A shared homeBuddy account for your family.</div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <nav aria-label="Breadcrumb"><ol className="breadcrumb"><li>homeBuddy</li><li aria-hidden="true">/</li><li>voiceBuddy</li><li aria-hidden="true">/</li>
          <li aria-current="page">{name}</li></ol></nav>
        <div className="profile">{email && <span className="profile-email" title={email}>{email}</span>}<button type="button" onClick={onSignOut}>Sign out</button></div>
      </header>
      <main className="main-content">{children}</main>
      <footer className="workspace-footer">voiceBuddy · Say it, and it is done.</footer>
    </div>
  </div>
}
