// Speaks the part of Claude Code's stream-json protocol that the adapter uses. The user's words choose what happens.
import { createInterface } from 'node:readline'

const option = (name) => process.argv[process.argv.indexOf(name) + 1]
const { url } = JSON.parse(option('--mcp-config')).mcpServers.voice
const emit = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const event = (value) => emit({ type: 'stream_event', event: value })
let id = 0
const rpc = async (method, params) => (await (await fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
})).json()).result

let tools = []
const refresh = async () => { tools = (await rpc('tools/list')).tools.map((tool) => tool.name) }
await rpc('initialize', {})
await refresh()
const stream = await fetch(url)
void (async () => {
  for await (const chunk of stream.body) if (Buffer.from(chunk).includes('list_changed')) await refresh()
})().catch(() => {})

const history = []
let interrupted
const start = () => event({ type: 'message_start', message: { usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 1 } } })
const text = (value) => event({ type: 'content_block_delta', delta: { type: 'text_delta', text: value } })
const stop = (reason) => {
  event({ type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 20 } })
  event({ type: 'message_stop' })
}
const result = (is_error = false) => emit({ type: 'result', is_error })
const pause = () => new Promise((resolve) => { interrupted = resolve })

async function callTools(...names) {
  const calls = names.map((name) => ({ type: 'tool_use', id: `toolu_${++id}`, name: `mcp__voice__${name}`, input: { id: 7 } }))
  start()
  text('Let me look. ')
  for (const call of calls) emit({ type: 'assistant', message: { content: [call] } })
  stop('tool_use')
  const outputs = []
  // Like Claude Code, one after the other.
  for (const [index, call] of calls.entries()) {
    const answer = await rpc('tools/call', { name: names[index], _meta: { 'claudecode/toolUseId': call.id } })
    outputs.push(answer.content[0].text)
  }
  history.push(...outputs)
  start()
  // Time for an interruption, as a real answer takes longer than this.
  await Promise.race([pause(), new Promise((resolve) => setTimeout(resolve, 100))])
  text(`Results: ${outputs.join(' ')} Tools: ${tools.join(' ')}`)
  stop('end_turn')
  result()
}

/** A name that is not offered: Claude Code answers it itself and goes on, and Claude tries again. */
async function inventName() {
  for (const name of ['calendarbuddy__cancel_actions']) {
    start()
    emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `toolu_${++id}`, name: `mcp__voice__${name}`, input: {} }] } })
    stop('tool_use')
  }
  return callTools('cancel_actions')
}

async function answer(words) {
  history.push(...words)
  const last = words.at(-1)
  if (last === 'two tools') return callTools('calendarbuddy__find_appointments', 'calendarbuddy__create_appointment')
  if (last === 'other product') return callTools('open_product')
  if (last === 'invented name') return inventName()
  if (last === 'sign-in') {
    emit({ type: 'assistant', error: 'authentication_failed', message: { content: [] } })
    return result(true)
  }
  if (last === 'crash') process.exit(1)
  start()
  if (last === 'long') {
    text('Once. ')
    await pause()
    stop(null)
    return result(true)
  }
  if (last === 'refuse') {
    stop('refusal')
    return result(true)
  }
  text(last === 'history' ? JSON.stringify(history) : last === 'environment' ? Object.keys(process.env).join(' ')
    : last === 'arguments' ? JSON.stringify(process.argv) : `You said ${last}.`)
  stop('end_turn')
  result()
}

let queue = Promise.resolve()
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_request') { interrupted?.(); continue }
  queue = queue.then(() => answer(message.message.content.map((block) => block.text)))
}
process.exit(0)
