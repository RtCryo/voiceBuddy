import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolCall, TurnEvent, TurnInput } from '../../shared/types.ts'
import type { BrowserVoices } from '../../shared/voices.ts'
import { ApiError, voiceApi } from '../src/api.ts'
import { claudeConnection } from '../src/provider/claude.ts'
import { MAX_WAIT_MS, PAUSE_MS } from '../src/speech/dialogue.ts'
import { takeSentences, withoutEcho, withoutLateEcho } from '../src/speech/text.ts'
import type { ConnectionEvents } from '../src/provider/types.ts'
import { fakeSpeech, fakeTinyAsr, flush } from './support.ts'

/** Which recognition the shared tests of the dialogue rules use. */
let recognition: 'browser' | 'tinyasr' = 'browser'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const call: ToolCall = { callId: 'c1', name: 'a__b', arguments: '{}' }

/** A turn as the test sees it: what was sent, and a way to answer it. */
type Turn = { input: TurnInput[]; signal: AbortSignal; accept(): void; send(event: TurnEvent): void; end(): void; fail(error: unknown): void }

async function connected(options: { language?: string; browserVoices?: BrowserVoices; local?: boolean; accept?: boolean } = {}) {
  const browser = fakeSpeech(options)
  const tiny = recognition === 'tinyasr' ? fakeTinyAsr() : undefined
  const speech = tiny ? Object.assign(browser, { hear: tiny.hear }) : browser
  const handlers = {
    state: vi.fn(), userSpeaking: vi.fn(), toolCalls: vi.fn(), usage: vi.fn(), limit: vi.fn(), error: vi.fn(),
  } satisfies ConnectionEvents
  const turns: Turn[] = []
  const turn = (input: TurnInput[], signal: AbortSignal) => {
    const stream = new TransformStream<TurnEvent, TurnEvent>(undefined, { highWaterMark: 99 }, { highWaterMark: 99 })
    const writer = stream.writable.getWriter()
    const accepted = Promise.withResolvers<AsyncIterable<TurnEvent>>()
    signal.addEventListener('abort', () => accepted.reject(new DOMException('', 'AbortError')))
    const accept = () => accepted.resolve(stream.readable as unknown as AsyncIterable<TurnEvent>)
    if (options.accept !== false) accept()
    turns.push({
      input, signal, accept, fail: accepted.reject,
      send: (event) => void writer.write(event), end: () => void writer.close(),
    })
    return accepted.promise
  }
  const connection = claudeConnection(handlers, {
    language: options.language ?? 'de', browserVoices: options.browserVoices, recognizer: tiny?.recognizer, turn,
  }, speech.env)
  const open = vi.fn(async () => ({ type: 'text-turns' }) as const)
  await connection.connect(undefined, open)
  const say = async (words: string) => {
    speech.hear(words)
    await vi.advanceTimersByTimeAsync(PAUSE_MS)
  }
  const answer = async (...events: TurnEvent[]) => {
    for (const event of events) turns.at(-1)!.send(event)
    await flush()
  }
  return { speech, tiny, handlers, turns, connection, open, say, answer }
}
const text = (value: string): TurnEvent => ({ type: 'text', text: value })
const done = (calls: ToolCall[] = [], limitReached = false): TurnEvent => ({ type: 'done', calls, limitReached })
const words = (value: string): TurnInput => ({ type: 'text', text: value })

describe('listening', () => {
  it('recognizes the language of the settings and sends a turn after a pause', async () => {
    const test = await connected()
    expect(test.speech.recognition).toMatchObject({ lang: 'de-DE', continuous: true, interimResults: true })
    expect(test.speech.recognition.processLocally).toBeUndefined()
    expect(test.open).toHaveBeenCalledWith({ type: 'text-turns', language: 'de-DE' })
    test.speech.hear('was steht…')
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 100)
    test.speech.hear('was steht morgen an')
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 100)
    expect(test.turns).toHaveLength(0)
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(test.turns.map((turn) => turn.input)).toEqual([[words('was steht morgen an')]])
  })

  it('recognizes on the device when the browser offers it', async () => {
    expect((await connected({ local: true })).speech.recognition.processLocally).toBe(true)
  })

  it('names an error without a known code', async () => {
    const speech = fakeSpeech()
    vi.spyOn(speech.env.Recognition.prototype, 'start').mockImplementation(() => { throw new DOMException('private words', 'InvalidStateError') })
    const error = vi.fn()
    await claudeConnection({ error } as never, { language: 'de', turn: vi.fn() }, speech.env).connect(undefined, vi.fn())
    expect(error).toHaveBeenCalledWith('speech-failed', 'Speech recognition does not work in this browser.')
  })

  it('opens no session when the microphone is denied', async () => {
    const speech = fakeSpeech({ denied: 'not-allowed' })
    const error = vi.fn()
    const open = vi.fn()
    await claudeConnection({ error } as never, { language: 'de', turn: vi.fn() }, speech.env).connect(undefined, open)
    expect(open).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith('not-allowed', expect.stringContaining('microphone is blocked'))
  })

  it('starts again when the browser ends recognition, and keeps the words', async () => {
    const test = await connected()
    test.speech.hear('lege einen…')
    test.speech.recognition.onend!()
    await vi.advanceTimersByTimeAsync(200)
    expect(test.speech.starts).toBe(2)
    test.speech.hear('Termin an')
    await vi.advanceTimersByTimeAsync(PAUSE_MS)
    expect(test.turns[0]!.input).toEqual([words('lege einen Termin an')])
    expect(test.handlers.error).not.toHaveBeenCalled()
  })

  it('names speech recognition when it stays unreachable or lacks the language', async () => {
    const test = await connected()
    const fail = (error: string) => test.speech.recognition.onerror!({ error })
    for (let count = 0; count < 4; count++) fail('network')
    expect(test.handlers.error).not.toHaveBeenCalled()
    fail('network')
    expect(test.handlers.error).toHaveBeenCalledWith('network', 'Speech recognition of this browser cannot be reached.')
    const other = await connected()
    other.speech.recognition.onerror!({ error: 'language-not-supported' })
    expect(other.handlers.error).toHaveBeenCalledWith('language-not-supported', 'Speech recognition of this browser does not know this language.')
  })

  it('waits longer after each network error, and starts over once a word is heard', async () => {
    const test = await connected()
    const drop = async (wait: number) => {
      const before = test.speech.starts
      test.speech.recognition.onerror!({ error: 'network' })
      test.speech.recognition.onend!()
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(test.speech.starts).toBe(before)
      await vi.advanceTimersByTimeAsync(1)
      expect(test.speech.starts).toBe(before + 1)
    }
    for (const wait of [500, 1000, 2000, 4000]) await drop(wait)
    expect(test.handlers.error).not.toHaveBeenCalled()
    test.speech.hear('hallo du')
    await drop(500)
    // Recognition that ends without an error starts again at once.
    test.speech.recognition.onend!()
    await vi.advanceTimersByTimeAsync(150)
    expect(test.speech.starts).toBe(7)
  })
})

describe('a recognition that lags behind', () => {
  it('ends a turn only when it is also quiet, and not later than a few seconds', async () => {
    recognition = 'tinyasr'
    const test = await connected()
    recognition = 'browser'
    const loud = new Float32Array(640).fill(0.2)
    test.speech.hear('lege einen Termin an…')
    test.tiny!.record(loud)
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 100)
    test.tiny!.record(loud)
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 100)
    expect(test.turns).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(100)
    expect(test.turns).toHaveLength(1)
    await test.answer(done())

    // A room that never gets quiet does not hold the turn for ever.
    test.speech.hear('lege einen Termin an', 'morgen um zehn…')
    for (let time = 0; time < MAX_WAIT_MS + PAUSE_MS; time += 200) {
      test.tiny!.record(new Float32Array(640).fill(0.2))
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(test.turns[1]!.input).toEqual([words('morgen um zehn')])
  })
})

describe.each(['browser', 'tinyasr'] as const)('the dialogue rules with the recognition %s', (kind) => {
  beforeEach(() => { recognition = kind })
  afterEach(() => { recognition = 'browser' })

  it('treats words after a short pause as a continuation', async () => {
    const test = await connected()
    await test.say('was steht…')
    await test.answer(text('Meinst du '))
    test.speech.hear('was steht morgen an')
    await vi.advanceTimersByTimeAsync(PAUSE_MS)
    expect(test.turns[0]!.signal.aborted).toBe(true)
    expect(test.turns[1]!.input).toEqual([words('morgen an')])
  })

  describe('speaking', () => {
    it('starts with the first complete sentence and prefers a voice on the device', async () => {
      const test = await connected()
      await test.say('erzähl etwas')
      await test.answer(text('Am 3. Januar'))
      expect(test.speech.texts).toEqual([])
      await test.answer(text(' ist frei. Danach'))
      expect(test.speech.texts).toEqual(['Am 3. Januar ist frei.'])
      expect(test.speech.spoken[0]!.voice!.name).toBe('device')
      expect(test.handlers.state).toHaveBeenLastCalledWith('speaking')
      expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(false)
      await test.answer(text(' nicht'), done())
      test.speech.spokenToEnd()
      expect(test.speech.texts.at(-1)).toBe('Danach nicht')
      test.speech.spokenToEnd()
      expect(test.handlers.state).toHaveBeenLastCalledWith('listening')
    })

    const speaking = async () => {
      const test = await connected()
      await test.say('erzähl etwas')
      await test.answer(text('Es war einmal ein König. Er lebte lange. '))
      return test
    }

    it('stops for new words and says where it was interrupted', async () => {
      const test = await speaking()
      test.speech.hear('erzähl etwas', 'was steht…')
      expect(test.speech.synthesis.cancel).toHaveBeenCalled()
      expect(test.turns[0]!.signal.aborted).toBe(true)
      expect(test.handlers.state).toHaveBeenLastCalledWith('listening')
      test.speech.hear('erzähl etwas', 'was steht heute an')
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns[1]!.input).toEqual([
        { type: 'note', text: expect.stringContaining('"Es war einmal ein König."') }, words('was steht heute an'),
      ])
      expect(test.speech.texts).toEqual(['Es war einmal ein König.'])
    })

    it('ignores its own voice in the microphone', async () => {
      const test = await speaking()
      test.speech.hear('erzähl etwas', 'es war einmal ein König')
      await vi.advanceTimersByTimeAsync(5000)
      expect(test.speech.synthesis.cancel).not.toHaveBeenCalled()
      test.speech.hear('erzähl etwas', 'es war einmal ein König', 'ein König was steht heute an')
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns[1]!.input.at(-1)).toEqual(words('was steht heute an'))
    })

    it('ignores its own voice also when the recognition writes a time differently', async () => {
      // What TinyASR made of these answers: "und" and "Minuten" are in neither.
      for (const [said, heard] of [
        ['Um 15:15 Uhr ist ein Telefonat mit dem Jobcenter.', 'Um 15 Uhr und 15 Minuten ist ein Telefonat mit dem Jobcenter'],
        ['Ich habe den Termin am 3. Januar um 11:45 Uhr angelegt.', 'Ich habe den Termin am 3. Januar um 11 Uhr und 45 Minuten angelegt'],
      ] as const) {
        const test = await connected()
        await test.say('was steht an')
        await test.answer(text(`${said} `), done())
        test.speech.hear('was steht an', heard)
        await vi.advanceTimersByTimeAsync(PAUSE_MS)
        expect(test.speech.synthesis.cancel).not.toHaveBeenCalled()
        test.speech.spokenToEnd()
        await vi.advanceTimersByTimeAsync(5000)
        expect(test.turns).toHaveLength(1)
      }
    })

    it('still stops for new words after its own voice', async () => {
      const test = await speaking()
      test.speech.hear('erzähl etwas', 'es war einmal ein König nein lies mir morgen vor')
      expect(test.speech.synthesis.cancel).toHaveBeenCalled()
    })

    it('ignores a lone word, which is mostly noise, but not a stop word', async () => {
      const test = await speaking()
      test.speech.hear('erzähl etwas', 'ah')
      await vi.advanceTimersByTimeAsync(5000)
      expect(test.speech.synthesis.cancel).not.toHaveBeenCalled()
      expect(test.turns).toHaveLength(1)
      test.speech.hear('erzähl etwas', 'ah', 'Stopp')
      expect(test.speech.synthesis.cancel).toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      // "Stop" alone needs no answer.
      expect(test.turns).toHaveLength(1)
      expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(false)
    })

    const answered = async (answer: string) => {
      const test = await connected()
      await test.say('mach einen Termin')
      await test.answer(text(answer), done())
      test.speech.spokenToEnd()
      return test
    }

    it('keeps a quick reply that reuses words of the question', async () => {
      const test = await answered('Um 10 oder um 11 Uhr?')
      test.speech.hear('mach einen Termin', 'um 11')
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns[1]!.input).toEqual([words('um 11')])
    })

    it('drops the last words of the answer that arrive late, also before a reply', async () => {
      const test = await answered('Der Termin ist gelöscht.')
      test.speech.hear('mach einen Termin', 'ist gelöscht')
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns).toHaveLength(1)
      // The engine writes one text per session, so it does not repeat a word as the browser's results do.
      test.speech.hear('mach einen Termin', 'ist gelöscht', test.tiny ? 'und morgen' : 'gelöscht und morgen')
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns[1]!.input).toEqual([words('und morgen')])
    })

    it('ignores noise while the answer is awaited, but not a stop word', async () => {
      const test = await connected()
      await test.say('erzähl etwas')
      test.speech.hear('erzähl etwas', 'ah')
      await vi.advanceTimersByTimeAsync(5000)
      expect(test.turns).toHaveLength(1)
      expect(test.turns[0]!.signal.aborted).toBe(false)
      test.speech.hear('erzähl etwas', 'ah', 'stopp')
      expect(test.turns[0]!.signal.aborted).toBe(true)
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns).toHaveLength(1)
    })

    it('uses the preferred voice that the browser offers, otherwise the automatic one', async () => {
      for (const [de, name] of [[['phone', 'remote'], 'remote'], [['phone'], 'device']] as const) {
        const test = await connected({ browserVoices: { de: [...de], en: ['other'] } })
        await test.say('erzähl etwas')
        await test.answer(text('Es war einmal. '))
        expect(test.speech.spoken[0]!.voice!.name).toBe(name)
        expect(test.speech.spoken[0]!.lang).toBe('de-DE')
      }
    })

    it('changes to the automatic voice for the rest of the conversation when the preferred one fails', async () => {
      const test = await connected({ browserVoices: { de: ['remote'] } })
      await test.say('erzähl etwas')
      await test.answer(text('Eins. Zwei. Drei. '))
      test.speech.spoken[0]!.onerror!({} as never)
      test.speech.spokenToEnd()
      expect(test.speech.spoken.map(({ voice }) => voice!.name)).toEqual(['remote', 'device', 'device'])
      expect(test.handlers.error).not.toHaveBeenCalled()
    })

    it('ends when the automatic voice fails right after the preferred one', async () => {
      const test = await connected({ browserVoices: { de: ['remote'] } })
      await test.say('erzähl etwas')
      await test.answer(text('Eins. Zwei. '))
      test.speech.spoken[0]!.onerror!({} as never)
      test.speech.spoken[1]!.onerror!({} as never)
      expect(test.handlers.error).toHaveBeenCalledWith('no-voice', 'This browser could not speak the answer.')
    })

    it('ends when the browser cannot speak', async () => {
      const test = await speaking()
      test.speech.spoken[0]!.onerror!({} as never)
      expect(test.handlers.error).not.toHaveBeenCalled()
      test.speech.spoken[1]!.onerror!({} as never)
      expect(test.handlers.error).toHaveBeenCalledWith('no-voice', 'This browser could not speak the answer.')
    })
  })

  describe('turns', () => {
    it('sends results together, with words said meanwhile', async () => {
      const test = await connected()
      await test.say('zwei Dinge')
      await test.answer(done([call, { ...call, callId: 'c2' }]))
      expect(test.handlers.toolCalls).toHaveBeenCalledWith([call, { ...call, callId: 'c2' }])
      test.speech.hear('zwei Dinge', 'und noch etwas')
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns).toHaveLength(1)
      test.connection.sendToolResult('c1', 1)
      test.connection.sendToolResult('c2', 2)
      test.connection.requestReply()
      expect(test.turns[1]!.input).toEqual([
        { type: 'result', callId: 'c1', output: 1 }, { type: 'result', callId: 'c2', output: 2 }, words('und noch etwas'),
      ])
    })

    it('does not lose results when the user speaks before they were accepted', async () => {
      const test = await connected({ accept: false })
      await test.say('ein Termin')
      test.turns[0]!.accept()
      await test.answer(done([call]))
      test.connection.sendToolResult('c1', 'saved')
      test.connection.requestReply()
      test.speech.hear('ein Termin', 'und morgen auch')
      await vi.advanceTimersByTimeAsync(PAUSE_MS)
      expect(test.turns[1]!.signal.aborted).toBe(true)
      expect(test.turns[2]!.input).toEqual([{ type: 'result', callId: 'c1', output: 'saved' }, words('und morgen auch')])
      expect(test.handlers.error).not.toHaveBeenCalled()
    })

    it('sends a note after the running answer', async () => {
      const test = await connected()
      await test.say('hallo du')
      test.connection.notify('Confirmed.')
      test.connection.requestReply()
      expect(test.turns).toHaveLength(1)
      await test.answer(done())
      expect(test.turns[1]!.input).toEqual([{ type: 'note', text: 'Confirmed.' }])
    })

    it('reports the limit, a failure with its reason, and a lost connection', async () => {
      const limited = await connected()
      await limited.say('hallo du')
      await limited.answer(text('Hallo.'), done([], true))
      expect(limited.handlers.limit).toHaveBeenCalled()

      const refused = await connected({ accept: false })
      await refused.say('hallo du')
      refused.turns[0]!.fail(new ApiError(409, 'limit_reached', ''))
      await flush()
      expect(refused.handlers.limit).toHaveBeenCalled()
      expect(refused.handlers.error).not.toHaveBeenCalled()

      const failed = await connected()
      await failed.say('hallo du')
      await failed.answer({ type: 'error', message: 'Claude is overloaded.' })
      expect(failed.handlers.error).toHaveBeenCalledWith('turn-failed', 'Claude is overloaded.')

      const lost = await connected()
      await lost.say('hallo du')
      lost.turns[0]!.end()
      await flush()
      expect(lost.handlers.error).toHaveBeenCalledWith('turn-lost')

      const offline = await connected({ accept: false })
      await offline.say('hallo du')
      offline.turns[0]!.fail(new TypeError('Failed to fetch'))
      await flush()
      expect(offline.handlers.error).toHaveBeenCalledWith('turn-lost')

      const rejected = await connected({ accept: false })
      await rejected.say('hallo du')
      rejected.turns[0]!.fail(new ApiError(409, 'no_turns', 'Not possible.'))
      await flush()
      expect(rejected.handlers.error).toHaveBeenCalledWith('turn-refused', 'Not possible.')
    })

    it('stops everything when closed', async () => {
      const test = await connected()
      await test.say('hallo du')
      test.connection.close()
      expect(test.turns[0]!.signal.aborted).toBe(true)
      if (test.tiny) {
        expect(test.tiny.worker.terminate).toHaveBeenCalled()
        expect(test.tiny.microphone.stop).toHaveBeenCalled()
        expect(test.tiny.hardware.release).toHaveBeenCalled()
      } else {
        expect(test.speech.recognition.abort).toHaveBeenCalled()
        test.speech.recognition.onend!()
        await vi.advanceTimersByTimeAsync(1000)
        expect(test.speech.starts).toBe(1)
      }
      expect(test.handlers.error).not.toHaveBeenCalled()
    })
  })
})

describe('text helpers', () => {
  it('split sentences and remove the echo', () => {
    expect(withoutLateEcho('um 11', 'Um 10 oder um 11 Uhr?')).toBe('um 11')
    expect(withoutLateEcho('11 Uhr bitte', 'Um 10 oder um 11 Uhr?')).toBe('bitte')
    expect(takeSentences('Eins. Zwei! Dr', false)).toEqual({ sentences: ['Eins.', 'Zwei!'], rest: 'Dr' })
    expect(takeSentences('...', true)).toEqual({ sentences: [], rest: '' })
    expect(withoutEcho('ein König stop bitte', 'Es war ein König.')).toBe('stop bitte')
  })

  it('read the event stream across chunk borders', async () => {
    const chunks = ['data: {"type":"text","te', 'xt":"é"}\n\ndata: {"type":"done","calls":[],"limitReached":false}\n\n']
    const body = new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close() } })
    const send = vi.fn(async () => new Response(body))
    const events = []
    for await (const event of await voiceApi(() => 'token', send).turn('s1', [words('x')], new AbortController().signal)) events.push(event)
    expect(events).toEqual([text('é'), done()])
    expect(send).toHaveBeenCalledWith('/voice/api/sessions/s1/turns', expect.objectContaining({ body: '{"input":[{"type":"text","text":"x"}]}' }))
  })
})
