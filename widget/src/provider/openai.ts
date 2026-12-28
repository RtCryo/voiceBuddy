import type { ToolDefinition, Usage } from '../../../shared/types.ts'
import type { ConnectionEvents, ProviderConnection } from './types.ts'

type Peer = Pick<RTCPeerConnection,
  'addTrack' | 'createDataChannel' | 'createOffer' | 'setLocalDescription' | 'setRemoteDescription' | 'close'>
  & { ontrack: unknown; onconnectionstatechange: unknown; connectionState: string; localDescription: { sdp: string } | null }

type ServerEvent = {
  type: string
  response?: {
    usage?: {
      input_token_details?: {
        audio_tokens?: number
        text_tokens?: number
        cached_tokens_details?: { audio_tokens?: number; text_tokens?: number }
      }
      output_token_details?: { audio_tokens?: number; text_tokens?: number }
    } | null
    output?: { type: string; call_id?: string; name?: string; arguments?: string }[]
  }
}

export function openAiUsage(usage: NonNullable<NonNullable<ServerEvent['response']>['usage']>): Usage {
  const input = usage.input_token_details
  const output = usage.output_token_details
  return {
    audioIn: input?.audio_tokens ?? 0,
    textIn: input?.text_tokens ?? 0,
    audioCached: input?.cached_tokens_details?.audio_tokens ?? 0,
    textCached: input?.cached_tokens_details?.text_tokens ?? 0,
    audioOut: output?.audio_tokens ?? 0,
    textOut: output?.text_tokens ?? 0,
  }
}

export function openAiConnection(
  events: ConnectionEvents,
  createPeer: () => Peer = () => new RTCPeerConnection() as unknown as Peer,
): ProviderConnection {
  let peer: Peer | undefined
  let channel: RTCDataChannel | undefined
  let audio: HTMLAudioElement | undefined
  let responding = false
  let replyWanted = false
  let closed = false

  const send = (event: object) => {
    if (channel?.readyState === 'open') channel.send(JSON.stringify(event))
  }
  // A response can only be requested while none is running.
  const requestReply = () => {
    if (responding) replyWanted = true
    else {
      responding = true
      send({ type: 'response.create' })
    }
  }
  const lost = () => { if (!closed) events.error('connection-lost') }

  const receive = (event: ServerEvent) => {
    switch (event.type) {
      case 'response.created': responding = true; break
      case 'input_audio_buffer.speech_started': events.userSpeaking(true); break
      case 'input_audio_buffer.speech_stopped': events.userSpeaking(false); break
      case 'output_audio_buffer.started': events.state('speaking'); break
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared': events.state('listening'); break
      case 'response.done': {
        responding = false
        if (event.response?.usage) events.usage(openAiUsage(event.response.usage))
        const calls = (event.response?.output ?? []).filter((item) => item.type === 'function_call')
          .map((item) => ({ callId: item.call_id!, name: item.name!, arguments: item.arguments ?? '{}' }))
        if (calls.length) events.toolCalls(calls)
        else if (replyWanted) {
          replyWanted = false
          requestReply()
        }
      }
    }
  }

  return {
    async connect(media, open) {
      if (!media) throw new Error('OpenAI needs the microphone')
      peer = createPeer()
      audio = new Audio()
      audio.autoplay = true
      peer.ontrack = (event: RTCTrackEvent) => { audio!.srcObject = event.streams[0]! }
      peer.onconnectionstatechange = () => { if (peer?.connectionState === 'failed') lost() }
      for (const track of media.getAudioTracks()) peer.addTrack(track, media)
      channel = peer.createDataChannel('oai-events')
      channel.onmessage = (message) => receive(JSON.parse(String(message.data)) as ServerEvent)
      channel.onclose = lost
      await peer.setLocalDescription(await peer.createOffer())
      const answer = await open({ type: 'webrtc-sdp', sdp: peer.localDescription!.sdp })
      if (answer.type !== 'webrtc-sdp') throw new Error('Unexpected connection type')
      if (closed) return
      await peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
    },
    updateTools(tools: ToolDefinition[]) {
      send({ type: 'session.update', session: { type: 'realtime', tools: tools.map((tool) => ({ type: 'function', ...tool })) } })
    },
    sendToolResult(callId, output) {
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(output) } })
    },
    notify(text) {
      send({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] } })
    },
    requestReply,
    close() {
      closed = true
      if (audio) audio.srcObject = null
      channel?.close()
      peer?.close()
    },
  }
}
