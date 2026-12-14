import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'
import { TRANSITIONS } from '../../src/domain/lifecycle'

let db: Db
const inc = async (like: string) => (await admin(db, `select * from incidents where short_description like $1`, [like + '%']))[0]
const newInc = (uid: string, org = ORG_A, extra = '') => q(db, uid, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority) values ($1,$2,'Test ticket ${extra}','Network',1,1,'P5') returning *`, [org, uid])

beforeAll(async () => { db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {}) })

describe('migration & seed', () => {
  it('creates all 35 required tables plus saved_views', async () => {
    const t = (await admin(db, `select count(*)::int n from information_schema.tables where table_schema='public'`))[0].n
    expect(t).toBeGreaterThanOrEqual(35)
  })
  it('seeds two organisations with users', async () => {
    expect((await admin(db, `select count(*)::int n from memberships`))[0].n).toBeGreaterThanOrEqual(10)
  })
})

describe('incident creation & numbering', () => {
  it('requester can submit; server calculates priority and number', async () => {
    const [r] = await newInc(U.emma)
    expect(r.priority).toBe('P1'); expect(r.number).toMatch(/^INC\d{7}$/); expect(r.status).toBe('new'); expect(r.version).toBe(1)
  })
  it('numbers are unique and per-organisation', async () => {
    const nums = new Set<string>()
    for (let k = 0; k < 15; k++) nums.add((await newInc(U.emma, ORG_A, String(k)))[0].number)
    expect(nums.size).toBe(15)
    const [b] = await newInc(U.zed, ORG_B)
    expect(b.number).toBe('INC0000002') // org B's own counter (seed used 1)
  })
  it('cannot create in another org or on behalf of another user', async () => {
    expect(await code(newInc(U.emma, ORG_B))).toBeTruthy()
    expect(await code(q(db, U.emma, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority) values ($1,$2,'spoof','Network',1,1,'P1')`, [ORG_A, U.raj]))).toBeTruthy()
  })
  it('requester cannot pre-fill workflow fields: status is coerced, resolution data is rejected', async () => {
    const [r] = await q(db, U.emma, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority, status) values ($1,$2,'sneaky','Network',3,3,'P1','resolved') returning status, priority`, [ORG_A, U.emma])
    expect(r).toEqual({ status: 'new', priority: 'P5' }) // client-supplied priority is ignored too
    expect(await code(q(db, U.emma, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority, resolution_code) values ($1,$2,'sneaky2','Network',1,1,'P1','fixed')`, [ORG_A, U.emma]))).toBeTruthy()
  })
})

describe('server-side workflow & secret rejection', () => {
  it('routes by category, moves to assigned, attributes to the system, and logs once', async () => {
    const [r] = await newInc(U.emma, ORG_A, 'wf')
    const row = (await admin(db, `select * from incidents where id=$1`, [r.id]))[0]
    expect(row.assignment_group_id).toBe(G.network); expect(row.status).toBe('assigned'); expect(row.version).toBe(3)
    const h = await admin(db, `select from_status,to_status,actor_id from incident_status_history where incident_id=$1 order by id`, [r.id])
    expect(h.map((x) => x.to_status)).toEqual(['new', 'assigned']); expect(h[1].actor_id).toBeNull()
    expect((await admin(db, `select count(*)::int n from workflow_execution_logs where ticket_id=$1`, [r.id]))[0].n).toBe(1)
    expect((await admin(db, `select current_setting('resolve.system', true) s`))[0].s).not.toBe('1')
  })
  it('categories without a rule stay new', async () => {
    const r = await q(db, U.emma, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ($1,$2,'Odd one','Other',3,3,'P5') returning id`, [ORG_A, U.emma])
    expect((await admin(db, `select status from incidents where id=$1`, [r[0].id]))[0].status).toBe('new')
  })
  it.each(['password: hunter2', 'my API key = abc', 'token:xyz'])('rejects credentials in tickets and comments (%s)', async (txt) => {
    expect(await code(q(db, U.emma, `insert into incidents (org_id,caller_id,short_description,description,category,impact,urgency,priority) values ($1,$2,'Login help',$3,'Access',3,3,'P5')`, [ORG_A, U.emma, txt]))).toBe('22023')
    const i = await inc('VPN')
    expect(await code(q(db, U.emma, `insert into incident_comments (incident_id,org_id,author_id,body) values ($1,$2,$3,$4)`, [i.id, ORG_A, U.emma, txt]))).toBe('22023')
  })
  it('allows ordinary text mentioning the words', async () => {
    const r = await q(db, U.emma, `insert into incidents (org_id,caller_id,short_description,description,category,impact,urgency,priority) values ($1,$2,'Forgot my password','Please help me reset it',$3,3,3,'P5') returning id`, [ORG_A, U.emma, 'Access'])
    expect(r.length).toBe(1)
  })
})

describe('organisation isolation & visibility', () => {
  it('requesters see only their own incidents', async () => {
    const rows = await q(db, U.emma, `select caller_id from incidents`)
    expect(rows.length).toBeGreaterThan(0); expect(rows.every((r) => r.caller_id === U.emma)).toBe(true)
  })
  it('other-org users see nothing of Acme', async () => {
    for (const uid of [U.zed, U.yara, U.bob]) expect((await q(db, uid, `select 1 from incidents where org_id=$1`, [ORG_A])).length).toBe(0)
    expect((await q(db, U.ben, `select 1 from incidents where org_id=$1`, [ORG_B])).length).toBe(0)
  })
  it('agents only see their groups plus unassigned', async () => {
    const rows = await q(db, U.ben, `select assignment_group_id g from incidents`)
    expect(rows.every((r) => r.g === null || r.g === G.network)).toBe(true)
  })
  it('anon gets no access to any table', async () => {
    expect(await code(q(db, null, `select * from incidents`))).toBe('42501')
    expect(await code(q(db, null, `select * from knowledge_articles`))).toBe('42501')
  })
  it('profiles: requesters cannot enumerate other requesters', async () => {
    const rows = await q(db, U.emma, `select id from profiles`)
    expect(rows.map((r) => r.id)).not.toContain(U.raj)
  })
})

describe('work notes privacy', () => {
  it('requester reads zero work notes and cannot insert one', async () => {
    expect((await q(db, U.emma, `select * from incident_work_notes`)).length).toBe(0)
    const i = await inc('VPN')
    expect(await code(q(db, U.emma, `insert into incident_work_notes (incident_id,org_id,author_id,body) values ($1,$2,$3,'x')`, [i.id, ORG_A, U.emma]))).toBeTruthy()
  })
  it('in-group agent can read; other-org agent cannot', async () => {
    expect((await q(db, U.ben, `select * from incident_work_notes`)).length).toBeGreaterThan(0)
    expect((await q(db, U.yara, `select * from incident_work_notes`)).length).toBe(0)
  })
  it('cannot attach a note with a forged org_id', async () => {
    const i = await inc('VPN')
    expect(await code(q(db, U.yara, `insert into incident_work_notes (incident_id,org_id,author_id,body) values ($1,$2,$3,'x')`, [i.id, ORG_B, U.yara]))).toBeTruthy()
  })
  it('requester comments are visible to staff and bound to the incident org', async () => {
    const i = await inc('VPN')
    await q(db, U.emma, `insert into incident_comments (incident_id,org_id,author_id,body) values ($1,$2,$3,'hello')`, [i.id, ORG_A, U.emma])
    expect((await q(db, U.ben, `select 1 from incident_comments where body='hello'`)).length).toBe(1)
    expect(await code(q(db, U.raj, `insert into incident_comments (incident_id,org_id,author_id,body) values ($1,$2,$3,'intrude')`, [i.id, ORG_A, U.raj]))).toBeTruthy()
  })
})

describe('sign-up safety', () => {
  it('a new auth user gets a profile only: no membership, role metadata ignored, no data access', async () => {
    const id = '99999999-0000-0000-0000-000000000001'
    await admin(db, `insert into auth.users (id,email,raw_user_meta_data) values ($1,'mallory@example.test','{"role":"admin","org_id":"${ORG_A}","full_name":"Mallory"}')`, [id])
    expect((await admin(db, `select count(*)::int n from profiles where id=$1`, [id]))[0].n).toBe(1)
    expect((await admin(db, `select count(*)::int n from memberships where user_id=$1`, [id]))[0].n).toBe(0)
    expect((await q(db, id, `select 1 from incidents`)).length).toBe(0)
    expect((await q(db, id, `select 1 from knowledge_articles`)).length).toBe(0)
    expect(await code(q(db, id, `insert into memberships (org_id,user_id,role) values ($1,$2,'admin')`, [ORG_A, id]))).toBeTruthy()
  })
})

describe('privilege escalation', () => {
  it('users cannot change or create memberships', async () => {
    expect(await code(q(db, U.emma, `update memberships set role='admin' where user_id=$1`, [U.emma]))).toBe('42501') // 0012: no direct writes at all (before, row-level security hid the row and nothing happened)
    expect((await admin(db, `select role from memberships where user_id=$1`, [U.emma]))[0].role).toBe('requester')
    expect(await code(q(db, U.emma, `insert into memberships (org_id,user_id,role) values ($1,$2,'admin')`, [ORG_B, U.emma]))).toBeTruthy()
    expect(await code(q(db, U.ben, `update memberships set role='admin' where user_id=$1`, [U.ben]))).toBe('42501')
    expect((await admin(db, `select role from memberships where user_id=$1`, [U.ben]))[0].role).toBe('agent')
  })
  it("an admin cannot touch another organisation's memberships", async () => {
    expect(await code(q(db, U.alex, `update memberships set role='requester' where user_id=$1`, [U.bob]))).toBe('42501')
    expect(await code(q(db, U.alex, `select set_member_role($1,$2,'requester')`, [ORG_B, U.bob]))).toBe('42501') // the function refuses too
    expect((await admin(db, `select role from memberships where user_id=$1`, [U.bob]))[0].role).toBe('admin')
  })
  it('no one can TRUNCATE tables (bypasses RLS)', async () => {
    expect(await code(q(db, U.emma, `truncate incidents cascade`))).toBe('42501')
    expect(await code(q(db, U.alex, `truncate audit_logs`))).toBe('42501')
  })
  it('counter function is not callable by users', async () => {
    expect(await code(q(db, U.emma, `select next_incident_number($1)`, [ORG_B]))).toBe('42501')
  })
  it('every SECURITY DEFINER function pins its search_path', async () => {
    const bad = await admin(db, `select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and prosecdef and not coalesce(proconfig::text like '%search_path%', false)`)
    expect(bad).toEqual([])
  })
})

describe('lifecycle enforced in the database', () => {
  const upd = (uid: string, id: string, set: string, params: unknown[] = []) => q(db, uid, `update incidents set ${set} where id=$1 returning *`, [id, ...params])
  it('illegal transitions are rejected', async () => {
    const i = await inc('Laptop')
    expect(await code(upd(U.ana, i.id, `status='resolved', resolution_code='fixed', resolution_notes='Replaced the battery pack.', version=version+1`))).toBeTruthy()
  })
  it('resolving needs code + notes; hold needs a reason; assigning needs a group', async () => {
    const i = await inc('VPN')
    expect(await code(upd(U.ben, i.id, `status='resolved', version=version+1`))).toBeTruthy()
    expect(await code(upd(U.ben, i.id, `status='on_hold', version=version+1`))).toBeTruthy()
    const l = await inc('Laptop')
    expect(await code(upd(U.gwen, l.id, `status='assigned', version=version+1`))).toBeTruthy()
  })
  it('valid resolution works, stamps resolved_at, writes history', async () => {
    const i = await inc('VPN')
    const [r] = await upd(U.ben, i.id, `status='resolved', resolution_code='fixed', resolution_notes='Upgraded gateway firmware.', version=version+1`)
    expect(r.resolved_at).not.toBeNull()
    const h = await admin(db, `select to_status from incident_status_history where incident_id=$1 order by id`, [i.id])
    expect(h.at(-1).to_status).toBe('resolved')
  })
  it('requesters cannot update incidents directly', async () => {
    const i = await inc('Cannot open')
    expect((await upd(U.raj, i.id, `short_description='edited', version=version+1`)).length).toBe(0)
  })
  it('closed tickets are immutable', async () => {
    const i = await inc('Printer')
    await upd(U.ana, i.id, `status='closed', version=version+1`)
    expect(await code(upd(U.ana, i.id, `short_description='x', version=version+1`))).toBeTruthy()
  })
  it('requester may reopen their own resolved ticket within 7 days, not others', async () => {
    const i = await inc('VPN') // resolved above by Ben; caller emma
    expect(await code(q(db, U.raj, `select reopen_incident($1)`, [i.id]))).toBeTruthy()
    await q(db, U.emma, `select reopen_incident($1)`, [i.id])
    expect((await inc('VPN')).status).toBe('in_progress')
  })
  it('reopen window expires after 7 days', async () => {
    const i = await inc('Cannot open')
    await upd(U.gwen, i.id, `status='in_progress', version=version+1`)
    await upd(U.gwen, i.id, `status='resolved', resolution_code='fixed', resolution_notes='Granted access to the share.', version=version+1`)
    await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false); alter table incidents disable trigger incidents_defaults; update incidents set resolved_at = now() - interval '8 days' where id='${i.id}'; alter table incidents enable trigger incidents_defaults`)
    expect(await code(q(db, U.raj, `select reopen_incident($1)`, [i.id]))).toBeTruthy()
  })
  it('DB transition table matches the TypeScript domain model', async () => {
    const st = Object.keys(TRANSITIONS)
    for (const a of st) for (const b of st) {
      const ok = (await admin(db, `select valid_transition($1::incident_status,$2::incident_status) ok`, [a, b]))[0].ok
      expect([a, b, ok]).toEqual([a, b, (TRANSITIONS as any)[a].includes(b)])
    }
  })
})

describe('concurrency control', () => {
  it('stale versions raise a controlled 40001; missing bump is rejected too', async () => {
    const i = await inc('Globex')
    await q(db, U.yara, `update incidents set short_description='Globex badge reader offline!', version=$2 where id=$1`, [i.id, i.version + 1])
    expect(await code(q(db, U.yara, `update incidents set short_description='stale write', version=$2 where id=$1`, [i.id, i.version + 1]))).toBe('40001')
    expect(await code(q(db, U.yara, `update incidents set short_description='no bump' where id=$1`, [i.id]))).toBe('40001')
  })
  it('immutable columns cannot be rewritten (org move)', async () => {
    const i = await inc('Globex')
    expect(await code(q(db, U.yara, `update incidents set org_id=$2, version=version+1 where id=$1`, [i.id, ORG_A]))).toBeTruthy()
  })
})

describe('priority override & audit', () => {
  const upd = (uid: string, id: string, set: string) => q(db, uid, `update incidents set ${set} where id=$1 returning *`, [id])
  it('requires a reason; requester cannot override', async () => {
    const i = await inc('Laptop')
    expect(await code(upd(U.ana, i.id, `priority='P1', version=version+1`))).toBeTruthy()
    expect((await upd(U.emma, i.id, `priority='P5', priority_override_reason='please', version=version+1`)).length).toBe(0)
    const [r] = await upd(U.ana, i.id, `priority='P1', priority_override_reason='CEO device', version=(select version+1 from incidents where id='${i.id}')`)
    expect(r.priority).toBe('P1')
  })
  it('writes an audit record readable by admins only, immutable to everyone', async () => {
    expect((await q(db, U.alex, `select * from audit_logs where action='incident.update'`)).length).toBeGreaterThan(0)
    expect((await q(db, U.ana, `select * from audit_logs`)).length).toBe(0)
    expect((await q(db, U.bob, `select * from audit_logs where org_id <> $1`, [ORG_B])).length).toBe(0) // an org admin reads only their own org's log
    for (const uid of [U.alex, U.ana]) {
      expect(await code(q(db, uid, `update audit_logs set action='x'`))).toBe('42501')
      expect(await code(q(db, uid, `delete from audit_logs`))).toBe('42501')
      expect(await code(q(db, uid, `insert into audit_logs (org_id,action,entity) values ($1,'forged','x')`, [ORG_A]))).toBe('42501')
    }
  })
})

describe('knowledge publishing', () => {
  it('agents cannot publish; knowledge managers can; requesters see only published', async () => {
    expect(await code(q(db, U.ana, `insert into knowledge_articles (org_id,title,body_html,status,author_id) values ($1,'t','<p>b</p>','published',$2)`, [ORG_A, U.ana]))).toBeTruthy()
    await q(db, U.ana, `insert into knowledge_articles (org_id,title,body_html,status,author_id) values ($1,'Agent draft','<p>b</p>','draft',$2)`, [ORG_A, U.ana])
    expect((await q(db, U.emma, `select status from knowledge_articles`)).every((r) => r.status === 'published')).toBe(true)
    const a = (await admin(db, `select id from knowledge_articles where status='review'`))[0]
    const r = await q(db, U.kim, `update knowledge_articles set status='published' where id=$1 returning status`, [a.id])
    expect(r[0].status).toBe('published')
    expect((await q(db, U.zed, `select 1 from knowledge_articles`)).length).toBe(0)
  })
})
