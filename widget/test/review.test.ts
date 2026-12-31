import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Confirmation } from '../../shared/types.ts'
import { ApiError } from '../src/api.ts'
import { ConversationController, REVIEW_SENTENCES, type Dependencies } from '../src/conversation.ts'
import { answer, confirmation as critical, fakes, flush } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const review: Confirmation = {
  id: 'rev-1', kind: 'review', title: 'New appointment', danger: false, expiresInSeconds: 600,
  items: [{ text: 'Meeting', fields: [{ label: 'When', value: 'Wed 30 Dec 2026, 15:15' }] }],
}
const ADD = 'calendarbuddy__create_appointment'

function setup() {
  const world = fakes()
  const controller = new ConversationController(
    { contract: 1, product: 'calendarbuddy', getToken: () => 'token', onChanged: vi.fn(), onUnauthorized: vi.fn() },
    { ...world.deps, render: () => {} },
  )
  let next = 0
  const calls = async (...names: string[]) => {
    world.connection.calls(...names.map((name) => ({ callId: `c${++next}`, name, arguments: '{}' })))
    await flush()
  }
  const events = () => world.connection.events
  /** What the user says now, as a turn. */
  const says = () => events().said(performance.now())
  const view = () => controller.view
  /** A conversation with a review open and nobody speaking. */
  const open = async (shown: Confirmation = review) => {
    await controller.press()
    await flush()
    world.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: shown }))
    await calls(ADD)
  }
  const sent = (kind: string) => world.connection.sent.filter((entry) => entry.kind === kind)
  const output = () => (sent('result').at(-1) as { output: unknown }).output
  return { world, api: world.api, controller, calls, events, says, view, open, sent, output }
}

describe('the time of a review', () => {
  it('stores after 15 seconds of silence and says so without the model', async () => {
    const test = setup()
    await test.open()
    expect(test.view()).toMatchObject({ confirmation: review, countdown: 15 })
    await pass(3000)
    expect(test.view().countdown).toBe(12)
    await pass(11_999)
    expect(test.api.confirm).not.toHaveBeenCalled()
    await pass(1)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true, 'timeout')
    expect(test.view()).toMatchObject({ confirmation: null, countdown: null, message: 'Saved.' })
    expect(test.sent('notify').at(-1)).toMatchObject({ text: expect.stringContaining('confirmed automatically') })
    expect(test.sent('say').at(-1)).toEqual({ kind: 'say', text: REVIEW_SENTENCES.en!.saved })
    expect(test.world.connection.sent.at(-1)!.kind).not.toBe('reply')
    await pass(60_000)
    expect(test.api.confirm).toHaveBeenCalledOnce()
  })

  it('stops while the user or the assistant speaks or a tool runs, and starts again at 15', async () => {
    const test = setup()
    await test.open()
    for (const interrupt of [
      async (on: boolean) => test.events().userSpeaking(on),
      async (on: boolean) => test.events().state(on ? 'speaking' : 'listening'),
    ]) {
      await pass(12_000)
      await interrupt(true)
      expect(test.view().countdown).toBe('waiting')
      await pass(60_000)
      expect(test.view().confirmation).toEqual(review)
      await interrupt(false)
      expect(test.view().countdown).toBe(15)
    }
    await pass(12_000)
    const running = Promise.withResolvers<ReturnType<typeof answer>>()
    test.api.toolCalls.mockReturnValueOnce(running.promise)
    await test.calls('calendarbuddy__find_appointments')
    expect(test.view().countdown).toBe('waiting')
    await pass(60_000)
    running.resolve(answer())
    await flush()
    expect(test.view().countdown).toBe(15)
    expect(test.api.confirm).not.toHaveBeenCalled()
  })

  it('starts again after a phrase that turns out to be noise', async () => {
    const test = setup()
    await test.open()
    await pass(14_000)
    test.events().userSpeaking(true)
    await pass(1500)
    test.events().userSpeaking(false)
    await pass(14_999)
    expect(test.api.confirm).not.toHaveBeenCalled()
    await pass(1)
    expect(test.api.confirm).toHaveBeenCalledOnce()
  })

  it('stops for a phrase in the last second, whose text comes later', async () => {
    const test = setup()
    await test.open()
    await pass(14_500)
    test.events().userSpeaking(true)
    await pass(2000)
    test.says()
    await test.calls('cancel_actions')
    test.events().userSpeaking(false)
    await pass(30_000)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false, 'speech')
  })

  const examining = async () => {
    const test = setup()
    const examined = Promise.withResolvers<void>()
    await test.open()
    Object.assign(test.world.connection, { examined: () => examined.promise })
    await pass(15_000)
    expect(test.view()).toMatchObject({ countdown: 'saving', confirmation: review })
    expect(test.api.confirm).not.toHaveBeenCalled()
    return { ...test, examined }
  }

  it('waits until all sound until then has been examined', async () => {
    const test = await examining()
    test.examined.resolve()
    await flush()
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true, 'timeout')
  })

  it('stores nothing when that sound holds the beginning of an answer', async () => {
    const test = await examining()
    test.events().userSpeaking(true)
    test.examined.resolve()
    await flush()
    expect(test.api.confirm).not.toHaveBeenCalled()
    expect(test.view().countdown).toBe('waiting')
  })

  it('runs once when a press coincides with it', async () => {
    const test = await examining()
    void test.controller.decide(true)
    test.examined.resolve()
    await flush()
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true)
  })

  it('cancels by press while the sound is examined', async () => {
    const test = await examining()
    await test.controller.decide(false)
    test.examined.resolve()
    await flush()
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false)
    expect(test.view().message).toBe('Nothing was saved.')
  })

  it('stores nothing when the speech service no longer answers', async () => {
    const test = await examining()
    // As the connection does it: whoever waits is released, and the failure follows at once.
    test.examined.resolve()
    test.events().error('speech-slow', 'The homeBuddy computer is too slow at the moment.')
    await flush()
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false)
    expect(test.view()).toMatchObject({ state: 'error', message: 'The homeBuddy computer is too slow at the moment. Nothing was saved.' })
  })

  it('leaves critical actions to their 60 seconds', async () => {
    const test = setup()
    await test.open(critical)
    expect(test.view().countdown).toBeNull()
    await pass(59_000)
    expect(test.api.confirm).not.toHaveBeenCalled()
    await pass(1000)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', false, 'timeout')
  })

  it('is not ended by the 60 seconds of critical actions', async () => {
    const test = setup()
    await test.open()
    test.events().userSpeaking(true)
    await pass(120_000)
    expect(test.view().confirmation).toEqual(review)
  })

  it('says what the product refused', async () => {
    const test = setup()
    await test.open()
    test.api.confirm.mockResolvedValueOnce({ outcome: 'done', changed: [], results: [{ ok: false, output: { error: 'End is before start' } }] })
    await pass(15_000)
    expect(test.view().message).toBe('Not saved: End is before start')
    expect(test.sent('notify').at(-1)).toMatchObject({ text: expect.stringContaining('End is before start') })
  })

  it.each([
    [new ApiError(404, '', ''), 'Nothing was saved.'],
    [new TypeError('Failed to fetch'), 'It is not known whether this was carried out.'],
  ])('claims only what is known after a failed request', async (error, message) => {
    const test = setup()
    await test.open()
    test.api.confirm.mockRejectedValueOnce(error)
    await pass(15_000)
    expect(test.view().message).toBe(message)
  })
})

describe('a spoken agreement', () => {
  it('stores after words that began since the window opened, and returns the result', async () => {
    const test = setup()
    await test.open()
    await pass(2000)
    test.says()
    await test.calls('confirm_actions')
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true, 'speech')
    expect(test.output()).toEqual({ outcome: 'done', results: [] })
    expect(test.sent('notify')).toEqual([])
    expect(test.view().confirmation).toBeNull()
    await test.calls('confirm_actions')
    expect(test.output()).toMatchObject({ error: expect.stringContaining('Nothing is waiting') })
    expect(test.api.confirm).toHaveBeenCalledOnce()
  })

  const refused = async (test: ReturnType<typeof setup>, ...names: string[]) => {
    await test.calls(...(names.length ? names : ['confirm_actions']))
    expect(test.api.confirm).not.toHaveBeenCalledWith('s1', expect.anything(), true, expect.anything())
  }

  it('is refused when the user has not spoken since', async () => {
    const test = setup()
    await test.open()
    await pass(5000)
    await refused(test)
    expect(test.output()).toMatchObject({ error: expect.stringContaining('has not agreed') })
    expect(test.view().confirmation).toEqual(review)
  })

  it('is refused for words that began before the window opened and arrived later', async () => {
    const test = setup()
    await test.controller.press()
    await flush()
    const began = performance.now()
    await pass(1000)
    test.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: review }))
    await test.calls(ADD)
    const opened = performance.now()
    await pass(1500)
    test.events().said(began)
    await refused(test)
    // Noticed a moment after they began, which may have been before the window.
    test.events().said(opened + 300)
    await refused(test)
    expect(test.view().confirmation).toEqual(review)
  })

  it('is refused for a critical confirmation', async () => {
    const test = setup()
    await test.open(critical)
    await pass(2000)
    test.says()
    await refused(test)
    expect(test.output()).toMatchObject({ error: expect.stringContaining('press') })
    expect(test.view().confirmation).toEqual(critical)
  })

  it('is refused without a window', async () => {
    const test = setup()
    await test.controller.press()
    await flush()
    test.says()
    await refused(test)
    expect(test.api.confirm).not.toHaveBeenCalled()
  })

  it('is refused together with a cancellation, in either order', async () => {
    for (const names of [['confirm_actions', 'cancel_actions'], ['cancel_actions', 'confirm_actions']]) {
      const test = setup()
      await test.open()
      await pass(2000)
      test.says()
      await refused(test, ...names)
      expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false, 'speech')
    }
  })

  it('does not count for the corrected record that the same response opens', async () => {
    const test = setup()
    await test.open()
    await pass(2000)
    test.says()
    const corrected = { ...review, id: 'rev-2' }
    test.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: corrected }))
    await test.calls('cancel_actions', ADD)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false, 'speech')
    expect(test.view()).toMatchObject({ confirmation: corrected })
    await refused(test)
    await pass(15_000)
    expect(test.api.confirm.mock.calls.slice(1)).toEqual([['s1', 'rev-2', true, 'timeout']])
  })

  it('leaves the open review when a further request is rejected', async () => {
    const test = setup()
    await test.open()
    test.api.toolCalls.mockResolvedValueOnce(answer({ results: [{ callId: 'c2', output: { status: 'rejected' } }] }))
    await test.calls(ADD)
    expect(test.view().confirmation).toEqual(review)
    expect(test.api.confirm).not.toHaveBeenCalled()
  })
})

describe('a lone stop, which no turn carries', () => {
  const stopped = async () => {
    const test = setup()
    await test.open()
    await pass(3000)
    test.events().objected(false)
    return test
  }

  it('leaves the window open, and time no longer confirms', async () => {
    const test = await stopped()
    expect(test.view()).toMatchObject({ confirmation: review, countdown: 'manual' })
    test.events().userSpeaking(true)
    test.events().userSpeaking(false)
    await pass(120_000)
    expect(test.view()).toMatchObject({ confirmation: review, countdown: 'manual' })
    expect(test.api.confirm).not.toHaveBeenCalled()
  })

  it('still takes a press, a later yes, a no, and Cancel', async () => {
    for (const [decide, expected] of [
      [async (test: Awaited<ReturnType<typeof stopped>>) => test.controller.decide(true), ['s1', 'rev-1', true]],
      [async (test: Awaited<ReturnType<typeof stopped>>) => { await pass(1000); test.says(); await test.calls('confirm_actions') }, ['s1', 'rev-1', true, 'speech']],
      [async (test: Awaited<ReturnType<typeof stopped>>) => test.calls('cancel_actions'), ['s1', 'rev-1', false, 'speech']],
      [async (test: Awaited<ReturnType<typeof stopped>>) => test.controller.decide(false), ['s1', 'rev-1', false]],
    ] as const) {
      const test = await stopped()
      await decide(test)
      expect(test.api.confirm.mock.calls).toEqual([expected])
    }
  })

  it('does not carry over to a new window', async () => {
    const test = await stopped()
    test.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: { ...review, id: 'rev-2' } }))
    await test.calls('cancel_actions', ADD)
    expect(test.view().countdown).toBe(15)
    await pass(15_000)
    expect(test.api.confirm).toHaveBeenLastCalledWith('s1', 'rev-2', true, 'timeout')
  })

  it('counts for a window that opens while it was said', async () => {
    const test = setup()
    await test.controller.press()
    await flush()
    const preview = Promise.withResolvers<ReturnType<typeof answer>>()
    test.api.toolCalls.mockReturnValueOnce(preview.promise)
    await test.calls(ADD)
    test.events().objected(false)
    preview.resolve(answer({ confirmation: review }))
    await flush()
    expect(test.view().countdown).toBe('manual')
    await pass(60_000)
    expect(test.api.confirm).not.toHaveBeenCalled()
  })

  it('changes nothing for a critical confirmation', async () => {
    const test = setup()
    await test.open(critical)
    test.events().objected(false)
    expect(test.view().countdown).toBeNull()
    await pass(60_000)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', false, 'timeout')
  })

  it.each([
    ['nothing else', async () => {}],
    ['an end that was asked for', async (test: ReturnType<typeof setup>) => test.calls('end_conversation')],
    ['the daily limit', async (test: ReturnType<typeof setup>) => test.events().limit()],
  ] as const)('still ends at the maximum duration with %s, with nothing saved', async (_name, also) => {
    const test = await stopped()
    await also(test)
    await pass(601_000)
    expect(test.view()).toMatchObject({ state: 'ended', confirmation: null, message: expect.stringContaining('Nothing was saved.') })
    expect(test.api.end).toHaveBeenCalledExactlyOnceWith('s1', expect.any(Number), expect.any(String))
    expect(test.api.confirm.mock.calls.filter((call) => call[2])).toEqual([])
  })

  it('ends at once after Cancel when the limit was waiting', async () => {
    const test = await stopped()
    test.events().limit()
    await test.controller.decide(false)
    expect(test.api.end).toHaveBeenCalledWith('s1', expect.any(Number), 'limit')
  })
})

describe('an end while a review is open', () => {
  const finished = async (test: ReturnType<typeof setup>) => {
    // The assistant says what became of it.
    test.events().state('speaking')
    await pass(4000)
    expect(test.api.end).not.toHaveBeenCalled()
    test.events().state('listening')
    await pass(1600)
  }

  it('waits for the decision and the closing sentence when the user asked for it', async () => {
    const test = setup()
    await test.controller.press()
    await flush()
    test.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: review }))
    await test.calls(ADD, 'end_conversation')
    test.events().state('speaking')
    await pass(7000)
    test.events().state('listening')
    await pass(14_000)
    expect(test.api.end).not.toHaveBeenCalled()
    await pass(1000)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true, 'timeout')
    await finished(test)
    expect(test.api.end).toHaveBeenCalledExactlyOnceWith('s1', expect.any(Number), 'requested')
    expect(test.view()).toMatchObject({ state: 'ended', message: 'Saved.' })
  })

  it('takes an end that was asked for during the review, and ends also when nothing is said', async () => {
    const test = setup()
    await test.open()
    await test.calls('end_conversation')
    await pass(10_000)
    expect(test.api.end).not.toHaveBeenCalled()
    await test.controller.decide(true)
    await pass(5900)
    expect(test.api.end).not.toHaveBeenCalled()
    await pass(200)
    expect(test.api.end).toHaveBeenCalledWith('s1', expect.any(Number), 'requested')
  })

  it('waits for a corrected record too', async () => {
    const test = setup()
    await test.open()
    await test.calls('end_conversation')
    test.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: { ...review, id: 'rev-2' } }))
    await test.calls('cancel_actions', ADD)
    await pass(14_000)
    expect(test.api.end).not.toHaveBeenCalled()
    await pass(1000)
    expect(test.api.confirm).toHaveBeenLastCalledWith('s1', 'rev-2', true, 'timeout')
  })

  it('asks for no answer after the daily limit, and shows the result as text', async () => {
    const test = setup()
    await test.open()
    test.events().limit()
    await pass(10_000)
    expect(test.api.end).not.toHaveBeenCalled()
    const replies = test.sent('reply').length
    await pass(5000)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true, 'timeout')
    expect(test.sent('reply')).toHaveLength(replies)
    expect(test.sent('notify')).toEqual([])
    expect(test.api.end).toHaveBeenCalledWith('s1', expect.any(Number), 'limit')
    expect(test.view()).toMatchObject({ state: 'ended', message: 'Saved. The daily spending limit is used up.', settingsLink: true })
  })

  it('waits for a window that opens after the limit was reported', async () => {
    const test = setup()
    await test.controller.press()
    await flush()
    const preview = Promise.withResolvers<ReturnType<typeof answer>>()
    test.api.toolCalls.mockReturnValueOnce(preview.promise)
    await test.calls(ADD)
    test.events().limit()
    await pass(10_000)
    expect(test.api.end).not.toHaveBeenCalled()
    preview.resolve(answer({ confirmation: review }))
    await flush()
    expect(test.view().confirmation).toEqual(review)
    expect(test.sent('reply')).toEqual([])
    await pass(15_000)
    expect(test.api.end).toHaveBeenCalledWith('s1', expect.any(Number), 'limit')
  })

  it('needs a press once something was said that the limit leaves unanswered', async () => {
    const test = setup()
    await test.open()
    test.events().limit()
    await pass(2000)
    test.events().userSpeaking(true)
    test.says()
    test.events().userSpeaking(false)
    expect(test.view().countdown).toBe('manual')
    await pass(120_000)
    expect(test.api.confirm).not.toHaveBeenCalled()
    await test.controller.decide(false)
    expect(test.api.end).toHaveBeenCalledWith('s1', expect.any(Number), 'limit')
    expect(test.view().message).toBe('Nothing was saved. The daily spending limit is used up.')
  })

  it('needs a press when the limit is only reported as the refusal of what was said', async () => {
    const test = setup()
    await test.open()
    await pass(2000)
    test.says()
    test.events().limit()
    expect(test.view().countdown).toBe('manual')
    await pass(120_000)
    expect(test.api.confirm).not.toHaveBeenCalled()
  })

  it.each(['button', 'silence', 'duration', 'hidden', 'signed_out', 'connection', 'error'] as const)(
    'discards it when the conversation ends for %s, and says so', async (reason) => {
      const test = setup()
      await test.open()
      await test.controller.end(reason)
      expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false)
      expect(test.view().message).toContain('Nothing was saved.')
      expect(test.view().confirmation).toBeNull()
      await pass(60_000)
      expect(test.api.confirm).toHaveBeenCalledOnce()
    })

  it('does not say so for a critical action or after the decision', async () => {
    const deleting = setup()
    await deleting.open(critical)
    await deleting.controller.end('button')
    expect(deleting.view().message).toBe('')
    const decided = setup()
    await decided.open()
    await decided.controller.decide(true)
    await decided.controller.end('button')
    expect(decided.view().message).toBe('')
  })

  it('changes nothing on screen when the answer to a confirmation comes after the end', async () => {
    const test = setup()
    await test.open()
    const late = Promise.withResolvers<Awaited<ReturnType<Dependencies['api']['confirm']>>>()
    test.api.confirm.mockReturnValueOnce(late.promise)
    void test.controller.decide(true)
    await test.controller.end('button')
    late.resolve({ outcome: 'done', results: [], changed: [] })
    await flush()
    expect(test.view()).toMatchObject({ state: 'ended', message: '' })
  })
})
