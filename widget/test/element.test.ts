import axe from 'axe-core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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

  it('names the browser\'s speech recognition in the notice for Claude, also after consent to another provider', async () => {
    const world = fakes()
    world.api.config.mockResolvedValue({ ...config, provider: 'claude', providerName: 'Claude (Anthropic)', speech: 'browser' })
    const { consent: _, ...deps } = world.deps
    localStorage.setItem('homebuddy-voice-consent:openai', 'yes')
    const view = await mount({ ...world, deps } as never)
    await view.press()
    expect(view.find('.notice').textContent).toContain('your browser turns your speech into text and may send the audio to its manufacturer')
    expect(view.find('.notice').textContent).toContain('sent to Claude (Anthropic)')
    await view.press('.notice .primary')
    expect(localStorage.getItem('homebuddy-voice-consent:claude')).toBe('yes')
    localStorage.clear()
  })

  const composed = { ...config, provider: 'claude', providerName: 'Claude (Anthropic)', speech: 'browser' as const }

  /** An element that keeps agreements like the real one. */
  async function withAgreements(change: Partial<typeof composed>, online = false, ...agreed: string[]) {
    for (const recipients of agreed) localStorage.setItem(`homebuddy-voice-consent:${recipients}`, 'yes')
    const world = fakes()
    world.api.config.mockResolvedValue({ ...composed, ...change })
    world.deps.speech.online.mockReturnValue(online)
    const { consent: _, ...deps } = world.deps
    const view = await mount({ ...world, deps } as never)
    await view.press()
    return { ...view, notice: view.find<HTMLDialogElement>('.notice') }
  }

  it('says that TinyASR keeps the audio on the device, and how much it loads', async () => {
    localStorage.clear()
    const view = await withAgreements({ recognition: 'tinyasr' }, false, 'claude')
    expect(view.notice.open).toBe(true)
    expect(view.notice.textContent).toContain('the audio stays here')
    expect(view.notice.textContent).toMatch(/loads about 3\d MB/)
    expect(view.notice.textContent).toContain('sent to Claude (Anthropic)')
    expect(view.notice.textContent).not.toContain('manufacturer')
    expect(await violations(view.element)).toEqual([])
    await view.press('.notice .secondary')
    expect(view.world.api.openSession).not.toHaveBeenCalled()
    await view.press()
    expect(view.notice.open).toBe(true)
  })

  it('asks again when the browser takes over the recognition after TinyASR', async () => {
    localStorage.clear()
    const view = await withAgreements({ recognition: 'browser' }, false, 'claude+tinyasr')
    expect(view.notice.open).toBe(true)
    expect(view.notice.textContent).toContain('may send the audio to its manufacturer')
  })

  it('keeps an earlier agreement for the same recipients', async () => {
    localStorage.clear()
    expect((await withAgreements({}, false, 'claude')).notice.open).toBe(false)
  })

  it('names the maker of an online voice, and needs a new agreement for it', async () => {
    localStorage.clear()
    const view = await withAgreements({}, true, 'claude')
    expect(view.notice.textContent).toContain('the text of the answers may be sent to its maker')
    await view.press('.notice .primary')
    expect(localStorage.getItem('homebuddy-voice-consent:claude+online-voice')).toBe('yes')
    localStorage.clear()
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

  it('ends when the page is hidden', async () => {
    const view = await mount()
    await view.press()
    window.dispatchEvent(new Event('pagehide'))
    await flush()
    expect(view.world.api.end).toHaveBeenCalledWith('s1', 0, 'hidden')
    expect(view.world.track.stop).toHaveBeenCalled()
  })
})
