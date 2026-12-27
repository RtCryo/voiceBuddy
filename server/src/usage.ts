import type { Price, Usage, UsageView } from '../../shared/types.ts'
import type { Database } from './db.ts'

const FIELDS = ['audioIn', 'textIn', 'audioCached', 'textCached', 'audioOut', 'textOut'] as const
const MAX_TOKENS = 200_000

export function parseUsage(input: unknown): Usage | null {
  const source = (input ?? {}) as Record<string, unknown>
  const usage = {} as Usage
  for (const field of FIELDS) {
    const value = source[field]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_TOKENS) return null
    usage[field] = value
  }
  return usage.audioCached <= usage.audioIn && usage.textCached <= usage.textIn ? usage : null
}

export function cost(usage: Usage, price: Price): number {
  return ((usage.audioIn - usage.audioCached) * price.audioIn + usage.audioCached * price.audioCached
    + (usage.textIn - usage.textCached) * price.textIn + usage.textCached * price.textCached
    + usage.audioOut * price.audioOut + usage.textOut * price.textOut) / 1_000_000
}

/** The calendar day of `at` in the time zone, as YYYY-MM-DD. */
export const dayIn = (timeZone: string, at: Date) => new Intl.DateTimeFormat('en-CA', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(at)

export class UsageStore {
  readonly #db: Database
  readonly #now: () => Date

  constructor(db: Database, now: () => Date = () => new Date()) {
    this.#db = db
    this.#now = now
  }

  startSession(session: { id: string; account: string; product: string; provider: string; model: string }) {
    this.#db.prepare('INSERT INTO sessions (id, account, product, provider, model, started_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(session.id, session.account, session.product, session.provider, session.model, this.#now().toISOString())
  }

  /** Records one response. Returns the cost, or 0 for a duplicate report. */
  record(sessionId: string, seq: number, usage: Usage, price: Price, timeZone: string): number {
    const now = this.#now()
    const amount = cost(usage, price)
    const result = this.#db.prepare('INSERT OR IGNORE INTO usage_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sessionId, seq, dayIn(timeZone, now), now.toISOString(), usage.audioIn, usage.textIn,
        usage.audioCached, usage.textCached, usage.audioOut, usage.textOut, amount)
    return result.changes === 1 ? amount : 0
  }

  endSession(sessionId: string, durationSeconds: number, reason: string): boolean {
    return this.#db.prepare('UPDATE sessions SET duration_seconds = ?, end_reason = ? WHERE id = ? AND end_reason IS NULL')
      .run(durationSeconds, reason, sessionId).changes === 1
  }

  todayUsd(timeZone: string): number {
    const row = this.#db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM usage_events WHERE day = ?')
      .get(dayIn(timeZone, this.#now()))
    return Number(row!.usd)
  }

  limitReached(timeZone: string, limitUsd: number): boolean {
    return this.todayUsd(timeZone) >= limitUsd
  }

  view(timeZone: string, dailyLimitUsd: number): UsageView {
    const month = dayIn(timeZone, this.#now()).slice(0, 7)
    const days = this.#db.prepare(
      'SELECT u.day AS day, s.product AS product, SUM(u.cost_usd) AS usd, COUNT(DISTINCT s.id) AS conversations '
      + 'FROM usage_events u JOIN sessions s ON s.id = u.session_id WHERE u.day LIKE ? '
      + 'GROUP BY u.day, s.product ORDER BY u.day DESC, s.product').all(`${month}-%`)
      .map((row) => ({
        day: String(row.day), product: String(row.product),
        usd: Number(row.usd), conversations: Number(row.conversations),
      }))
    return {
      todayUsd: this.todayUsd(timeZone),
      monthUsd: days.reduce((sum, row) => sum + row.usd, 0),
      dailyLimitUsd,
      days,
    }
  }

  /** Deletes records older than 13 months. */
  cleanup() {
    const limit = this.#now()
    limit.setUTCMonth(limit.getUTCMonth() - 13)
    this.#db.prepare('DELETE FROM sessions WHERE started_at < ?').run(limit.toISOString())
  }
}
