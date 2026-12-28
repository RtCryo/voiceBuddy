import { vi } from 'vitest'
import type { Confirmation, ConfirmResponse, ToolCallsResponse, VoiceConfig } from '../../shared/types.ts'
import type { VoiceApi } from '../src/api.ts'
import type { Dependencies } from '../src/conversation.ts'
import { simulatedConnection } from '../src/provider/simulated.ts'

export const config: VoiceConfig = {
  enabled: true, configured: true, limitReached: false, provider: 'simulated', providerName: 'Simulated provider',
  silenceTimeoutSeconds: 30, maxDurationSeconds: 600,
}

export const confirmation: Confirmation = {
  id: 'conf-1', title: 'Delete 2 appointments', items: [{ text: 'Dentist', details: 'Mon' }, { text: 'Call' }],
  danger: true, expiresInSeconds: 60,
}

export const answer = (response: Partial<ToolCallsResponse> = {}): ToolCallsResponse =>
  ({ results: [{ callId: 'c1', output: { ok: true } }], changed: [], ...response })

/** Lets pending promises and zero-delay timers run. */
export const flush = () => vi.advanceTimersByTimeAsync(0)

export function fakes() {
  const track = { stop: vi.fn() }
  const api = {
    config: vi.fn(async () => config),
    openSession: vi.fn(async () => ({ sessionId: 's1', provider: 'simulated', connection: { type: 'simulated-token', token: 't' } as const })),
    toolCalls: vi.fn(async () => answer()),
    confirm: vi.fn(async (_session: string, _id: string, yes: boolean) =>
      
      ({ outcome: yes ? 'done' : 'cancelled', results: [], changed: yes ? ['calendarbuddy'] : [] }) satisfies ConfirmResponse as ConfirmResponse),
    usage: vi.fn(async () => ({ limitReached: false })),
    end: vi.fn(async () => ({})),
  } satisfies VoiceApi
  let consented = true
  let connection: ReturnType<typeof simulatedConnection> | undefined
  const deps = {
    api: api as VoiceApi,
    connect: vi.fn(async (_provider: string, events) => (connection = simulatedConnection(events))),
    getMedia: vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) as unknown as MediaStream),
    consent: { given: () => consented, give: () => { consented = true } },
  } satisfies Omit<Dependencies, 'render'>
  return {
    api, deps, track,
    get connection() { return connection! },
    withoutConsent: () => { consented = false },
  }
}
