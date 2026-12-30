import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api.ts'
import { ServiceRecognizer } from '../src/speech/service-recognizer.ts'
import { fakeEar, fakeMicrophone } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

async function listening() {
  const microphone = fakeMicrophone()
  const ear = fakeEar()
  const recognizer = new ServiceRecognizer(microphone.open, ear.hear)
  const events = { result: vi.fn(), open: vi.fn(), failed: vi.fn() }
  await recognizer.start(events)
  return { microphone, ear, recognizer, events }
}

/** The numbers of the blocks in the pieces that were sent. */
const blocks = (pieces: { sound: Uint8Array }[]) =>
  pieces.flatMap(({ sound }) => [...new Int16Array(sound.slice().buffer)].filter((_, index) => index % 640 === 0))
const upTo = (last: number) => Array.from({ length: last }, (_, index) => index + 1)

describe('recording', () => {
  it('sends all sound in order, in numbered pieces of about 150 ms', async () => {
    const { ear, recognizer } = await listening()
    recognizer.send()
    await pass(15_000)
    expect(ear.pieces.map(({ number }) => number)).toEqual(upTo(ear.pieces.length))
    expect(ear.pieces.length).toBeGreaterThan(80)
    expect(ear.pieces.length).toBeLessThan(105)
    const sent = blocks(ear.pieces)
    expect(sent).toEqual(upTo(sent.length))
    expect(sent.length).toBeGreaterThan(368)
  })

  it('keeps one recording through a long silence', async () => {
    const { microphone, recognizer, events } = await listening()
    recognizer.send()
    await pass(15_000)
    expect(microphone.open).toHaveBeenCalledOnce()
    expect(microphone.stop).not.toHaveBeenCalled()
    expect(events.result).not.toHaveBeenCalled()
    expect(events.failed).not.toHaveBeenCalled()
  })

  it('keeps what is said before the session is open, and sends nothing until then', async () => {
    const { ear, recognizer } = await listening()
    await pass(2000)
    expect(ear.pieces).toHaveLength(0)
    recognizer.send()
    await pass(300)
    const sent = blocks(ear.pieces)
    expect(sent).toEqual(upTo(sent.length))
    expect(sent.length).toBeGreaterThanOrEqual(50)
    // A product's proxy would write a larger body to its disk.
    expect(Math.max(...ear.pieces.map(({ sound }) => sound.length))).toBeLessThanOrEqual(16_000)
  })

  it('has one request open at a time', async () => {
    const { ear, recognizer } = await listening()
    let running = 0
    let most = 0
    const answer = ear.hear.getMockImplementation()!
    ear.hear.mockImplementation(async (...args) => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => { setTimeout(resolve, 700) })
      running--
      return answer(...args)
    })
    recognizer.send()
    await pass(5000)
    expect(most).toBe(1)
    const sent = blocks(ear.pieces)
    expect(sent).toEqual(upTo(sent.length))
    expect(sent.length).toBeGreaterThan(70)
  })

  it('sends a lost piece again with its number, and ends after five seconds without the network', async () => {
    const { ear, recognizer, events } = await listening()
    recognizer.send()
    await pass(1000)
    const last = ear.pieces.at(-1)!.number
    ear.state.error = new TypeError('Failed to fetch')
    await pass(2000)
    ear.state.error = undefined
    await pass(1000)
    expect(new Set(ear.pieces.map(({ number }) => number)).size).toBe(ear.pieces.at(-1)!.number)
    expect(ear.pieces.filter(({ number }) => number === last + 1).length).toBeGreaterThan(5)
    expect(events.failed).not.toHaveBeenCalled()
    ear.state.error = new TypeError('Failed to fetch')
    await pass(5500)
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('connection-lost')
  })

  it('stops the microphone and the requests at every end', async () => {
    for (const end of ['stop', 'failure', 'lost'] as const) {
      const { ear, recognizer, events, microphone } = await listening()
      recognizer.send()
      await pass(500)
      if (end === 'stop') recognizer.stop()
      if (end === 'failure') ear.state.error = new ApiError(503, 'speech-unavailable', '')
      if (end === 'lost') microphone.lose()
      await pass(200)
      const { length } = ear.pieces
      await pass(1000)
      expect(ear.pieces).toHaveLength(length)
      expect(microphone.stop).toHaveBeenCalledOnce()
      expect(events.failed.mock.calls).toEqual({ stop: [], failure: [['speech-unavailable']], lost: [['audio-capture']] }[end])
      expect(ear.hear.mock.lastCall![2].aborted).toBe(true)
    }
  })

  it('releases a microphone that opens after the end', async () => {
    const microphone = fakeMicrophone()
    const recognizer = new ServiceRecognizer(microphone.open, fakeEar().hear)
    const started = recognizer.start({ result: vi.fn(), open: vi.fn(), failed: vi.fn() })
    recognizer.stop()
    await started
    expect(microphone.stop).toHaveBeenCalled()
  })
})

describe('results', () => {
  it('come with the time at which their phrase began', async () => {
    const { ear, recognizer, events } = await listening()
    recognizer.send()
    await pass(1000)
    const now = performance.now()
    const began = ear.begins()
    await pass(1000)
    expect(events.open.mock.calls.at(-1)).toEqual([true])
    ear.text('Hallo', began, { final: false })
    await pass(200)
    ear.text('Hallo zusammen', began, { nearby: true })
    await pass(200)
    expect(events.result.mock.calls.map(([result]) => result)).toMatchObject([
      { phrase: 1, nearby: false, echo: false, text: 'Hallo', final: false }, { phrase: 1, nearby: true, echo: false, text: 'Hallo zusammen', final: true },
    ])
    const { startedAt } = events.result.mock.lastCall![0]
    expect(Math.abs(startedAt - now)).toBeLessThan(200)
    expect(events.open.mock.calls.at(-1)).toEqual([false])
  })

  it('are complete once everything recorded so far has been examined', async () => {
    const { ear, recognizer } = await listening()
    recognizer.send()
    await pass(1000)
    ear.state.examined = ear.pieces.at(-1)!.number
    const done = vi.fn()
    await pass(200)
    void recognizer.examined().then(done)
    await pass(2000)
    expect(done).not.toHaveBeenCalled()
    ear.state.examined = undefined
    await pass(200)
    expect(done).toHaveBeenCalled()
    void recognizer.examined().then(done)
    recognizer.stop()
    await pass(0)
    expect(done).toHaveBeenCalledTimes(2)
  })

  it('that take more than five seconds end the conversation', async () => {
    const { ear, recognizer, events } = await listening()
    recognizer.send()
    await pass(1000)
    ear.state.examined = ear.pieces.at(-1)!.number
    await pass(4800)
    expect(events.failed).not.toHaveBeenCalled()
    await pass(700)
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('speech-slow')
  })
})
