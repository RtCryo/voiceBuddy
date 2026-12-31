import { Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { createMetrics } from '../src/metrics.ts'
import { instructions } from '../src/providers/instructions.ts'
import { calendarTools, fakeProduct, type FakeTool, testApp, token } from './support.ts'

type Product = Awaited<ReturnType<typeof fakeProduct>>
let calendar: Product
afterEach(async () => { await calendar.close() })

const EXAMPLE = {
  title: 'New appointment',
  items: [{ text: 'Meeting', fields: [{ label: 'When', value: 'Wed 30 Dec 2026, 15:15 to 16:15' }, { label: 'Participants', value: 'General' }] }],
  arguments: { title: ' Meeting ' },
}

/** A reviewed tool and its preview, declared as calendarBuddy does. */
const reviewed = (options: { kind?: string; destructive?: boolean; preview?: () => unknown; name?: string } = {}): FakeTool[] => {
  const name = options.name ?? 'add_appointment'
  return [
    {
      name, confirmation: `preview_${name}`, destructive: options.destructive ?? false,
      kind: 'kind' in options ? options.kind : 'review',
    },
    { name: `preview_${name}`, readOnly: true, run: options.preview ?? (() => EXAMPLE) },
  ]
}

async function start(tools: FakeTool[], options: { clock?: { now: number }; log?: Writable } = {}) {
  calendar = await fakeProduct([...calendarTools(), ...tools])
  const metrics = createMetrics()
  const app = await testApp({ calendarbuddy: calendar.url }, {
    metrics,
    ...(options.clock ? { now: () => new Date(options.clock!.now) } : {}),
    ...(options.log ? { log: { level: 'trace', stream: options.log } as never } : {}),
  })
  await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
  const bearer = await token()
  const session = await app.request('POST', '/voice/api/sessions',
    { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' } }, bearer)
  const url = `/voice/api/sessions/${session.body.sessionId}`
  let next = 0
  const call = (...calls: [string, object?][]) => app.request('POST', `${url}/tool-calls`, {
    calls: calls.map(([tool, args = {}]) => ({ callId: `c${next++}`, name: `calendarbuddy__${tool}`, arguments: JSON.stringify(args) })),
  }, bearer)
  const confirm = (id: string, yes: boolean, by?: string) =>
    app.request('POST', `${url}/confirmations/${id}`, { confirm: yes, by }, bearer)
  const end = () => app.request('POST', `${url}/end`, { durationSeconds: 1, reason: 'button' }, bearer)
  const count = (tool: string) => calendar.calls.filter((entry) => entry.name === tool).length
  return { ...app, metrics, bearer, call, confirm, end, count }
}

describe('a review', () => {
  it('runs only the preview, and returns the fields and the kind', async () => {
    const { call, count } = await start(reviewed())
    const { body } = await call(['add_appointment', { title: ' Meeting ' }])
    expect(body.confirmation).toMatchObject({ kind: 'review', product: 'calendarbuddy', title: 'New appointment', items: EXAMPLE.items, danger: false })
    expect(body.confirmation.expiresInSeconds).toBeGreaterThan(600)
    expect(body.results[0].output).toEqual({ status: 'awaiting_confirmation', message: expect.stringContaining('Ask the user briefly to confirm') })
    expect(body.changed).toEqual([])
    expect(count('preview_add_appointment')).toBe(1)
    expect(count('add_appointment')).toBe(0)
  })

  it('runs the bound arguments once, confirmed by speech, time, or a press', async () => {
    const { call, confirm, count } = await start(reviewed())
    for (const by of ['speech', 'timeout', 'button', undefined]) {
      const before = count('add_appointment')
      const { confirmation } = (await call(['add_appointment', { id: 1 }])).body
      expect((await confirm(confirmation.id, true, by)).body).toMatchObject({ outcome: 'done', changed: ['calendarbuddy'] })
      expect((await confirm(confirmation.id, true, by)).status).toBe(404)
      expect(count('add_appointment')).toBe(before + 1)
      // Nothing is added to what the preview returned, such as a missing end.
      expect(calendar.calls.at(-1)!.args).toEqual({ title: ' Meeting ' })
    }
  })

  it('runs once when two confirmations arrive at the same moment', async () => {
    const { call, confirm, count } = await start(reviewed())
    const { confirmation } = (await call(['add_appointment'])).body
    const answers = await Promise.all([confirm(confirmation.id, true, 'timeout'), confirm(confirmation.id, true)])
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 404])
    expect(count('add_appointment')).toBe(1)
  })

  it.each([
    ['no kind', { kind: undefined }],
    ['an unknown kind', { kind: 'Review' }],
    ['a destructive tool', { destructive: true }],
  ])('is critical with %s', async (_name, options) => {
    const { call, confirm, count } = await start(reviewed(options))
    const { confirmation, results } = (await call(['add_appointment'])).body
    expect(confirmation).toMatchObject({ kind: 'critical', expiresInSeconds: 60 })
    expect(results[0].output.message).toContain('press Confirm')
    for (const by of ['speech', 'timeout']) {
      const refused = await confirm(confirmation.id, true, by)
      expect(refused.status).toBe(409)
      expect(refused.body.code).toBe('press_required')
    }
    expect(count('add_appointment')).toBe(0)
    expect((await confirm(confirmation.id, true)).body.outcome).toBe('done')
    expect(count('add_appointment')).toBe(1)
  })

  it('may be refused by speech or time also when it is critical', async () => {
    const { call, confirm, count } = await start([])
    for (const by of ['speech', 'timeout']) {
      const { confirmation } = (await call(['delete_appointments', { id: 1 }])).body
      expect((await confirm(confirmation.id, false, by)).body.outcome).toBe('cancelled')
    }
    expect(count('delete_appointments')).toBe(0)
  })

  it('refuses an unknown decider and leaves the window open', async () => {
    const { call, confirm, count } = await start(reviewed())
    const { confirmation } = (await call(['add_appointment'])).body
    expect((await confirm(confirmation.id, true, 'model')).status).toBe(400)
    expect(count('add_appointment')).toBe(0)
    expect((await confirm(confirmation.id, true)).body.outcome).toBe('done')
  })

  it('becomes critical beside a critical action', async () => {
    for (const order of [['add_appointment', 'delete_appointments'], ['delete_appointments', 'add_appointment']]) {
      const { call, confirm, count } = await start(reviewed())
      const { body } = await call([order[0]!, { id: 1 }], [order[1]!, { id: 1 }])
      expect(body.confirmation).toMatchObject({ kind: 'critical', danger: true, expiresInSeconds: 60 })
      expect(body.confirmation.items[0].fields ?? body.confirmation.items[1].fields).toEqual(EXAMPLE.items[0]!.fields)
      for (const result of body.results) expect(result.output.message).toContain('press Confirm')
      expect((await confirm(body.confirmation.id, true, 'speech')).status).toBe(409)
      expect(count('delete_appointments') + count('add_appointment')).toBe(0)
      await calendar.close()
    }
  })

  it('leaves out fields that are not text, and keeps markup as it is', async () => {
    const value = '<img src=x onerror=alert(1)>\nsecond line'
    const { call } = await start(reviewed({
      preview: () => ({
        title: 'T', arguments: {},
        items: [
          { text: 'One', fields: [{ label: 'Notes', value }, { label: 'Count', value: 3 }, { value: 'x' }, null, 'text'] },
          { text: 'Two', fields: 'none', details: 5 },
        ],
      }),
    }))
    const { confirmation } = (await call(['add_appointment'])).body
    expect(confirmation.items).toEqual([{ text: 'One', fields: [{ label: 'Notes', value }] }, { text: 'Two' }])
  })

  it('opens no window when the preview refuses, so that the assistant can correct itself', async () => {
    let attempts = 0
    const { call, count } = await start(reviewed({ preview: () => attempts++ ? EXAMPLE : new Error('End is before start') }))
    const refused = (await call(['add_appointment'])).body
    expect(refused.confirmation).toBeUndefined()
    expect(refused.results[0].output).toEqual({ error: 'End is before start' })
    expect((await call(['add_appointment'])).body.confirmation.kind).toBe('review')
    expect(count('add_appointment')).toBe(0)
  })

  it('rejects further changes while it waits, and says how to correct it', async () => {
    const { call, confirm, count } = await start(reviewed())
    const { confirmation } = (await call(['add_appointment'])).body
    const again = (await call(['add_appointment'], ['create_appointment'])).body
    for (const result of again.results) expect(result.output.error).toContain('call cancel_actions')
    expect(again.confirmation).toBeUndefined()
    await confirm(confirmation.id, false, 'speech')
    expect((await call(['add_appointment'])).body.confirmation.id).not.toBe(confirmation.id)
    expect(count('add_appointment') + count('create_appointment')).toBe(0)
  })

  it('waits as long as the conversation, and no longer', async () => {
    const clock = { now: Date.now() }
    const { call, confirm, count } = await start(reviewed(), { clock })
    const first = (await call(['add_appointment'])).body.confirmation
    clock.now += 90_000
    expect((await confirm(first.id, true, 'speech')).body.outcome).toBe('done')
    const second = (await call(['add_appointment'])).body.confirmation
    // Longer than the maximum duration of 10 minutes and the minute to open the conversation.
    clock.now += 600_000
    expect((await confirm(second.id, true)).status).toBe(404)
    expect(count('add_appointment')).toBe(1)
  })

  it('runs nothing once the conversation has ended', async () => {
    const { call, confirm, end, count } = await start(reviewed())
    const { confirmation } = (await call(['add_appointment'])).body
    await end()
    expect((await confirm(confirmation.id, true)).status).toBe(404)
    expect((await call(['add_appointment'])).body.confirmation).toBeUndefined()
    expect(count('add_appointment')).toBe(0)
  })

  it('opens no window when the conversation ends while the preview runs', async () => {
    const preview = Promise.withResolvers<unknown>()
    const { call, confirm, end, count } = await start(reviewed({ preview: () => preview.promise }))
    const pending = call(['add_appointment'])
    await expect.poll(() => count('preview_add_appointment')).toBe(1)
    await end()
    preview.resolve(EXAMPLE)
    expect((await pending).body.confirmation).toBeUndefined()
    expect((await confirm('anything', true)).status).toBe(404)
  })

  it('is counted by who decided, without content in logs or metrics', async () => {
    let log = ''
    const stream = new Writable({ write(chunk, _encoding, done) { log += chunk; done() } })
    const secret = { title: 'Secret title', items: [{ text: 'Secret text', fields: [{ label: 'Notes', value: 'Secret note' }] }], arguments: { title: 'Secret argument' } }
    const { call, confirm, metrics } = await start(reviewed({ preview: () => secret }), { log: stream })
    for (const by of ['speech', 'timeout', 'button']) {
      const { confirmation } = (await call(['add_appointment'])).body
      await confirm(confirmation.id, true, by)
    }
    const text = await metrics.registry.metrics()
    for (const by of ['speech', 'timeout', 'button']) expect(text).toContain(`voicebuddy_confirmations_total{decision="confirmed",by="${by}"} 1`)
    expect(text).not.toContain('Secret')
    expect(log).toContain('confirmations')
    expect(log).not.toContain('Secret')
  })
})

describe('the assistant', () => {
  it('is always offered the tool to confirm, without parameters', async () => {
    const { opened } = await start([])
    expect(opened[0]!.tools.find((tool) => tool.name === 'confirm_actions')).toMatchObject({
      description: expect.stringContaining('clearly agreed'), parameters: { properties: {}, additionalProperties: false },
    })
  })

  it('is told when it may confirm and how to correct', () => {
    const text = instructions({ language: 'auto', context: [], unavailable: [], page: null })
    expect(text).toContain('do not read them out')
    expect(text).toContain('confirm_actions only after the user has clearly agreed')
    expect(text).toContain('call cancel_actions and then the tool again with all values, in one response')
    expect(text).toContain('A spoken yes does not confirm it')
    expect(text).toContain('A lone stop, wait, or moment while details are on screen is never agreement')
  })
})
