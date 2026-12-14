import { computeSla, DEFAULT_TARGETS, weekdayCalendar, type Calendar, type SlaEvent, type SlaState } from './sla'
import type { Priority, Status } from './types'

// Demo calendar: Mon–Fri 09:00–17:00 Singapore time, Christmas closed, Christmas Eve half day. Live calendars come from the database.
export const DEFAULT_CAL: Calendar = weekdayCalendar('Asia/Singapore', ['2026-12-25'], { '2026-12-24': [540, 780] })

type H = { from: Status | null; to: Status; at: string }
/** Derives both SLA clocks from the ticket's history (see docs/SLA.md). `replyAts` = public replies by anyone but the caller. */
export function incidentSla(i: { createdAt: string; priority: Priority }, history: H[], replyAts: string[], now: Date, cal = DEFAULT_CAL): { resp: SlaState; res: SlaState } {
  const hist = [...history].sort((a, b) => a.at.localeCompare(b.at))
  const res: SlaEvent[] = [{ type: 'start', at: new Date(i.createdAt) }]
  for (const x of hist) {
    if (x.from === 'resolved' && x.to === 'in_progress') { res.length = 0; res.push({ type: 'start', at: new Date(x.at) }); continue } // reopen = new resolution instance
    if (x.to === 'on_hold') res.push({ type: 'pause', at: new Date(x.at) })
    else if (x.from === 'on_hold') res.push({ type: 'resume', at: new Date(x.at) })
    if (x.to === 'resolved' || x.to === 'cancelled') res.push({ type: 'stop', at: new Date(x.at) })
  }
  const resp: SlaEvent[] = [{ type: 'start', at: new Date(i.createdAt) }]
  const firstWork = hist.find((x) => x.to === 'in_progress')?.at
  const stop = [...replyAts, ...(firstWork ? [firstWork] : [])].sort()[0]
  if (stop) resp.push({ type: 'stop', at: new Date(stop) })
  const t = DEFAULT_TARGETS[i.priority]
  return { resp: computeSla(cal, resp, t.response, now), res: computeSla(cal, res, t.resolution, now) }
}
