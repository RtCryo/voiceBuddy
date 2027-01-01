import { useEffect, useId, useRef, useState } from 'react'
import { knowsLanguage, MAX_SPEED, MAX_TEMPERATURE, MIN_SPEED, SPEAKING_RATE, SPEECH_VOICES } from '../../shared/speech.ts'
import { conversationLanguage, languageName, primaryLanguage } from '../../shared/voices.ts'
import { requestSound } from './api.ts'
import { PlayIcon, StopIcon } from './Icons.tsx'

/** What the names of the voices do not say. */
const VOICE_NAMES: Record<string, string> = {
  'en-us-f': 'Female', 'en-us-m': 'Male', 'ru-f': 'Female', ru: 'Male', uk: 'Female', de: 'Male', fr: 'Female',
}
const voiceName = (voice: string) => VOICE_NAMES[voice] ?? voice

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

  const listen = known && ready && <Listen key={`${voice} ${temperature} ${speed}`} sample={{ language, voice, temperature, speed }} />

  return (
    <>
      <div className="field">
        {offered.length > 1 ? <label htmlFor={id}>Voice</label> : <span>Voice</span>}
        {/* A changed value replaces the Listen button, which stops the sample. */}
        <div className="field-row">
          {offered.length > 1 ? (
            <select id={id} value={voice} aria-invalid={errors.voice !== undefined} aria-describedby={errors.voice && `${id}-voice-error`}
              onChange={(event) => onVoices({ ...voices, [language]: event.target.value })}>
              {offered.map((entry) => <option key={entry} value={entry}>{voiceName(entry)}</option>)}
            </select>
          ) : <p>{known ? voiceName(voice) : 'None'}</p>}
          {listen}
        </div>
        {!known ? <small>homeBuddy cannot recognize and speak {languageName(language)}. Choose another language.</small>
          : offered.length === 1 && <small>The only {languageName(language)} voice.</small>}
        {known && !ready && <small>Speech is not available at the moment, because the homeBuddy computer does not answer. The settings can be saved anyway.</small>}
        {errors.voice && <span id={`${id}-voice-error`} className="field-error">{errors.voice}</span>}
      </div>
      <Slider label="Temperature" value={temperature} min={0} max={MAX_TEMPERATURE} ends={['Even', 'Lively, more slips']} error={errors.temperature} onChange={onTemperature} />
      <Slider label="Speed" value={speed} min={MIN_SPEED} max={MAX_SPEED} ends={['Slower', 'Faster']} error={errors.speed} onChange={onSpeed} />
    </>
  )
}

function Slider({ label, value, min, max, ends, error, onChange }: {
  label: string; value: number; min: number; max: number; ends: [string, string]; error?: string; onChange: (value: number) => void
}) {
  const id = useId()
  return (
    <div className="field slider">
      <div><label htmlFor={id}>{label}</label><output htmlFor={id}>{value.toFixed(1)}</output></div>
      <input id={id} type="range" min={min} max={max} step="0.1" value={value}
        aria-invalid={error !== undefined} aria-describedby={error ? `${id}-ends ${id}-error` : `${id}-ends`}
        onChange={(event) => onChange(Number(event.target.value))} />
      <small id={`${id}-ends`}><span>{ends[0]}</span>{' '}<span>{ends[1]}</span></small>
      {error && <span id={`${id}-error`} className="field-error">{error}</span>}
    </div>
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
    <>
      <button type="button" className="button button-secondary" onClick={() => {
        if (!playing) return void listen()
        stop()
        setPlaying(false)
      }}>{playing ? <StopIcon size={16} /> : <PlayIcon size={16} />}{playing ? 'Stop' : 'Listen'}</button>
      {failure && <span role="alert" className="field-error">{failure}</span>}
    </>
  )
}
