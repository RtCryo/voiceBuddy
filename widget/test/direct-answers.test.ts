// The widget itself asks about a review and takes a clear yes or no, with the real composed connection, the
// real dialogue rules, and a speech service that the test speaks for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SPEECH_VOICES } from '../../shared/speech.ts'
import type { Confirmation, ToolCall, TurnEvent, TurnInput } from '../../shared/types.ts'
import { ASK_AGAIN, ConversationController, REVIEW_SENTENCES } from '../src/conversation.ts'
import { claudeConnection } from '../src/provider/claude.ts'
import type { ConnectionEvents } from '../src/provider/types.ts'
import { afterQuestion, decisionOf } from '../src/speech/text.ts'
import { answer, config, confirmation as critical, fakeAudio, fakeEar, fakeMicrophone, fakes, fakeVoice, flush } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const review: Confirmation = {
  id: 'rev-1', kind: 'review', product: 'calendarbuddy', title: 'New appointment', items: [{ text: 'Meeting' }], danger: false, expiresInSeconds: 600,
}
const RU = REVIEW_SENTENCES.ru!
const waiting = { callId: 'c1', output: { status: 'awaiting_confirmation', message: 'Ask.' } }

type Reply = { text?: string; calls?: string[]; after?: Promise<void> }

async function open(shown: Confirmation = review, results: unknown[] = [waiting]) {
  const ear = fakeEar()
  const microphone = fakeMicrophone()
  const audio = fakeAudio()
  const voice = fakeVoice({ seconds: 1 })
  const replies: Reply[] = [{ text: 'OK' }]
  const turns: TurnInput[][] = []
  let events!: ConnectionEvents
  let next = 0
  const call = (name: string): ToolCall => ({ callId: `c${++next}`, name, arguments: '{}' })
  const world = fakes()
  world.api.config.mockResolvedValue({ ...config, speech: 'service', language: 'ru' })
  world.api.openSession.mockResolvedValue({ sessionId: 's1', provider: 'claude', connection: { type: 'text-turns' } } as never)
  const controller = new ConversationController(
    { contract: 1, product: 'calendarbuddy', getToken: () => 'token' },
    {
      ...world.deps,
      render: () => {},
      connect: async (_provider, handlers, options) => {
        events = handlers
        return claudeConnection(handlers, {
          ...options, audio: audio.context, hear: ear.hear, speak: voice.speak,
          turn: async (input) => {
            turns.push(input)
            const reply = replies.shift() ?? {}
            return (async function* (): AsyncGenerator<TurnEvent> {
              await reply.after
              if (reply.text) yield { type: 'text', text: reply.text }
              yield { type: 'done', calls: (reply.calls ?? []).map(call), limitReached: false }
            })()
          },
        }, () => microphone.open)
      },
    },
  )
  await controller.press()
  await pass(200)
  const propose = async (confirmation: Confirmation, ...names: string[]) => {
    world.api.toolCalls.mockResolvedValueOnce(answer({ confirmation, results: results as never }))
    events.toolCalls(names.map(call))
    await flush()
  }
  await propose(shown, ...results.map((_, index) => `calendarbuddy__tool_${index}`))
  const say = async (text: string, options: { nearby?: boolean; length?: number } = {}) => {
    const began = ear.begins()
    await pass(options.length ?? 400)
    ear.text(text, began, options)
    await pass(300)
  }
  const asked = async () => { await pass(2000) }
  const said = () => turns.flat().flatMap((entry) => entry.type === 'text' ? [entry.text] : [])
  const notes = () => turns.flat().flatMap((entry) => entry.type === 'note' ? [entry.text] : []).join('\n')
  return { world, controller, ear, voice, replies, turns, say, asked, said, notes, propose, events: () => events, confirms: world.api.confirm.mock.calls }
}

describe('the question', () => {
  it('is asked at once in fixed words, and the reply of the model is not heard', async () => {
    const test = await open()
    expect(test.voice.texts).toEqual(['Подтвердите данные встречи.'])
    await pass(5000)
    expect(test.voice.texts).toEqual([RU.appointment])
    expect(JSON.stringify(test.turns)).toContain('already asked aloud')
    expect(test.controller.view.countdown).toBeLessThan(15)
  })

  it('names no appointment for another product', async () => {
    const { product: _, ...other } = review
    expect((await open(other)).voice.texts).toEqual([RU.other])
  })

  it('is left to the model when another result came with it, and for a critical action', async () => {
    const mixed = await open(review, [waiting, { callId: 'c2', output: { appointments: [] } }])
    await pass(100)
    expect(mixed.voice.texts).toEqual(['OK'])
    const deletion = await open(critical)
    await pass(100)
    expect(deletion.voice.texts).toEqual(['OK'])
  })

  it('is not repeated by the model when it confirms by itself', async () => {
    const test = await open()
    await test.asked()
    test.replies.push({ text: 'Подождём.' })
    test.events().toolCalls([{ callId: 'x', name: 'confirm_actions', arguments: '{}' }])
    await pass(1000)
    expect(test.confirms).toEqual([])
    expect(test.voice.texts).toEqual([RU.appointment])
  })

  it.each(Object.keys(SPEECH_VOICES))('holds no clear answer in %s, and every sentence is there', (language) => {
    const { appointment, other, saved, canceled } = REVIEW_SENTENCES[language]!
    for (const sentence of [appointment, other]) expect(decisionOf(sentence)).toBeUndefined()
    expect(saved && canceled).toBeTruthy()
  })
})

describe('a clear answer', () => {
  it.each([
    ['Да.', true], ['Да, всё верно', true], ['Подтверждаю', true], ['Сохрани, пожалуйста', true],
    ['Нет.', false], ['Нет, не надо', false], ['Не сохраняй', false], ['Отмени встречу', undefined],
  ])('"%s" is decided: %s', async (text, confirm) => {
    const test = await open()
    await test.asked()
    const turns = test.turns.length
    await test.say(text)
    if (confirm === undefined) return expect(test.said()).toEqual([text])
    expect(test.confirms).toEqual([['s1', 'rev-1', confirm, 'speech']])
    expect(test.voice.texts.at(-1)).toBe(confirm ? RU.saved : RU.canceled)
    await pass(3000)
    expect(test.turns).toHaveLength(turns)
    await test.say('Что у меня завтра')
    expect(test.notes()).toContain(confirm ? RU.saved : RU.canceled)
  })

  it('counts right after the question', async () => {
    const test = await open()
    await pass(1300)
    await test.say('Подтверждаю')
    expect(test.confirms).toEqual([['s1', 'rev-1', true, 'speech']])
  })

  it.each([['Подтвердите данные встречи. Да.', true], ['Подтвердите данные встречи. Подтверждаю.', true], ['Подтвердите данные встречи. Нет.', false]])(
    'counts in one phrase with the question: %s', async (text, confirm) => {
      const test = await open()
      await test.say(text, { length: 2000 })
      expect(test.confirms).toEqual([['s1', 'rev-1', confirm, 'speech']])
    })

  it('refuses also during the question, and stops it', async () => {
    const test = await open()
    await pass(500)
    await test.say('Нет')
    expect(test.confirms).toEqual([['s1', 'rev-1', false, 'speech']])
    expect(test.voice.texts).toEqual([RU.appointment, RU.canceled])
  })

  it.each(['Sure.', 'Да', 'Да, верно'])('is no "%s" from the loudspeaker', async (text) => {
    const test = await open()
    await test.say(text)
    await pass(60_000)
    expect(test.confirms).toEqual([])
    // Asked once more, and then a refusal still counts.
    expect(test.voice.texts.join(' ')).toBe(`${RU.appointment} ${ASK_AGAIN.ru}`)
    await test.say('Нет')
    expect(test.confirms).toEqual([['s1', 'rev-1', false, 'speech']])
  })

  it('lets time run for a garbled rest of the question', async () => {
    const test = await open()
    await test.say('Подтвердите да')
    expect(test.confirms).toEqual([])
    await pass(20_000)
    expect(test.confirms).toEqual([['s1', 'rev-1', true, 'timeout']])
  })

  it.each(['Нет, в шестнадцать часов', 'Неверно', 'Да нет', 'Да, но в четыре'])('is no "%s", which goes to the model', async (text) => {
    const test = await open()
    await test.asked()
    await test.say(text)
    await pass(60_000)
    expect(test.said()).toEqual([text])
    expect(test.confirms).toEqual([])
  })

  it('does not wait for the model, which still gets the result of its call', async () => {
    const test = await open()
    const slow = Promise.withResolvers<void>()
    test.replies.unshift({ after: slow.promise, text: 'OK' })
    await test.propose({ ...review, id: 'rev-2' }, 'cancel_actions', 'calendarbuddy__tool_0')
    await test.asked()
    await test.say('Да')
    expect(test.confirms.at(-1)).toEqual(['s1', 'rev-2', true, 'speech'])
    slow.resolve()
    await pass(3000)
    expect(test.voice.texts).not.toContain('OK')
  })

  it('from before the window goes to the model', async () => {
    const test = await open()
    expect(test.events().decided(performance.now() - 5000, true)).toBe(false)
    expect(test.confirms).toEqual([])
  })

  it('decides nothing after the daily limit, and no critical action', async () => {
    const limited = await open()
    limited.events().limit()
    expect(limited.events().decided(performance.now() + 1000, true)).toBe(false)
    const deletion = await open(critical)
    await deletion.asked()
    await deletion.say('Да')
    expect(deletion.confirms).toEqual([])
    expect(deletion.said()).toEqual(['Да'])
  })

  it('lets the model tell why nothing could be saved', async () => {
    const test = await open()
    await test.asked()
    test.world.api.confirm.mockResolvedValueOnce({ outcome: 'done', results: [{ ok: false, output: { error: 'Too long' } }], changed: [] } as never)
    test.replies.push({ text: 'Не вышло.' })
    await test.say('Да')
    await pass(100)
    expect(test.voice.texts).not.toContain(RU.saved)
    expect(test.voice.texts.at(-1)).toBe('Не вышло.')
    expect(test.notes()).toContain('Too long')
  })

  it('ends a conversation that waited for it, after the closing sentence', async () => {
    const test = await open()
    await test.asked()
    test.events().toolCalls([{ callId: 'x', name: 'end_conversation', arguments: '{}' }])
    await flush()
    await test.say('Нет')
    await pass(900)
    expect(test.controller.active).toBe(true)
    await pass(2500)
    expect(test.controller.active).toBe(false)
    expect(test.controller.view.message).toContain('Nothing was saved.')
  })

  it('stops the question for a press', async () => {
    const test = await open()
    await pass(300)
    await test.controller.decide(true)
    expect(test.voice.texts).toEqual([RU.appointment, RU.saved])
  })
})

describe('the words', () => {
  it.each(['Yes.', 'That’s right', 'Yes, save it, please', 'Ja', 'Ja, das stimmt', 'Passt so, danke', 'Так, все вірно', 'Oui, c’est ça', 'D’accord'])(
    '"%s" agrees', (text) => expect(decisionOf(text)).toBe('yes'))
  it.each(['No', 'No, don’t save it', 'Nein, bitte nicht', 'Nicht speichern', 'Ні, не треба', 'Non, annule'])(
    '"%s" refuses', (text) => expect(decisionOf(text)).toBe('no'))
  it.each(['', 'Bitte', 'Спасибо', 'Yes, at four', 'Not right', 'Nicht richtig', 'Не верно', 'Нет, сохрани', 'Стоп', 'Ja nein'])(
    '"%s" is for the model', (text) => expect(decisionOf(text)).toBeUndefined())

  it.each([
    ['Подтвердите дан встречи. Да.', RU.appointment, 'да'],
    ['Подтвердите данные встреча да', RU.appointment, 'да'],
    ['Подтвердите да', RU.appointment, ''],
    ['Встречи да', RU.appointment, ''],
    ['Да', RU.appointment, ''],
  ])('finds what follows the question in "%s"', (heard, spoken, rest) => expect(afterQuestion(heard, spoken)).toBe(rest))
})
