import { useEffect, useId, useRef, useState } from 'react'
import { knowsLanguage, MAX_SPEED, MAX_TEMPERATURE, MIN_SPEED, SPEAKING_RATE, SPEECH_VOICES } from '../../shared/speech.ts'
import { conversationLanguage, languageName, primaryLanguage } from '../../shared/voices.ts'
import { requestSound } from './api.ts'

type Props = {
  /** `auto` or a language code, as selected in the form. */
  language: string
  voices: Record<string, string>
  temperature: number
  speed: number
  /** Whether the speech service can speak now. */
  ready: boolean
  errors: { voice?: string; temperature?: string; speed?: string }
  onVoices: (voices: Record<string, string>) => void
  onTemperature: (temperature: number) => void
  onSpeed: (speed: number) => void
}

/** The voice of the answers, its temperature, and its speed, for a provider that homeBuddy speaks for. */
export function SpeechFields({ language: setting, voices, temperature, speed, ready, errors, onVoices, onTemperature, onSpeed }: Props) {
  const id = useId()
  const language = primaryLanguage(conversationLanguage(setting, navigator.language))
  const known = knowsLanguage(language)
  const voice = known ? voices[language]! : ''
  const offered = known ? SPEECH_VOICES[language]! : []

  return (
    <>
      <div className="field col-span-full">
        {offered.length > 1 ? (
          <>
            <label htmlFor={id}>Voice</label>
            <select id={id} value={voice} aria-invalid={errors.voice !== undefined} aria-describedby={errors.voice ? `${id}-voice ${id}-voice-error` : `${id}-voice`}
              onChange={(event) => onVoices({ ...voices, [language]: event.target.value })}>
              {offered.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
            </select>
          </>
        ) : (
          <>
            <span>Voice</span>
            <p className="m-0">{known ? voice : 'None'}</p>
          </>
        )}
        <small id={`${id}-voice`}>
          {!known ? `homeBuddy cannot recognize and speak ${languageName(language)}. Choose another language on the page Conversation.`
            : offered.length > 1 ? `For answers in ${languageName(language)}.` : `The only voice for ${languageName(language)}.`}
        </small>
        {errors.voice && <span id={`${id}-voice-error`} className="field-error">{errors.voice}</span>}
      </div>
      <div className="field">
        <label htmlFor={`${id}-temperature`}>Temperature: {temperature.toFixed(1)}</label>
        <input id={`${id}-temperature`} type="range" min="0" max={MAX_TEMPERATURE} step="0.1" value={temperature}
          aria-invalid={errors.temperature !== undefined} aria-describedby={errors.temperature ? `${id}-hint ${id}-error` : `${id}-hint`}
          onChange={(event) => onTemperature(Number(event.target.value))} />
        <small id={`${id}-hint`}>A low value sounds even, a high one livelier but with more slips. It applies to all voices.</small>
        {errors.temperature && <span id={`${id}-error`} className="field-error">{errors.temperature}</span>}
      </div>
      <div className="field">
        <label htmlFor={`${id}-speed`}>Speed: {speed.toFixed(1)}</label>
        <input id={`${id}-speed`} type="range" min={MIN_SPEED} max={MAX_SPEED} step="0.1" value={speed}
          aria-invalid={errors.speed !== undefined} aria-describedby={errors.speed ? `${id}-pace ${id}-speed-error` : `${id}-pace`}
          onChange={(event) => onSpeed(Number(event.target.value))} />
        <small id={`${id}-pace`}>1.0 is the voice’s own speed. The pitch stays the same. It applies to all voices.</small>
        {errors.speed && <span id={`${id}-speed-error`} className="field-error">{errors.speed}</span>}
      </div>
      {known && (
        <div className="col-span-full">
          {/* A changed value replaces the button, which stops the sample. */}
          {ready ? <Listen key={`${voice} ${temperature} ${speed}`} sample={{ language, voice, temperature, speed }} />
            : <p className="hint">Speech is not available at the moment, because the homeBuddy computer does not answer. The settings can be saved anyway.</p>}
        </div>
      )}
    </>
  )
}

/** Speaks a text of the server with values that need not be saved. */
function Listen({ sample }: { sample: { language: string; voice: string; temperature: number; speed: number } }) {
  const [playing, setPlaying] = useState(false)
  const [failure, setFailure] = useState('')
  const running = useRef<{ controller: AbortController; context: AudioContext }>(undefined)

  const stop = () => {
    const { current } = running
    if (!current) return
    running.current = undefined
    current.controller.abort()
    void current.context.close().catch(() => {})
  }
  useEffect(() => {
    const leave = () => {
      stop()
      setPlaying(false)
    }
    const hide = () => { if (document.visibilityState === 'hidden') leave() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', leave)
      stop()
    }
  }, [])

  async function listen() {
    // Made by the press, because browsers require that.
    const own = running.current = { controller: new AbortController(), context: new AudioContext() }
    const over = (message: string) => {
      if (running.current !== own) return
      stop()
      setPlaying(false)
      setFailure(message)
    }
    setPlaying(true)
    setFailure('')
    try {
      const samples = new Int16Array(await requestSound('/api/settings/speech-sample', sample, own.controller.signal))
      if (running.current !== own) return
      const buffer = own.context.createBuffer(1, Math.max(1, samples.length), SPEAKING_RATE)
      buffer.getChannelData(0).set(Float32Array.from(samples, (value) => value / 32768))
      const source = own.context.createBufferSource()
      source.buffer = buffer
      source.connect(own.context.destination)
      source.onended = () => over('')
      source.start()
    } catch (error) {
      over(error instanceof Error ? error.message : 'The sample could not be played.')
    }
  }

  return (
    <div className="actions">
      <button type="button" className="button button-secondary" onClick={() => {
        if (!playing) return void listen()
        stop()
        setPlaying(false)
      }}>{playing ? 'Stop' : 'Listen'}</button>
      {failure && <span role="alert" className="field-error">{failure}</span>}
    </div>
  )
}
