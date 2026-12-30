/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom applies no stylesheet, so the rules that only CSS carries are read from the source.
const css = readFileSync(join(import.meta.dirname, 'index.css'), 'utf8').replaceAll('\r', '')
const token = (name: string) => css.match(new RegExp(`${name}: ?([^;]+);`))?.[1]

describe('shared style', () => {
  it('copies the shared tokens of the reference and chooses the plum palette', () => {
    expect(Object.fromEntries(['--color-text-strong', '--color-text', '--color-text-muted', '--color-control-border', '--color-border',
      '--control-height', '--sidebar-width', '--sidebar-width-compact', '--radius-control', '--radius-card', '--motion-fast'].map((name) => [name, token(name)])))
      .toEqual({
        '--color-text-strong': '#1e2a4a', '--color-text': '#344054', '--color-text-muted': '#59677a', '--color-control-border': '#718096',
        '--color-border': '#e8edf3', '--control-height': '46px', '--sidebar-width': '248px', '--sidebar-width-compact': '210px',
        '--radius-control': '9px', '--radius-card': '14px', '--motion-fast': '140ms',
      })
    expect([token('--color-primary'), token('--color-focus'), token('--color-primary-dark'), token('--color-page'), token('--color-primary-soft-surface')])
      .toEqual(['#8a3a7b', '#8a3a7b', '#6f2d63', '#faf6f9', '#f7edf5'])
    expect(css).toContain('html { scrollbar-gutter:stable; }')
    expect(css).toContain('.field select { appearance:none; padding-right:40px;')
  })

  it('tells readiness apart by shape and keeps it at the icon where the text is hidden', () => {
    expect(css).toMatch(/\.nav-state \{[^}]*border:2px solid var\(--color-danger\); border-radius:50%; \}/)
    expect(css).toContain('.nav-state.ready { border-color:var(--color-success); background:var(--color-success); }')
    expect(css).toContain('.collapsed .nav-state { top:7px; right:7px; }')
    const strip = css.slice(css.indexOf('@media (max-width:680px)'))
    expect(strip).toContain('.nav-state { top:7px; right:7px; }')
    // The strip has no room for the name beside four destinations.
    expect(strip).toContain('.sidebar .brand-name { position:absolute; width:1px; height:1px;')
    expect(strip).toContain('.page-message { left:0;')
  })

  it('animates only without reduced motion', () => {
    expect(css).toContain('@media (prefers-reduced-motion:no-preference) { .nav-link,.button,.icon-button { transition:')
    expect(css).toContain('transition-duration:.01ms!important')
  })
})
