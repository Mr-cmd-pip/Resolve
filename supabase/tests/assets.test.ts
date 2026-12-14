import fs from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, run, type Db } from './harness'
import { ORG_A, ORG_B, USERS as U } from './ids'

// Phase 3F: assets. Roles: admin creates and edits; staff (agent, group manager, admin) assign and return; nobody deletes; a requester sees only what they hold.
// Baseline on 0010 is recorded in docs/SECURITY.md: before 0011 any agent could insert, update or delete any asset.
let db: Db
const asset = (uid: string, name = 'Laptop', extra = '', kind = 'computer') => q(db, uid, `insert into assets (org_id, kind, name${extra ? ', serial' : ''}) values ($1,$2,$3${extra ? ',$4' : ''}) returning *`, extra ? [ORG_A, kind, name, extra] : [ORG_A, kind, name]).then((r) => r[0])
const assign = (uid: string | null, a: string, to: string) => q(db, uid, 'select * from assign_asset($1,$2)', [a, to])
const back = (uid: string, a: string, st = 'in_stock') => q(db, uid, 'select * from return_asset($1,$2)', [a, st])
const readable = async (uid: string, id: string) => (await q(db, uid, 'select 1 from assets where id = $1', [id])).length === 1
const msg = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return [e.code, e.message] } }
beforeAll(async () => { db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {}) })

describe('who may change assets', () => {
  it('only an administrator creates or edits; agents, managers and requesters cannot; nobody deletes', async () => {
    const a = await asset(U.alex, 'Admin-made laptop')
    expect(a).toMatchObject({ org_id: ORG_A, status: 'in_stock', name: 'Admin-made laptop' })
    for (const uid of [U.ana, U.gwen, U.emma]) expect(await code(asset(uid, 'x'))).toBe('42501')
    for (const uid of [U.ana, U.gwen, U.emma, U.bob]) expect((await run(db, uid, `update assets set name = 'hijacked' where id = $1`, [a.id])).affectedRows).toBe(0) // row-level security hides the row from the update: no error, no change
    expect((await q(db, U.alex, `update assets set name = 'Renamed', warranty_until = '2027-06-30' where id = $1 returning name`, [a.id]))[0].name).toBe('Renamed')
    for (const uid of [U.alex, U.ana]) expect(await code(q(db, uid, 'delete from assets where id = $1', [a.id]))).toBe('42501')
    expect((await admin(db, 'select name from assets where id = $1', [a.id]))[0].name).toBe('Renamed')
  })
  it('fields are validated: kind, name length, serial length, credentials, and the organisation cannot change', async () => {
    expect(await msg(asset(U.alex, ''))).toEqual(['22023', 'Name must be 1 to 120 characters'])
    expect(await msg(asset(U.alex, 'a'.repeat(121)))).toEqual(['22023', 'Name must be 1 to 120 characters'])
    expect((await msg(asset(U.alex, 'Disk', 's'.repeat(121))))?.[0]).toBe('22023')
    expect((await msg(asset(U.alex, 'Licence', 'password: hunter2', 'license')))?.[0]).toBe('22023')
    expect((await msg(asset(U.alex, 'api_key = abc')))?.[0]).toBe('22023')
    expect(await code(asset(U.alex, 'Toaster', '', 'toaster'))).toBe('23514')
    const a = await asset(U.alex, 'Switch', 'SN-1', 'network')
    expect(await code(q(db, U.alex, `update assets set org_id = $2 where id = $1`, [a.id, ORG_B]))).toBeTruthy()
  })
  it('status moves by rule: in_use only through assign and return, retired is final, nothing is retired while held', async () => {
    const a = await asset(U.alex, 'Status test')
    expect((await msg(q(db, U.alex, `update assets set status = 'in_use' where id = $1`, [a.id])))?.[0]).toBe('22023')
    expect((await msg(q(db, U.alex, `update assets set status = 'assigned' where id = $1`, [a.id])))?.[0]).toMatch(/22023|23514/)
    expect(await code(q(db, U.alex, `update assets set status = 'in_repair' where id = $1`, [a.id]))).toBeNull()
    expect(await code(q(db, U.alex, `update assets set status = 'in_stock' where id = $1`, [a.id]))).toBeNull()
    await assign(U.ana, a.id, U.emma)
    expect((await msg(q(db, U.alex, `update assets set status = 'retired' where id = $1`, [a.id])))?.[0]).toBe('22023') // held
    expect((await msg(q(db, U.alex, `update assets set status = 'in_stock' where id = $1`, [a.id])))?.[0]).toBe('22023') // must be returned
    await back(U.ana, a.id)
    expect(await code(q(db, U.alex, `update assets set status = 'retired' where id = $1`, [a.id]))).toBeNull()
    expect((await msg(q(db, U.alex, `update assets set status = 'in_stock' where id = $1`, [a.id])))?.[0]).toBe('22023') // retired is final
  })
})

describe('assigning and returning', () => {
  let a: any
  beforeAll(async () => { a = await asset(U.alex, 'Holder laptop', 'SN-HOLD') })
  it('staff assign an asset in stock: it becomes in use, with one open assignment, and the holder can read it', async () => {
    expect(await readable(U.emma, a.id)).toBe(false)
    for (const uid of [U.ana, U.gwen, U.alex]) { const t = await asset(U.alex, `For ${uid.slice(-2)}`); expect((await assign(uid, t.id, U.raj))[0]).toMatchObject({ asset_id: t.id, user_id: U.raj, org_id: ORG_A, to_at: null }) }
    const r = await assign(U.ana, a.id, U.emma)
    expect(r[0]).toMatchObject({ asset_id: a.id, user_id: U.emma, org_id: ORG_A, to_at: null })
    expect((await q(db, U.alex, 'select status from assets where id = $1', [a.id]))[0].status).toBe('in_use')
    expect(await readable(U.emma, a.id)).toBe(true); expect(await readable(U.raj, a.id)).toBe(false)
  })
  it('refuses a second holder, an asset not in stock, a retired asset and an unknown one', async () => {
    expect((await msg(assign(U.ana, a.id, U.raj)))?.[0]).toBe('22023')
    const repair = await asset(U.alex, 'Repair'); await q(db, U.alex, `update assets set status = 'in_repair' where id = $1`, [repair.id])
    expect((await msg(assign(U.ana, repair.id, U.raj)))?.[0]).toBe('22023')
    const old = await asset(U.alex, 'Old'); await q(db, U.alex, `update assets set status = 'retired' where id = $1`, [old.id])
    expect(await msg(assign(U.ana, old.id, U.raj))).toEqual(['22023', expect.stringMatching(/stock/i)])
    expect(await msg(assign(U.ana, '00000000-0000-0000-0000-00000000dead', U.raj))).toEqual(['P0002', 'That asset is not available'])
  })
  it('the database holds the line on double assignment even if a function were bypassed', async () => {
    expect(await code(admin(db, `insert into asset_assignments (asset_id, org_id, user_id) values ('${a.id}', '${ORG_A}', '${U.raj}')`))).toBe('23505')
  })
  it('requesters cannot assign; the other organisation cannot assign or be assigned; anonymous cannot call', async () => {
    const t = await asset(U.alex, 'Guarded')
    expect(await msg(assign(U.emma, t.id, U.emma))).toEqual(['P0002', 'That asset is not available'])
    expect(await msg(assign(U.bob, t.id, U.bob))).toEqual(['P0002', 'That asset is not available']) // an administrator, of the wrong organisation
    expect(await msg(assign(U.yara, t.id, U.raj))).toEqual(['P0002', 'That asset is not available'])
    expect(await msg(assign(U.ana, t.id, U.zed))).toEqual(['22023', 'That person is not in this organisation'])
    expect(await code(assign(null, t.id, U.raj))).toBe('42501')
    expect((await q(db, U.alex, 'select status from assets where id = $1', [t.id]))[0].status).toBe('in_stock')
  })
  it('returning closes the assignment, sets the status, and the former holder loses sight of it', async () => {
    const r = await back(U.gwen, a.id)
    expect(r[0].to_at).not.toBeNull(); expect((await q(db, U.alex, 'select status from assets where id = $1', [a.id]))[0].status).toBe('in_stock')
    expect(await readable(U.emma, a.id)).toBe(false)
    expect(await msg(back(U.gwen, a.id))).toEqual(['22023', 'That asset is not assigned'])
    await assign(U.ana, a.id, U.raj); await back(U.ana, a.id, 'in_repair')
    expect((await q(db, U.alex, 'select status from assets where id = $1', [a.id]))[0].status).toBe('in_repair')
    expect((await msg(back(U.ana, a.id, 'retired')))?.[0]).toBe('22023') // retiring is an administrator's edit, not a return
    expect((await q(db, U.alex, 'select count(*)::int n from asset_assignments where asset_id = $1', [a.id]))[0].n).toBe(2) // history is kept
  })
  it('clients cannot write assignments directly', async () => {
    for (const sql of [`insert into asset_assignments (asset_id, org_id, user_id) values ($1,$2,$3)`, `update asset_assignments set to_at = now()`, `delete from asset_assignments`])
      expect(await code(q(db, U.alex, sql, sql.startsWith('insert') ? [a.id, ORG_A, U.emma] : []))).toBe('42501')
  })
  it('creating, assigning and returning are audited with the actor', async () => {
    const n = async (action: string) => (await admin(db, `select count(*)::int n from audit_logs where action = $1 and actor_id = $2`, [action, U.ana]))[0].n
    expect(await n('asset_assignments.insert')).toBeGreaterThan(0)
    expect((await admin(db, `select count(*)::int n from audit_logs where action = 'assets.insert' and actor_id = $1`, [U.alex]))[0].n).toBeGreaterThan(0)
  })
})

describe('visibility', () => {
  it('INVARIANT: a person reads an asset exactly when they are staff in its organisation, or are a member holding it right now', async () => {
    const mine = await asset(U.alex, 'Visibility'); await assign(U.ana, mine.id, U.emma)
    await admin(db, `insert into assets (org_id, kind, name) values ('${ORG_B}', 'computer', 'Globex laptop')`)
    const all = await admin(db, 'select id, org_id from assets'); expect(all.length).toBeGreaterThan(6)
    const staff = new Set([U.ana, U.ben, U.gwen, U.alex]), bStaff = new Set([U.bob, U.yara]) // yara is an agent in the other organisation
    const holds = async (uid: string, id: string) => (await admin(db, `select 1 from asset_assignments where asset_id = $1 and user_id = $2 and to_at is null`, [id, uid])).length === 1
    for (const uid of Object.values(U)) for (const x of all) {
      const want = (x.org_id === ORG_A && staff.has(uid)) || (x.org_id === ORG_B && bStaff.has(uid)) || (await holds(uid, x.id) && (await admin(db, 'select 1 from memberships where user_id = $1 and org_id = $2', [uid, x.org_id])).length === 1)
      expect([uid, x.id, await readable(uid, x.id)]).toEqual([uid, x.id, want])
    }
  })
  it('a holder who has left the organisation can no longer read the asset', async () => {
    const t = await asset(U.alex, 'Leaver laptop'); await assign(U.ana, t.id, U.raj)
    expect(await readable(U.raj, t.id)).toBe(true)
    expect((await q(db, U.raj, 'select 1 from asset_assignments where asset_id = $1', [t.id])).length).toBe(1)
    await admin(db, `delete from memberships where user_id = '${U.raj}' and org_id = '${ORG_A}'`)
    expect(await readable(U.raj, t.id)).toBe(false)
    expect((await q(db, U.raj, 'select 1 from asset_assignments')).length).toBe(0) // the assignment rows too, not only the asset
    await admin(db, `insert into memberships (org_id, user_id, role) values ('${ORG_A}', '${U.raj}', 'requester')`)
  })
})

describe('applying 0011 over existing data', () => {
  it('keeps every row, repairs free-text statuses from the assignments, and still lets an administrator edit', async () => {
    const old = await makeDb({ upTo: '0010_reports.sql' })
    const [held] = await admin(old, `insert into assets (org_id, kind, name, status) values ('${ORG_A}', 'computer', 'Held', 'assigned') returning id`)
    const [free] = await admin(old, `insert into assets (org_id, kind, name, status) values ('${ORG_A}', 'license', 'Free', 'banana') returning id`)
    const [ghost] = await admin(old, `insert into assets (org_id, kind, name, status) values ('${ORG_A}', 'computer', 'Ghost', 'in_use') returning id`) // in use, but nobody holds it
    const [dup] = await admin(old, `insert into assets (org_id, kind, name, status) values ('${ORG_A}', 'computer', 'Stocked but held', 'in_stock') returning id`)
    await admin(old, `insert into asset_assignments (asset_id, org_id, user_id) values ('${dup.id}', '${ORG_A}', '${U.raj}')`)
    await admin(old, `insert into asset_assignments (asset_id, org_id, user_id) values ('${held.id}', '${ORG_A}', '${U.emma}')`)
    await old.exec(fs.readFileSync(new URL('../migrations/0011_assets.sql', import.meta.url), 'utf8'))
    const st = async (id: string) => (await admin(old, 'select status from assets where id = $1', [id]))[0].status
    expect([await st(held.id), await st(free.id), await st(ghost.id), await st(dup.id)]).toEqual(['in_use', 'in_stock', 'in_stock', 'in_use'])
    expect((await q(old, U.alex, `update assets set name = 'Held, renamed' where id = $1 returning name`, [held.id]))[0].name).toBe('Held, renamed')
  })
})
