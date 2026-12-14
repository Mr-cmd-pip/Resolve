import fs from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { REQUEST_STATUSES, TASK_STATUSES, canRequestTransition, canTaskTransition } from '../../src/domain/requestLifecycle'
import { admin, code, makeDb, q, run, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

// Phase 3B: approvals and fulfilment. Baseline against 0006 is recorded in docs/SECURITY.md.
let db: Db
const I = { ap: 'd2000000-0000-0000-0000-000000000001', noap: 'd2000000-0000-0000-0000-000000000002', nogrp: 'd2000000-0000-0000-0000-000000000003', nomgr: 'd2000000-0000-0000-0000-000000000004', globex: 'd2000000-0000-0000-0000-000000000005' }
const msg = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message as string } }
const submit = (uid: string, item: string) => q(db, uid, 'select * from submit_request($1, $2::jsonb)', [item, '{}']).then((r) => r[0])
const decide = (uid: string, approval: string, d: string, reason: string | null = null) => q(db, uid, 'select * from decide_approval($1,$2,$3)', [approval, d, reason]).then((r) => r[0])
const setTask = (uid: string, task: string, s: string) => q(db, uid, 'select * from set_task_status($1,$2)', [task, s]).then((r) => r[0])
const cancel = (uid: string, req: string, reason: string | null = null) => q(db, uid, 'select * from cancel_request($1,$2)', [req, reason]).then((r) => r[0])
const approvalsOf = (req: string) => admin(db, 'select approver_id, decision, reason from approvals where request_id = $1 order by approver_id', [req])
const tasksOf = (req: string) => admin(db, 'select * from fulfillment_tasks where request_id = $1', [req])
const status = async (req: string) => (await admin(db, 'select status from service_requests where id = $1', [req]))[0].status

beforeAll(async () => {
  db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {})
  await admin(db, `insert into service_catalog_items (id, org_id, name, requires_approval, fulfillment_group_id) values
    ('${I.ap}', '${ORG_A}', 'Needs approval', true, '${G.helpdesk}'), ('${I.noap}', '${ORG_A}', 'No approval', false, '${G.network}'),
    ('${I.nogrp}', '${ORG_A}', 'No group', true, null), ('${I.nomgr}', '${ORG_A}', 'Group without manager', true, '${G.security}'),
    ('${I.globex}', '${ORG_B}', 'Globex item', true, null)`)
})

describe('routing at submission', () => {
  it('an item that needs approval waits for its group manager and has no task yet', async () => {
    const r = await submit(U.emma, I.ap)
    expect(r.status).toBe('pending_approval')
    expect(await approvalsOf(r.id)).toEqual([{ approver_id: U.gwen, decision: 'pending', reason: null }])
    expect(await tasksOf(r.id)).toHaveLength(0)
  })
  it('an item without approval goes straight to fulfilment: one task for its group', async () => {
    const r = await submit(U.emma, I.noap)
    expect(r.status).toBe('fulfilling')
    expect(await approvalsOf(r.id)).toHaveLength(0)
    expect(await tasksOf(r.id)).toMatchObject([{ title: 'No approval', assignment_group_id: G.network, status: 'open', org_id: ORG_A }])
  })
  it('a group without a manager, or an item without a group, falls back to the admins', async () => {
    for (const item of [I.nomgr, I.nogrp]) expect((await approvalsOf((await submit(U.emma, item)).id)).map((a) => a.approver_id)).toEqual([U.alex])
  })
  it('the requester is never their own approver: a group manager asking for their own group\'s item goes to an admin', async () => {
    expect((await approvalsOf((await submit(U.gwen, I.ap)).id)).map((a) => a.approver_id)).toEqual([U.alex])
  })
  it('fails closed when nobody else can approve: no request, no number used', async () => {
    const before = (await admin(db, 'select count(*)::int n from service_requests'))[0].n
    expect(await msg(submit(U.alex, I.nogrp))).toBe('No approver is available for this service')
    expect(await msg(submit(U.bob, I.globex))).toBe('No approver is available for this service') // bob is Globex's only admin
    expect((await admin(db, 'select count(*)::int n from service_requests'))[0].n).toBe(before)
  })
})

describe('deciding', () => {
  it('approval creates the fulfilment task and records who decided', async () => {
    const r = await submit(U.emma, I.ap); const [a] = await approvalsOf(r.id)
    const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    const out = await decide(U.gwen, id, 'approved')
    expect(out.status).toBe('fulfilling')
    expect(await tasksOf(r.id)).toMatchObject([{ assignment_group_id: G.helpdesk, status: 'open' }])
    expect((await approvalsOf(r.id))[0]).toMatchObject({ approver_id: a.approver_id, decision: 'approved' })
    expect((await admin(db, 'select decided_at from approvals where id = $1', [id]))[0].decided_at).not.toBeNull()
  })
  it('rejection needs a reason, which the requester can read on their own request', async () => {
    const r = await submit(U.emma, I.ap); const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    for (const bad of [null, '', '   ']) expect([bad, await code(decide(U.gwen, id, 'rejected', bad))]).toEqual([bad, '22023'])
    expect(await code(decide(U.gwen, id, 'rejected', 'my password: hunter2'))).toBe('22023')
    await decide(U.gwen, id, 'rejected', 'Over budget this quarter')
    expect((await q(db, U.emma, 'select status, rejection_reason from service_requests where id = $1', [r.id]))[0]).toEqual({ status: 'rejected', rejection_reason: 'Over budget this quarter' })
    expect(await tasksOf(r.id)).toHaveLength(0)
  })
  it('only the named approver can decide; everyone else gets the same "not available"', async () => {
    const r = await submit(U.emma, I.ap); const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    for (const uid of [U.emma, U.ana, U.alex, U.kim, U.bob]) expect([uid, await msg(decide(uid, id, 'approved'))]).toEqual([uid, 'That approval is not available'])
    expect(await status(r.id)).toBe('pending_approval')
  })
  it('a decision cannot be made twice or changed', async () => {
    const r = await submit(U.emma, I.ap); const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    await decide(U.gwen, id, 'approved')
    expect(await msg(decide(U.gwen, id, 'rejected', 'changed my mind'))).toBe('This request has already been decided')
  })
  it('invalid decisions are refused', async () => {
    const r = await submit(U.emma, I.ap); const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    expect(await code(decide(U.gwen, id, 'maybe'))).toBe('22023')
  })
  it('with several approvers the first decision wins and the others are withdrawn', async () => {
    await admin(db, `update memberships set role = 'admin' where user_id = $1`, [U.kim])
    const r = await submit(U.emma, I.nogrp)
    const rows = await admin(db, 'select id, approver_id from approvals where request_id = $1', [r.id]); expect(rows).toHaveLength(2)
    const alex = rows.find((x) => x.approver_id === U.alex)!, kim = rows.find((x) => x.approver_id === U.kim)!
    await decide(U.alex, alex.id, 'rejected', 'No')
    expect((await approvalsOf(r.id)).map((a) => a.decision).sort()).toEqual(['rejected', 'withdrawn'])
    expect(await msg(decide(U.kim, kim.id, 'approved'))).toBe('This request has already been decided')
    expect(await status(r.id)).toBe('rejected')
    await admin(db, `update memberships set role = 'knowledge_manager' where user_id = $1`, [U.kim])
  })
  it('an approval assigned to an administrator stays valid when the group later gains a manager (it is not stranded)', async () => {
    const r = await submit(U.emma, I.nomgr); const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    expect((await approvalsOf(r.id)).map((a) => a.approver_id)).toEqual([U.alex])
    await admin(db, `update memberships set role = 'group_manager' where user_id = $1`, [U.kim]); await admin(db, `insert into group_members (group_id, user_id) values ('${G.security}', $1)`, [U.kim])
    expect((await decide(U.alex, id, 'approved')).status).toBe('fulfilling')
    await admin(db, `delete from group_members where user_id = $1 and group_id = '${G.security}'`, [U.kim]); await admin(db, `update memberships set role = 'knowledge_manager' where user_id = $1`, [U.kim])
  })
  it('an approver who has since lost the role cannot act on an approval already assigned to them', async () => {
    const r = await submit(U.emma, I.ap); const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    await admin(db, `update memberships set role = 'agent' where user_id = $1`, [U.gwen])
    expect(await code(decide(U.gwen, id, 'approved'))).toBe('42501')
    await admin(db, `update memberships set role = 'group_manager' where user_id = $1`, [U.gwen])
    expect((await decide(U.gwen, id, 'approved')).status).toBe('fulfilling')
  })
})

describe('fulfilment tasks', () => {
  it('a member of the task\'s group moves it forward and the request closes when its tasks are done', async () => {
    const r = await submit(U.emma, I.noap); const t = (await tasksOf(r.id))[0]
    expect((await setTask(U.ben, t.id, 'in_progress')).status).toBe('in_progress')
    expect(await status(r.id)).toBe('fulfilling')
    await setTask(U.ben, t.id, 'done')
    expect(await status(r.id)).toBe('closed')
  })
  it('only members of the task\'s group and admins may change it', async () => {
    const r = await submit(U.emma, I.noap); const t = (await tasksOf(r.id))[0]
    for (const uid of [U.ana, U.emma, U.raj, U.kim, U.bob, U.yara]) expect([uid, await msg(setTask(uid, t.id, 'in_progress'))]).toEqual([uid, 'That task is not available'])
    expect((await setTask(U.alex, t.id, 'in_progress')).status).toBe('in_progress')
  })
  it('tasks never move backwards and unknown states are refused', async () => {
    const r = await submit(U.emma, I.noap); const t = (await tasksOf(r.id))[0]
    await setTask(U.ben, t.id, 'in_progress')
    expect(await code(setTask(U.ben, t.id, 'open'))).toBe('22023')
    expect(await code(setTask(U.ben, t.id, 'cancelled'))).toBe('22023')
  })
  it('a closed request\'s task cannot be reopened', async () => {
    const r = await submit(U.emma, I.noap); const t = (await tasksOf(r.id))[0]
    await setTask(U.ben, t.id, 'done')
    expect(await code(setTask(U.alex, t.id, 'in_progress'))).toBe('22023')
  })
  it('a cancelled request cannot be moved back into fulfilment', async () => {
    const r = await submit(U.emma, I.ap); await admin(db, `update service_requests set status = 'cancelled' where id = $1`, [r.id])
    expect(await code(admin(db, `update service_requests set status = 'fulfilling' where id = $1`, [r.id]))).not.toBeNull()
  })
})

describe('cancelling', () => {
  it('the requester can cancel before fulfilment: pending approvals are withdrawn', async () => {
    const r = await submit(U.emma, I.ap)
    expect((await cancel(U.emma, r.id, 'No longer needed')).status).toBe('cancelled')
    expect((await approvalsOf(r.id))[0].decision).toBe('withdrawn')
    expect((await admin(db, 'select cancel_reason from service_requests where id = $1', [r.id]))[0].cancel_reason).toBe('No longer needed')
  })
  it('not once fulfilment has started, and not by anyone else', async () => {
    const started = await submit(U.emma, I.noap)
    expect(await msg(cancel(U.emma, started.id))).toBe('This request can no longer be cancelled')
    const mine = await submit(U.emma, I.ap)
    for (const uid of [U.raj, U.ana, U.alex, U.bob]) expect([uid, await msg(cancel(uid, mine.id))]).toEqual([uid, 'That request is not available'])
    expect(await status(mine.id)).toBe('pending_approval')
  })
})

describe('direct writes and visibility', () => {
  it('no client can write requests, approvals or tasks directly', async () => {
    const r = await submit(U.emma, I.ap); const t = (await tasksOf((await submit(U.emma, I.noap)).id))[0]
    for (const uid of [U.emma, U.gwen, U.ben, U.alex]) for (const sql of [
      `update approvals set decision = 'approved'`, `delete from approvals`, `insert into approvals (request_id, org_id, approver_id) values ('${r.id}', '${ORG_A}', '${uid}')`,
      `update fulfillment_tasks set status = 'done'`, `delete from fulfillment_tasks`, `update service_requests set status = 'closed'`, `delete from service_requests`])
      expect([uid, sql, await code(q(db, uid, sql))]).toEqual([uid, sql, '42501'])
    expect(t.status).toBe('open')
  })
  it('requesters cannot read approvals; an approver sees theirs; staff see the organisation\'s; the other organisation sees none', async () => {
    expect(await q(db, U.emma, 'select 1 from approvals')).toHaveLength(0)
    expect((await q(db, U.gwen, 'select approver_id from approvals')).length).toBeGreaterThan(0)
    expect((await q(db, U.ana, 'select count(*)::int n from approvals'))[0].n).toBeGreaterThan(0)
    expect((await q(db, U.bob, `select count(*)::int n from approvals where org_id = '${ORG_A}'`))[0].n).toBe(0)
  })
  it('an approver can read the request snapshot they are deciding on', async () => {
    const r = await submit(U.emma, I.ap)
    expect(await q(db, U.gwen, 'select item_name from requested_items where request_id = $1', [r.id])).toEqual([{ item_name: 'Needs approval' }])
  })
  it('a requester sees tasks of their own request only', async () => {
    expect((await q(db, U.raj, `select count(*)::int n from fulfillment_tasks`))[0].n).toBe(0)
    expect((await q(db, U.emma, `select count(*)::int n from fulfillment_tasks`))[0].n).toBeGreaterThan(0)
  })
})

describe('lifecycle is enforced by the database, whoever writes', () => {
  it('request transition table matches TypeScript for every pair', async () => {
    for (const a of REQUEST_STATUSES) for (const b of REQUEST_STATUSES)
      expect([a, b, (await admin(db, 'select request_valid_transition($1,$2) ok', [a, b]))[0].ok]).toEqual([a, b, canRequestTransition(a, b)])
  })
  it('task transition table matches TypeScript for every pair', async () => {
    for (const a of TASK_STATUSES) for (const b of TASK_STATUSES)
      expect([a, b, (await admin(db, 'select task_valid_transition($1,$2) ok', [a, b]))[0].ok]).toEqual([a, b, canTaskTransition(a, b)])
  })
  it('even the table owner cannot skip a state or rewrite a request\'s identity', async () => {
    const r = await submit(U.emma, I.ap)
    expect(await code(admin(db, `update service_requests set status = 'closed' where id = $1`, [r.id]))).toBe('22023')
    expect(await code(admin(db, `update service_requests set number = 'REQ9999999' where id = $1`, [r.id]))).toBe('22023')
    expect(await code(admin(db, `update service_requests set requester_id = $2 where id = $1`, [r.id, U.raj]))).toBe('22023')
    const id = (await admin(db, 'select id from approvals where request_id = $1', [r.id]))[0].id
    await decide(U.gwen, id, 'approved')
    expect(await code(admin(db, `update approvals set decision = 'rejected', reason = 'x' where id = $1`, [id]))).toBe('22023')
  })
  it('approvals and tasks are audited with the real actor', async () => {
    const r = await submit(U.emma, I.noap); const t = (await tasksOf(r.id))[0]
    await setTask(U.ben, t.id, 'in_progress')
    const a = await admin(db, `select actor_id from audit_logs where entity = 'fulfillment_tasks' and entity_id = $1 and action = 'fulfillment_tasks.update'`, [t.id])
    expect(a.map((x) => x.actor_id)).toContain(U.ben)
  })
  it('the new functions are callable only by signed-in users, and helpers not at all', async () => {
    expect(await code(q(db, null, `select * from decide_approval('${I.ap}', 'approved', null)`))).toBe('42501')
    for (const fn of [`route_request('${I.ap}')`, `request_approvers('${I.ap}', '${U.emma}')`, `open_fulfilment('${I.ap}')`]) expect([fn, await code(q(db, U.emma, `select ${fn}`))]).toEqual([fn, '42501'])
  })
})

describe('applying 0007 to a database that already has requests (the live path)', () => {
  it('routes existing "submitted" requests; one with no possible approver stays submitted and can still be cancelled', async () => {
    const old = await makeDb({ upTo: '0006_service_catalog.sql' })
    await admin(old, `insert into service_catalog_items (id, org_id, name, requires_approval, fulfillment_group_id) values
      ('${I.ap}', '${ORG_A}', 'Needs approval', true, '${G.helpdesk}'), ('${I.noap}', '${ORG_A}', 'No approval', false, '${G.network}'), ('${I.globex}', '${ORG_B}', 'Globex item', true, null)`)
    const mk = async (uid: string, item: string) => (await q(old, uid, 'select * from submit_request($1, $2::jsonb)', [item, '{}']))[0]
    const [a, b, c] = [await mk(U.emma, I.ap), await mk(U.raj, I.noap), await mk(U.bob, I.globex)]
    expect([a.status, b.status, c.status]).toEqual(['submitted', 'submitted', 'submitted'])
    await old.exec(fs.readFileSync(new URL('../migrations/0007_approvals_fulfilment.sql', import.meta.url), 'utf8'))
    const st = async (id: string) => (await admin(old, 'select status from service_requests where id = $1', [id]))[0].status
    expect([await st(a.id), await st(b.id), await st(c.id)]).toEqual(['pending_approval', 'fulfilling', 'submitted'])
    expect((await admin(old, 'select approver_id from approvals where request_id = $1', [a.id])).map((x) => x.approver_id)).toEqual([U.gwen])
    expect((await admin(old, 'select assignment_group_id from fulfillment_tasks where request_id = $1', [b.id]))[0].assignment_group_id).toBe(G.network)
    const out = await q(old, U.bob, 'select * from cancel_request($1, null)', [c.id]); expect(out[0].status).toBe('cancelled')
  })
})
