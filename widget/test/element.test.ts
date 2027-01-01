import axe from 'axe-core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Confirmation } from '../../shared/types.ts'
import { HomebuddyVoice } from '../src/element.ts'
import '../src/main.ts'
import { answer, config, confirmation, fakes, flush } from './support.ts'

beforeAll(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false }
})
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks() })

async function mount(world = fakes(), token: () => string | null = () => 'token') {
  const element = document.createElement('homebuddy-voice') as HomebuddyVoice
  element.overrides = world.deps
  document.body.append(element)
  element.register({ contract: 1, product: 'calendarbuddy', getToken: token })
  await flush()
  const find = <T extends Element>(selector: string) => element.shadowRoot!.querySelector(selector) as unknown as T
  const press = async (selector = '.talk') => { find<HTMLButtonElement>(selector).click(); await flush() }
  return { element, world, find, press }
}

/** jsdom computes no layout, so color contrast is checked against the product tokens in the UI family. */
async function violations(element: HomebuddyVoice) {
  vi.useRealTimers()
  const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
  vi.useFakeTimers()
  return result.violations.map((violation) => violation.id)
}

describe('<homebuddy-voice>', () => {
  it('shows a named button only for a signed-in user while voice control is on', async () => {
    let token: string | null = null
    const view = await mount(fakes(), () => token)
    expect(view.element.hidden).toBe(true)
    expect(view.world.api.config).not.toHaveBeenCalled()
    token = 'token'
    await vi.advanceTimersByTimeAsync(1100)
    expect(view.element.hidden).toBe(false)
    expect(view.find('.talk').getAttribute('aria-label')).toBe('Start voice control, ready')
    token = null
    await vi.advanceTimersByTimeAsync(1100)
    expect(view.element.hidden).toBe(true)
  })

  it('shows nothing when voice control is off', async () => {
    const world = fakes()
    world.api.config.mockResolvedValue({ ...config, enabled: false })
    const view = await mount(world)
    expect(view.element.hidden).toBe(true)
  })

  it('refuses another contract version', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const element = document.createElement('homebuddy-voice') as HomebuddyVoice
    document.body.append(element)
    element.register({ contract: 2, product: 'x', getToken: () => 'token' })
    expect(error).toHaveBeenCalled()
    expect(element.shadowRoot).toBeNull()
  })

  it('announces its state and has no accessibility violations', async () => {
    const view = await mount()
    await view.press()
    expect(view.find('.talk').getAttribute('aria-label')).toBe('Stop voice control, listening')
    expect(view.find('[role="status"]').textContent).toContain('Listening')
    expect(await violations(view.element)).toEqual([])
  })

  it('tells the product once when a conversation begins and ends', async () => {
    const onConversation = vi.fn()
    const world = fakes()
    const element = document.createElement('homebuddy-voice') as HomebuddyVoice
    element.overrides = world.deps
    document.body.append(element)
    element.register({ contract: 1, product: 'calendarbuddy', getToken: () => 'token', onConversation })
    await flush()
    const press = async () => { element.shadowRoot!.querySelector<HTMLButtonElement>('.talk')!.click(); await flush() }
    expect(onConversation).not.toHaveBeenCalled()
    await press()
    expect(onConversation.mock.calls).toEqual([[true]])
    await press()
    expect(onConversation.mock.calls).toEqual([[true], [false]])
    await press()
    element.remove()
    await flush()
    expect(onConversation).toHaveBeenLastCalledWith(false)
  })

  it('shows the notice before the first use', async () => {
    const world = fakes()
    world.withoutConsent()
    const view = await mount(world)
    await view.press()
    expect(view.find('.notice').textContent).toContain('sent to Simulated provider')
    expect(await violations(view.element)).toEqual([])
    await view.press('.notice .primary')
    expect(view.find<HTMLDialogElement>('.notice').open).toBe(false)
    expect(view.find('.talk').getAttribute('aria-pressed')).toBe('true')
  })

  it('names the homeBuddy computer for the audio and Claude for the text, after any earlier agreement', async () => {
    localStorage.clear()
    for (const recipients of ['openai', 'claude', 'claude+tinyasr', 'claude+online-voice']) localStorage.setItem(`homebuddy-voice-consent:${recipients}`, 'yes')
    const world = fakes()
    world.api.config.mockResolvedValue({ ...config, provider: 'claude', providerName: 'Claude (Anthropic)', speech: 'service' })
    // An element that keeps agreements like the real one.
    const { consent: _, ...deps } = world.deps
    const view = await mount({ ...world, deps } as never)
    await view.press()
    const notice = view.find<HTMLDialogElement>('.notice')
    expect(notice.open).toBe(true)
    expect(notice.textContent).toContain('the audio goes to the homeBuddy computer at your home')
    expect(notice.textContent).toContain('stores none of the audio, and sends it to nobody')
    expect(notice.textContent).toContain('sent to Claude (Anthropic)')
    expect(await violations(view.element)).toEqual([])
    await view.press('.notice .secondary')
    expect(world.deps.getMedia).not.toHaveBeenCalled()
    expect(world.api.openSession).not.toHaveBeenCalled()
    await view.press()
    expect(notice.open).toBe(true)
    await view.press('.notice .primary')
    expect(localStorage.getItem('homebuddy-voice-consent:claude+homebuddy')).toBe('yes')
    await view.press()
    await view.press()
    expect(notice.open).toBe(false)
    localStorage.clear()
  })

  it('removes the files of the former recognition on the device', async () => {
    const remove = vi.fn(async () => true)
    vi.stubGlobal('caches', { delete: remove })
    await mount()
    expect(remove).toHaveBeenCalledWith('homebuddy-voice-asr')
    vi.unstubAllGlobals()
  })

  it('asks in a dialog with Cancel focused and cancels on Escape', async () => {
    const world = fakes()
    world.api.toolCalls.mockResolvedValue(answer({ confirmation }))
    const view = await mount(world)
    await view.press()
    world.connection.calls({ callId: 'c1', name: 'calendarbuddy__delete_appointments', arguments: '{}' })
    await flush()
    const dialog = view.find<HTMLDialogElement>('.confirm')
    expect(dialog.open).toBe(true)
    expect(dialog.querySelectorAll('li')).toHaveLength(2)
    expect(view.element.shadowRoot!.activeElement?.textContent).toBe('Cancel')
    expect(view.find('.confirm .danger').textContent).toBe('Confirm')
    expect(view.find('.talk').getAttribute('aria-label')).toBe('Stop voice control, waiting for confirmation')
    expect(await violations(view.element)).toEqual([])
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    await flush()
    expect(world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'conf-1', false)
    expect(dialog.open).toBe(false)
  })

  const show = async (confirmation: Confirmation) => {
    const world = fakes()
    world.api.toolCalls.mockResolvedValue(answer({ confirmation }))
    const view = await mount(world)
    await view.press()
    world.connection.calls({ callId: 'c1', name: 'calendarbuddy__create_appointment', arguments: '{}' })
    await flush()
    return { ...view, dialog: view.find<HTMLDialogElement>('.confirm'), focused: () => view.element.shadowRoot!.activeElement?.textContent }
  }
  const markup = '<img src=x onerror=alert(1)>\n<b>second line</b>'
  const review: Confirmation = {
    id: 'rev-1', kind: 'review', title: 'New appointment', danger: false, expiresInSeconds: 600,
    items: [{ text: markup, fields: [{ label: 'When', value: 'Wed 30 Dec 2026' }, { label: '<i>Notes</i>', value: markup }] }],
  }

  it('shows the fields of a review as text, with Confirm focused and a countdown', async () => {
    const view = await show(review)
    expect(view.dialog.open).toBe(true)
    expect([...view.dialog.querySelectorAll('dt')].map((term) => term.textContent)).toEqual(['When', '<i>Notes</i>'])
    expect(view.dialog.querySelectorAll('dd')[1]!.textContent).toBe(markup)
    expect(view.dialog.querySelectorAll('img, b, i')).toHaveLength(0)
    expect(view.focused()).toBe('Confirm')
    expect(view.find('.confirm .primary').textContent).toBe('Confirm')
    const line = view.find('.countdown')
    expect(line.textContent).toBe('Confirms automatically in 15 s')
    // The line changes every second without telling; the description is read once.
    expect(line.getAttribute('aria-hidden')).toBe('true')
    expect(view.dialog.getAttribute('aria-describedby')).toBe('confirm-countdown-note')
    expect(view.find('#confirm-countdown-note').textContent).toContain('after 15 seconds of silence')
    const status = view.find('[role="status"] span').firstChild
    await vi.advanceTimersByTimeAsync(3000)
    expect(line.textContent).toBe('Confirms automatically in 12 s')
    expect(view.find('[role="status"] span').firstChild).toBe(status)
    view.world.connection.events.userSpeaking(true)
    expect(line.textContent).toBe('Waiting for you to finish')
    expect(await violations(view.element)).toEqual([])
    await view.press('.confirm .primary')
    expect(view.world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true)
    expect(view.dialog.open).toBe(false)
  })

  it('opens the window again if the browser has closed it', async () => {
    const view = await show(review)
    view.dialog.open = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(view.dialog.open).toBe(true)
  })

  it('cancels a review on Escape', async () => {
    const view = await show(review)
    view.dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    await flush()
    expect(view.world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false)
    expect(view.find('[role="status"]').textContent).toContain('Nothing was saved.')
  })

  it('has no countdown and focuses Cancel for a critical action', async () => {
    const view = await show(confirmation)
    expect(view.find<HTMLElement>('.countdown').hidden).toBe(true)
    expect(view.dialog.hasAttribute('aria-describedby')).toBe(false)
    expect(view.focused()).toBe('Cancel')
  })

  it('ends when the page is hidden', async () => {
    const view = await mount()
    await view.press()
    window.dispatchEvent(new Event('pagehide'))
    await flush()
    expect(view.world.api.end).toHaveBeenCalledWith('s1', 0, 'hidden')
    expect(view.world.track.stop).toHaveBeenCalled()
  })
})
