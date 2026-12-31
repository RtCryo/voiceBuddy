import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolCall, TurnEvent, TurnInput } from '../../shared/types.ts'
import { ApiError, voiceApi } from '../src/api.ts'
import { claudeConnection } from '../src/provider/claude.ts'
import { news, takeSentences, withoutLateEcho } from '../src/speech/text.ts'
import type { ConnectionEvents } from '../src/provider/types.ts'
import { fakeAudio, fakeEar, fakeMicrophone, fakeVoice, flush } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const call: ToolCall = { callId: 'c1', name: 'a__b', arguments: '{}' }

/** A turn as the test sees it: what was sent, and a way to answer it. */
type Turn = { input: TurnInput[]; signal: AbortSignal; accept(): void; send(event: TurnEvent): void; end(): void; fail(error: unknown): void }

/** Sentences sound for two seconds each. */
const SENTENCE_MS = 2000

async function connected(options: { accept?: boolean; awaiting?: () => boolean } = {}) {
  const audio = fakeAudio()
  const voice = fakeVoice({ seconds: SENTENCE_MS / 1000 })
  const ear = fakeEar()
  const microphone = fakeMicrophone()
  const handlers = {
    state: vi.fn(), userSpeaking: vi.fn(), said: vi.fn(), decided: vi.fn((_startedAt: number, _confirm: boolean) => false), objected: vi.fn(), toolCalls: vi.fn(), usage: vi.fn(), limit: vi.fn(), error: vi.fn(),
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
    language: 'de-DE', audio: audio.context, hear: ear.hear, speak: voice.speak, turn, awaitingAnswer: () => options.awaiting?.() ?? false,
  }, () => microphone.open)
  const open = vi.fn(async () => ({ type: 'text-turns' }) as const)
  await connection.connect({} as MediaStream, open)
  await pass(200)
  /** A whole phrase, from its beginning to its text. */
  const say = async (words: string, phrase: { nearby?: boolean; echo?: boolean } = {}) => {
    const began = ear.begins()
    await pass(300)
    ear.text(words, began, phrase)
    await pass(200)
  }
  const answer = async (...events: TurnEvent[]) => {
    for (const event of events) turns.at(-1)!.send(event)
    await flush()
  }
  return { audio, voice, ear, microphone, handlers, turns, connection, open, say, answer }
}
const text = (value: string): TurnEvent => ({ type: 'text', text: value })
const done = (calls: ToolCall[] = [], limitReached = false): TurnEvent => ({ type: 'done', calls, limitReached })
const words = (value: string): TurnInput => ({ type: 'text', text: value })

describe('listening', () => {
  it('sends a turn for a final text only, and reports the open phrase long before', async () => {
    const test = await connected()
    expect(test.open).toHaveBeenCalledWith({ type: 'text-turns', language: 'de-DE' })
    const began = test.ear.begins()
    await pass(200)
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(true)
    test.ear.text('was steht', began, { final: false })
    await pass(2000)
    expect(test.turns).toHaveLength(0)
    test.ear.text('was steht morgen an', began)
    await pass(200)
    expect(test.turns.map((turn) => turn.input)).toEqual([[words('was steht morgen an')]])
  })

  it('reports noise as closed, without a turn', async () => {
    const test = await connected()
    test.ear.begins()
    await pass(500)
    test.ear.ends()
    await pass(200)
    expect(test.handlers.userSpeaking.mock.calls).toEqual([[true], [false]])
    expect(test.turns).toHaveLength(0)
    expect(test.handlers.state).not.toHaveBeenCalled()
  })

  it('records before the session is open, and opens none when that fails', async () => {
    const microphone = fakeMicrophone()
    microphone.open.mockRejectedValueOnce(new Error('no worklet'))
    const open = vi.fn()
    const connection = claudeConnection({ state: vi.fn() } as never, {
      language: 'de-DE', audio: fakeAudio().context, hear: vi.fn(), speak: vi.fn(), turn: vi.fn(), awaitingAnswer: () => false,
    }, () => microphone.open)
    await expect(connection.connect({} as MediaStream, open)).rejects.toThrow()
    expect(open).not.toHaveBeenCalled()
  })

  it('names why speech fails', async () => {
    for (const [code, message] of [['speech-unavailable', 'not available at the moment'], ['speech-failed', 'failed']] as const) {
      const hearing = await connected()
      hearing.ear.state.error = new ApiError(503, code, '')
      await pass(300)
      expect(hearing.handlers.error).toHaveBeenCalledExactlyOnceWith(code, expect.stringContaining(message))
      const speaking = await connected()
      speaking.voice.speak.mockRejectedValueOnce(new ApiError(503, code, ''))
      await speaking.say('erzähl etwas')
      await speaking.answer(text('Es war einmal. '))
      expect(speaking.handlers.error).toHaveBeenCalledExactlyOnceWith(code, expect.stringContaining(message))
    }
    const slow = await connected()
    slow.ear.state.examined = 1
    await pass(6000)
    expect(slow.handlers.error).toHaveBeenCalledExactlyOnceWith('speech-slow', 'The homeBuddy computer is too slow at the moment.')
  })
})

describe('speaking', () => {
  it('lets a text come late while something is being heard, but not after it', async () => {
    const test = await connected()
    await test.say('erzähl etwas')
    await test.answer(text('Es war einmal. Er lebte lange. Und noch länger. Dann kam ein anderer.'), done())
    await pass(200)
    test.ear.state.examined = 1
    await pass(7500)
    expect(test.handlers.error).not.toHaveBeenCalled()
    await pass(6000)
    expect(test.handlers.error).toHaveBeenCalledExactlyOnceWith('speech-slow', expect.anything())
  })

  it('starts with the first complete sentence', async () => {
    const test = await connected()
    await test.say('erzähl etwas')
    await test.answer(text('Am 3. Januar'))
    expect(test.voice.texts).toEqual([])
    await test.answer(text(' ist frei. Danach'))
    expect(test.voice.texts).toEqual(['Am 3. Januar ist frei.'])
    expect(test.handlers.state).toHaveBeenLastCalledWith('speaking')
    await test.answer(text(' nicht'), done())
    expect(test.voice.texts).toEqual(['Am 3. Januar ist frei.', 'Danach nicht'])
    await pass(2 * SENTENCE_MS)
    expect(test.handlers.state).toHaveBeenLastCalledWith('speaking')
    await pass(200)
    expect(test.handlers.state).toHaveBeenLastCalledWith('listening')
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(false)
  })

  const FIRST = 'Es war einmal ein alter König.'
  const speaking = async () => {
    const test = await connected()
    await test.say('erzähl etwas')
    await test.answer(text(`${FIRST} Er lebte lange. `), done())
    await pass(300)
    const stopped = () => test.handlers.state.mock.lastCall![0] === 'listening'
    return { ...test, stopped }
  }

  it('stops for provisional words and says where it was interrupted', async () => {
    const test = await speaking()
    const began = test.ear.begins()
    await pass(300)
    expect(test.stopped()).toBe(false)
    test.ear.text('was steht heu', began, { final: false })
    await pass(200)
    expect(test.stopped()).toBe(true)
    expect(test.audio.sources[0]!.stop).toHaveBeenCalled()
    expect(test.turns).toHaveLength(1)
    test.ear.text('was steht heute an', began)
    await pass(200)
    expect(test.turns[1]!.input).toEqual([
      { type: 'note', text: expect.stringContaining(`"${FIRST}"`) }, words('was steht heute an'),
    ])
  })

  it('ignores its own voice in the microphone, also when it is garbled', async () => {
    const test = await speaking()
    const began = test.ear.begins()
    await pass(500)
    test.ear.text('Es war einmal ein altes Kön', began, { final: false })
    await pass(2800)
    expect(test.stopped()).toBe(false)
    test.ear.text('Es war einmal ein alter Königin. Er lebte lang.', began)
    await pass(3000)
    expect(test.stopped()).toBe(true)
    expect(test.turns).toHaveLength(1)
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(false)
  })

  it('speaks a long answer to its end while the loudspeaker is heard all the time', async () => {
    const answer = 'Am Montag ist der Zahnarzt. Am Dienstag kommt die Großmutter. Am Mittwoch ist Fußball. Am Freitag fahren alle weg.'
    const test = await connected()
    await test.say('was steht an')
    await test.answer(text(`${answer} `), done())
    const began = test.ear.begins()
    await pass(9000)
    expect(test.voice.texts).toHaveLength(4)
    test.ear.text(answer, began)
    await pass(1000)
    expect(test.turns).toHaveLength(1)
  })

  it('takes the words of the user out of those of the loudspeaker', async () => {
    const test = await speaking()
    await test.say('es war einmal ein König nein lies mir morgen vor')
    expect(test.stopped()).toBe(true)
    expect(test.turns[1]!.input.at(-1)).toEqual(words('nein lies mir morgen vor'))
  })

  it('ignores a lone word, which is mostly noise', async () => {
    const test = await speaking()
    await test.say('ah')
    await test.say('Garten')
    expect(test.stopped()).toBe(false)
    expect(test.turns).toHaveLength(1)
  })

  it('stops for a stop word alone, without a turn', async () => {
    for (const [word, nearby] of [['Stopp', false], ['Стоп.', false], ['Scope', true], ['Stop. Ein alter König.', true]] as const) {
      const test = await speaking()
      await test.say(word, { nearby })
      expect(test.stopped(), word).toBe(true)
      expect(test.turns).toHaveLength(1)
      await pass(5000)
      expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(false)
      // Somebody who is not sure repeats it.
      await test.say('Stopp')
      expect(test.turns).toHaveLength(1)
      // The next turn still says where.
      await test.say('was steht heute an')
      expect(test.turns[1]!.input).toHaveLength(2)
    }
  })

  it('makes no turn of what is left of a stopped answer', async () => {
    const test = await speaking()
    const word = test.ear.begins()
    await pass(300)
    const rest = test.ear.begins()
    test.ear.text('Стоп.', word, { nearby: true })
    await pass(200)
    expect(test.stopped()).toBe(true)
    test.ear.text('Продолжение следует...', rest, { echo: true })
    await pass(200)
    expect(test.turns).toHaveLength(1)
    // Without an answer nothing can be its echo.
    await pass(2000)
    await test.say('was steht heute an', { echo: true })
    expect(test.turns).toHaveLength(2)
  })

  it('takes no word for a stop word that only resembles one, unless it was spoken nearby', async () => {
    const test = await speaking()
    await test.say('Scope')
    expect(test.stopped()).toBe(false)
  })

  it('does not make a turn of a stop word whose text comes after the answer', async () => {
    const test = await speaking()
    await pass(3300)
    const began = test.ear.begins()
    await pass(1500)
    expect(test.stopped()).toBe(true)
    test.ear.text('Стоп', began)
    await pass(200)
    expect(test.turns).toHaveLength(1)
  })

  const answered = async (answer: string) => {
    const test = await connected()
    await test.say('mach einen Termin')
    await test.answer(text(answer), done())
    await pass(SENTENCE_MS + 150)
    expect(test.handlers.state).toHaveBeenLastCalledWith('listening')
    return test
  }

  it('keeps a quick reply that reuses words of the question', async () => {
    const test = await answered('Um 10 oder um 11 Uhr?')
    await test.say('um 11')
    expect(test.turns[1]!.input).toEqual([words('um 11')])
    const other = await answered('Am Dienstag oder am Mittwoch?')
    await other.say('Dienstag')
    expect(other.turns[1]!.input).toEqual([words('Dienstag')])
  })

  it('takes a short yes, also on a loudspeaker', async () => {
    const test = await connected()
    await test.say('mach einen Termin')
    await test.answer(text('Soll ich den Termin am Mittwoch anlegen?'), done())
    const echo = test.ear.begins()
    await pass(1000)
    test.ear.text('Soll ich den Termin am Mitt', echo, { final: false })
    await pass(SENTENCE_MS)
    test.ear.text('Soll ich den Termin am Mittwoch anlegen?', echo)
    await pass(300)
    expect(test.turns).toHaveLength(1)
    await test.say('Ja.')
    expect(test.turns[1]!.input).toEqual([words('Ja.')])
  })

  it('drops the end of the answer that arrives late, also before a reply', async () => {
    const test = await answered('Der Termin ist gelöscht.')
    await test.say('ist gelöst')
    expect(test.turns).toHaveLength(1)
    const other = await answered('Der Termin ist gelöscht.')
    await other.say('ist gelöscht und morgen')
    expect(other.turns[1]!.input).toEqual([words('und morgen')])
  })

  it('ignores noise while the answer is awaited, but not a stop word', async () => {
    const test = await connected()
    await test.say('erzähl etwas')
    await test.say('ah')
    expect(test.turns).toHaveLength(1)
    expect(test.turns[0]!.signal.aborted).toBe(false)
    await test.say('stopp')
    expect(test.turns[0]!.signal.aborted).toBe(true)
    expect(test.turns).toHaveLength(1)
  })

  it('replaces an answer that has not begun when the user goes on speaking', async () => {
    const test = await connected()
    await test.say('was steht')
    await test.answer(text('Meinst du '))
    await test.say('morgen Abend an')
    expect(test.turns[0]!.signal.aborted).toBe(true)
    expect(test.turns[1]!.input).toEqual([words('morgen Abend an')])
  })
})

describe('turns', () => {
  it('sends results together, with words said meanwhile', async () => {
    const test = await connected()
    await test.say('zwei Dinge')
    await test.answer(done([call, { ...call, callId: 'c2' }]))
    expect(test.handlers.toolCalls).toHaveBeenCalledWith([call, { ...call, callId: 'c2' }])
    await test.say('und noch etwas')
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
    await test.say('und morgen auch')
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
    expect(test.microphone.stop).toHaveBeenCalled()
    const { length } = test.ear.pieces
    await pass(1000)
    expect(test.ear.pieces).toHaveLength(length)
    expect(test.handlers.error).not.toHaveBeenCalled()
  })
})
describe('text helpers', () => {
  it('split sentences and remove the echo', () => {
    expect(withoutLateEcho('um 11', 'Um 10 oder um 11 Uhr?')).toBe('um 11')
    expect(withoutLateEcho('11 Uhr bitte', 'Um 10 oder um 11 Uhr?')).toBe('bitte')
    // A short word that lost a letter is still the echo, but an answer is not.
    expect(withoutLateEcho('Вс ли верно?', 'Всё ли верно?')).toBe('')
    expect(withoutLateEcho('Да, верно', 'Всё ли верно?')).toBe('Да, верно')
    expect(withoutLateEcho('Не верно', 'Всё ли верно?')).toBe('Не верно')
    expect(withoutLateEcho('Ні, вірно', 'Чи вірно?')).toBe('Ні, вірно')
    expect(withoutLateEcho('No right', 'So right?')).toBe('No right')
    expect(takeSentences('Eins. Zwei! Dr', false)).toEqual({ sentences: ['Eins.', 'Zwei!'], rest: 'Dr' })
    expect(takeSentences('...', true)).toEqual({ sentences: [], rest: '' })
    const long = `Am Montag, ${'dann noch etwas, '.repeat(20)}und Schluss.`
    const { sentences } = takeSentences(long, true)
    expect(Math.max(...sentences.map((sentence) => sentence.length))).toBeLessThanOrEqual(200)
    expect(sentences.join(' ')).toBe(long)
    expect(Math.max(...takeSentences('x'.repeat(1500), true).sentences.map((sentence) => sentence.length))).toBeLessThanOrEqual(200)
  })

  // The first two answers and most texts are from the trials with the main tablet.
  const week = 'На следующей неделе у вас шесть встреч. В понедельник в девять утра приём у стоматолога. Во вторник в восемнадцать часов родительское собрание в школе.'
  const trip = 'Я нашла три свободных окна для поездки к бабушке. Первое окно в субботу с десяти утра до двух часов дня. Второе окно в воскресенье после обеда, но тогда придётся перенести бассейн.'
  it.each([
    ['На следующей неделе у вас 6 встреч. Понедельник, в 9 утра, приему стамодей.', week, false, ''],
    ['На следующей неделе у вас шесть встреч в понедельник в девять утра к приему стоматолога.', week, true, ''],
    ['Во вторник восемнадцать.', week, true, ''],
    ['И свободных окна для поездки к бабушке. Первое окно в субботу с десять.', trip, true, ''],
    ['Ну так', trip, false, ''],
    ['Но тогда придет.', trip, true, ''],
    ['Первое окно в субботу подожди, перенеси это на пятницу', trip, true, 'подожди, перенеси это на пятницу'],
    ['Первое окно Стоп.', trip, true, 'Стоп.'],
    ['Первое окно в субботу а что у нас сегодня вечером', trip, true, 'сегодня вечером'],
    ['Первое окно Стоп. В субботу с десяти утра', trip, true, 'Стоп.'],
    ['Стоп, в 6 поставь встречу', trip, true, 'Стоп, в 6 поставь встречу'],
    ['Стоп, отмена', trip, true, 'Стоп, отмена'],
  ])('find what the user said over the assistant: %s', (heard, spoken, final, expected) => {
    const found = news(heard, spoken, { final, nearby: false })
    if (expected === 'сегодня вечером') expect(found).toContain(expected)
    else expect(found).toBe(expected)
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

describe('answers to a review', () => {
  const QUESTION = 'Ich habe den Termin vorbereitet. Ist das so richtig?'
  /** The assistant asks, and `awaiting` says that a review is open. */
  async function asking(question = QUESTION) {
    const review = { open: true }
    const test = await connected({ awaiting: () => review.open })
    review.open = false
    await test.say('mach einen Termin')
    await test.answer(text(`${question} `), done())
    review.open = true
    await pass(300)
    const last = () => test.turns.at(-1)!.input.at(-1)
    return { ...test, review, last }
  }
  const afterwards = async (question?: string) => {
    const test = await asking(question)
    await pass(2 * SENTENCE_MS + 1000)
    return test
  }

  it.each([['нет', false], ['no', false], ['Да.', true], ['Ja', true], ['так', true], ['genau', true]] as const)('takes "%s" during the question, and stops speaking', async (word, nearby) => {
    const test = await asking()
    await test.say(word, { nearby })
    expect(test.handlers.state).toHaveBeenLastCalledWith('listening')
    expect(test.last()).toEqual(words(word))
    expect(test.handlers.said).toHaveBeenCalledTimes(2)
  })

  it.each(['Да.', 'Ja', 'Sure.'])('does not trust "%s" from afar during the question, but notices it', async (word) => {
    const test = await asking()
    await test.say(word)
    expect(test.turns).toHaveLength(1)
    expect(test.handlers.state).toHaveBeenLastCalledWith('speaking')
    expect(test.handlers.objected).toHaveBeenCalledExactlyOnceWith(true)
  })

  it.each(['Да.', 'Ja', 'нет', 'no'])('takes "%s" after the question', async (word) => {
    const test = await afterwards()
    await test.say(word)
    expect(test.last()).toEqual(words(word))
  })

  it('takes it also while the answer is awaited', async () => {
    const test = await connected({ awaiting: () => true })
    await test.say('mach einen Termin')
    await test.say('да')
    expect(test.turns[0]!.signal.aborted).toBe(true)
    expect(test.turns[1]!.input.at(-1)).toEqual(words('да'))
  })

  it.each([
    ['the assistant\'s own word', 'vorbereitet', {}],
    ['a misheard rest of the assistant\'s sentence', 'vorbereitet да', {}],
    ['a longer rest beside one foreign word', 'Termin vorbereitet да', {}],
    ['what follows a voice nearby and is much quieter', 'да', { echo: true }],
  ] as const)('makes no answer of %s', async (_name, heard, phrase) => {
    const test = await asking()
    await test.say(heard, phrase)
    expect(test.turns).toHaveLength(1)
    expect(test.handlers.state).toHaveBeenLastCalledWith('speaking')
    expect(test.handlers.said).toHaveBeenCalledTimes(1)
  })

  it('does not take a word that the assistant has just said, also right after it', async () => {
    const test = await asking('Ja oder nein?')
    await pass(SENTENCE_MS - 400)
    await test.say('nein')
    expect(test.turns).toHaveLength(1)
    // Later it cannot be the loudspeaker.
    await pass(1000)
    await test.say('nein')
    expect(test.last()).toEqual(words('nein'))
  })

  it('takes the one word of the user out of a phrase spoken nearby', async () => {
    const test = await asking()
    await test.say('habe den Termin да', { nearby: true })
    expect(test.last()).toEqual(words('да'))
  })

  it.each(['нет, отмени', 'no, leave it', 'Nein, so nicht', 'cancel it'])('hears the refusal "%s" during the question', async (refusal) => {
    const test = await asking()
    await test.say(refusal)
    expect(test.last()).toEqual(words(refusal))
  })

  it('takes only the user\'s words of a refusal spoken nearby', async () => {
    const test = await asking()
    await test.say('habe den Termin nein danke', { nearby: true })
    expect(test.last()).toEqual(words('nein danke'))
  })

  it('waits for the final text', async () => {
    const test = await asking()
    const began = test.ear.begins()
    await pass(300)
    test.ear.text('нет', began, { final: false })
    await pass(200)
    expect(test.handlers.state).toHaveBeenLastCalledWith('speaking')
    expect(test.turns).toHaveLength(1)
    test.ear.text('нет', began)
    await pass(200)
    expect(test.turns).toHaveLength(2)
  })

  it('keeps the usual rules without a review', async () => {
    const test = await asking()
    test.review.open = false
    for (const word of ['да', 'ja', 'no']) await test.say(word)
    expect(test.turns).toHaveLength(1)
    expect(test.handlers.state).toHaveBeenLastCalledWith('speaking')
  })
})

describe('what no turn carries during a review', () => {
  const QUESTION = 'Ich habe den Termin vorbereitet. Ist das so richtig?'
  async function asking(question = QUESTION) {
    const review = { open: false }
    const test = await connected({ awaiting: () => review.open })
    await test.say('mach einen Termin')
    await test.answer(text(`${question} `), done())
    review.open = true
    await pass(300)
    return { ...test, review }
  }

  it.each(['Стоп.', 'Stopp', 'halt', 'Moment'])('reports a lone "%s", which only stops the assistant', async (word) => {
    const test = await asking()
    await test.say(word)
    expect(test.handlers.state).toHaveBeenLastCalledWith('listening')
    expect(test.turns).toHaveLength(1)
    expect(test.handlers.objected).toHaveBeenCalled()
  })

  it('reports one that is heard among the words of the assistant', async () => {
    const test = await asking()
    await test.say('Ich habe den Termin стоп')
    expect(test.turns).toHaveLength(1)
    expect(test.handlers.objected).toHaveBeenCalled()
  })

  it('reports a provisional stop whose final text never comes, or is not the user\'s', async () => {
    for (const final of ['never', 'echo'] as const) {
      const test = await asking()
      const began = test.ear.begins()
      await pass(300)
      test.ear.text('стоп', began, { final: false })
      await pass(200)
      expect(test.handlers.objected).not.toHaveBeenCalled()
      if (final === 'never') test.ear.ends()
      else test.ear.text('Ich habe den Termin vorbereitet', began)
      await pass(200)
      expect(test.turns).toHaveLength(1)
      expect(test.handlers.objected).toHaveBeenCalledOnce()
    }
  })

  it.each([
    ['the assistant\'s own words', 'Ich habe den Termin vorbereitet', {}],
    ['a stop word that the assistant says itself', 'Moment', {}],
    ['what follows a voice nearby and is much quieter', 'стоп', { echo: true }],
    ['a garbled rest beside words of the assistant', 'vorbereitet да', {}],
  ] as const)('reports nothing for %s', async (_name, heard, phrase) => {
    const test = await asking('Einen Moment, ich habe den Termin vorbereitet.')
    await test.say(heard, phrase)
    expect(test.handlers.objected).not.toHaveBeenCalled()
  })

  it.each([
    ['a short remark while the microphone has not picked up the assistant', 'leave it', {}],
    ['one spoken nearby', 'habe den Termin lieber so', { nearby: true }],
    ['a refusal among words of the assistant', 'habe den Termin nicht', {}],
  ] as const)('reports %s', async (_name, heard, phrase) => {
    const test = await asking()
    await test.say(heard, phrase)
    expect(test.turns).toHaveLength(1)
    expect(test.handlers.objected).toHaveBeenCalled()
  })

  it('reports no garbled remark once the loudspeaker is heard', async () => {
    const test = await asking()
    await test.say('Ich habe den Termin vorbereitet')
    await test.say('leave it')
    expect(test.handlers.objected).not.toHaveBeenCalled()
  })

  it('takes a stop in silence as a turn, and still reports it', async () => {
    const test = await asking()
    await pass(2 * SENTENCE_MS + 1000)
    await test.say('Стоп')
    expect(test.turns.at(-1)!.input.at(-1)).toEqual(words('Стоп'))
    expect(test.handlers.objected).toHaveBeenCalledOnce()
  })
})
