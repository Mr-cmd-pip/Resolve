import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, run, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

// Phase 4: people and groups. Only an administrator adds people or changes a role; nobody removes themselves; a person who still holds work
// cannot be demoted or removed; the old direct writes to memberships are closed. Baseline on 0011 is recorded in docs/SECURITY.md.
let db: Db
const NEW = '10000000-0000-0000-0000-0000000000b1', NEW2 = '10000000-0000-0000-0000-0000000000b2'
const add = (uid: string, email: string, role = 'agent', org = ORG_A) => q(db, uid, 'select add_member($1,$2,$3::user_role)', [org, email, role])
const setRole = (uid: string, who: string, role: string, org = ORG_A) => q(db, uid, 'select set_member_role($1,$2,$3::user_role)', [org, who, role])
const remove = (uid: string, who: string, org = ORG_A) => q(db, uid, 'select remove_member($1,$2)', [org, who])
const msg = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return [e.code, e.message] } }
const role = async (who: string, org = ORG_A) => (await admin(db, 'select role from memberships where org_id = $1 and user_id = $2', [org, who]))[0]?.role ?? null
const groupsOf = async (who: string) => (await admin(db, 'select group_id from group_members where user_id = $1', [who])).length
beforeAll(async () => {
  db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {})
  await db.query('insert into auth.users (id, email) values ($1,$2),($3,$4)', [NEW, 'newhire@acme.test', NEW2, 'second@acme.test'])
})

describe('adding a person', () => {
  it('only an administrator adds, and the new member gets exactly the role given', async () => {
    for (const uid of [U.emma, U.ana, U.gwen, U.kim]) expect(await code(add(uid, 'newhire@acme.test'))).toBe('42501')
    expect(await role(NEW)).toBeNull()
    await add(U.alex, '  NewHire@Acme.test ') // case and spaces do not matter
    expect(await role(NEW)).toBe('agent')
    expect((await admin(db, `select count(*)::int n from audit_logs where action = 'memberships.insert' and actor_id = $1`, [U.alex]))[0].n).toBe(1)
  })
  it('works only for accounts that belong to no organisation, and every refusal looks the same', async () => {
    const refusals = [
      await msg(add(U.alex, 'nobody@acme.test')), // no such account
      await msg(add(U.alex, 'newhire@acme.test')), // already a member here
      await msg(add(U.alex, 'zed@globex.test')), // belongs to another organisation (no such email is needed: the lookup is by id below)
    ]
    expect(refusals[0]).toEqual(['P0002', 'That person is not available'])
    expect(refusals[1]).toEqual(refusals[0])
    await db.query(`insert into auth.users (id, email) values ('10000000-0000-0000-0000-0000000000c1', 'zed@globex.test') on conflict do nothing`)
    await admin(db, `insert into profiles (id, full_name, email) values ('10000000-0000-0000-0000-0000000000c1','Zed Two','zed@globex.test') on conflict do nothing`)
    await admin(db, `insert into memberships (org_id, user_id, role) values ($1,'10000000-0000-0000-0000-0000000000c1','requester')`, [ORG_B])
    expect(await msg(add(U.alex, 'zed@globex.test'))).toEqual(refusals[0]) // another organisation's member cannot be pulled in
    expect(await role('10000000-0000-0000-0000-0000000000c1')).toBeNull()
  })
  it('an administrator cannot act for another organisation, and a bad role is refused', async () => {
    expect(await code(add(U.alex, 'second@acme.test', 'agent', ORG_B))).toBe('42501')
    expect(await code(add(U.bob, 'second@acme.test', 'agent', ORG_A))).toBe('42501')
    expect(await code(add(U.alex, 'second@acme.test', 'superuser'))).toBe('22P02')
    expect(await role(NEW2)).toBeNull()
  })
})

describe('changing a role', () => {
  it('only an administrator, never your own, never across organisations', async () => {
    for (const uid of [U.emma, U.ana, U.gwen, U.kim]) expect(await code(setRole(uid, U.raj, 'agent'))).toBe('42501')
    expect(await msg(setRole(U.alex, U.alex, 'agent'))).toEqual(['22023', 'You cannot change your own role'])
    expect(await code(setRole(U.bob, U.raj, 'agent', ORG_B))).toBe('P0002') // raj is not in that organisation
    expect(await code(setRole(U.alex, U.zed, 'agent'))).toBe('P0002') // nor zed in this one
    await setRole(U.alex, U.raj, 'agent'); expect(await role(U.raj)).toBe('agent')
    await setRole(U.alex, U.raj, 'requester'); expect(await role(U.raj)).toBe('requester')
    const a = (await admin(db, `select detail from audit_logs where action = 'memberships.update' and actor_id = $1 order by at desc limit 1`, [U.alex]))[0].detail
    expect([a.old.role, a.new.role]).toEqual(['agent', 'requester']) // recorded with who and from what to what
  })
  it('a demotion to a non-staff role also takes the person out of their groups', async () => {
    expect(await groupsOf(U.gwen)).toBe(2)
    await setRole(U.alex, U.gwen, 'knowledge_manager')
    expect(await groupsOf(U.gwen)).toBe(0)
    expect(await role(U.gwen)).toBe('knowledge_manager')
    await setRole(U.alex, U.gwen, 'group_manager') // restoring the role does not restore groups (they were removed on purpose)
    expect(await groupsOf(U.gwen)).toBe(0)
  })
  it('refused while the person still holds open work, then allowed once it is cleared', async () => {
    const m = await msg(setRole(U.alex, U.ben, 'requester')) // ben has the open VPN incident
    expect(m?.[0]).toBe('22023'); expect(m?.[1]).toContain('1 open incident'); expect(m?.[1]).toContain('Reassign or return')
    expect(await role(U.ben)).toBe('agent')
    expect(await groupsOf(U.ben)).toBe(1) // the refusal changed nothing
    const a = (await admin(db, `insert into assets (org_id, kind, name) values ($1,'computer','Held laptop') returning id`, [ORG_A]))[0].id
    await q(db, U.alex, 'select * from assign_asset($1,$2)', [a, U.ana])
    expect((await msg(setRole(U.alex, U.ana, 'requester')))?.[1]).toContain('1 asset')
    await q(db, U.alex, 'select * from return_asset($1)', [a])
    await db.exec(`set session_replication_role = replica; update incidents set status = 'cancelled', cancel_reason = 'test cleanup' where assigned_to = '${U.ben}'; set session_replication_role = origin`)
    await setRole(U.alex, U.ben, 'requester'); expect(await role(U.ben)).toBe('requester')
    await setRole(U.alex, U.ana, 'requester'); expect(await role(U.ana)).toBe('requester')
  })
  it('an unanswered approval counts as work too', async () => {
    await setRole(U.alex, U.ana, 'agent')
    await admin(db, `insert into service_requests (org_id, number, requester_id, status) values ($1,'REQ0009001',$2,'pending_approval')`, [ORG_A, U.emma])
    await admin(db, `insert into approvals (request_id, org_id, approver_id) select id, org_id, $1 from service_requests where number = 'REQ0009001'`, [U.ana])
    expect((await msg(setRole(U.alex, U.ana, 'requester')))?.[1]).toContain('1 pending approval')
    await admin(db, `update approvals set decision = 'approved', decided_at = now() where approver_id = $1`, [U.ana])
    await setRole(U.alex, U.ana, 'requester')
  })
  it('there is always an administrator: the last one cannot step down, and a demoted one loses every power', async () => {
    await setRole(U.alex, U.ana, 'admin')
    await setRole(U.ana, U.alex, 'agent')
    expect(await code(setRole(U.alex, U.ana, 'agent'))).toBe('42501') // alex is no longer an administrator
    expect(await msg(setRole(U.ana, U.ana, 'agent'))).toEqual(['22023', 'You cannot change your own role'])
    expect(await msg(remove(U.ana, U.ana))).toEqual(['22023', 'You cannot remove yourself'])
    expect(await role(U.ana)).toBe('admin')
    await setRole(U.ana, U.alex, 'admin') // put things back for the tests below
    await setRole(U.alex, U.ana, 'requester')
  })
})

describe('removing a person', () => {
  it('only an administrator, never yourself, never across organisations, never someone still holding work', async () => {
    for (const uid of [U.emma, U.gwen, U.kim]) expect(await code(remove(uid, U.raj))).toBe('42501')
    expect(await code(remove(U.alex, U.zed))).toBe('P0002')
    const a = (await admin(db, `insert into assets (org_id, kind, name) values ($1,'computer','Raj laptop') returning id`, [ORG_A]))[0].id
    await setRole(U.alex, U.raj, 'agent'); await q(db, U.alex, 'select * from assign_asset($1,$2)', [a, U.raj])
    expect((await msg(remove(U.alex, U.raj)))?.[1]).toContain('1 asset')
    await q(db, U.alex, 'select * from return_asset($1)', [a]); await setRole(U.alex, U.raj, 'requester')
  })
  it('removes the membership and their group places, keeps their tickets, and they lose all access', async () => {
    const [raj] = [U.raj]
    const resolved = (await admin(db, `select id from incidents where caller_id = $1 and status = 'resolved' limit 1`, [raj]))[0].id
    const req = (await admin(db, `insert into service_requests (org_id, number, requester_id, status) values ($1,'REQ0009100',$2,'submitted') returning id`, [ORG_A, raj]))[0].id
    await admin(db, `insert into notifications (org_id, user_id, kind, body) values ($1,$2,'incident.assigned','INC0000002 was assigned to you')`, [ORG_A, raj])
    const see = async (t: string) => (await q(db, raj, `select count(*)::int n from ${t}`))[0].n
    for (const t of ['incidents', 'incident_status_history', 'service_requests', 'notifications']) expect([t, await see(t)]).toEqual([t, expect.any(Number)])
    expect(await see('incidents')).toBeGreaterThan(0); expect(await see('service_requests')).toBe(1); expect(await see('notifications')).toBe(1)
    const att = (await q(db, raj, `select * from begin_attachment($1,'evidence.png','image/png',100)`, [resolved]))[0] // the file he attached while a member
    await q(db, raj, `insert into storage.objects (bucket_id, name) values ('attachments', $1)`, [att.storage_path])
    const files = async () => (await q(db, raj, 'select count(*)::int n from incident_attachments'))[0].n
    const object = async () => (await q(db, raj, `select 1 from storage.objects where name = $1`, [att.storage_path])).length === 1
    expect([await files(), await object()]).toEqual([1, true])
    await remove(U.alex, raj)
    expect(await role(raj)).toBeNull()
    for (const t of ['incidents', 'incident_status_history', 'service_requests', 'notifications']) expect([t, await see(t)]).toEqual([t, 0]) // no membership, no rows
    expect((await admin(db, `select count(*)::int n from incidents where caller_id = $1`, [raj]))[0].n).toBeGreaterThan(0) // their history stays
    expect([await files(), await object()]).toEqual([0, false]) // his own uploads are no longer readable, row or object
    expect(await code(q(db, raj, 'select reopen_incident($1)', [resolved]))).toBe('42501')
    expect(await code(q(db, raj, 'select cancel_request($1)', [req]))).toBe('P0002')
    expect(await code(q(db, raj, `select begin_attachment($1,'a.png','image/png',100)`, [resolved]))).toBe('P0002')
    expect(await code(q(db, raj, `insert into incident_comments (incident_id, org_id, author_id, body) values ($1,$2,$3,'still here?')`, [resolved, ORG_A, raj]))).toBeTruthy()
    expect((await admin(db, `select count(*)::int n from audit_logs where action = 'memberships.delete'`))[0].n).toBe(1)
    await add(U.alex, (await admin(db, 'select email from profiles where id = $1', [raj]))[0].email, 'requester') // an account with no organisation can be added again
    expect(await role(raj)).toBe('requester')
    expect(await see('incidents')).toBeGreaterThan(0) // and their history is back in view
  })
})

describe('groups', () => {
  it('only an administrator creates or renames; names are checked and trimmed', async () => {
    const mk = (uid: string, name: string) => q(db, uid, 'insert into assignment_groups (org_id, name) values ($1,$2) returning id, name', [ORG_A, name])
    for (const uid of [U.emma, U.ana, U.gwen]) expect(await code(mk(uid, 'Sneaky'))).toBe('42501')
    expect((await mk(U.alex, '  Field Support  '))[0].name).toBe('Field Support')
    expect(await msg(mk(U.alex, '   '))).toEqual(['22023', 'Name must be 1 to 120 characters'])
    expect((await msg(mk(U.alex, 'x'.repeat(121))))?.[0]).toBe('22023')
    expect((await msg(mk(U.alex, 'password: hunter2')))?.[0]).toBe('22023')
    expect(await code(mk(U.alex, 'Field Support'))).toBe('23505')
    const id = (await admin(db, `select id from assignment_groups where name = 'Field Support'`))[0].id
    expect((await q(db, U.alex, `update assignment_groups set name = 'Field Services' where id = $1 returning name`, [id]))[0].name).toBe('Field Services')
    expect((await run(db, U.gwen, `update assignment_groups set name = 'Hijack' where id = $1`, [id])).affectedRows).toBe(0)
    expect(await code(q(db, U.alex, `update assignment_groups set org_id = $2 where id = $1`, [id, ORG_B]))).toBeTruthy()
  })
  it('only staff can be put in a group, so a requester can never be assigned a ticket', async () => {
    expect(await msg(q(db, U.alex, 'insert into group_members (group_id, user_id) values ($1,$2)', [G.helpdesk, U.emma]))).toEqual(['22023', 'Only agents, group managers and administrators can join a group'])
    expect(await code(q(db, U.alex, 'insert into group_members (group_id, user_id) values ($1,$2)', [G.helpdesk, U.zed]))).toBeTruthy() // other organisation
    await q(db, U.alex, 'insert into group_members (group_id, user_id) values ($1,$2)', [G.helpdesk, U.alex]) // an administrator can
    expect((await admin(db, `select count(*)::int n from audit_logs where action = 'group_members.insert' and actor_id = $1`, [U.alex]))[0].n).toBeGreaterThan(0)
  })
})

describe('taking someone out of a group', () => {
  it('is refused while tickets are still assigned to them in that group, for an administrator and a group manager alike', async () => {
    const d = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {}) // fresh: ben still holds the seeded open VPN incident in Network Support
    const drop = (uid: string) => q(d, uid, 'delete from group_members where group_id = $1 and user_id = $2', [G.network, U.ben])
    const left = async () => (await admin(d, 'select count(*)::int n from group_members where user_id = $1 and group_id = $2', [U.ben, G.network]))[0].n
    expect((await admin(d, `select count(*)::int n from incidents where assigned_to = $1 and assignment_group_id = $2 and status not in ('resolved','closed','cancelled')`, [U.ben, G.network]))[0].n).toBeGreaterThan(0)
    const bad = (await msg(drop(U.alex)))!; expect(bad[0]).toBe('22023'); expect(bad[1]).toContain('1 open incident'); expect(bad[1]).toContain('Reassign')
    expect((await msg(drop(U.gwen)))?.[0]).toBe('22023')
    expect(await left()).toBe(1)
    await d.exec(`set session_replication_role = replica; update incidents set status = 'cancelled', cancel_reason = 'cleanup' where assigned_to = '${U.ben}'; set session_replication_role = origin`)
    await drop(U.alex); expect(await left()).toBe(0)
  })
})

describe('the old way in is closed', () => {
  it('nobody changes memberships by writing the table; only the three functions do', async () => {
    expect(await code(q(db, U.alex, `update memberships set role = 'admin' where user_id = $1`, [U.emma]))).toBe('42501')
    expect(await code(q(db, U.alex, `insert into memberships (org_id, user_id, role) values ($1,$2,'admin')`, [ORG_A, NEW2]))).toBe('42501')
    expect(await code(q(db, U.alex, `delete from memberships where user_id = $1`, [U.emma]))).toBe('42501')
    expect(await role(U.emma)).toBe('requester')
    expect((await q(db, U.alex, 'select count(*)::int n from memberships'))[0].n).toBeGreaterThan(3) // reading is unchanged
  })
})
