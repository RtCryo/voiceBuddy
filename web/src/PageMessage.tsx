import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

const GAP = 12
/** The bottom padding of the page, which a message may use without more room. */
const PADDING = 88

const covers = (message: DOMRect, top: number, element: Element) => {
  const rect = element.getBoundingClientRect()
  return rect.bottom > top && rect.top < top + message.height && rect.right > message.left && rect.left < message.right
}

/**
 * The success or error of an action. It takes no height in the page and stays until the next action.
 * A `failure` that can be tried again, such as signing out, stands beside them until that is done.
 * It lies at the lower edge, or at the upper one while it would cover the focused element or a Save button.
 * There it keeps below the strip of a narrow screen, so the navigation stays free.
 */
export function PageMessage({ section, notice, error, failure }: {
  section: string; notice: string; error: string; failure?: { message: string; onRetry: () => void }
}) {
  const failed = failure?.message
  const box = useRef<HTMLDivElement>(null)
  /** The distance from the upper edge while the message lies there. */
  const [top, setTop] = useState<number>()
  // Room at the end of the page, so that everything can be scrolled clear of the message. It only
  // shrinks with another section, because a shrinking page would move the form under the pointer.
  const [room, setRoom] = useState({ section, height: 0 })
  if (room.section !== section) setRoom({ section, height: 0 })

  const place = useCallback(() => {
    const shown = [...box.current!.querySelectorAll('.notice')]
    if (!shown.length) return setTop(undefined)
    const rect = box.current!.getBoundingClientRect()
    const focused = document.activeElement?.closest('main') ? [document.activeElement] : []
    const kept = [...focused, ...document.querySelectorAll('main button[type="submit"]')]
    const count = (edge: number) => kept.filter((element) => covers(rect, edge, element))
    const strip = document.querySelector('.sidebar')?.getBoundingClientRect()
    const upper = strip && strip.width > window.innerWidth / 2 ? Math.max(GAP, strip.bottom + GAP) : GAP
    const below = count(window.innerHeight - GAP - rect.height)
    const above = count(upper)
    const moves = below.length > 0 && (above.length === 0 || (below.includes(focused[0]!) && !above.includes(focused[0]!)))
    setTop(moves ? upper : undefined)
  }, [])

  useLayoutEffect(() => {
    place()
    const height = notice || error || failed ? Math.max(0, box.current!.offsetHeight + 2 * GAP - PADDING) : 0
    setRoom((former) => height > former.height ? { ...former, height } : former)
  }, [notice, error, failed, place])

  useEffect(() => {
    const events = ['scroll', 'resize', 'focusin'] as const
    for (const event of events) window.addEventListener(event, place, { passive: true })
    return () => { for (const event of events) window.removeEventListener(event, place) }
  }, [place])

  return <>
    <div ref={box} className={`page-message${top === undefined ? '' : ' at-top'}`} style={{ top }}>
      {failure && <div role="alert" className="notice notice-error">
        <span>{failure.message}</span>
        <button type="button" className="button button-secondary" onClick={failure.onRetry}>Try again</button>
      </div>}
      {error && <div role="alert" className="notice notice-error">{error}</div>}
      <div role="status" aria-live="polite" className={notice ? 'notice notice-success' : 'sr-only'}>{notice}</div>
    </div>
    <div style={{ height: room.height }} />
  </>
}
