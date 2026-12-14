import { describe, expect, it } from 'vitest'
import { DAY_CASES } from './reportCases'
import { buildReport, csvCell, localDay, rangeError, toCsv, type RepIncident } from './reports'

const TZ = 'Europe/Copenhagen', NOW = '2026-12-14T12:00:00Z'
// The same tickets as supabase/tests/reports.test.ts (resolution clocks only: demo mode has no stored clock history), so the shared numbers must agree.
const inc = (created: string, status: string, group: string | null, resolved: string | null = null, res?: RepIncident['res']): RepIncident => ({ created, resolved, status, group, res })
const fixtures = [
  inc('2026-12-01T10:00:00Z', 'resolved', 'Help Desk', '2026-12-01T14:00:00Z', { stopped: true, breached: false, priority: 'P1' }),
  inc('2026-12-02T10:00:00Z', 'resolved', 'Help Desk', '2026-12-03T10:00:00Z', { stopped: true, breached: true, priority: 'P3' }),
  inc('2026-12-05T23:30:00Z', 'new', null), inc('2026-12-10T10:00:00Z', 'in_progress', 'Network', null, { stopped: false, breached: true, priority: 'P2' }),
  inc('2026-12-13T10:00:00Z', 'on_hold', 'Help Desk'), inc('2026-12-14T09:00:00Z', 'new', null),
]
const rep = (from = '2026-12-01', to = '2026-12-14') => buildReport({ incidents: fixtures, surveys: [{ at: '2026-12-02T09:00:00Z', rating: 5 }, { at: '2026-12-04T09:00:00Z', rating: 3 }], from, to, tz: TZ, now: NOW })

describe('report builder (same numbers as the database tests)', () => {
  it('volume is zero-filled and bucketed in the zone', () => {
    const r = rep(); expect(r.volume).toHaveLength(14)
    expect(r.volume.find((v) => v.day === '2026-12-06')!.created).toBe(1); expect(r.volume.find((v) => v.day === '2026-12-05')!.created).toBe(0)
    expect(r.volume.reduce((s, v) => s + v.created, 0)).toBe(6)
  })
  it('median hours, resolution SLA, backlog bands and satisfaction match the SQL fixtures', () => {
    const r = rep()
    expect(r.resolution).toEqual({ count: 2, median_hours: 14 })
    expect([r.sla.resolution.met, r.sla.resolution.breached, r.sla.resolution.running_breached]).toEqual([1, 1, 1])
    const u = r.backlog.find((b) => b.group === 'Unassigned')!; expect([u.open, u.d0, u.d7]).toEqual([2, 1, 1])
    expect(r.backlog.reduce((s, b) => s + b.open, 0)).toBe(4)
    expect(r.csat).toEqual({ count: 2, average: 4, resolved: 2, response_rate: 1 })
  })
  it('an empty range has zero-filled days and nulls', () => {
    const r = rep('2026-01-01', '2026-01-03'); expect(r.volume).toHaveLength(3); expect(r.resolution.median_hours).toBeNull(); expect(r.csat.average).toBeNull()
  })
  it('limits match report_summary', () => {
    expect(rangeError('2026-12-14', '2026-12-01', TZ)).toMatch(/at most 366 days/); expect(rangeError('2025-01-01', '2026-12-14', TZ)).toMatch(/at most 366 days/)
    expect(rangeError('2025-12-14', '2026-12-14', TZ)).toBeNull(); expect(rangeError('2026-12-01', '2026-12-14', 'Mars/Phobos')).toBe('Unknown time zone')
  })
})
describe('day bucketing', () => {
  it('Intl agrees with the cases Postgres is checked against', () => { for (const [iso, tz, day] of DAY_CASES) expect([iso, tz, localDay(iso, tz)]).toEqual([iso, tz, day]) })
})
describe('CSV', () => {
  it('neutralises spreadsheet formulas and quotes special characters, and contains only aggregates', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`); expect(csvCell('+1')).toBe("'+1"); expect(csvCell('a,b')).toBe('"a,b"'); expect(csvCell(-3)).toBe('-3'); expect(csvCell(null)).toBe('')
    const csv = toCsv({ ...rep(), backlog: [{ group: '=cmd|x', open: 1, d0: 1, d1: 0, d3: 0, d7: 0 }] }); expect(csv).toContain("'=cmd|x"); expect(csv.split('\n')[0]).toBe('section,label,a,b,c,d,e')
  })
})
