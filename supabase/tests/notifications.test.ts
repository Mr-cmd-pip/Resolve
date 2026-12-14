import fs from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, run, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

// Phase 3C: in-app notifications. Baseline against 0007 is recorded in docs/SECURITY.md.
let db: Db
const I = { ap: 'd3000000-0000-0000-0000-000000000001', noap: 'd3000000-0000-0000-0000-000000000002' }
const notes = (uid: string) => admin(db, 'select kind, body, ref_id from notifications where user_id = $1 order by created_at, id', [uid])
const kinds = async (uid: string) => (await notes(uid)).map((n) => n.kind)
const total = async () => (await admin(db, 'select count(*)::int n from notifications'))[0].n as number
const newInc = (uid: string, short: string) => q(db, uid, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority) values ($1,$2,$3,'Network',3,3,'P5') returning id, number`, [ORG_A, uid, short]).then((r) => r[0])
const submit = (uid: string, item: string) => q(db, uid, 'select * from submit_request($1, $2::jsonb)', [item, '{}']).then((r) => r[0])
const apprId = async (req: string) => (await admin(db, 'select id from approvals where request_id = $1', [req]))[0].id

let inc: { id: string; number: string }, own: { id: string; number: string }
beforeAll(async () => {
  db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {})
  await admin(db, 'delete from notifications') // seed.sql runs after the migrations here, so its pre-assigned tickets and comments fired the new triggers; the live project seeded before 0008 existed
  await admin(db, `insert into service_catalog_items (id, org_id, name, requires_approval, fulfillment_group_id) values
    ('${I.ap}', '${ORG_A}', 'Needs approval', true, '${G.helpdesk}'), ('${I.noap}', '${ORG_A}', 'No approval', false, '${G.helpdesk}')`)
})

describe('incident events', () => {
  it('creating a ticket notifies nobody (nobody is assigned yet)', async () => {
    inc = await newInc(U.emma, 'VPN down'); own = await newInc(U.emma, 'Second')
    expect(await total()).toBe(0)
  })
  it('assigning a ticket notifies the new assignee, but assigning yourself does not', async () => {
    await q(db, U.ben, `update incidents set assignment_group_id = $2, assigned_to = $3, version = version + 1 where id = $1`, [own.id, G.network, U.ben])
    expect(await total()).toBe(0)
    await q(db, U.gwen, `update incidents set assignment_group_id = $2, assigned_to = $3, version = version + 1 where id = $1`, [inc.id, G.network, U.ben])
    expect(await notes(U.ben)).toMatchObject([{ kind: 'incident.assigned', ref_id: inc.id, body: `${inc.number}: assigned to you` }])
  })
  it('a public comment notifies the other party; a work note notifies nobody', async () => {
    await q(db, U.ben, `insert into incident_comments (incident_id, org_id, author_id, body) values ($1,$2,$3,'CANARY-7421 please reboot')`, [inc.id, ORG_A, U.ben])
    expect(await kinds(U.emma)).toEqual(['incident.comment'])
    const before = await total()
    await q(db, U.ben, `insert into incident_work_notes (incident_id, org_id, author_id, body) values ($1,$2,$3,'CANARY-9 internal only')`, [inc.id, ORG_A, U.ben])
    expect(await total()).toBe(before)
    await q(db, U.emma, `insert into incident_comments (incident_id, org_id, author_id, body) values ($1,$2,$3,'done, thanks')`, [inc.id, ORG_A, U.emma])
    expect(await kinds(U.ben)).toEqual(['incident.assigned', 'incident.comment'])
  })
  it('commenting on a ticket nobody is assigned to notifies nobody (the caller cannot notify themselves)', async () => {
    const before = await total()
    const t = await newInc(U.raj, 'Unassigned'); await q(db, U.raj, `insert into incident_comments (incident_id, org_id, author_id, body) values ($1,$2,$3,'any news?')`, [t.id, ORG_A, U.raj])
    expect(await total()).toBe(before)
  })
  it('resolving notifies the caller; reopening notifies the assignee', async () => {
    await q(db, U.ben, `update incidents set status = 'in_progress', version = version + 1 where id = $1`, [inc.id])
    await q(db, U.ben, `update incidents set status = 'resolved', resolution_code = 'fixed', resolution_notes = 'Rebooted the gateway', version = version + 1 where id = $1`, [inc.id])
    expect(await kinds(U.emma)).toEqual(['incident.comment', 'incident.resolved'])
    await q(db, U.emma, `select reopen_incident($1)`, [inc.id])
    expect((await kinds(U.ben)).at(-1)).toBe('incident.reopened')
  })
})

describe('request events', () => {
  let r: any
  it('the approver is told when a request needs them; the requester is not told about their own submission', async () => {
    r = await submit(U.emma, I.ap)
    expect(await notes(U.gwen)).toMatchObject([{ kind: 'request.approval', ref_id: r.id, body: `${r.number}: needs your approval` }])
    expect((await kinds(U.emma)).filter((k) => k.startsWith('request.'))).toEqual([])
  })
  it('approving tells the requester and the group\'s staff (not the approver who acted)', async () => {
    await q(db, U.gwen, 'select * from decide_approval($1, $2, null)', [await apprId(r.id), 'approved'])
    expect((await kinds(U.emma)).filter((k) => k.startsWith('request.'))).toEqual(['request.approved'])
    expect(await kinds(U.ana)).toEqual(['task.assigned'])
    expect((await kinds(U.gwen)).filter((k) => k.startsWith('task.'))).toEqual([]) // gwen is in the group but did the approving
  })
  it('finishing the task tells the requester the request is closed', async () => {
    const t = (await admin(db, 'select id from fulfillment_tasks where request_id = $1', [r.id]))[0].id
    await q(db, U.ana, 'select * from set_task_status($1, $2)', [t, 'done'])
    expect((await kinds(U.emma)).filter((k) => k.startsWith('request.')).at(-1)).toBe('request.closed')
  })
  it('a rejection tells the requester, without repeating the reason in the notification', async () => {
    const x = await submit(U.raj, I.ap)
    await q(db, U.gwen, 'select * from decide_approval($1, $2, $3)', [await apprId(x.id), 'rejected', 'CANARY-reason over budget'])
    expect((await notes(U.raj)).map((n) => n.kind)).toEqual(['request.rejected'])
  })
  it('a request that needs no approval tells only the group\'s staff', async () => {
    const before = await total(); const x = await submit(U.raj, I.noap)
    const fresh = await admin(db, 'select user_id, kind from notifications where ref_id = $1', [x.id])
    expect(fresh.map((n) => n.kind)).toEqual(['task.assigned', 'task.assigned']) // ana and gwen, both in the help-desk group; not raj
    expect(fresh.map((n) => n.user_id).sort()).toEqual([U.ana, U.gwen].sort())
    expect(await total()).toBe(before + 2)
  })
  it('cancelling your own request notifies nobody', async () => {
    const x = await submit(U.raj, I.ap); const before = await total()
    await q(db, U.raj, 'select * from cancel_request($1, null)', [x.id])
    expect(await total()).toBe(before)
  })
})

describe('what notifications may and may not do', () => {
  it('INVARIANT: every notification points at something its recipient can open', async () => {
    const all = await admin(db, 'select id, user_id, kind, ref_id from notifications')
    expect(all.length).toBeGreaterThan(8)
    for (const n of all) {
      const seen = await q(db, n.user_id, `select 1 from incidents where id = $1 union all select 1 from service_requests where id = $1`, [n.ref_id])
      expect([n.kind, n.user_id, seen.length]).toEqual([n.kind, n.user_id, 1])
    }
  })
  it('no notification text repeats a comment, a work note or a rejection reason', async () => {
    const bodies = (await admin(db, 'select body from notifications')).map((r) => r.body as string)
    expect(bodies.filter((b) => /CANARY|reboot|internal|budget/i.test(b))).toEqual([])
    expect(bodies.every((b) => /^(INC|REQ)\d{7}: /.test(b))).toBe(true)
  })
  it('nobody in the other organisation received anything, and they cannot read this organisation\'s', async () => {
    for (const uid of [U.zed, U.yara, U.bob]) expect(await notes(uid)).toEqual([])
    expect(await q(db, U.bob, 'select * from notifications')).toEqual([])
  })
  it('each person reads only their own; nobody can mark someone else\'s as read or rewrite one', async () => {
    const mine = await q(db, U.emma, 'select user_id from notifications'); expect(mine.length).toBeGreaterThan(0); expect(mine.every((n) => n.user_id === U.emma)).toBe(true)
    const r = await run(db, U.raj, `update notifications set read_at = now() where user_id = $1`, [U.emma]); expect(r.affectedRows).toBe(0)
    expect(await code(q(db, U.emma, `update notifications set body = 'forged'`))).toBe('42501')
    expect(await code(q(db, U.emma, `insert into notifications (org_id, user_id, kind, body) values ('${ORG_A}', '${U.emma}', 'x', 'y')`))).toBe('42501')
    expect(await code(q(db, U.emma, `delete from notifications`))).toBe('42501')
  })
  it('"mark all read" only touches the caller\'s unread rows', async () => {
    const unread = async (uid: string) => (await admin(db, 'select count(*)::int n from notifications where user_id = $1 and read_at is null', [uid]))[0].n
    const benBefore = await unread(U.ben); expect(await unread(U.emma)).toBeGreaterThan(0)
    await q(db, U.emma, 'update notifications set read_at = now() where read_at is null')
    expect([await unread(U.emma), await unread(U.ben)]).toEqual([0, benBefore])
  })
  it('notify() is not callable by clients, and refuses someone who is not a member of the organisation', async () => {
    expect(await code(q(db, U.emma, `select notify('${ORG_A}', '${U.emma}', 'x', null, 'y')`))).toBe('42501')
    const before = await total()
    await admin(db, `select notify('${ORG_A}', '${U.zed}', 'x', null, 'cross-org')`); await admin(db, `select notify('${ORG_A}', null, 'x', null, 'nobody')`)
    expect(await total()).toBe(before)
  })
  it('SLA notifications still work and still go to the same people (system actor, no JWT)', async () => {
    await admin(db, `select notify('${ORG_A}', '${U.ben}', 'sla_warn', '${inc.id}', 'system message')`)
    expect((await kinds(U.ben)).at(-1)).toBe('sla_warn')
  })
})

describe('applying 0008 to a database that already has history', () => {
  it('creates no notifications for what already happened', async () => {
    const old = await makeDb({ upTo: '0007_approvals_fulfilment.sql' })
    await admin(old, `insert into service_catalog_items (id, org_id, name, requires_approval, fulfillment_group_id) values ('${I.ap}', '${ORG_A}', 'Needs approval', true, '${G.helpdesk}')`)
    await q(old, U.emma, 'select * from submit_request($1, $2::jsonb)', [I.ap, '{}'])
    const n = async () => (await admin(old, 'select count(*)::int n from notifications'))[0].n
    const before = await n()
    await old.exec(fs.readFileSync(new URL('../migrations/0008_notifications.sql', import.meta.url), 'utf8'))
    expect(await n()).toBe(before)
  })
})
