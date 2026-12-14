import { describe, expect, it } from 'vitest'
import { calcPriority, overridePriority } from './priority'
import { validateTransition, canReopen } from './lifecycle'
import { addBusinessMinutes, businessMinutesBetween, computeSla, escalationLevel, weekdayCalendar } from './sla'
import { runWorkflows, type WfRule, type WfEvent } from './workflow'

const d = (s: string) => new Date(s + 'Z')
// 2026-01-05 is a Monday. Calendar: Mon–Fri 09:00–17:00 UTC, holiday Wed 2026-01-07.
const cal = weekdayCalendar('UTC', ['2026-01-07'])

describe('priority', () => {
  it('maps the matrix corners', () => {
    expect(calcPriority(1, 1)).toBe('P1')
    expect(calcPriority(3, 3)).toBe('P5')
    expect(calcPriority(2, 3)).toBe('P4')
  })
  it('requires authorization and reason for override', () => {
    expect(() => overridePriority('P3', 'P1', 'ceo affected', { id: 'u', role: 'requester' }, d('2026-01-05T10:00:00'))).toThrow(/authorized/)
    expect(() => overridePriority('P3', 'P1', '  ', { id: 'u', role: 'agent' }, d('2026-01-05T10:00:00'))).toThrow(/reason/)
    expect(overridePriority('P3', 'P1', 'ceo affected', { id: 'u', role: 'agent' }, d('2026-01-05T10:00:00')).to).toBe('P1')
  })
})

describe('lifecycle', () => {
  const now = d('2026-01-05T10:00:00')
  it('rejects illegal moves', () => {
    expect(validateTransition({ from: 'new', to: 'resolved', now })[0]).toMatch(/Cannot move/)
    expect(validateTransition({ from: 'closed', to: 'in_progress', now })).not.toEqual([])
  })
  it('requires resolution info and hold reason', () => {
    expect(validateTransition({ from: 'in_progress', to: 'resolved', now })).toHaveLength(2)
    expect(validateTransition({ from: 'in_progress', to: 'resolved', resolutionCode: 'fixed', resolutionNotes: 'Restarted the service.', now })).toEqual([])
    expect(validateTransition({ from: 'in_progress', to: 'on_hold', now })).toHaveLength(1)
  })
  it('requires a group to assign', () => {
    expect(validateTransition({ from: 'new', to: 'assigned', now })).toHaveLength(1)
  })
  it('limits reopening to the window', () => {
    expect(canReopen('resolved', d('2026-01-01T10:00:00'), now)).toBe(true)
    expect(canReopen('resolved', d('2025-12-20T10:00:00'), now)).toBe(false)
    expect(canReopen('closed', d('2026-01-01T10:00:00'), now)).toBe(false)
  })
})

describe('business time', () => {
  it('counts only working hours', () => {
    expect(businessMinutesBetween(cal, d('2026-01-05T08:00:00'), d('2026-01-05T18:00:00'))).toBe(480)
    expect(businessMinutesBetween(cal, d('2026-01-03T09:00:00'), d('2026-01-04T17:00:00'))).toBe(0) // weekend
  })
  it('skips holidays', () => {
    // Tue 16:00 → Thu 10:00: 60 (Tue) + 0 (Wed holiday) + 60 (Thu)
    expect(businessMinutesBetween(cal, d('2026-01-06T16:00:00'), d('2026-01-08T10:00:00'))).toBe(120)
  })
  it('adds business minutes across nights and weekends', () => {
    expect(addBusinessMinutes(cal, d('2026-01-09T16:00:00'), 120).toISOString()).toBe('2026-01-12T10:00:00.000Z') // Fri → Mon
    expect(addBusinessMinutes(cal, d('2026-01-06T16:00:00'), 120).toISOString()).toBe('2026-01-08T10:00:00.000Z') // over holiday
  })
  it('honours timezone offsets', () => {
    const c = weekdayCalendar('Etc/GMT+5') // UTC-5: 09:00 local = 14:00 UTC
    expect(businessMinutesBetween(c, d('2026-01-05T14:00:00'), d('2026-01-05T15:00:00'))).toBe(60)
    expect(businessMinutesBetween(c, d('2026-01-05T09:00:00'), d('2026-01-05T13:00:00'))).toBe(0)
  })
})

describe('SLA engine', () => {
  const start = { type: 'start', at: d('2026-01-05T09:00:00') } as const
  it('tracks running time and due date', () => {
    const s = computeSla(cal, [start], 240, d('2026-01-05T10:00:00'))
    expect(s.elapsedMinutes).toBe(60)
    expect(s.dueAt?.toISOString()).toBe('2026-01-05T13:00:00.000Z')
    expect(s.breached).toBe(false)
  })
  it('pauses and resumes', () => {
    const ev = [start, { type: 'pause', at: d('2026-01-05T10:00:00') }, { type: 'resume', at: d('2026-01-05T15:00:00') }] as const
    const paused = computeSla(cal, ev.slice(0, 2) as any, 240, d('2026-01-05T14:00:00'))
    expect(paused.running).toBe(false); expect(paused.elapsedMinutes).toBe(60); expect(paused.dueAt).toBeNull()
    const resumed = computeSla(cal, [...ev] as any, 240, d('2026-01-05T16:00:00'))
    expect(resumed.elapsedMinutes).toBe(120)
  })
  it('detects breach across a weekend and stops on stop', () => {
    expect(computeSla(cal, [start], 240, d('2026-01-05T14:00:01')).breached).toBe(true)
    const stopped = computeSla(cal, [start, { type: 'stop', at: d('2026-01-05T11:00:00') }], 240, d('2026-01-09T11:00:00'))
    expect(stopped.stopped).toBe(true); expect(stopped.elapsedMinutes).toBe(120); expect(stopped.breached).toBe(false)
  })
  it('ignores duplicate events', () => {
    const s = computeSla(cal, [start, start, { type: 'resume', at: d('2026-01-05T09:30:00') }], 240, d('2026-01-05T10:00:00'))
    expect(s.elapsedMinutes).toBe(60)
  })
  it('escalates at thresholds', () => {
    expect(escalationLevel(0.5)).toBeNull(); expect(escalationLevel(0.8)).toBe(0.75); expect(escalationLevel(1.2)).toBe(1)
  })
})

describe('workflow', () => {
  const ev: WfEvent = { id: 'e1', type: 'incident.created', ticketId: 't1', category: 'network', status: 'new' }
  const rules: WfRule[] = [
    { id: 'r1', trigger: 'incident.created', when: { category: 'network' }, then: { type: 'assign_group', groupId: 'net' } },
    { id: 'r2', trigger: 'incident.updated', when: {}, then: { type: 'set_status', status: 'assigned' } },
    { id: 'loop', trigger: 'incident.updated', when: {}, then: { type: 'set_status', status: 'new' } },
  ]
  it('chains once and does not loop or repeat', () => {
    const applied: string[] = []
    let n = 0
    const executed = new Set<string>()
    const apply = (a: any): WfEvent => { applied.push(a.type); return { ...ev, id: 'c' + n++, type: 'incident.updated' } }
    const fired = runWorkflows(ev, rules, executed, apply)
    expect(fired).toEqual(['r1', 'r2', 'loop'])
    expect(runWorkflows(ev, rules, executed, apply)).toEqual([]) // replay is a no-op
  })
  it('skips non-matching conditions', () => {
    expect(runWorkflows({ ...ev, category: 'email' }, rules, new Set(), () => null)).toEqual([])
  })
})
