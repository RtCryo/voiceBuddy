// A review that the user was heard about is never stored by time, with the real composed connection, the
// real dialogue rules, and a speech service that the test speaks for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Confirmation, ToolCall, TurnEvent, TurnInput } from '../../shared/types.ts'
import { ASK_AGAIN, ConversationController } from '../src/conversation.ts'
import { claudeConnection } from '../src/provider/claude.ts'
import type { ConnectionEvents } from '../src/provider/types.ts'
import { answerOf } from '../src/speech/text.ts'
import { answer, config, confirmation as critical, fakeAudio, fakeEar, fakeMicrophone, fakes, fakeVoice, flush } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const review: Confirmation = { id: 'rev-1', kind: 'review', title: 'New appointment', items: [{ text: 'Meeting' }], danger: false, expiresInSeconds: 600 }
const QUESTION = 'Всё ли верно?'
const ASKED = ASK_AGAIN.ru!

type Reply = { text?: string; calls?: string[] }

async function open(shown: Confirmation = review) {
  const ear = fakeEar()
  const microphone = fakeMicrophone()
  const audio = fakeAudio()
  const voice = fakeVoice({ seconds: 1 })
  /** What the model answers to the turns to come. */
  const replies: Reply[] = [{ text: QUESTION }]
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
  world.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: shown }))
  events.toolCalls([call('calendarbuddy__create_appointment')])
  await flush()

  /** A phrase of the user, or of the loudspeaker, with this text. */
  const say = async (text: string, options: { nearby?: boolean; length?: number } = {}) => {
    const began = ear.begins()
    await pass(options.length ?? 400)
    ear.text(text, began, options)
    await pass(300)
  }
  /** The question of the assistant is over. */
  const asked = async () => { await pass(2000) }
  const spoken = () => voice.texts.filter((text) => text === ASKED || text === 'Сохранить?').length
  const stored = () => world.api.confirm.mock.calls.filter((args) => args[2])
  const view = () => controller.view
  const texts = () => turns.flat().flatMap((entry) => entry.type === 'text' || entry.type === 'note' ? [entry.text] : [])
  const results = () => JSON.stringify(turns.flat().filter((entry) => entry.type === 'result'))
  return { world, controller, ear, voice, replies, say, asked, spoken, stored, view, texts, results, events: () => events }
}

describe('what was noticed but not understood', () => {
  it.each([
    ['no text at all', ''],
    ['a lone word that is nothing', 'Чтоб'],
    ['other words', 'I love'],
  ])('stops the time for good with %s', async (_name, text) => {
    const test = await open()
    await test.asked()
    await test.say(text)
    await pass(120_000)
    expect(test.stored()).toEqual([])
    expect(test.view()).toMatchObject({ confirmation: review, countdown: 'manual' })
  })

  it('asks once, aloud and without the model, when there is no text', async () => {
    const test = await open()
    await test.asked()
    const requests = test.texts().length
    await test.say('')
    await pass(3000)
    expect(test.voice.texts.join(' ')).toBe(`${QUESTION} ${ASKED}`)
    expect(test.texts()).toHaveLength(requests)
  })

  it('catches a short refusal in the last two seconds that the service cannot read', async () => {
    const test = await open()
    await test.asked()
    await pass(13_000)
    expect(test.view().countdown).toBeLessThanOrEqual(3)
    await test.say('')
    await pass(60_000)
    expect(test.stored()).toEqual([])
    expect(test.spoken()).toBe(1)
  })

  it('does nothing about noise that is no phrase with sound in it', async () => {
    const test = await open()
    await test.asked()
    test.ear.begins()
    await pass(400)
    test.ear.ends()
    await pass(16_000)
    expect(test.stored()).toEqual([['s1', 'rev-1', true, 'timeout']])
    expect(test.spoken()).toBe(0)
  })

  it('stores after 15 seconds when nobody speaks', async () => {
    const test = await open()
    await pass(20_000)
    expect(test.stored()).toEqual([['s1', 'rev-1', true, 'timeout']])
  })

  it('does not ask a second time', async () => {
    const test = await open()
    await test.asked()
    await test.say('')
    await test.asked()
    await test.say('')
    await test.asked()
    await test.say('I love')
    await pass(120_000)
    expect(test.spoken()).toBe(1)
    expect(test.stored()).toEqual([])
    expect(test.view().countdown).toBe('manual')
  })

  it('waits without end when nobody answers the question, until the maximum duration', async () => {
    const test = await open()
    await test.asked()
    await test.say('')
    await pass(500_000)
    expect(test.view()).toMatchObject({ confirmation: review, countdown: 'manual' })
    await pass(120_000)
    expect(test.stored()).toEqual([])
    expect(test.view().message).toContain('Nothing was saved.')
  })

  it('leaves a lone stop as it was: no question', async () => {
    const test = await open()
    const began = test.ear.begins()
    await pass(300)
    test.ear.text('Стоп', began)
    await pass(60_000)
    expect(test.spoken()).toBe(0)
    expect(test.stored()).toEqual([])
  })
})

describe('the answer to the question', () => {
  const questioned = async () => {
    const test = await open()
    await test.asked()
    await test.say('')
    await test.asked()
    return test
  }

  it('stores after a yes, and the model learns what was asked', async () => {
    const test = await questioned()
    test.replies.push({ calls: ['confirm_actions'] })
    await test.say('Да')
    await pass(1000)
    expect(test.stored()).toEqual([['s1', 'rev-1', true, 'speech']])
    expect(test.texts().some((text) => text.includes(ASKED))).toBe(true)
  })

  it('discards after a no', async () => {
    const test = await questioned()
    test.replies.push({ calls: ['cancel_actions'] })
    await test.say('Нет')
    await pass(60_000)
    expect(test.world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false, 'speech')
  })

  it('opens a corrected record with a time of its own', async () => {
    const test = await questioned()
    test.world.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: { ...review, id: 'rev-2' } }))
    test.replies.push({ calls: ['cancel_actions', 'calendarbuddy__create_appointment'] }, { text: QUESTION })
    await test.say('Нет, в шестнадцать часов')
    await pass(20_000)
    expect(test.world.api.confirm).toHaveBeenNthCalledWith(1, 's1', 'rev-1', false, 'speech')
    expect(test.stored()).toEqual([['s1', 'rev-2', true, 'timeout']])
    expect(test.spoken()).toBe(1)
  })

  it('refuses a confirmation that no agreement came before', async () => {
    const test = await questioned()
    test.replies.push({ calls: ['confirm_actions'] })
    await test.say('Что там такое')
    await pass(60_000)
    expect(test.stored()).toEqual([])
    expect(test.results()).toContain('has not agreed')
  })
})

describe('the assistant’s own voice', () => {
  it('does not confirm when its question comes back through the microphone', async () => {
    const test = await open()
    test.replies.push({ calls: ['confirm_actions'] })
    // Misheard in part, as heard while the assistant was speaking.
    await test.say('Все верно и термин нужно сохранить', { length: 200 })
    await pass(60_000)
    expect(test.stored()).toEqual([])
    expect(test.view().confirmation).toEqual(review)
  })

  it('lets time store when only its garbled question comes back', async () => {
    const test = await open()
    // Began while the question was heard, and its text came after it.
    await test.say('Вс ли верно?', { length: 1800 })
    await pass(20_000)
    expect(test.stored()).toEqual([['s1', 'rev-1', true, 'timeout']])
    expect(test.spoken()).toBe(0)
    expect(test.texts().join()).not.toContain('верно')
  })

  it('does not confirm with the echo of its own second question', async () => {
    const test = await open()
    await test.asked()
    await test.say('')
    test.replies.push({ calls: ['confirm_actions'] })
    // While the second half of the question is heard.
    await pass(1100)
    await test.say('Плохо сохранить термин встреча', { length: 100 })
    await pass(60_000)
    expect(test.stored()).toEqual([])
  })
})

describe('before the window is there', () => {
  it('counts words said while its preview was fetched, and leaves the asking to the model', async () => {
    const test = await open()
    await test.controller.decide(false)
    await pass(3000)
    const preview = Promise.withResolvers<ReturnType<typeof answer>>()
    test.world.api.toolCalls.mockReturnValueOnce(preview.promise)
    test.events().toolCalls([{ callId: 'x', name: 'calendarbuddy__create_appointment', arguments: '{}' }])
    await flush()
    test.events().said(performance.now(), 'no')
    preview.resolve(answer({ confirmation: { ...review, id: 'rev-2' } }))
    await pass(60_000)
    expect(test.stored()).toEqual([])
    expect(test.spoken()).toBe(0)
  })
})

describe('other ends', () => {
  it('asks nothing after the daily limit and waits for a press', async () => {
    const test = await open()
    await test.asked()
    test.events().limit()
    await test.say('')
    await pass(60_000)
    expect(test.spoken()).toBe(0)
    expect(test.stored()).toEqual([])
    await test.controller.decide(true)
    expect(test.stored()).toEqual([['s1', 'rev-1', true]])
  })

  it('asks before an end that was asked for without a yes', async () => {
    const test = await open()
    await test.asked()
    test.replies.push({ text: 'До свидания.', calls: ['end_conversation'] })
    await test.say('Спасибо, это всё')
    await pass(20_000)
    expect(test.spoken()).toBe(1)
    expect(test.stored()).toEqual([])
    expect(test.view().confirmation).toEqual(review)
  })

  it('asks nothing about a critical confirmation and discards it after 60 seconds', async () => {
    const test = await open(critical)
    await test.asked()
    await test.say('')
    await pass(70_000)
    expect(test.spoken()).toBe(0)
    expect(test.world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', false, 'timeout')
  })
})

describe('what agrees', () => {
  it.each([
    'Yes.', 'Yeah, save it', 'Sure, go ahead', 'That’s right', 'Okay', 'Ja.', 'Ja, das stimmt so', 'Genau', 'Passt', 'Jawohl',
    'Yeah. Das stimmt so.', 'Да.', 'Да, всё верно', 'Ага', 'Конечно, сохраняй', 'Давай', 'Всё в порядке', 'Так', 'Так, збережи',
    'Гаразд', 'Oui.', 'D’accord', 'C’est ça', 'Très bien', 'Vas-y',
  ])('%s', (words) => expect(answerOf(words, '')).toBe('yes'))

  it.each([
    'No.', 'Don’t save it', 'Yes, but at four', 'Nein', 'Ja, aber um vier', 'Nicht speichern', 'Нет', 'Не сохраняй', 'Да, но в четыре',
    'Ні', 'Non', 'Je n’enregistre pas', 'Stop', 'Стоп',
  ])('%s is against', (words) => expect(answerOf(words, '')).toBe('no'))

  it.each(['Nine.', 'Чтоб', 'I love', 'Ein Kevin', 'Что там такое', ''])('%s is neither', (words) =>
    expect(answerOf(words, '')).toBe('other'))

  it('not with words that the assistant has just said', () => {
    expect(answerOf('сохранить', ASKED)).toBe('other')
    expect(answerOf('да, сохранить', ASKED)).toBe('yes')
  })

  it('has a question for every language of the speech service', () => {
    for (const [language, sentence] of Object.entries(ASK_AGAIN)) expect(answerOf(sentence, ''), language).not.toBe('no')
  })
})
