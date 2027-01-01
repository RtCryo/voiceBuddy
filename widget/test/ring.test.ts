import { describe, expect, it } from 'vitest'
import { levels } from '../src/ring.ts'

describe('the equalizer', () => {
  it('rests in silence and before any sound', () => {
    expect(Math.max(...levels(new Uint8Array(0)), ...levels(new Uint8Array(128)))).toBe(0)
  })

  it('stays within its length and follows the tones that are heard', () => {
    expect(Math.max(...levels(new Uint8Array(128).fill(255)))).toBe(1)
    const low = levels(new Uint8Array(128).fill(200, 0, 6))
    expect(low[0]).toBeGreaterThan(0.4)
    expect(low.at(-1)).toBe(0)
  })
})
