import { describe, expect, it } from 'vitest'
import styles from '../src/styles.ts'

// jsdom computes no var() in shadow styles, so the style text is checked; the placement itself is checked in a browser.
describe('placement of the button', () => {
  it('takes the distances and the room from the product, with defaults, and adds the safe area', () => {
    expect(styles).toContain('height: var(--homebuddy-voice-space, 88px)')
    expect(styles).toContain('right: calc(var(--homebuddy-voice-right, 16px) + env(safe-area-inset-right))')
    expect(styles).toContain('bottom: calc(var(--homebuddy-voice-bottom, 16px) + env(safe-area-inset-bottom))')
  })

  it('declares none of the properties itself, so a value on any ancestor applies', () => {
    expect(styles).not.toMatch(/--homebuddy-voice-[a-z]+\s*:/)
  })

  it('narrows the status line by the distance from the right', () => {
    expect(styles).toMatch(/\.status \{ max-width: min\([^;]*var\(--homebuddy-voice-right, 16px\) - env\(safe-area-inset-right\)\)/)
  })
})
