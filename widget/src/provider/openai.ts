import { CONFIRM_TOOL, type ToolDefinition, type Usage } from '../../../shared/types.ts'
import type { ConnectionEvents, ProviderConnection } from './types.ts'

type Peer = Pick<RTCPeerConnection,
  'addTrack' | 'createDataChannel' | 'createOffer' | 'setLocalDescription' | 'setRemoteDescription' | 'close'>
  & { ontrack: unknown; onconnectionstatechange: unknown; connectionState: string; localDescription: { sdp: string } | null }

type ServerEvent = {
  type: string
  response?: {
    status?: string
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

/** OpenAI does not say how far it has listened, so the report of a beginning gets this long to arrive. */
const REPORT_MS = 1000

export function openAiConnection(
  events: ConnectionEvents,
  createPeer: () => Peer = () => new RTCPeerConnection() as unknown as Peer,
): ProviderConnection {
  let peer: Peer | undefined
  let channel: RTCDataChannel | undefined
  let audio: HTMLAudioElement | undefined
  let listener: AudioContext | undefined
  let analyser: AnalyserNode | undefined
  let responding = false
  let replyWanted = false
  let closed = false
  let hearing = false
  /** An answer to what the user said, or to a request, is being made. */
  let awaited = false
  let spokeAt: number | undefined
  /** The user counts as speaking from the first sound until the answer to it is there. */
  const report = () => { if (!closed) events.userSpeaking(hearing || awaited) }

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
    awaited = true
    report()
  }
  const lost = () => { if (!closed) events.error('connection-lost') }

  /** Only measures: the audio element plays the sound. Without it the conversation works all the same. */
  const measure = (stream: MediaStream) => {
    try {
      listener ??= new AudioContext()
      void listener.resume().catch(() => {})
      analyser = listener.createAnalyser()
      analyser.fftSize = 256
      listener.createMediaStreamSource(stream).connect(analyser)
    } catch {
      analyser = undefined
    }
  }

  const receive = (event: ServerEvent) => {
    switch (event.type) {
      case 'response.created': responding = true; awaited = true; report(); break
      case 'input_audio_buffer.speech_started': hearing = true; spokeAt = performance.now(); report(); break
      // The server starts an answer by itself.
      case 'input_audio_buffer.speech_stopped': hearing = false; awaited = true; report(); break
      case 'input_audio_buffer.committed':
        if (spokeAt !== undefined) events.said(spokeAt)
        spokeAt = undefined
        break
      case 'output_audio_buffer.started': events.state('speaking'); break
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared': events.state('listening'); break
      case 'response.done': {
        responding = false
        awaited = false
        report()
        if (event.response?.usage) events.usage(openAiUsage(event.response.usage))
        const complete = (event.response?.status ?? 'completed') === 'completed'
        const calls = (event.response?.output ?? []).filter((item) => item.type === 'function_call'
          // An agreement that the user has spoken over is none.
          && (complete || item.name !== CONFIRM_TOOL))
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
      peer.ontrack = (event: RTCTrackEvent) => {
        if (closed) return
        audio!.srcObject = event.streams[0]!
        measure(event.streams[0]!)
      }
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
    sound: () => analyser,
    async examined() {
      for (;;) {
        await new Promise((resolve) => { setTimeout(resolve, REPORT_MS) })
        // Without a connection nothing that the user says arrives.
        if (closed || (channel?.readyState === 'open' && !['disconnected', 'failed'].includes(peer!.connectionState))) return
      }
    },
    close() {
      closed = true
      if (audio) audio.srcObject = null
      void listener?.close().catch(() => {})
      channel?.close()
      peer?.close()
    },
  }
}
