import type { ReactNode } from 'react'
import { token } from './api.ts'
import { Brand } from './Brand.tsx'

export type Page = 'settings' | 'usage'

const SettingsIcon = () => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>
const UsageIcon = () => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M5 20V11M12 20V4M19 20v-6" /></svg>

export function AppShell({ page, onSignOut, children }: { page: Page; onSignOut: () => void; children: ReactNode }) {
  const email = token.email()
  const name = page === 'usage' ? 'Usage' : 'Settings'
  const link = (target: Page) => ({
    className: `nav-link${page === target ? ' active' : ''}`,
    'aria-current': page === target ? 'page' as const : undefined,
  })
  return <div className="app-shell">
    <aside className="sidebar">
      <Brand />
      <p className="nav-caption">Workspace</p>
      <nav className="workspace-nav" aria-label="Main navigation">
        <a href="#/" {...link('settings')}><SettingsIcon /><span>Settings</span></a>
        <a href="#/usage" {...link('usage')}><UsageIcon /><span>Usage</span></a>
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
