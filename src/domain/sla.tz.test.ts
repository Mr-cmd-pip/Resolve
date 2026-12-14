import { describe, expect, it } from 'vitest'
import { addBusinessMinutes, businessMinutesBetween, computeSla, weekdayCalendar } from './sla'
import { ADD_CASES, MINUTES_CASES } from './slaCases'

describe('IANA time-zone calendars (deterministic)', () => {
  it.each(MINUTES_CASES)('business minutes: $name', (c) => {
    expect(businessMinutesBetween(c.cal, new Date(c.start), new Date(c.end))).toBe(c.expected)
  })
  it.each(ADD_CASES)('add business minutes: $name', (c) => {
    expect(addBusinessMinutes(c.cal, new Date(c.start), c.minutes).toISOString()).toBe(c.expected)
  })
  it('rejects unknown zones', () => { expect(() => weekdayCalendar('Mars/Phobos')).toThrow(/Unknown time zone/) })
  it('Singapore and Manila agree (both UTC+8, no DST) but differ from London for the same ticket', () => {
    const t = { start: new Date('2026-01-05T07:00:00Z'), end: new Date('2026-01-06T03:00:00Z') }
    const m = (z: string) => businessMinutesBetween(weekdayCalendar(z), t.start, t.end)
    expect(m('Asia/Singapore')).toBe(m('Asia/Manila')); expect(m('Asia/Singapore')).not.toBe(m('Europe/London'))
  })
  it('SLA fold across a DST weekend: breach, pause and resume use business time', () => {
    const c = weekdayCalendar('America/New_York')
    const ev = [{ type: 'start', at: new Date('2026-03-06T20:00:00Z') }, { type: 'pause', at: new Date('2026-03-06T21:00:00Z') }, { type: 'resume', at: new Date('2026-03-09T13:00:00Z') }] as const
    const s = computeSla(c, [...ev], 240, new Date('2026-03-09T14:00:00Z')) // Fri 60 + Mon 09:00→10:00 EDT 60
    expect(s.elapsedMinutes).toBe(120); expect(s.dueAt?.toISOString()).toBe('2026-03-09T16:00:00.000Z'); expect(s.breached).toBe(false)
  })
})
