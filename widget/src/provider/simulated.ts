import type { ToolCall, ToolDefinition, Usage } from '../../../shared/types.ts'
import type { ConnectionEvents, ProviderConnection } from './types.ts'

export type Sent =
  | { kind: 'tools'; tools: ToolDefinition[] }
  | { kind: 'result'; callId: string; output: unknown }
  | { kind: 'notify'; text: string }
  | { kind: 'reply'; silent?: true }
  | { kind: 'say'; text: string }

/** A provider without audio and cost. Tests and local development script it through `events`. */
export function simulatedConnection(events: ConnectionEvents) {
  const sent: Sent[] = []
  let open = false
  const connection: ProviderConnection = {
    async connect(_media, ask) {
      const answer = await ask({ type: 'simulated-token' })
      if (answer.type !== 'simulated-token') throw new Error('Unexpected connection type')
      open = true
    },
    updateTools: (tools) => { sent.push({ kind: 'tools', tools }) },
    sendToolResult: (callId, output) => { sent.push({ kind: 'result', callId, output }) },
    notify: (text) => { sent.push({ kind: 'notify', text }) },
    requestReply: (silent) => { sent.push(silent ? { kind: 'reply', silent } : { kind: 'reply' }) },
    say: (text) => { sent.push({ kind: 'say', text }) },
    close: () => { open = false },
  }
  return {
    ...connection,
    sent,
    get open() { return open },
    calls: (...calls: ToolCall[]) => events.toolCalls(calls),
    use: (usage: Usage) => events.usage(usage),
    events,
  }
}
