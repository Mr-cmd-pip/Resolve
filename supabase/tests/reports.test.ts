import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

// Phase 3E: reports. report_summary() is SECURITY INVOKER, so every number is computed under the caller's own row-level security.
// Fixtures are inserted with triggers off (session_replication_role = replica) so created_at, resolved_at and SLA clocks are exactly what each test says.
let db: Db
const TZ = 'Europe/Copenhagen', NOW = '2026-12-14T12:00:00Z'
const rep = async (uid: string | null, org = ORG_A, from = '2026-12-01', to = '2026-12-14', tz = TZ) =>
  (await q(db, uid, 'select report_summary($1,$2,$3,$4,$5) r', [org, from, to, tz, NOW]))[0].r as any
const ids: Record<string, string> = {}

beforeAll(async () => {
  db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {})
  await admin(db, 'delete from notifications'); await admin(db, 'delete from incidents') // seed.sql tickets are dated today and would mix into every count
  const inc = (k: string, n: number, org: string, caller: string, prio: string, status: string, group: string | null, assignee: string | null, created: string, resolved: string | null) => {
    ids[k] = `d4000000-0000-0000-0000-00000000000${n}`
    return `insert into incidents (id, org_id, number, caller_id, short_description, category, impact, urgency, priority, status, assignment_group_id, assigned_to, created_at, resolved_at, resolution_code, resolution_notes)
      values ('${ids[k]}', '${org}', 'INC90000${n}', '${caller}', 'Report fixture ${k}', 'Network', 3, 3, '${prio}', '${status}', ${group ? `'${group}'` : 'null'}, ${assignee ? `'${assignee}'` : 'null'}, '${created}', ${resolved ? `'${resolved}'` : 'null'}, ${resolved ? "'fixed', 'Fixture resolution notes'" : 'null, null'});`
  }
  const clock = (k: string, kind: string, prio: string, org: string, stopped: boolean, breached: boolean, stopAt: string | null) => {
    const sid = crypto.randomUUID()
    return `insert into ticket_slas (id, org_id, incident_id, definition_id, kind, breached, active, stopped) values ('${sid}', '${org}', '${ids[k]}', (select id from sla_definitions where org_id = '${org}' and kind = '${kind}' and priority = '${prio}' limit 1), '${kind}', ${breached}, ${!stopped}, ${stopped});`
      + (stopAt ? `insert into sla_events (ticket_sla_id, org_id, type, at) values ('${sid}', '${org}', 'stop', '${stopAt}');` : '')
  }
  await db.exec(`set session_replication_role = replica;
    ${inc('A', 1, ORG_A, U.emma, 'P1', 'resolved', G.helpdesk, U.ana, '2026-12-01T10:00:00Z', '2026-12-01T14:00:00Z')}
    ${inc('B', 2, ORG_A, U.raj, 'P3', 'resolved', G.helpdesk, U.ana, '2026-12-02T10:00:00Z', '2026-12-03T10:00:00Z')}
    ${inc('C', 3, ORG_A, U.emma, 'P3', 'new', null, null, '2026-12-05T23:30:00Z', null)}
    ${inc('D', 4, ORG_A, U.raj, 'P2', 'in_progress', G.network, U.ben, '2026-12-10T10:00:00Z', null)}
    ${inc('E', 5, ORG_A, U.emma, 'P4', 'on_hold', G.helpdesk, U.ana, '2026-12-13T10:00:00Z', null)}
    ${inc('F', 6, ORG_A, U.raj, 'P3', 'new', null, null, '2026-12-14T09:00:00Z', null)}
    ${inc('G', 7, ORG_B, U.zed, 'P3', 'resolved', G.globex, null, '2026-12-02T10:00:00Z', '2026-12-02T12:00:00Z')}
    ${clock('A', 'response', 'P1', ORG_A, true, false, '2026-12-01T10:30:00Z')} ${clock('A', 'resolution', 'P1', ORG_A, true, false, '2026-12-01T14:00:00Z')}
    ${clock('A', 'resolution', 'P1', ORG_A, true, true, '2026-12-12T09:00:00Z')} -- a second clock: A was reopened and resolved again
    ${clock('B', 'response', 'P3', ORG_A, true, false, '2026-12-02T11:00:00Z')} ${clock('B', 'resolution', 'P3', ORG_A, true, true, '2026-12-03T10:00:00Z')}
    ${clock('D', 'response', 'P2', ORG_A, true, true, '2026-12-10T13:00:00Z')} ${clock('D', 'resolution', 'P2', ORG_A, false, true, null)}
    ${clock('G', 'response', 'P3', ORG_B, true, false, '2026-12-02T10:30:00Z')}
    insert into satisfaction_surveys (incident_id, org_id, user_id, rating, created_at) values ('${ids.A}', '${ORG_A}', '${U.emma}', 5, '2026-12-02T09:00:00Z'), ('${ids.B}', '${ORG_A}', '${U.raj}', 3, '2026-12-04T09:00:00Z'), ('${ids.G}', '${ORG_B}', '${U.zed}', 1, '2026-12-03T09:00:00Z');
    set session_replication_role = origin;`)
})

describe('what the numbers say (exact fixtures; day buckets in the named time zone)', () => {
  it('volume: zero-filled days, created and resolved, bucketed in the zone (00:30 in Copenhagen is the next day)', async () => {
    const v = (await rep(U.alex)).volume as { day: string; created: number; resolved: number }[]
    expect(v.length).toBe(14); expect(v[0].day).toBe('2026-12-01')
    const on = (d: string) => v.find((x) => x.day === d)!
    expect([on('2026-12-01').created, on('2026-12-01').resolved, on('2026-12-02').created, on('2026-12-03').resolved]).toEqual([1, 1, 1, 1])
    expect([on('2026-12-05').created, on('2026-12-06').created]).toEqual([0, 1]) // C was created at 23:30 UTC on the 5th
    expect([on('2026-12-10').created, on('2026-12-13').created, on('2026-12-14').created]).toEqual([1, 1, 1])
    expect(v.reduce((s, x) => s + x.created, 0)).toBe(6) // not G, which belongs to the other organisation
  })
  it('resolution: count and median calendar hours (not business hours); reopened tickets with no resolved_at are excluded', async () => {
    expect((await rep(U.alex)).resolution).toEqual({ count: 2, median_hours: 14 })
  })
  it('SLA: clocks that stopped in the range, met or breached, by priority; clocks still running and breached counted separately', async () => {
    const s = (await rep(U.alex)).sla
    expect([s.response.met, s.response.breached, s.response.running_breached]).toEqual([2, 1, 0])
    expect([s.resolution.met, s.resolution.breached, s.resolution.running_breached]).toEqual([1, 2, 1]) // A counts twice: one clock per resolution
    const p = (kind: string, pr: string) => s[kind].by_priority.find((x: any) => x.priority === pr)
    expect([p('response', 'P1'), p('response', 'P3'), p('response', 'P2')]).toEqual([{ priority: 'P1', met: 1, breached: 0 }, { priority: 'P3', met: 1, breached: 0 }, { priority: 'P2', met: 0, breached: 1 }])
  })
  it('SLA clocks are placed in the range by when they stopped, not when the ticket was created', async () => {
    const s = (await rep(U.alex, ORG_A, '2026-12-01', '2026-12-02')).sla
    expect([s.response.met, s.response.breached, s.resolution.met, s.resolution.breached]).toEqual([2, 0, 1, 0])
  })
  it('backlog: open tickets by group and age as of now (a snapshot, not limited to the range)', async () => {
    const b = (await rep(U.alex, ORG_A, '2026-12-14', '2026-12-14')).backlog as any[]
    const g = (n: string) => b.find((x) => x.group === n)
    expect(g('Unassigned')).toMatchObject({ open: 2, d0: 1, d1: 0, d3: 0, d7: 1 })
    expect(await q(db, U.alex, 'select name from assignment_groups where id = $1', [G.network])).toHaveLength(1)
    expect(b.reduce((s, x) => s + x.open, 0)).toBe(4)
    expect(b.filter((x) => x.group !== 'Unassigned').reduce((s, x) => s + x.d1 + x.d3, 0)).toBe(2)
  })
  it('satisfaction: count, average and response rate against tickets resolved in the range', async () => {
    expect((await rep(U.alex)).csat).toEqual({ count: 2, average: 4, resolved: 2, response_rate: 1 })
  })
  it('an empty range returns zero-filled days and nulls, not errors or zeros that look like data', async () => {
    const r = await rep(U.alex, ORG_A, '2026-01-01', '2026-01-03')
    expect(r.volume).toHaveLength(3); expect(r.volume.every((x: any) => x.created === 0 && x.resolved === 0)).toBe(true)
    expect(r.resolution).toEqual({ count: 0, median_hours: null }); expect(r.csat).toEqual({ count: 0, average: null, resolved: 0, response_rate: null })
  })
})

describe('who sees what', () => {
  it('INVARIANT: every count equals what a plain select returns for the same person under row-level security', async () => {
    for (const uid of [U.ana, U.ben, U.gwen, U.alex]) {
      const r = await rep(uid)
      const n = async (sql: string) => (await q(db, uid, sql, [ORG_A]))[0].n as number
      expect([uid, r.volume.reduce((s: number, x: any) => s + x.created, 0)]).toEqual([uid, await n(`select count(*)::int n from incidents where org_id = $1 and (created_at at time zone '${TZ}')::date between '2026-12-01' and '2026-12-14'`)])
      expect([uid, r.backlog.reduce((s: number, x: any) => s + x.open, 0)]).toEqual([uid, await n(`select count(*)::int n from incidents where org_id = $1 and status in ('new','assigned','in_progress','on_hold')`)])
      expect([uid, r.csat.count]).toEqual([uid, await n(`select count(*)::int n from satisfaction_surveys where org_id = $1 and (created_at at time zone '${TZ}')::date between '2026-12-01' and '2026-12-14'`)])
      expect([uid, r.sla.response.met + r.sla.response.breached + r.sla.resolution.met + r.sla.resolution.breached]).toEqual([uid, await n(`select count(*)::int n from sla_events e join ticket_slas t on t.id = e.ticket_sla_id where e.org_id = $1 and e.type = 'stop' and (e.at at time zone '${TZ}')::date between '2026-12-01' and '2026-12-14'`)])
    }
  })
  it('an agent sees only the tickets they can see (their groups and unassigned), so totals differ from an administrator\'s', async () => {
    const ben = (await rep(U.ben)).volume.reduce((s: number, x: any) => s + x.created, 0), alex = (await rep(U.alex)).volume.reduce((s: number, x: any) => s + x.created, 0)
    expect([ben, alex]).toEqual([3, 6]) // ben: C and F (unassigned) and D (network)
  })
  it('requesters and knowledge managers get no reports; another organisation gets no data from this one', async () => {
    for (const uid of [U.emma, U.raj, U.kim]) expect(await code(rep(uid))).toBe('42501')
    expect(await code(rep(U.zed))).toBe('42501') // not staff in Acme
    expect(await code(rep(U.zed, ORG_B))).toBe('42501') // a requester in their own organisation
    expect((await rep(U.bob, ORG_B)).volume.reduce((s: number, x: any) => s + x.created, 0)).toBe(1)
    expect(await code(q(db, null, 'select report_summary($1,$2,$3,$4)', [ORG_A, '2026-12-01', '2026-12-14', TZ]))).toBe('42501')
  })
  it('limits: from after to, over 366 days, unknown zone and missing values are refused', async () => {
    expect(await code(rep(U.alex, ORG_A, '2026-12-14', '2026-12-01'))).toBe('22023')
    expect(await code(rep(U.alex, ORG_A, '2025-01-01', '2026-12-14'))).toBe('22023')
    expect(await code(rep(U.alex, ORG_A, '2026-12-01', '2026-12-14', 'Mars/Phobos'))).toBe('22023')
    expect(await code(q(db, U.alex, 'select report_summary($1,null,$2,$3)', [ORG_A, '2026-12-14', TZ]))).toBe('22023')
    expect(await code(rep(U.alex, ORG_A, '2025-12-14', '2026-12-14'))).toBeNull() // exactly 366 days is allowed
  })
})

describe('day bucketing (shared with the TypeScript side)', () => {
  it('Postgres puts instants on the same local date as src/domain/reports.ts', async () => {
    const { DAY_CASES } = await import('../../src/domain/reportCases')
    for (const [iso, tz, day] of DAY_CASES) expect([iso, tz, (await q(db, U.alex, `select to_char(($1::timestamptz at time zone $2)::date, 'YYYY-MM-DD') d`, [iso, tz]))[0].d]).toEqual([iso, tz, day])
  })
})
