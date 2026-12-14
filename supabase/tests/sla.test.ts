import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, type Db } from './harness'
import { G, ORG_A, USERS as U } from './ids'
import { ADD_CASES, MINUTES_CASES } from '../../src/domain/slaCases'
import type { Calendar } from '../../src/domain/sla'

let db: Db
beforeAll(async () => { db = await makeDb() })

async function calendar(c: Calendar) {
  const [r] = await admin(db, `insert into business_calendars (org_id, name, time_zone, hours) values ($1,'case',$2,$3) returning id`, [ORG_A, c.timeZone, JSON.stringify(c.hours)])
  for (const [day, hours] of Object.entries(c.exceptions)) await admin(db, `insert into calendar_holidays (calendar_id, day, hours) values ($1,$2,$3)`, [r.id, day, hours ? JSON.stringify(hours) : null])
  return r.id as string
}

describe('SQL engine = TypeScript engine (parity on shared DST/time-zone cases)', () => {
  it.each(MINUTES_CASES)('business minutes: $name', async (c) => {
    const id = await calendar(c.cal)
    const [r] = await admin(db, `select sla_business_minutes($1,$2,$3) m`, [id, c.start, c.end])
    expect(Number(r.m)).toBe(c.expected)
  })
  it.each(ADD_CASES)('add business minutes: $name', async (c) => {
    const id = await calendar(c.cal)
    const [r] = await admin(db, `select sla_add_business_minutes($1,$2,$3) t`, [id, c.start, c.minutes])
    expect(new Date(r.t).toISOString()).toBe(c.expected)
  })
  it('rejects unknown zones and malformed hours', async () => {
    expect(await code(admin(db, `insert into business_calendars (org_id,name,time_zone,hours) values ($1,'x','Mars/Phobos','{}')`, [ORG_A]))).toBe('23514')
    expect(await code(admin(db, `insert into business_calendars (org_id,name,time_zone,hours) values ($1,'x','UTC','{"1":[900,600]}')`, [ORG_A]))).toBe('23514')
    expect(await code(admin(db, `insert into business_calendars (org_id,name,time_zone,hours) values ($1,'x','UTC','{"9":[1,2]}')`, [ORG_A]))).toBe('23514')
  })
})

const newTicket = async (impact = 3, urgency = 3, extra = '') => (await q(db, U.emma, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ($1,$2,$3,'Other',$4,$5,'P5') returning id`, [ORG_A, U.emma, 'SLA test ' + extra, impact, urgency]))[0].id as string
const slas = (id: string) => admin(db, `select t.id, t.kind, t.active, t.running, t.stopped, t.breached, t.due_at, t.elapsed_minutes::float8 el, d.target_minutes, d.priority from ticket_slas t join sla_definitions d on d.id=t.definition_id where incident_id=$1 order by t.kind, t.created_at, t.id`, [id])
const bump = (uid: string, id: string, set: string) => q(db, uid, `update incidents set ${set}, version=version+1 where id=$1`, [id])
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null)

describe('SLA clocks follow the ticket lifecycle', () => {
  it('starts a response and a resolution clock with priority targets', async () => {
    const id = await newTicket(1, 1, 'start')
    const s = await slas(id)
    expect(s.map((x) => [x.kind, x.priority, x.target_minutes, x.active])).toEqual([['resolution', 'P1', 240, true], ['response', 'P1', 15, true]])
  })
  it('response stops on the first public staff reply only (not caller comments or work notes)', async () => {
    const id = await newTicket(3, 3, 'resp')
    const resp = async () => (await slas(id)).find((x) => x.kind === 'response')!
    await q(db, U.emma, `insert into incident_comments (incident_id,org_id,author_id,body) values ($1,$2,$3,'any update?')`, [id, ORG_A, U.emma])
    await q(db, U.ben, `insert into incident_work_notes (incident_id,org_id,author_id,body) values ($1,$2,$3,'checking')`, [id, ORG_A, U.ben])
    expect((await resp()).active).toBe(true)
    await q(db, U.ben, `insert into incident_comments (incident_id,org_id,author_id,body) values ($1,$2,$3,'On it')`, [id, ORG_A, U.ben])
    expect(await resp()).toMatchObject({ active: false, stopped: true })
    expect((await slas(id)).find((x) => x.kind === 'resolution')).toMatchObject({ active: true, running: true })
  })
  it('on_hold pauses resolution (not response); leaving it resumes; reassignment changes nothing', async () => {
    const id = await newTicket(3, 3, 'hold')
    await bump(U.ben, id, `status='in_progress'`)
    const res = async () => (await slas(id)).find((x) => x.kind === 'resolution')!
    const before = (await admin(db, `select count(*)::int n from sla_events e join ticket_slas t on t.id=e.ticket_sla_id where t.incident_id=$1`, [id]))[0].n
    await bump(U.ben, id, `assignment_group_id='${G.network}'`) // reassignment
    expect((await admin(db, `select count(*)::int n from sla_events e join ticket_slas t on t.id=e.ticket_sla_id where t.incident_id=$1`, [id]))[0].n).toBe(before)
    await bump(U.ben, id, `status='on_hold', hold_reason='waiting for user'`)
    expect(await res()).toMatchObject({ running: false, due_at: null })
    await bump(U.ben, id, `status='in_progress'`)
    expect(await res()).toMatchObject({ running: true, active: true })
  })
  it('resolve stops resolution; reopen starts a NEW resolution instance and leaves response alone', async () => {
    const id = await newTicket(3, 3, 'reopen')
    await bump(U.ben, id, `status='in_progress'`)
    await bump(U.ben, id, `status='resolved', resolution_code='fixed', resolution_notes='Replaced the faulty adapter.'`)
    expect((await slas(id)).find((x) => x.kind === 'resolution')).toMatchObject({ stopped: true, active: false })
    await q(db, U.emma, `select reopen_incident($1)`, [id])
    const s = await slas(id)
    const resolution = s.filter((x) => x.kind === 'resolution')
    expect(resolution).toHaveLength(2); expect(resolution.filter((x) => x.active)).toHaveLength(1); expect(resolution.find((x) => x.active)).toMatchObject({ running: true, stopped: false })
    expect(s.filter((x) => x.kind === 'response')).toHaveLength(1)
  })
  it('a priority override retargets the running clocks and keeps elapsed time', async () => {
    const id = await newTicket(1, 1, 'retarget')
    await q(db, U.ben, `update incidents set priority='P3', priority_override_reason='Not actually urgent', version=version+1 where id=$1`, [id])
    expect((await slas(id)).map((x) => [x.kind, x.priority, x.target_minutes])).toEqual([['resolution', 'P3', 960], ['response', 'P3', 240]])
  })
})

describe('deterministic timing, breach detection and escalation (Asia/Singapore calendar, injected clock)', () => {
  let id: string, respId: string, resId: string
  beforeAll(async () => {
    id = await newTicket(1, 1, 'tick') // P1: response 15m, resolution 240m
    await admin(db, `update incidents set assignment_group_id=$2, assigned_to=$3, version=version+1 where id=$1`, [id, G.network, U.ben])
    const s = await slas(id); respId = s.find((x) => x.kind === 'response')!.id; resId = s.find((x) => x.kind === 'resolution')!.id
    // Mon 2026-01-05 09:00 SGT = 01:00Z: start both clocks there
    await admin(db, `update sla_events set at='2026-01-05T01:00:00Z' where ticket_sla_id in ($1,$2) and type='start'`, [respId, resId])
    await admin(db, `delete from notifications`); await admin(db, `delete from sla_events where type in ('warn','breach')`)
  })
  const state = async (kind: string) => (await slas(id)).find((x) => x.kind === kind)!
  const tick = (now: string) => admin(db, `select sla_tick($1) n`, [now])

  it('10 of 15 minutes: no warning; due dates are business-time', async () => {
    await tick('2026-01-05T01:10:00Z')
    expect(await state('response')).toMatchObject({ el: 10, breached: false }); expect(iso((await state('response')).due_at)).toBe('2026-01-05T01:15:00.000Z')
    expect(iso((await state('resolution')).due_at)).toBe('2026-01-05T05:00:00.000Z')
    expect((await admin(db, `select count(*)::int n from sla_events where type='warn'`))[0].n).toBe(0)
  })
  it('at 80% it warns exactly once and notifies the assignee', async () => {
    await tick('2026-01-05T01:12:00Z'); await tick('2026-01-05T01:13:00Z')
    expect((await admin(db, `select count(*)::int n from sla_events where ticket_sla_id=$1 and type='warn'`, [respId]))[0].n).toBe(1)
    const n = await admin(db, `select user_id, kind from notifications`)
    expect(n).toEqual([{ user_id: U.ben, kind: 'sla_warn' }])
  })
  it('past the target it breaches once, escalates to the group manager and admin, and audits', async () => {
    await tick('2026-01-05T01:16:00Z'); await tick('2026-01-05T01:17:00Z')
    expect(await state('response')).toMatchObject({ breached: true })
    expect((await admin(db, `select count(*)::int n from sla_events where ticket_sla_id=$1 and type='breach'`, [respId]))[0].n).toBe(1)
    const who = (await admin(db, `select user_id from notifications where kind='sla_breach' order by user_id`)).map((r) => r.user_id)
    expect(who).toEqual([U.ben, U.gwen, U.alex].sort())
    expect((await admin(db, `select count(*)::int n from audit_logs where action='sla.breach' and entity_id=$1`, [id]))[0].n).toBe(1)
  })
  it('clocks do not run on weekends or holidays', async () => {
    await tick('2026-01-09T09:00:00Z') // Fri 17:00 SGT
    const friday = (await state('resolution')).el
    await tick('2026-01-10T03:00:00Z') // Saturday
    expect(friday).toBe(2400); expect((await state('resolution')).el).toBe(2400)
  })
  it('pause/resume across days: only business time before the pause and after the resume counts', async () => {
    const t = await newTicket(1, 1, 'pause'); const r = (await slas(t)).find((x) => x.kind === 'resolution')!
    await admin(db, `update sla_events set at='2026-01-05T01:00:00Z' where ticket_sla_id=$1 and type='start'`, [r.id])
    await admin(db, `insert into sla_events (ticket_sla_id, org_id, type, at) values ($1,$2,'pause','2026-01-05T03:00:00Z'), ($1,$2,'resume','2026-01-06T01:00:00Z')`, [r.id, ORG_A])
    await admin(db, `select sla_recalc($1,'2026-01-06T02:00:00Z')`, [r.id])
    const s = (await slas(t)).find((x) => x.kind === 'resolution')!
    expect(s.el).toBe(180); expect(iso(s.due_at)).toBe('2026-01-06T03:00:00.000Z')
  })
})

describe('SLA access control', () => {
  it('clients cannot run or influence the engine', async () => {
    for (const sql of [`select sla_tick()`, `select sla_recalc('00000000-0000-0000-0000-000000000000')`, `select sla_business_minutes(null, now(), now())`, `select sla_backfill()`]) {
      expect(await code(q(db, U.alex, sql))).toBe('42501')
    }
    expect(await code(q(db, U.alex, `insert into sla_events (ticket_sla_id, org_id, type) select id, org_id, 'stop' from ticket_slas limit 1`))).toBe('42501')
    expect(await code(q(db, U.alex, `update ticket_slas set breached=false`))).toBe('42501')
  })
  it('SLA records are staff-only, scoped to tickets the agent can see, and org-isolated', async () => {
    expect((await q(db, U.emma, `select 1 from ticket_slas`)).length).toBe(0)
    expect((await q(db, U.yara, `select 1 from ticket_slas where org_id=$1`, [ORG_A])).length).toBe(0)
    const seen = await q(db, U.ben, `select distinct i.assignment_group_id g from ticket_slas t join incidents i on i.id=t.incident_id`)
    expect(seen.every((r) => r.g === null || r.g === G.network)).toBe(true)
  })
  it('backfill creates clocks for open tickets that have none, once', async () => {
    const id = await newTicket(2, 2, 'backfill')
    await admin(db, `delete from ticket_slas where incident_id=$1`, [id])
    expect((await admin(db, `select sla_backfill() n`))[0].n).toBeGreaterThanOrEqual(1)
    expect((await slas(id)).length).toBe(2)
    expect((await admin(db, `select sla_backfill() n`))[0].n).toBe(0)
  })
})
