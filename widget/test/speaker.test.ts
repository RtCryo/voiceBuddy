import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api.ts'
import { Speaker } from '../src/speech/speaker.ts'
import { fakeAudio, fakeVoice, flush } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

function setup(seconds?: number) {
  const audio = fakeAudio()
  const voice = fakeVoice({ seconds })
  const events = { speaking: vi.fn(), failed: vi.fn() }
  return { audio, voice, events, speaker: new Speaker(audio.context, voice.speak, events) }
}

describe('speaker', () => {
  it('plays the sentences in order without a gap, and requests the next one early', async () => {
    const { audio, voice, events, speaker } = setup()
    speaker.say('Eins. Zwei. Drei. ')
    await flush()
    expect(voice.texts).toEqual(['Eins.'])
    voice.sentences[0]!.send(0.5)
    await flush()
    // The second one is requested while the first one is still being made, the third one is not.
    expect(voice.texts).toEqual(['Eins.', 'Zwei.'])
    voice.sentences[1]!.send(1)
    await flush()
    expect(audio.sources).toHaveLength(1)
    voice.sentences[0]!.send(0.5)
    voice.sentences[0]!.end()
    voice.sentences[1]!.end()
    await flush()
    const starts = audio.sources.map(({ at }) => at - audio.sources[0]!.at)
    expect(starts).toEqual([0, expect.closeTo(0.5), expect.closeTo(1)])
    await pass(500)
    expect(speaker.sentence).toBe('Eins.')
    await pass(700)
    expect(speaker.sentence).toBe('Zwei.')
    expect(voice.texts).toEqual(['Eins.', 'Zwei.', 'Drei.'])
    voice.sentences[2]!.send(1)
    voice.sentences[2]!.end()
    await pass(500)
    expect(audio.sources[3]!.at - audio.sources[0]!.at).toBeCloseTo(2)
    expect(events.speaking.mock.calls).toEqual([[true]])
    await pass(1500)
    expect(events.speaking.mock.calls).toEqual([[true], [false]])
    expect(speaker.answering).toBe(false)
  })

  it('counts a sentence as heard with the delay of the output', async () => {
    const { audio, speaker } = setup(1)
    Object.assign(audio.context, { outputLatency: 0.3 })
    speaker.say('Eins. ')
    await pass(350)
    expect(speaker.sentence).toBeUndefined()
    await pass(100)
    expect(speaker.sentence).toBe('Eins.')
    await pass(940)
    expect(speaker.sentence).toBe('Eins.')
    await pass(100)
    expect(speaker.sentence).toBeUndefined()
    expect(speaker.heardSince(performance.now() - 200)).toBe('Eins.')
    expect(speaker.heardSince(performance.now())).toBe('')
  })

  it('joins samples that two pieces split', async () => {
    const { audio, speaker } = setup()
    const pieces = [[1], [2, 3], [4, 5, 6]].map((bytes) => new Uint8Array(bytes))
    const stream = new ReadableStream<Uint8Array>({ start(own) { for (const piece of pieces) own.enqueue(piece); own.close() } })
    const own = new Speaker(audio.context, async () => stream, { speaking: vi.fn(), failed: vi.fn() })
    own.say('Eins. ')
    await flush()
    expect(audio.sources.map(({ seconds }) => Math.round(seconds * 24_000))).toEqual([1, 2])
    speaker.stop()
  })

  it('stops sound and requests at once, and ignores what comes later', async () => {
    const { audio, voice, events, speaker } = setup()
    speaker.say('Eins. Zwei. Drei. Und')
    await flush()
    const [first] = voice.sentences
    first!.send(1)
    await pass(300)
    speaker.silence()
    expect(audio.sources[0]!.stop).toHaveBeenCalled()
    expect(voice.sentences.map(({ signal }) => signal.aborted)).toEqual([true, true])
    expect(speaker.sentence).toBeUndefined()
    expect(events.speaking).toHaveBeenLastCalledWith(false)
    await pass(10_000)
    expect(audio.sources).toHaveLength(1)
    expect(events.failed).not.toHaveBeenCalled()
    // The next answer does not wait for anything.
    speaker.say('Vier. ')
    await flush()
    expect(voice.texts).toEqual(['Eins.', 'Zwei.', 'Vier.'])
  })

  it('fails when a sentence takes more than five seconds and nothing else is heard', async () => {
    const { voice, events, speaker } = setup()
    speaker.say('Eins. Zwei. ')
    await pass(4900)
    voice.sentences[0]!.send(6)
    voice.sentences[0]!.end()
    // While the first one is heard, the second one may take its time.
    await pass(10_900)
    expect(events.failed).not.toHaveBeenCalled()
    await pass(300)
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('speech-slow')
  })

  it('names a failure, but tries again after a weak network or a busy service', async () => {
    const weak = setup(1)
    weak.voice.speak.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new ApiError(429, 'busy', ''))
    weak.speaker.say('Eins. ')
    await pass(1000)
    expect(weak.voice.texts).toEqual(['Eins.'])
    expect(weak.events.failed).not.toHaveBeenCalled()

    for (const [error, code] of [[new ApiError(503, 'speech-unavailable', ''), 'speech-unavailable'], [new ApiError(502, 'speech-failed', ''), 'speech-failed']] as const) {
      const test = setup()
      test.voice.speak.mockRejectedValueOnce(error)
      test.speaker.say('Eins. ')
      await flush()
      expect(test.events.failed).toHaveBeenCalledExactlyOnceWith(code)
    }

    const broken = setup()
    broken.speaker.say('Eins. ')
    await flush()
    broken.voice.sentences[0]!.send(1)
    broken.voice.sentences[0]!.fail(new TypeError('network error'))
    await flush()
    expect(broken.events.failed).toHaveBeenCalledExactlyOnceWith('speech-failed')
  })

  it('goes on after a sentence without sound', async () => {
    const { voice, events, speaker } = setup()
    speaker.say('Eins. Zwei. ')
    await flush()
    voice.sentences[0]!.end()
    await flush()
    voice.sentences[1]!.end()
    await flush()
    expect(voice.texts).toEqual(['Eins.', 'Zwei.'])
    expect(events.speaking.mock.calls).toEqual([[true], [false]])
  })
})
