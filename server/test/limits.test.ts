import { describe, expect, it } from 'vitest'
import { Products } from '../src/mcp.ts'
import { simulatedProvider } from '../src/providers/simulated.ts'
import { ProviderError } from '../src/providers/types.ts'
import { dayIn } from '../src/usage.ts'
import { calendarTools, fakeProduct, testApp, token } from './support.ts'

describe('day of the limit', () => {
  it('follows the configured time zone', () => {
    const lateEvening = new Date('2026-12-26T23:30:00Z')
    expect(dayIn('Europe/Berlin', lateEvening)).toBe('2026-12-27')
    expect(dayIn('UTC', lateEvening)).toBe('2026-12-26')
  })
})

describe('tool list cache', () => {
  it('answers from the cache for a minute', async () => {
    const calendar = await fakeProduct(calendarTools())
    const products = new Products(new Map([['calendarbuddy', calendar.url]]), 500)
    const bearer = await token()
    const first = await products.tools('calendarbuddy', bearer)
    await calendar.close()
    expect(await products.tools('calendarbuddy', bearer)).toBe(first)
  })
})

describe('provider failure', () => {
  it('names the error and records no conversation', async () => {
    const failing = { ...simulatedProvider(), openSession: async () => { throw new ProviderError('The provider rejected the API key') } }
    const calendar = await fakeProduct(calendarTools())
    const other = await testApp({ calendarbuddy: calendar.url }, { providers: [failing] })
    await other.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
    const response = await other.request('POST', '/voice/api/sessions',
      { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' } })
    expect(response).toMatchObject({ status: 502, body: { code: 'provider_error', message: 'The provider rejected the API key' } })
    expect(response.raw).not.toContain('sk-good-key')
    expect(other.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toMatchObject({ n: 0 })
    await calendar.close()
  })
})
