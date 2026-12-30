import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { calendarTools, fakeProduct, type FakeTool, testApp, token } from './support.ts'

type Product = Awaited<ReturnType<typeof fakeProduct>>
let calendar: Product
let shop: Product
let extra: FakeTool[] = []

beforeEach(async () => {
  extra = calendarTools()
  calendar = await fakeProduct(extra)
  shop = await fakeProduct([{ name: 'list_items', readOnly: true }])
})
afterEach(async () => {
  await calendar.close()
  await shop.close()
})

async function start(clock?: { now: number }) {
  const app = await testApp({ calendarbuddy: calendar.url, shopbuddy: shop.url },
    clock ? { now: () => new Date(clock.now) } : {})
  await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
  const bearer = await token()
  const open = () => app.request('POST', '/voice/api/sessions', {
    product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' }, page: { view: 'month' },
    pageActions: [{ name: 'show_calendar', description: 'Show a date', parameters: { type: 'object' } }],
  }, bearer)
  const session = await open()
  const id = session.body.sessionId as string
  let next = 0
  const call = (...calls: [string, object?, string?][]) => app.request('POST', `/voice/api/sessions/${id}/tool-calls`, {
    calls: calls.map(([name, args = {}, callId]) => ({ callId: callId ?? `c${next++}`, name, arguments: JSON.stringify(args) })),
  }, bearer)
  const confirm = (confirmation: string, yes: boolean, as = bearer) =>
    app.request('POST', `/voice/api/sessions/${id}/confirmations/${confirmation}`, { confirm: yes }, as)
  const count = (name: string) => calendar.calls.filter((entry) => entry.name === name).length
  return { ...app, bearer, session, id, open, call, confirm, count }
}

describe('opening a session', () => {
  it('offers declared, prefixed tools and hides previews', async () => {
    const { session, opened } = await start()
    expect(session.body.connection.type).toBe('simulated-token')
    expect(opened[0]!.tools.map((tool) => tool.name)).toEqual([
      'show_calendar', 'calendarbuddy__get_context', 'calendarbuddy__find_appointments',
      'calendarbuddy__create_appointment', 'calendarbuddy__delete_appointments',
      'open_product', 'end_conversation', 'confirm_actions', 'cancel_actions',
    ])
    expect(opened[0]!.instructions).toContain('2026-12-27')
    expect(opened[0]!.safetyId).not.toContain('account-1')
  })

  it('refuses without a key, when switched off, and at the limit', async () => {
    const app = await start()
    await app.request('DELETE', '/api/settings/keys/simulated')
    expect((await app.open()).body.code).toBe('not_configured')
    await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
    const { settings } = (await app.request('GET', '/api/settings')).body
    const limited = await app.request('PUT', '/api/settings', { ...settings, dailyLimitUsd: 0 })
    expect((await app.open()).body.code).toBe('limit_reached')
    await app.request('PUT', '/api/settings', { ...limited.body.settings, enabled: false })
    expect((await app.open()).body.code).toBe('voice_off')
    expect(app.opened).toHaveLength(1)
  })

  it('opens without the tools of an unreachable current product', async () => {
    calendar.state.status = 500
    const { opened, session } = await start()
    expect(session.status).toBe(200)
    expect(opened[0]!.instructions).toContain('calendarbuddy is currently not available')
    expect(opened[0]!.tools.map((tool) => tool.name)).not.toContain('calendarbuddy__get_context')
  })

  it('answers 401 when the current product refuses the token', async () => {
    calendar.state.status = 401
    expect((await start()).session.status).toBe(401)
  })

  it('neither lists nor calls a product that is switched off', async () => {
    const app = await start()
    await app.request('PUT', '/api/settings/products/shopbuddy', { enabled: false })
    await app.open()
    expect(app.opened.at(-1)!.tools.map((tool) => tool.name)).not.toContain('open_product')
  })

  it('refuses a page action with a reserved name', async () => {
    const app = await start()
    const response = await app.request('POST', '/voice/api/sessions', {
      product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' },
      pageActions: [{ name: 'open_product', description: 'x', parameters: {} }],
    })
    expect(response.status).toBe(400)
  })

  it('refuses a page action without a name', async () => {
    const app = await start()
    const response = await app.request('POST', '/voice/api/sessions', {
      product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' },
      pageActions: [{ description: 'x', parameters: {} }],
    })
    expect(response.status).toBe(400)
  })
})

describe('tool calls', () => {
  it('runs a call once with the user token and reports the change', async () => {
    const { call, count, bearer } = await start()
    const first = await call(['calendarbuddy__create_appointment', { title: 'Call' }, 'same'])
    const second = await call(['calendarbuddy__create_appointment', { title: 'Call' }, 'same'])
    expect(first.body.changed).toEqual(['calendarbuddy'])
    expect(second.body.results).toEqual(first.body.results)
    expect(count('create_appointment')).toBe(1)
    expect(calendar.state.seenTokens).toContain(`Bearer ${bearer}`)
  })

  it('does not run a tool that was not offered', async () => {
    const { call, count } = await start()
    const response = await call(['calendarbuddy__undeclared_change'], ['calendarbuddy__preview_delete_appointments'], ['shopbuddy__list_items'])
    for (const result of response.body.results) expect(result.output.error).toBe('Unknown tool.')
    expect(count('undeclared_change')).toBe(0)
  })

  it('loads another product on request', async () => {
    const { call } = await start()
    const opened = await call(['open_product', { product: 'shopbuddy' }])
    expect(opened.body.tools.map((tool: { name: string }) => tool.name)).toContain('shopbuddy__list_items')
    expect((await call(['shopbuddy__list_items'])).body.results[0].output).toEqual({ ok: 'list_items' })
  })

  it('returns the product error', async () => {
    extra.push({ name: 'bad_change', confirmation: 'none', run: () => new Error('End is before start') })
    const { call } = await start()
    const response = await call(['calendarbuddy__bad_change'])
    expect(response.body.results[0].output).toEqual({ error: 'End is before start' })
    expect(response.body.changed).toEqual([])
  })

  it('says that a timed out change may have happened', async () => {
    extra.push({ name: 'slow_change', confirmation: 'none', run: () => new Promise((resolve) => setTimeout(() => resolve({}), 1500)) })
    const { call } = await start()
    const response = await call(['calendarbuddy__slow_change'])
    expect(response.body.results[0].output.error).toContain('may or may not have happened')
  })

  it('answers 401 when the product does, and 404 to another account', async () => {
    const app = await start()
    const foreign = await app.request('POST', `/voice/api/sessions/${app.id}/tool-calls`,
      { calls: [{ callId: 'x', name: 'calendarbuddy__create_appointment', arguments: '{}' }] }, await token('account-2'))
    expect(foreign.status).toBe(404)
    calendar.state.status = 401
    expect((await app.call(['calendarbuddy__create_appointment'])).status).toBe(401)
  })
})

describe('confirmation', () => {
  it('lists several critical calls in one confirmation and runs nothing', async () => {
    const { call, count } = await start()
    const response = await call(['calendarbuddy__delete_appointments', { id: 1 }], ['calendarbuddy__delete_appointments', { id: 2 }])
    expect(response.body.confirmation).toMatchObject({ title: 'Confirm 2 actions', danger: true, expiresInSeconds: 60 })
    expect(response.body.confirmation.items).toHaveLength(2)
    expect(response.body.results[0].output.status).toBe('awaiting_confirmation')
    expect(count('delete_appointments')).toBe(0)
  })

  it('runs the bound arguments exactly once', async () => {
    const { call, confirm, count } = await start()
    const { confirmation } = (await call(['calendarbuddy__delete_appointments', { id: 1 }])).body
    const done = await confirm(confirmation.id, true)
    expect(done.body).toMatchObject({ outcome: 'done', changed: ['calendarbuddy'], results: [{ ok: true }] })
    expect((await confirm(confirmation.id, true)).status).toBe(404)
    expect(count('delete_appointments')).toBe(1)
    expect(calendar.calls.at(-1)!.args).toEqual({ id: 1, title: 'v7' })
  })

  it('rejects further changes while waiting, including the same tool again', async () => {
    const { call, confirm, count } = await start()
    const { confirmation } = (await call(['calendarbuddy__delete_appointments', { id: 1 }])).body
    const again = await call(['calendarbuddy__delete_appointments', { id: 1 }], ['calendarbuddy__create_appointment'])
    for (const result of again.body.results) expect(result.output.error).toContain('still waiting')
    expect(again.body.confirmation).toBeUndefined()
    expect((await call(['calendarbuddy__find_appointments'])).body.results[0].output).toEqual({ ok: 'find_appointments' })
    expect(count('create_appointment')).toBe(0)
    expect((await confirm(confirmation.id, false)).body.outcome).toBe('cancelled')
    expect(count('delete_appointments')).toBe(0)
  })

  it('expires after 60 seconds', async () => {
    const clock = { now: Date.now() }
    const { call, confirm, count } = await start(clock)
    const { confirmation } = (await call(['calendarbuddy__delete_appointments', { id: 1 }])).body
    clock.now += 61_000
    expect((await confirm(confirmation.id, true)).status).toBe(404)
    expect(count('delete_appointments')).toBe(0)
  })

  it('belongs to the account and needs a valid token', async () => {
    const { call, confirm, count } = await start()
    const { confirmation } = (await call(['calendarbuddy__delete_appointments', { id: 1 }])).body
    expect((await confirm(confirmation.id, true, await token('account-2'))).status).toBe(404)
    expect((await confirm(confirmation.id, true, await token('account-1', ['voicebuddy'], '-5m'))).status).toBe(401)
    expect(count('delete_appointments')).toBe(0)
  })

  it('belongs to the conversation that asked for it', async () => {
    const app = await start()
    const { confirmation } = (await app.call(['calendarbuddy__delete_appointments', { id: 1 }])).body
    const other = (await app.open()).body.sessionId as string
    const url = `/voice/api/sessions/${other}/confirmations/${confirmation.id}`
    expect((await app.request('POST', url, { confirm: true }, app.bearer)).status).toBe(404)
    expect(app.count('delete_appointments')).toBe(0)
  })
})

describe('usage', () => {
  const usage = { audioIn: 100_000, textIn: 0, audioCached: 0, textCached: 0, audioOut: 0, textOut: 0 }

  it('counts a report once, keeps recorded costs, and reports the limit', async () => {
    const app = await start()
    const report = (seq: number) => app.request('POST', `/voice/api/sessions/${app.id}/usage`, { seq, usage }, app.bearer)
    expect((await report(1)).body).toEqual({ limitReached: true })
    await report(1)
    expect((await app.request('GET', '/api/usage')).body).toMatchObject({ todayUsd: 1, monthUsd: 1, days: [{ product: 'calendarbuddy', conversations: 1 }] })
    await app.request('PUT', '/api/settings/prices/simulated/simulated-1',
      { audioIn: 100, audioCached: 0, audioOut: 0, textIn: 0, textCached: 0, textOut: 0 })
    await report(2)
    expect((await app.request('GET', '/api/usage')).body.todayUsd).toBe(11)
    expect((await app.open()).body.code).toBe('limit_reached')
  })

  it('refuses implausible reports and deletes records older than 13 months', async () => {
    const clock = { now: Date.parse('2025-01-10T12:00:00Z') }
    const app = await start(clock)
    const report = (body: object) => app.request('POST', `/voice/api/sessions/${app.id}/usage`, body)
    expect((await report({ seq: 1, usage: { ...usage, audioIn: -1 } })).status).toBe(400)
    expect((await report({ seq: 1, usage: { ...usage, audioCached: 200_000 } })).status).toBe(400)
    clock.now = Date.parse('2026-03-11T12:00:00Z')
    app.usage.cleanup()
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toMatchObject({ n: 0 })
  })

  it('records the end of a conversation', async () => {
    const app = await start()
    await app.request('POST', `/voice/api/sessions/${app.id}/end`, { durationSeconds: 12, reason: 'silence' }, app.bearer)
    expect(app.db.prepare('SELECT end_reason, duration_seconds FROM sessions').get())
      .toMatchObject({ end_reason: 'silence', duration_seconds: 12 })
  })
})

describe('many products', () => {
  it('unloads the least recently used product above 40 tools, never the current one', async () => {
    const many = (prefix: string) => Array.from({ length: 30 }, (_, index) => ({ name: `${prefix}_${index}`, readOnly: true }))
    const first = await fakeProduct(many('a'))
    const second = await fakeProduct(many('b'))
    const app = await testApp({ calendarbuddy: calendar.url, first: first.url, second: second.url })
    await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
    const session = await app.request('POST', '/voice/api/sessions',
      { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' } })
    const load = async (product: string) => {
      const response = await app.request('POST', `/voice/api/sessions/${session.body.sessionId}/tool-calls`,
        { calls: [{ callId: product, name: 'open_product', arguments: JSON.stringify({ product }) }] })
      return response.body.tools.map((tool: { name: string }) => tool.name) as string[]
    }
    await load('first')
    const tools = await load('second')
    expect(tools).toContain('second__b_0')
    expect(tools).toContain('calendarbuddy__create_appointment')
    expect(tools).not.toContain('first__a_0')
    await first.close()
    await second.close()
  })
})
