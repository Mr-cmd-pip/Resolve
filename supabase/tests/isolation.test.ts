import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, run, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

// Destructive on purpose: runs in its own database instance. If any policy is wrong, counts change and the test fails.
let db: Db
let orgTables: string[] = []
const OTHER_ORG_USERS = { A: [U.emma, U.raj, U.ana, U.ben, U.gwen, U.alex, U.kim], B: [U.zed, U.yara, U.bob] }
const count = async (t: string, org: string) => Number((await admin(db, `select count(*)::int n from ${t} where org_id=$1`, [org]))[0].n)

beforeAll(async () => {
  db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {})
  orgTables = (await admin(db, `select table_name t from information_schema.columns where table_schema='public' and column_name='org_id' and table_name in (select tablename from pg_tables where schemaname='public') and has_table_privilege('authenticated', format('public.%I', table_name), 'select') order by 1`)).map((r) => r.t)
  // give org A a notification, an asset, an attachment row etc. so more tables are populated
  await admin(db, `insert into notifications (org_id,user_id,kind,body) values ($1,$2,'test','hello')`, [ORG_A, U.emma])
  await admin(db, `insert into assets (org_id,kind,name) values ($1,'computer','Laptop')`, [ORG_A])
})

describe('read isolation across every organisation-scoped table', () => {
  it('the matrix is not vacuous: many tables hold org A data', async () => {
    let populated = 0; for (const t of orgTables) if ((await count(t, ORG_A)) > 0) populated++
    expect(populated).toBeGreaterThanOrEqual(12)
  })
  it("org B users (requester, agent, admin) read zero rows of org A from any table", async () => {
    for (const t of orgTables) for (const uid of OTHER_ORG_USERS.B) {
      const rows = await q(db, uid, `select 1 from ${t} where org_id=$1`, [ORG_A])
      expect([t, uid, rows.length]).toEqual([t, uid, 0])
    }
  })
  it('org A users (every role) read zero rows of org B from any table', async () => {
    for (const t of orgTables) for (const uid of OTHER_ORG_USERS.A) {
      const rows = await q(db, uid, `select 1 from ${t} where org_id=$1`, [ORG_B])
      expect([t, uid, rows.length]).toEqual([t, uid, 0])
    }
  })
  it('tables without org_id are isolated too', async () => {
    expect((await q(db, U.zed, `select id from organizations`)).map((r) => r.id)).toEqual([ORG_B])
    const gm = await q(db, U.zed, `select group_id from group_members`); expect(gm.every((r) => r.group_id === G.globex)).toBe(true)
    const ids = [U.emma, U.raj, U.ana, U.ben, U.gwen, U.alex, U.kim]
    expect((await q(db, U.bob, `select id from profiles where id = any($1::uuid[])`, [ids])).length).toBe(0)
    expect((await q(db, U.alex, `select id from profiles where id in ($1,$2,$3)`, [U.zed, U.yara, U.bob])).length).toBe(0)
  })
})

describe('write isolation: nothing in org A can be changed from org B', () => {
  it('update/delete from org B staff & admin affect zero org A rows in any table', async () => {
    const before: Record<string, number> = {}; for (const t of orgTables) before[t] = await count(t, ORG_A)
    for (const t of orgTables) for (const uid of [U.yara, U.bob]) {
      for (const sql of [`update ${t} set org_id = org_id where org_id = $1`, `delete from ${t} where org_id = $1`]) {
        try { const r = await run(db, uid, sql, [ORG_A]); expect([t, uid, sql.split(' ')[0], r.affectedRows ?? 0]).toEqual([t, uid, sql.split(' ')[0], 0]) }
        catch (e: any) { expect(['42501', '42P01']).toContain(e.code) } // permission denied is also a pass
      }
    }
    for (const t of orgTables) expect([t, await count(t, ORG_A)]).toEqual([t, before[t]])
  })
  it('org B admin cannot create org A configuration or grant roles in org A', async () => {
    const stmts = [
      `insert into departments (org_id,name) values ($1,'x')`, `insert into assignment_groups (org_id,name) values ($1,'x')`,
      `insert into priority_rules (org_id,impact,urgency,priority) values ($1,1,1,'P1') on conflict do nothing`,
      `insert into service_catalog_items (org_id,name) values ($1,'x')`, `insert into knowledge_bases (org_id,name) values ($1,'x')`,
      `insert into workflow_rules (org_id,name,trigger,action) values ($1,'x','incident.created','{}')`,
      `insert into business_calendars (org_id,name,hours) values ($1,'x','{}')`,
      `insert into sla_definitions (org_id,kind,priority,target_minutes) values ($1,'response','P9',1)`,
      `insert into memberships (org_id,user_id,role) values ($1,'${U.bob}','admin')`,
      `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ($1,'${U.bob}','x','x',1,1,'P1')`,
      `insert into audit_logs (org_id,action,entity) values ($1,'forged','x')`, `insert into notifications (org_id,user_id,kind,body) values ($1,'${U.bob}','x','x')`,
    ]
    for (const s of stmts) expect([s, await code(q(db, U.bob, s, [ORG_A]))]).toEqual([s, expect.any(String)])
  })
  it('an admin cannot move a ticket or its children into another organisation', async () => {
    const [t] = await admin(db, `select id from incidents where org_id=$1 limit 1`, [ORG_A])
    for (const sql of [`update incidents set org_id=$2, version=version+1 where id=$1`, `update incident_comments set org_id=$2 where incident_id=$1`, `update incident_work_notes set org_id=$2 where incident_id=$1`])
      await run(db, U.alex, sql, [t.id, ORG_B]).catch(() => null) // an error or 0 rows are both fine; what matters is the data below
    expect((await admin(db, `select org_id from incidents where id=$1`, [t.id]))[0].org_id).toBe(ORG_A)
    expect((await admin(db, `select 1 from incident_comments where incident_id=$1 and org_id<>$2`, [t.id, ORG_A])).length).toBe(0)
    expect((await admin(db, `select 1 from incident_work_notes where incident_id=$1 and org_id<>$2`, [t.id, ORG_A])).length).toBe(0)
  })
})
