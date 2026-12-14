import { DateTime, IANAZone } from 'luxon'

/**
 * Business-time SLA engine. Pure functions, no clock access: callers pass `now`.
 * Calendars use IANA time zones (DST-aware). The server-side SQL implementation (migration 0004)
 * is authoritative for persisted tickets; this one drives the demo and the UI, and a parity test keeps them aligned.
 * Known edge: a window boundary that falls inside the repeated hour of a fall-back transition can differ by 1h
 * between this engine (Luxon picks the first occurrence) and PostgreSQL (picks the second).
 */
export type Window = [startMinute: number, endMinute: number] // minutes after local midnight, end exclusive, 1440 = next midnight
export type Calendar = {
  timeZone: string
  /** index 0=Sun..6=Sat → working window, or null if closed */
  hours: Record<number, Window | null>
  /** local dates 'YYYY-MM-DD' → replacement window, or null for a closed day (holiday). Wins over `hours`. */
  exceptions: Record<string, Window | null>
}

const MIN = 60_000

/** Mon–Fri 09:00–17:00 local time. */
export const weekdayCalendar = (timeZone = 'UTC', holidays: string[] = [], exceptions: Record<string, Window | null> = {}): Calendar => {
  if (!IANAZone.isValidZone(timeZone)) throw new Error(`Unknown time zone: ${timeZone}`)
  return {
    timeZone,
    hours: { 0: null, 1: [540, 1020], 2: [540, 1020], 3: [540, 1020], 4: [540, 1020], 5: [540, 1020], 6: null },
    exceptions: { ...Object.fromEntries(holidays.map((h) => [h, null])), ...exceptions },
  }
}

// Wall-clock time on a local day → instant. Nonexistent times (spring-forward gap) move forward, like PostgreSQL.
const wall = (day: DateTime, minutes: number) =>
  minutes >= 1440 ? day.plus({ days: 1 }).startOf('day')
    : DateTime.fromObject({ year: day.year, month: day.month, day: day.day, hour: Math.floor(minutes / 60), minute: minutes % 60 }, { zone: day.zone })

function windowOf(c: Calendar, day: DateTime): [number, number] | null {
  const key = day.toISODate()!
  const w = key in c.exceptions ? c.exceptions[key] : c.hours[day.weekday % 7] // Luxon: 1=Mon..7=Sun
  return w ? [wall(day, w[0]).toMillis(), wall(day, w[1]).toMillis()] : null
}
const dayStart = (c: Calendar, ms: number) => DateTime.fromMillis(ms, { zone: c.timeZone }).startOf('day')

/** Business minutes in [start, end). */
export function businessMinutesBetween(c: Calendar, start: Date, end: Date): number {
  const s = start.getTime(), e = end.getTime()
  if (e <= s) return 0
  let total = 0
  for (let d = dayStart(c, s); d.toMillis() < e; d = d.plus({ days: 1 }).startOf('day')) {
    const w = windowOf(c, d)
    if (w) total += Math.max(0, Math.min(e, w[1]) - Math.max(s, w[0])) / MIN
  }
  return total
}

/** Instant at which `minutes` business minutes have elapsed after `start`. */
export function addBusinessMinutes(c: Calendar, start: Date, minutes: number): Date {
  let remaining = minutes
  const s = start.getTime()
  let d = dayStart(c, s)
  for (let i = 0; i < 3660; i++, d = d.plus({ days: 1 }).startOf('day')) {
    const w = windowOf(c, d)
    if (w && s < w[1]) {
      const from = Math.max(s, w[0])
      const avail = (w[1] - from) / MIN
      if (remaining <= avail) return new Date(from + remaining * MIN)
      remaining -= avail
    }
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
