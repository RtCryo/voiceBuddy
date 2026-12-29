import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api.ts'
import { ConversationController, type Registration } from '../src/conversation.ts'
import { answer, config, confirmation, fakes, flush } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setup(options: Partial<Registration> = {}) {
  const world = fakes()
  const getToken = vi.fn(() => 'token' as string | null)
  const registration = {
    contract: 1, product: 'calendarbuddy', getToken,
    onChanged: vi.fn(), onUnauthorized: vi.fn(), ...options,
  }
  const controller = new ConversationController(registration, { ...world.deps, render: () => {} })
  const start = async () => { await controller.press(); await flush() }
  const calls = async (...names: string[]) => {
    world.connection.calls(...names.map((name, index) => ({ callId: `c${index + 1}`, name, arguments: '{}' })))
    await flush()
  }
  const released = () => {
    expect(world.track.stop).toHaveBeenCalled()
    expect(world.connection.open).toBe(false)
  }
  return {
    api: world.api, deps: world.deps, track: world.track, world, getToken, registration, controller, start, calls, released,
    get connection() { return world.connection },
  }
}

describe('starting', () => {
  it('listens after a press and sends the page and its actions', async () => {
    const test = setup({
      getView: () => ({ month: '2026-12' }),
      pageActions: [{ name: 'show_calendar', description: 'Show', parameters: {}, run: () => {} }],
    })
    await test.start()
    expect(test.controller.view.state).toBe('listening')
    expect(test.api.openSession).toHaveBeenCalledWith(expect.objectContaining({
      product: 'calendarbuddy', contract: 1, page: { month: '2026-12' }, offer: { type: 'simulated-token' },
      pageActions: [{ name: 'show_calendar', description: 'Show', parameters: {} }],
    }))
  })

  it('names the provider before the first microphone use', async () => {
    const test = setup()
    test.world.withoutConsent()
    await test.start()
    expect(test.controller.view).toMatchObject({ state: 'notice', providerName: 'Simulated provider' })
    expect(test.deps.getMedia).not.toHaveBeenCalled()
    await test.controller.agree()
    expect(test.controller.view.state).toBe('listening')
  })

  it('does not ask for the microphone when voice control is not set up or used up', async () => {
    for (const change of [{ configured: false }, { limitReached: true }]) {
      const test = setup()
      test.api.config.mockResolvedValueOnce({ ...config, ...change })
      await test.start()
      expect(test.controller.view).toMatchObject({ state: 'error', settingsLink: true })
      expect(test.deps.getMedia).not.toHaveBeenCalled()
    }
  })

  it('explains a blocked microphone', async () => {
    const test = setup()
    test.deps.getMedia.mockRejectedValueOnce(new Error('denied'))
    await test.start()
    expect(test.controller.view.message).toContain('microphone is blocked')
    expect(test.api.openSession).not.toHaveBeenCalled()
  })

  it('releases the microphone when the session is refused', async () => {
    const test = setup()
    test.api.openSession.mockRejectedValueOnce(new ApiError(502, 'provider_error', 'OpenAI rejected the API key'))
    await test.start()
    expect(test.controller.view.message).toBe('OpenAI rejected the API key')
    test.released()
  })

  it('starts the sign-in flow when the token is refused', async () => {
    const test = setup()
    test.api.openSession.mockRejectedValueOnce(new ApiError(401, 'unauthorized', ''))
    await test.start()
    expect(test.registration.onUnauthorized).toHaveBeenCalled()
    test.released()
  })
})

describe('starting with the browser\'s speech functions', () => {
  const claude = { ...config, provider: 'claude', providerName: 'Claude (Anthropic)', speech: 'browser' as const, language: 'de', browserVoices: { de: ['katja'] } }

  it('leaves the microphone to the provider and unlocks the voice with the press', async () => {
    const test = setup()
    test.api.config.mockResolvedValue(claude)
    test.controller.prepare(claude)
    const press = test.controller.press()
    expect(test.deps.speech.unlock).toHaveBeenCalledOnce()
    await press
    expect(test.controller.view.state).toBe('listening')
    expect(test.deps.getMedia).not.toHaveBeenCalled()
    expect(test.deps.connect).toHaveBeenCalledWith('claude', expect.anything(), expect.objectContaining({ language: 'de', browserVoices: { de: ['katja'] } }))
  })

  it('refuses a browser without them before notice, microphone, and session', async () => {
    const test = setup()
    test.world.withoutConsent()
    test.api.config.mockResolvedValue(claude)
    test.deps.speech.supported.mockReturnValue(false)
    await test.start()
    expect(test.controller.view).toMatchObject({ state: 'error', message: expect.stringContaining('cannot be used with Claude (Anthropic)') })
    expect(test.deps.connect).not.toHaveBeenCalled()
    expect(test.api.openSession).not.toHaveBeenCalled()
  })

  it('does not touch the browser\'s voice for a provider that speaks itself', async () => {
    const test = setup()
    test.controller.prepare(config)
    await test.start()
    expect(test.deps.speech.unlock).not.toHaveBeenCalled()
  })
})

describe('ending', () => {
  it('ends on a second press and reports it', async () => {
    const test = setup()
    await test.start()
    await test.controller.press()
    expect(test.controller.view.state).toBe('ended')
    expect(test.api.end).toHaveBeenCalledWith('s1', 0, 'button')
    test.released()
  })

  it('ends after silence, but not while the assistant or the user speaks', async () => {
    const test = setup()
    await test.start()
    test.connection.events.state('speaking')
    await vi.advanceTimersByTimeAsync(40_000)
    test.connection.events.state('listening')
    test.connection.events.userSpeaking(true)
    await vi.advanceTimersByTimeAsync(40_000)
    expect(test.controller.view.state).toBe('listening')
    test.connection.events.userSpeaking(false)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(test.api.end).toHaveBeenCalledWith('s1', 110, 'silence')
    test.released()
  })

  it('ends at the maximum duration', async () => {
    const test = setup()
    await test.start()
    test.connection.events.userSpeaking(true)
    await vi.advanceTimersByTimeAsync(601_000)
    expect(test.api.end).toHaveBeenCalledWith('s1', 600, 'duration')
  })

  it('ends on sign-out, on the daily limit, and when the connection is lost', async () => {
    const signedOut = setup()
    await signedOut.start()
    signedOut.getToken.mockReturnValue(null)
    await vi.advanceTimersByTimeAsync(1100)
    expect(signedOut.api.end).toHaveBeenCalledWith('s1', 1, 'signed_out')

    const limited = setup()
    limited.api.usage.mockResolvedValue({ limitReached: true })
    await limited.start()
    limited.connection.use({ audioIn: 1, textIn: 0, audioCached: 0, textCached: 0, audioOut: 0, textOut: 0 })
    await vi.advanceTimersByTimeAsync(3000)
    expect(limited.controller.view).toMatchObject({ state: 'ended', message: 'The daily spending limit is used up.' })

    const lost = setup()
    await lost.start()
    lost.connection.events.error('connection-lost')
    await flush()
    expect(lost.api.end).toHaveBeenCalledWith('s1', 0, 'connection', 'connection-lost')
    expect(lost.controller.view).toMatchObject({ state: 'error', message: 'The connection was lost.' })
    lost.released()
  })

  it('shows the reason that the provider names, and ends at a limit measured by voiceBuddy', async () => {
    const failed = setup()
    await failed.start()
    failed.connection.events.error('turn-failed', 'Claude is overloaded.')
    await flush()
    expect(failed.controller.view).toMatchObject({ state: 'error', message: 'Claude is overloaded.' })
    expect(failed.api.end).toHaveBeenCalledWith('s1', 0, 'error', 'turn-failed')
    failed.released()

    const limited = setup()
    await limited.start()
    limited.connection.events.limit()
    await vi.advanceTimersByTimeAsync(3000)
    expect(limited.controller.view.message).toBe('The daily spending limit is used up.')
  })

  it('ends when the assistant is asked to stop', async () => {
    const test = setup()
    await test.start()
    await test.calls('end_conversation')
    expect(test.connection.sent).toEqual([{ kind: 'result', callId: 'c1', output: { ok: true } }])
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.api.end).toHaveBeenCalledWith('s1', 2, 'requested')
    expect(test.api.toolCalls).not.toHaveBeenCalled()
  })
})

describe('tool calls', () => {
  it('runs page actions in the browser and the others on the server', async () => {
    const run = vi.fn()
    const test = setup({ pageActions: [{ name: 'show_calendar', description: 'Show', parameters: {}, run }] })
    test.api.toolCalls.mockResolvedValueOnce(answer({
      results: [{ callId: 'c2', output: 'saved' }], changed: ['calendarbuddy'],
      tools: [{ name: 'shop__list', description: 'List', parameters: {} }],
    }))
    await test.start()
    await test.calls('show_calendar', 'calendarbuddy__create_appointment')
    expect(run).toHaveBeenCalled()
    expect(test.registration.onChanged).toHaveBeenCalledWith(['calendarbuddy'])
    expect(test.connection.sent.map((entry) => entry.kind)).toEqual(['tools', 'result', 'result', 'reply'])
    expect(test.controller.view.state).toBe('listening')
  })

  it('tells the model when the server cannot be reached', async () => {
    const test = setup()
    test.api.toolCalls.mockRejectedValueOnce(new ApiError(500, '', ''))
    await test.start()
    await test.calls('calendarbuddy__create_appointment')
    expect(test.connection.sent[0]).toMatchObject({ output: { error: 'The action could not be run.' } })
  })
})

describe('confirmation', () => {
  it('reports the end without waiting for the cancellation, as a closing page needs', async () => {
    const test = setup()
    test.api.toolCalls.mockResolvedValueOnce(answer({ confirmation }))
    test.api.confirm.mockReturnValueOnce(new Promise(() => {}))
    await test.start()
    await test.calls('calendarbuddy__delete_appointment')
    void test.controller.end('hidden')
    expect(test.api.confirm).toHaveBeenCalledOnce()
    expect(test.api.end).toHaveBeenCalledWith('s1', 0, 'hidden')
  })

  const waiting = async () => {
    const test = setup()
    test.api.toolCalls.mockResolvedValueOnce(answer({ confirmation }))
    await test.start()
    await test.calls('calendarbuddy__delete_appointments')
    expect(test.controller.view.confirmation).toEqual(confirmation)
    return test
  }

  it('runs only on the button, once', async () => {
    const test = await waiting()
    expect(test.api.confirm).not.toHaveBeenCalled()
    void test.controller.decide(true)
    void test.controller.decide(true)
    await flush()
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', true)
    expect(test.registration.onChanged).toHaveBeenCalledWith(['calendarbuddy'])
    expect(test.controller.view.message).toBe('Done.')
    test.connection.events.state('speaking')
    expect(test.controller.view.message).toBe('')
    expect(test.connection.sent.at(-2)).toMatchObject({ kind: 'notify', text: expect.stringContaining('"done"') })
  })

  it('does not end for silence while waiting, and expires after 60 seconds', async () => {
    const test = await waiting()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(test.controller.view.state).toBe('listening')
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', false)
    expect(test.controller.view.confirmation).toBeNull()
  })

  it('is discarded by a spoken cancel', async () => {
    const test = await waiting()
    await test.calls('cancel_actions')
    expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', false)
    expect(test.connection.sent.at(-2)).toMatchObject({ output: { cancelled: true } })
  })

  it('is discarded when the conversation ends or the connection is lost', async () => {
    for (const end of ['button', 'connection'] as const) {
      const test = await waiting()
      await test.controller.end(end)
      expect(test.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', false)
      expect(test.controller.view.confirmation).toBeNull()
    }
  })

  it('stays open on a spoken yes, which the server rejects', async () => {
    const test = await waiting()
    const rejected = { status: 'rejected' }
    test.api.toolCalls.mockResolvedValueOnce(answer({ results: [{ callId: 'c1', output: rejected }] }))
    await test.calls('calendarbuddy__delete_appointments')
    expect(test.connection.sent.at(-2)).toMatchObject({ output: rejected })
    expect(test.controller.view.confirmation).toEqual(confirmation)
    expect(test.api.confirm).not.toHaveBeenCalled()
  })

  it('names a partial failure on screen and to the model', async () => {
    const test = await waiting()
    test.api.confirm.mockResolvedValueOnce({
      outcome: 'done', changed: ['calendarbuddy'],
      results: [{ ok: true, output: {} }, { ok: false, output: { error: 'Changed meanwhile' } }],
    })
    await test.controller.decide(true)
    expect(test.controller.view.message).toBe('Some actions failed.')
    expect(test.connection.sent.at(-2)).toMatchObject({ kind: 'notify', text: expect.stringContaining('Changed meanwhile') })
  })
})

describe('recognition on the device', () => {
  const composed = { ...config, speech: 'browser' as const, recognition: 'tinyasr' as const, language: 'de' }

  /** A conversation with TinyASR whose loading the test finishes itself. */
  async function prepare(change: Partial<typeof composed> = {}) {
    const test = setup()
    test.api.config.mockResolvedValue({ ...composed, ...change })
    test.controller.prepare({ ...composed, ...change })
    const loading = Promise.withResolvers<{ stop(): void }>()
    const onDevice = {
      load: vi.fn((_language: string, signal: AbortSignal, progress: (share: number) => void) => {
        signal.addEventListener('abort', () => loading.reject(new DOMException('', 'AbortError')))
        progress(0.42)
        return loading.promise as never
      }),
      discard: vi.fn(),
    }
    test.deps.onDevice.mockReturnValue(onDevice)
    const press = async () => { void test.controller.press(); await flush() }
    return { ...test, start: press, onDevice, loading }
  }

  it('loads with progress before the microphone and the session', async () => {
    const test = await prepare()
    await test.start()
    expect(test.controller.view).toMatchObject({ state: 'connecting', message: 'Loading speech recognition… 42 %' })
    expect(test.onDevice.load).toHaveBeenCalledWith('de', expect.anything(), expect.anything())
    expect(test.deps.connect).not.toHaveBeenCalled()
    const recognizer = { stop: vi.fn() }
    test.loading.resolve(recognizer)
    await flush()
    expect(test.deps.connect).toHaveBeenCalledWith('simulated', expect.anything(), expect.objectContaining({ recognizer }))
    await test.controller.press()
    expect(recognizer.stop).toHaveBeenCalled()
  })

  it('stops loading on a second press', async () => {
    const test = await prepare()
    await test.start()
    await test.controller.press()
    await flush()
    expect(test.controller.view.state).toBe('ended')
    expect(test.deps.connect).not.toHaveBeenCalled()
    expect(test.api.openSession).not.toHaveBeenCalled()
    expect(test.onDevice.discard).toHaveBeenCalled()
  })

  it('says when the files cannot be loaded, and asks for no microphone', async () => {
    const test = await prepare()
    await test.start()
    test.loading.reject(new Error('damaged'))
    await flush()
    expect(test.controller.view).toMatchObject({ state: 'error', message: 'Speech recognition could not be loaded.' })
    expect(test.deps.connect).not.toHaveBeenCalled()
    expect(test.api.openSession).not.toHaveBeenCalled()
  })

  it('refuses a language that TinyASR lacks without loading anything', async () => {
    const test = await prepare({ language: 'es' })
    await test.start()
    expect(test.controller.view).toMatchObject({ state: 'error', settingsLink: true })
    expect(test.controller.view.message).toBe('Recognition on the device does not know Spanish. Change the voice settings.')
    expect(test.onDevice.load).not.toHaveBeenCalled()
    expect(test.onDevice.discard).toHaveBeenCalled()
  })

  it('checks the browser for what the selected recognition needs', async () => {
    const test = await prepare()
    test.deps.speech.supported.mockImplementation((...args: unknown[]) => args[0] !== 'tinyasr')
    await test.start()
    expect(test.controller.view.message).toBe('This browser cannot recognize speech on the device.')
    expect(test.onDevice.load).not.toHaveBeenCalled()
  })

  it('loads nothing before the user agreed', async () => {
    const test = await prepare()
    test.world.withoutConsent()
    await test.start()
    expect(test.controller.view).toMatchObject({ state: 'notice', onDeviceMegabytes: expect.any(Number), browserSpeech: false })
    expect(test.onDevice.load).not.toHaveBeenCalled()
    test.controller.decline()
    expect(test.onDevice.discard).toHaveBeenCalled()
  })
})
