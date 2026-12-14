import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, run, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

let db: Db
const one = async (sql: string, p: unknown[] = []) => (await admin(db, sql, p))[0]
const inc = (like: string) => one(`select * from incidents where short_description like $1`, [like + '%'])
beforeAll(async () => { db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {}) })

describe('function & table exposure', () => {
  const ALLOWED = ['auth_role', 'can_see_profile', 'in_group', 'is_staff', 'reopen_incident', 'safe_uuid', 'submit_request', 'decide_approval', 'set_task_status', 'cancel_request', 'begin_attachment', 'report_summary', 'assign_asset', 'return_asset', 'add_member', 'set_member_role', 'remove_member', 'sla_valid_hours', 'sla_valid_tz', 'sla_valid_window', 'valid_transition']
  it('clients can execute only the whitelisted functions; anon none', async () => {
    const authd = (await admin(db, `select p.proname n from pg_proc p where p.pronamespace='public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute') order by 1`)).map((r) => r.n)
    expect(authd.filter((n) => !ALLOWED.includes(n))).toEqual([])
    const anon = (await admin(db, `select p.proname n from pg_proc p where p.pronamespace='public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')`)).map((r) => r.n)
    expect(anon).toEqual([])
  })
  it('every function pins search_path (definers also pg_temp)', async () => {
    const bad = await admin(db, `select proname, prosecdef from pg_proc where pronamespace='public'::regnamespace and (proconfig is null or not proconfig::text like '%search_path=%' or (prosecdef and not proconfig::text like '%pg_temp%'))`)
    expect(bad).toEqual([])
  })
  it('RLS is enabled on every public table; only the counter table has no policy', async () => {
    expect(await admin(db, `select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity`)).toEqual([])
    const nopol = (await admin(db, `select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and not exists (select 1 from pg_policy p where p.polrelid=c.oid)`)).map((r) => r.relname)
    expect(nopol).toEqual(['incident_counters', 'request_counters'])
  })
  it('anon cannot read or write any table', async () => {
    const tables = (await admin(db, `select tablename from pg_tables where schemaname='public'`)).map((r) => r.tablename)
    for (const t of tables) expect([t, await code(q(db, null, `select 1 from ${t} limit 1`))]).toEqual([t, '42501'])
    expect(await code(q(db, null, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ($1,$2,'x','x',1,1,'P1')`, [ORG_A, U.emma]))).toBe('42501')
  })
  it('Phase 3 tables that trust client org_id are closed to client writes until they are rebuilt', async () => {
    for (const t of ['fulfillment_tasks', 'requested_items', 'approvals', 'asset_assignments', 'service_requests']) // catalog_item_fields was reopened in 0006 behind an org-forcing trigger (catalog.test.ts)
      for (const sql of [`insert into ${t} select * from ${t} limit 0`, `update ${t} set org_id = org_id`, `delete from ${t}`]) expect([t, sql.split(' ')[0], await code(q(db, U.alex, sql))]).toEqual([t, sql.split(' ')[0], '42501'])
  })
  it('notifications: users may mark read but not rewrite the message', async () => {
    await admin(db, `insert into notifications (org_id,user_id,kind,body) values ($1,$2,'test','original')`, [ORG_A, U.emma])
    expect(await code(q(db, U.emma, `update notifications set body='forged'`))).toBe('42501')
    expect((await q(db, U.emma, `update notifications set read_at=now() returning read_at`))[0].read_at).not.toBeNull()
  })
})

describe('assignment-group restrictions (least privilege)', () => {
  it('DECISION: group managers and admins see every ticket of their org (they route work between groups); agents see only their groups + unassigned', async () => {
    const all = (await admin(db, `select count(*)::int n from incidents where org_id=$1`, [ORG_A]))[0].n
    expect((await q(db, U.gwen, `select 1 from incidents`)).length).toBe(all)
    const ana = await q(db, U.ana, `select assignment_group_id g from incidents where caller_id <> $1`, [U.ana])
    expect(ana.every((r) => r.g === null || r.g === G.helpdesk)).toBe(true)
  })
  it('an agent outside the ticket group can neither read, change nor annotate it', async () => {
    const t = await inc('Cannot open')
    expect((await q(db, U.ben, `select 1 from incidents where id=$1`, [t.id])).length).toBe(0)
    expect((await run(db, U.ben, `update incidents set short_description='x', version=version+1 where id=$1`, [t.id])).affectedRows).toBe(0)
    expect(await code(q(db, U.ben, `insert into incident_work_notes (incident_id,org_id,author_id,body) values ($1,$2,$3,'x')`, [t.id, ORG_A, U.ben]))).toBeTruthy()
  })
  it('a knowledge manager has no access to incidents', async () => {
    expect((await q(db, U.kim, `select 1 from incidents`)).length).toBe(0)
    expect((await run(db, U.kim, `update incidents set short_description='x'`)).affectedRows).toBe(0)
  })
})

describe('data integrity found in review', () => {
  it('a satisfaction survey cannot be filed under another organisation', async () => {
    const t = await inc('Printer')
    expect(await code(q(db, U.raj, `insert into satisfaction_surveys (incident_id,org_id,user_id,rating) values ($1,$2,$3,5)`, [t.id, ORG_B, U.raj]))).toBeTruthy()
    expect((await q(db, U.bob, `select 1 from satisfaction_surveys`)).length).toBe(0)
    await q(db, U.raj, `insert into satisfaction_surveys (incident_id,org_id,user_id,rating) values ($1,$2,$3,4)`, [t.id, ORG_A, U.raj])
  })
  it('resolved_at / closed_at cannot be rewritten by clients', async () => {
    const t = await inc('Printer'); const before = new Date(t.resolved_at).toISOString()
    await q(db, U.ana, `update incidents set resolved_at='2020-01-01', version=version+1 where id=$1`, [t.id])
    expect(new Date((await inc('Printer')).resolved_at).toISOString()).toBe(before)
  })
  it('staff cannot create a ticket assigned to a non-member', async () => {
    expect(await code(q(db, U.ana, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority,assignment_group_id,assigned_to) values ($1,$2,'bad assignee','x',3,3,'P5',$3,$4)`, [ORG_A, U.emma, G.helpdesk, U.emma]))).toBeTruthy()
    expect(await code(q(db, U.ana, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority,assignment_group_id,assigned_to) values ($1,$2,'ok assignee','x',3,3,'P5',$3,$4)`, [ORG_A, U.emma, G.helpdesk, U.ana]))).toBeNull()
  })
  it('article versions inherit article visibility (no draft leak to agents)', async () => {
    const hidden = (await admin(db, `select distinct v.article_id from knowledge_article_versions v join knowledge_articles a on a.id=v.article_id where a.status <> 'published' and a.author_id <> $1`, [U.ana])).map((r) => r.article_id)
    expect(hidden.length).toBeGreaterThan(0) // the fixture really contains someone else's draft
    const seen = (await q(db, U.ana, `select article_id from knowledge_article_versions`)).map((r) => r.article_id)
    expect(seen.filter((id) => hidden.includes(id))).toEqual([])
    expect((await q(db, U.kim, `select 1 from knowledge_article_versions`)).length).toBeGreaterThan(0)
  })
  it('seeded/imported closed tickets do not run SLA clocks', async () => {
    const printer = await inc('Printer')
    const s = await admin(db, `select kind, running, stopped, active from ticket_slas where incident_id=$1 and kind='resolution'`, [printer.id])
    expect(s).toEqual([{ kind: 'resolution', running: false, stopped: true, active: false }])
    const vpn = await inc('VPN')
    expect((await admin(db, `select stopped from ticket_slas where incident_id=$1 and kind='response'`, [vpn.id]))[0].stopped).toBe(true)
    const [h] = await admin(db, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority,status) values ($1,$2,'imported on hold','x',3,3,'P5','on_hold') returning id`, [ORG_A, U.emma])
    expect((await admin(db, `select running from ticket_slas where incident_id=$1 and kind='resolution'`, [h.id]))[0].running).toBe(false)
    const before = (await admin(db, `select count(*)::int n from notifications where kind like 'sla_%'`))[0].n
    await admin(db, `select sla_tick('2027-06-01T00:00:00Z')`)
    const closedNotes = await admin(db, `select 1 from notifications n join incidents i on i.id=n.ref_id where n.kind like 'sla_%' and i.id=$1`, [printer.id])
    expect(closedNotes).toEqual([]); expect(before).toBeGreaterThanOrEqual(0)
  })
  it('asset holders can read their own assigned asset (and nobody else can)', async () => {
    const [a] = await admin(db, `insert into assets (org_id,kind,name) values ($1,'computer','Laptop 42') returning id`, [ORG_A])
    await admin(db, `insert into asset_assignments (asset_id,org_id,user_id) values ($1,$2,$3)`, [a.id, ORG_A, U.emma])
    expect((await q(db, U.emma, `select 1 from assets where id=$1`, [a.id])).length).toBe(1)
    expect((await q(db, U.raj, `select 1 from assets where id=$1`, [a.id])).length).toBe(0)
  })
  it('attachment rows must point inside their own org/incident folder', async () => {
    const t = await inc('VPN')
    // 0009: clients no longer insert rows (begin_attachment does); the folder constraint still guards the table itself
    expect(await code(admin(db, `insert into incident_attachments (incident_id,org_id,storage_path,file_name,mime_type,size_bytes,uploaded_by) values ('${t.id}','${ORG_A}','other/place/x.png','x.png','image/png',10,'${U.emma}')`))).toBe('23514')
    expect(await code(admin(db, `insert into incident_attachments (incident_id,org_id,storage_path,file_name,mime_type,size_bytes,uploaded_by) values ('${t.id}','${ORG_A}','${ORG_A}/${t.id}/x.png','x.png','image/png',10,'${U.emma}')`))).toBeNull()
  })
})

describe('auditing of privileged changes', () => {
  it('role grants and policy/config changes are audited with the actor', async () => {
    const id = '99999999-0000-0000-0000-0000000000aa'
    await admin(db, `insert into auth.users (id,email) values ($1,'new.hire@example.test')`, [id])
    await q(db, U.alex, `select add_member($1,'new.hire@example.test','requester')`, [ORG_A]) // 0012: the functions are the only way in
    await q(db, U.alex, `select set_member_role($1,$2,'agent')`, [ORG_A, id])
    const a = await admin(db, `select action, actor_id, detail from audit_logs where entity='memberships' and detail->'new'->>'user_id'=$1 order by id`, [id])
    expect(a.map((x) => x.action)).toEqual(['memberships.insert', 'memberships.update']); expect(a.every((x) => x.actor_id === U.alex)).toBe(true)
    expect(a[1].detail.old.role).toBe('requester'); expect(a[1].detail.new.role).toBe('agent')
    await q(db, U.alex, `update sla_definitions set target_minutes = target_minutes + 1 where kind='response' and priority='P1' and org_id=$1`, [ORG_A])
    expect((await admin(db, `select 1 from audit_logs where action='sla_definitions.update'`)).length).toBe(1)
  })
})

describe('storage (attachments bucket)', () => {
  let tid: string, path: string
  beforeAll(async () => { tid = (await inc('VPN')).id; path = `${ORG_A}/${tid}/log.txt` })
  const put = (uid: string, name: string, bucket = 'attachments') => q(db, uid, `insert into storage.objects (bucket_id,name) values ($1,$2)`, [bucket, name])
  it('bucket is private with size and type limits', async () => {
    expect(await one(`select public, file_size_limit::int l, allowed_mime_types m from storage.buckets where id='attachments'`)).toMatchObject({ public: false, l: 10485760 })
  })
  // 0009: objects must match an attachment row made by begin_attachment; the full matrix lives in attachments.test.ts
  it('only a row made for you lets you upload; forged org, incident or client-chosen paths are refused', async () => {
    const row = (await q(db, U.emma, 'select * from begin_attachment($1,$2,$3,$4)', [tid, 'log.txt', 'text/plain', 10]))[0]
    expect(await code(put(U.emma, path))).toBeTruthy()                          // no row for this path
    expect(await code(put(U.zed, `${ORG_B}/${tid}/x.txt`))).toBeTruthy()
    expect(await code(put(U.emma, `${ORG_B}/${tid}/y.txt`))).toBeTruthy()      // forged org prefix
    expect(await code(put(U.raj, row.storage_path))).toBeTruthy()               // someone else's row
    expect(await code(put(U.emma, row.storage_path))).toBeNull()
    expect((await q(db, U.emma, `select 1 from storage.objects where name=$1`, [row.storage_path])).length).toBe(1)
    expect((await q(db, U.raj, `select 1 from storage.objects where name=$1`, [row.storage_path])).length).toBe(0)
    expect((await q(db, U.zed, `select 1 from storage.objects`)).length).toBe(0)
  })
  it('malformed object paths in other buckets cannot break or probe attachment policies', async () => {
    await admin(db, `insert into storage.buckets (id,name) values ('misc','misc') on conflict do nothing`)
    await admin(db, `insert into storage.objects (bucket_id,name) values ('misc','not-a-uuid/also/bad')`)
    expect(await code(q(db, U.emma, `select * from storage.objects`))).toBeNull()
    expect(await code(put(U.emma, 'not-a-uuid/x'))).toBeTruthy()
  })
  it('no uploads once a ticket is closed', async () => {
    const t = await inc('Printer'); await admin(db, `update incidents set status='closed', version=version+1 where id=$1`, [t.id])
    expect(await code(put(U.raj, `${ORG_A}/${t.id}/late.txt`))).toBeTruthy()
    expect(await code(q(db, U.raj, 'select * from begin_attachment($1,$2,$3,$4)', [t.id, 'late.txt', 'text/plain', 10]))).toBe('22023')
  })
})

describe('secrets never reach the browser bundle', () => {
  it('service-role / secret keys are not referenced anywhere under src/ (the demo password and keys live only in scripts/ and env)', async () => {
    const { execSync } = await import('node:child_process')
    const hits = execSync(`grep -rniE "service_role|SERVICE_ROLE|sb_secret" src || true`, { cwd: new URL('../../', import.meta.url).pathname }).toString().trim()
    expect(hits).toBe('')
  })
})
