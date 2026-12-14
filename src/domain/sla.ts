/**
 * Business-time SLA engine. Pure functions, no clock access: callers pass `now`.
 * shortcut: calendars use a fixed UTC offset (no DST); upgrade by resolving offset per-instant via Intl.
 */
export type Calendar = {
  utcOffsetMinutes: number
  /** index 0=Sun..6=Sat → [startMinute, endMinute) of local day, or null if closed */
  hours: Record<number, [number, number] | null>
  /** local dates 'YYYY-MM-DD' */
  holidays: string[]
}

const MIN = 60_000
const DAY = 1440

/** Mon–Fri 09:00–17:00 */
export const weekdayCalendar = (utcOffsetMinutes = 0, holidays: string[] = []): Calendar => ({
  utcOffsetMinutes, holidays,
  hours: { 0: null, 1: [540, 1020], 2: [540, 1020], 3: [540, 1020], 4: [540, 1020], 5: [540, 1020], 6: null },
})

const localMs = (c: Calendar, t: number) => t + c.utcOffsetMinutes * MIN
const dayWindow = (c: Calendar, dayStartLocalMs: number): [number, number] | null => {
  const d = new Date(dayStartLocalMs)
  if (c.holidays.includes(d.toISOString().slice(0, 10))) return null
  const h = c.hours[d.getUTCDay()]
  return h ? [dayStartLocalMs + h[0] * MIN, dayStartLocalMs + h[1] * MIN] : null
}
const startOfDay = (ms: number) => Math.floor(ms / (DAY * MIN)) * DAY * MIN

/** Business minutes in [start, end). */
export function businessMinutesBetween(c: Calendar, start: Date, end: Date): number {
  const s = localMs(c, start.getTime()), e = localMs(c, end.getTime())
  if (e <= s) return 0
  let total = 0
  for (let d = startOfDay(s); d < e; d += DAY * MIN) {
    const w = dayWindow(c, d)
    if (w) total += Math.max(0, Math.min(e, w[1]) - Math.max(s, w[0])) / MIN
  }
  return total
}

/** Instant at which `minutes` business minutes have elapsed after `start`. */
export function addBusinessMinutes(c: Calendar, start: Date, minutes: number): Date {
  let remaining = minutes
  let cursor = localMs(c, start.getTime())
  for (let i = 0; i < 3660; i++) {
    const d = startOfDay(cursor)
    const w = dayWindow(c, d)
    if (w && cursor < w[1]) {
      const from = Math.max(cursor, w[0])
      const avail = (w[1] - from) / MIN
      if (remaining <= avail) return new Date(from + remaining * MIN - c.utcOffsetMinutes * MIN)
      remaining -= avail
    }
    cursor = d + DAY * MIN
  }
  throw new Error('Calendar has no working time')
}

export type SlaEventType = 'start' | 'pause' | 'resume' | 'stop'
export type SlaEvent = { type: SlaEventType; at: Date }

export type SlaState = {
  elapsedMinutes: number
  running: boolean
  stopped: boolean
  breached: boolean
  dueAt: Date | null // null while paused (clock not running) or no start yet
  pctUsed: number
}

/** Folds the event log into elapsed business time. Duplicate/invalid events are ignored (idempotent). */
export function computeSla(c: Calendar, events: SlaEvent[], targetMinutes: number, now: Date): SlaState {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime())
  let elapsed = 0, runningSince: Date | null = null, started = false, stopped = false
  for (const ev of sorted) {
    if (stopped) break
    if (ev.type === 'start' && !started) { started = true; runningSince = ev.at }
    else if (ev.type === 'resume' && started && !runningSince) runningSince = ev.at
    else if ((ev.type === 'pause' || ev.type === 'stop') && runningSince) {
      elapsed += businessMinutesBetween(c, runningSince, ev.at); runningSince = null
    }
    if (ev.type === 'stop' && started) stopped = true
  }
  const running = runningSince !== null
  if (running) elapsed += businessMinutesBetween(c, runningSince!, now)
  const dueAt = running ? addBusinessMinutes(c, now, Math.max(0, targetMinutes - elapsed)) : null
  return { elapsedMinutes: elapsed, running, stopped, breached: elapsed > targetMinutes, dueAt, pctUsed: elapsed / targetMinutes }
}

/** Highest escalation threshold (fractions of target, e.g. [0.75, 1]) reached, or null. Caller de-dupes via sla_events. */
export const escalationLevel = (pctUsed: number, thresholds = [0.75, 1]): number | null =>
  thresholds.filter((t) => pctUsed >= t).at(-1) ?? null

/**
 * Policy (documented in docs/SLA.md):
 * - Response SLA: starts on creation; stops on first agent public comment or first move to in_progress.
 *   Never paused by on_hold; reassignment and reopening do not affect it.
 * - Resolution SLA: starts on creation; pauses in on_hold; resumes on leaving it; stops on resolved.
 *   Reassignment keeps the clock running. Reopen starts a new resolution SLA instance (response is not restarted).
 */
export const SLA_POLICY = {
  response: { start: 'created', pause: [], stop: ['first_agent_public_comment', 'in_progress'], reassignment: 'no effect', reopen: 'no effect' },
  resolution: { start: 'created', pause: ['on_hold'], stop: ['resolved'], reassignment: 'no effect', reopen: 'new instance' },
} as const

/** Default targets in business minutes by priority. */
export const DEFAULT_TARGETS: Record<string, { response: number; resolution: number }> = {
  P1: { response: 15, resolution: 240 }, P2: { response: 60, resolution: 480 },
  P3: { response: 240, resolution: 960 }, P4: { response: 480, resolution: 2400 }, P5: { response: 960, resolution: 4800 },
}
