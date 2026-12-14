/** Report shapes and the pure builder used by demo mode. The live path asks Postgres (report_summary, migration 0010) and gets the same shape back.
 *  Calendar hours, not business hours. Days are bucketed in the named IANA zone. */
export type Band = { group: string; open: number; d0: number; d1: number; d3: number; d7: number }
export type SlaKind = { met: number; breached: number; running_breached: number; by_priority: { priority: string; met: number; breached: number }[] }
export type Report = {
  volume: { day: string; created: number; resolved: number }[]
  resolution: { count: number; median_hours: number | null }
  sla: { response: SlaKind; resolution: SlaKind }
  backlog: Band[]
  csat: { count: number; average: number | null; resolved: number; response_rate: number | null }
  /** Set when a source cannot supply a section (demo mode); shown above the report. */
  note?: string
}
export const MAX_DAYS = 366

export const localDay = (iso: string | number, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
export const validTz = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false } }
const addDays = (d: string, n: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
export const days = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out }
/** Same rules and wording as report_summary(). */
export function rangeError(from: string, to: string, tz: string): string | null {
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > MAX_DAYS - 1) return 'Choose a range of at most 366 days, with the start before the end'
  return validTz(tz) ? null : 'Unknown time zone'
}
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 100) / 100 }

export type RepIncident = { created: string; resolved: string | null; status: string; group: string | null; res?: { stopped: boolean; breached: boolean; priority: string } }
export function buildReport(i: { incidents: RepIncident[]; surveys: { at: string; rating: number }[]; from: string; to: string; tz: string; now: string; note?: string }): Report {
  const inR = (iso: string) => { const d = localDay(iso, i.tz); return d >= i.from && d <= i.to }
  const volume = days(i.from, i.to).map((day) => ({ day, created: i.incidents.filter((x) => localDay(x.created, i.tz) === day).length, resolved: i.incidents.filter((x) => x.resolved && localDay(x.resolved, i.tz) === day).length }))
  const done = i.incidents.filter((x) => x.resolved && inR(x.resolved))
  const prio = new Map<string, { met: number; breached: number }>()
  let met = 0, breached = 0, running = 0
  for (const x of i.incidents) { const c = x.res; if (!c) continue
    if (c.stopped && x.resolved && inR(x.resolved)) { const p = prio.get(c.priority) ?? { met: 0, breached: 0 }; if (c.breached) { breached++; p.breached++ } else { met++; p.met++ } prio.set(c.priority, p) }
    else if (!c.stopped && c.breached) running++ }
  const empty: SlaKind = { met: 0, breached: 0, running_breached: 0, by_priority: [] }
  const age = (x: RepIncident) => (Date.parse(i.now) - Date.parse(x.created)) / 86400000
  const groups = new Map<string, Band>()
  for (const x of i.incidents.filter((y) => ['new', 'assigned', 'in_progress', 'on_hold'].includes(y.status))) {
    const g = x.group ?? 'Unassigned', b = groups.get(g) ?? { group: g, open: 0, d0: 0, d1: 0, d3: 0, d7: 0 }, a = age(x)
    b.open++; if (a < 1) b.d0++; else if (a < 3) b.d1++; else if (a < 7) b.d3++; else b.d7++; groups.set(g, b)
  }
  const sv = i.surveys.filter((s) => inR(s.at))
  return {
    volume, resolution: { count: done.length, median_hours: median(done.map((x) => (Date.parse(x.resolved!) - Date.parse(x.created)) / 3600000)) },
    sla: { response: empty, resolution: { met, breached, running_breached: running, by_priority: [...prio].sort(([a], [b]) => (a < b ? -1 : 1)).map(([priority, v]) => ({ priority, ...v })) } },
    backlog: [...groups.values()].sort((a, b) => (a.group < b.group ? -1 : 1)),
    csat: { count: sv.length, average: sv.length ? Math.round((sv.reduce((s, x) => s + x.rating, 0) / sv.length) * 100) / 100 : null, resolved: done.length, response_rate: done.length ? Math.min(1, Math.round((sv.length / done.length) * 100) / 100) : null },
    note: i.note,
  }
}

/** CSV of the aggregates only (never ticket text). Cells starting with = + - @ are prefixed so a spreadsheet cannot run them as formulas. */
export const csvCell = (v: string | number | null) => { const s = v === null ? '' : String(v); const safe = /^[=+\-@\t\r]/.test(s) && typeof v === 'string' ? "'" + s : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }
export function toCsv(r: Report): string {
  const rows: (string | number | null)[][] = [['section', 'label', 'a', 'b', 'c', 'd', 'e']]
  r.volume.forEach((v) => rows.push(['volume', v.day, v.created, v.resolved]))
  rows.push(['resolution', 'count, median hours', r.resolution.count, r.resolution.median_hours])
  for (const k of ['response', 'resolution'] as const) { const s = r.sla[k]; rows.push([`sla ${k}`, 'met, breached, running breached', s.met, s.breached, s.running_breached]); s.by_priority.forEach((p) => rows.push([`sla ${k}`, p.priority, p.met, p.breached])) }
  r.backlog.forEach((b) => rows.push(['backlog', b.group, b.open, b.d0, b.d1, b.d3, b.d7]))
  rows.push(['csat', 'count, average, resolved, response rate', r.csat.count, r.csat.average, r.csat.resolved, r.csat.response_rate])
  return rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n'
}
