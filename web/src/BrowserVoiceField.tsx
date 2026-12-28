import { useEffect, useId, useRef, useState } from 'react'
import { automaticVoice, type BrowserVoices, chooseVoice, preferredVoice, primaryLanguage, recognitionLanguage, voicesOf } from '../../shared/voices.ts'

const synthesis = () => window.speechSynthesis as SpeechSynthesis | undefined

/** The voices of this browser. Many browsers deliver them after the page was shown. */
function useVoices() {
  const [voices, setVoices] = useState(() => synthesis()?.getVoices() ?? [])
  useEffect(() => {
    const speech = synthesis()
    if (!speech) return
    const update = () => setVoices(speech.getVoices())
    update()
    speech.addEventListener('voiceschanged', update)
    return () => speech.removeEventListener('voiceschanged', update)
  }, [])
  return voices
}

type Props = {
  /** `auto` or a language code, as selected in the form. */
  language: string
  preferred: BrowserVoices
  error?: string
  onChange: (preferred: BrowserVoices) => void
}

/** The field Voice for a provider that speaks with the browser. */
export function BrowserVoiceField({ language, preferred, error, onChange }: Props) {
  const id = useId()
  const voices = useVoices()
  const tag = recognitionLanguage(language, navigator.language)
  const offered = voicesOf(voices, tag)
  const automatic = automaticVoice(voices, tag)
  const selected = preferredVoice(voices, tag, preferred)
  const voice = selected ?? automatic
  const hint = !synthesis() ? 'This browser cannot speak.'
    : !voice ? `This browser has no voice for ${new Intl.DisplayNames('en', { type: 'language' }).of(primaryLanguage(tag))}.`
      : voice.localService ? '' : 'This voice works online: the text of the answers may be sent to its maker.'
  const group = (label: string, entries: SpeechSynthesisVoice[]) => entries.length > 0 && (
    <optgroup label={label}>
      {entries.map(({ voiceURI, name }) => <option key={voiceURI} value={voiceURI}>{name}</option>)}
    </optgroup>
  )

  return (
    <div className="field">
      <label htmlFor={id}>Voice</label>
      <div className="flex flex-wrap items-start gap-2">
        <select id={id} className="min-w-0 flex-1 basis-40" value={selected?.voiceURI ?? ''} disabled={!voice}
          aria-invalid={error !== undefined} aria-describedby={`${id}-hint`}
          onChange={(event) => onChange(chooseVoice(preferred, voices, tag, event.target.value || null))}>
          <option value="">{automatic ? `Automatic (${automatic.name})` : 'Automatic'}</option>
          {group('On this device', offered.filter((entry) => entry.localService))}
          {group('Online', offered.filter((entry) => !entry.localService))}
        </select>
        {/* A changed selection replaces the button, which stops the sample. */}
        {voice && <Listen key={`${tag} ${selected?.voiceURI ?? ''} ${voice.voiceURI}`} voice={voice} language={tag} />}
      </div>
      <small id={`${id}-hint`} hidden={!hint}>{hint}</small>
      {error && <span className="field-error">{error}</span>}
    </div>
  )
}

/** Speaks the current date and time: any language can format them, and they are nothing personal. */
function Listen({ voice, language }: { voice: SpeechSynthesisVoice; language: string }) {
  const [failed, setFailed] = useState(false)
  /** Also keeps the utterance alive, because Chrome drops the events of a collected one. */
  const sample = useRef<SpeechSynthesisUtterance>(undefined)

  useEffect(() => {
    const stop = () => {
      if (!sample.current) return
      sample.current = undefined
      synthesis()!.cancel()
    }
    const hide = () => { if (document.visibilityState === 'hidden') stop() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', stop)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [])

  function listen() {
    const utterance = new SpeechSynthesisUtterance(
      new Intl.DateTimeFormat(language, { dateStyle: 'full', timeStyle: 'short' }).format(new Date()))
    utterance.voice = voice
    utterance.lang = language
    const over = (error: boolean) => {
      // Stopping a sample is reported as an error too.
      if (sample.current !== utterance) return
      sample.current = undefined
      setFailed(error)
    }
    utterance.onend = () => over(false)
    utterance.onerror = () => over(true)
    setFailed(false)
    const running = sample.current !== undefined
    sample.current = utterance
    if (running) synthesis()!.cancel()
    synthesis()!.speak(utterance)
  }

  return (
    <>
      <button type="button" className="button button-secondary" onClick={listen}>Listen</button>
      {failed && <span role="alert" className="field-error basis-full">This voice could not be played.</span>}
    </>
  )
}
