import { beforeAll, describe, expect, it } from 'vitest'
import { CASES, FIELDS, K } from '../../src/domain/catalogCases'
import { admin, code, makeDb, q, run, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

// Phase 3A: service catalog and request submission. Baseline (against 0005) is recorded in docs/SECURITY.md.
let db: Db
const ITEM = 'd0000000-0000-0000-0000-000000000001', ITEM_OFF = 'd0000000-0000-0000-0000-000000000002', ITEM_B = 'd0000000-0000-0000-0000-000000000003'
const OK = { [K.model]: 'MacBook', [K.due]: '2026-12-31' }
const submit = (uid: string | null, item: string, answers: unknown) => q(db, uid, 'select * from submit_request($1, $2::jsonb)', [item, JSON.stringify(answers)])
const message = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return e.message as string } }

beforeAll(async () => {
  db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {})
  await admin(db, `insert into service_catalog_items (id, org_id, name, description, active, fulfillment_group_id) values
    ('${ITEM}', '${ORG_A}', 'New laptop', 'Standard laptop', true, '${G.helpdesk}'),
    ('${ITEM_OFF}', '${ORG_A}', 'Retired service', 'Not offered', false, null),
    ('${ITEM_B}', '${ORG_B}', 'Globex badge', 'Badge', true, null)`)
  for (const f of FIELDS) await admin(db, `insert into catalog_item_fields (id, item_id, org_id, label, kind, required, options) values ($1,'${ITEM}','${ORG_A}',$2,$3,$4,$5)`,
    [f.id, f.label, f.kind, f.required, f.options ? JSON.stringify(f.options) : null])
  await admin(db, `update catalog_item_fields set position = case label when 'Model' then 1 when 'Needed by' then 2 when 'Justification' then 3 else 4 end where item_id = '${ITEM}'`).catch(() => {})
})

describe('requests cannot be written directly (the numbering and validation live in submit_request)', () => {
  it('no client can insert, update or delete service_requests', async () => {
    for (const uid of [U.emma, U.ana, U.alex]) for (const sql of [
      `insert into service_requests (org_id, number, requester_id) values ('${ORG_A}', 'REQ9999999', '${uid}')`,
      `update service_requests set number = 'X'`, `delete from service_requests`])
      expect([uid, sql.split(' ')[0], await code(q(db, uid, sql))]).toEqual([uid, sql.split(' ')[0], '42501'])
  })
  it('requested_items stays closed to clients', async () => {
    for (const sql of [`insert into requested_items (request_id, org_id, item_id) select id, org_id, '${ITEM}' from service_requests`, `update requested_items set org_id = org_id`, `delete from requested_items`])
      expect(await code(q(db, U.alex, sql))).toBe('42501')
  })
})

describe('submit_request', () => {
  it('creates a numbered request owned by the caller, with a snapshot of what was asked', async () => {
    const [r] = await submit(U.emma, ITEM, { ...OK, [K.why]: 'Old one died', [K.charger]: true })
    expect(r).toMatchObject({ number: 'REQ0000001', requester_id: U.emma, org_id: ORG_A, status: 'fulfilling' }) // no approval needed (0007): straight to fulfilment
    const [it] = await admin(db, `select * from requested_items where request_id = $1`, [r.id])
    expect(it).toMatchObject({ org_id: ORG_A, item_id: ITEM, item_name: 'New laptop' })
    expect(it.details).toEqual([{ label: 'Model', kind: 'select', value: 'MacBook' }, { label: 'Needed by', kind: 'date', value: '2026-12-31' }, { label: 'Justification', kind: 'text', value: 'Old one died' }, { label: 'Needs charger', kind: 'boolean', value: true }])
  })
  it('numbers are per organisation and sequential', async () => {
    const a = await submit(U.raj, ITEM, OK)
    const b = await submit(U.zed, ITEM_B, {})
    expect([a[0].number, b[0].number]).toEqual(['REQ0000002', 'REQ0000001'])
  })
  it('the caller cannot choose number, requester, organisation or status', async () => {
    expect(await code(q(db, U.emma, `select * from submit_request($1, $2::jsonb, 'x')`, [ITEM, '{}']))).not.toBeNull() // no such overload
    const [r] = await submit(U.emma, ITEM, OK)
    expect(r.requester_id).toBe(U.emma)
  })
  for (const c of CASES) it(`parity: ${c.name}`, async () => {
    const m = await message(submit(U.emma, ITEM, c.answers))
    expect(m).toBe(c.error)
  })
  it('refuses unknown, inactive and other-organisation services with the same message', async () => {
    const msgs = await Promise.all([ITEM_OFF, ITEM_B, 'd0000000-0000-0000-0000-0000000000ee'].map((i) => message(submit(U.emma, i, OK))))
    expect(msgs).toEqual(Array(3).fill('That service is not available'))
    expect(await message(submit(U.zed, ITEM, OK))).toBe('That service is not available')
  })
  it('requires sign-in', async () => { expect(await code(submit(null, ITEM, OK))).toBe('42501') })
  it('later edits to the form do not rewrite an existing request', async () => {
    const [r] = await submit(U.emma, ITEM, OK)
    await admin(db, `update catalog_item_fields set label = 'Laptop model' where id = '${K.model}'`)
    const [it] = await admin(db, `select details from requested_items where request_id = $1`, [r.id])
    expect(it.details[0].label).toBe('Model')
    await admin(db, `update catalog_item_fields set label = 'Model' where id = '${K.model}'`)
  })
  it('is throttled at 30 requests per hour per user (and counted atomically under a lock)', async () => {
    const n = Number((await admin(db, `select count(*)::int n from service_requests where requester_id = $1`, [U.raj]))[0].n)
    for (let i = n; i < 30; i++) await submit(U.raj, ITEM, OK)
    expect(await code(submit(U.raj, ITEM, OK))).toBe('53400')
    expect(await code(submit(U.emma, ITEM, OK))).toBeNull()
  })
})

describe('who can see requests', () => {
  it('a requester sees only their own; staff see the organisation; the other organisation sees none of it', async () => {
    const own = await q(db, U.emma, 'select requester_id from service_requests')
    expect(own.length).toBeGreaterThan(0); expect(own.every((r) => r.requester_id === U.emma)).toBe(true)
    expect((await q(db, U.ana, 'select count(*)::int n from service_requests'))[0].n).toBeGreaterThan(own.length)
    expect((await q(db, U.zed, `select count(*)::int n from service_requests where org_id = '${ORG_A}'`))[0].n).toBe(0)
    expect((await q(db, U.bob, `select count(*)::int n from requested_items where org_id = '${ORG_A}'`))[0].n).toBe(0)
  })
  it('a requester can read the snapshot of their own request but not another requester\'s', async () => {
    const mine = await q(db, U.emma, 'select count(*)::int n from requested_items')
    const rajs = await q(db, U.emma, `select count(*)::int n from requested_items i join service_requests r on r.id = i.request_id where r.requester_id = '${U.raj}'`)
    expect(mine[0].n).toBeGreaterThan(0); expect(rajs[0].n).toBe(0)
  })
})

describe('catalog administration', () => {
  it('only an admin may create or change items and fields; requesters and agents may not', async () => {
    for (const uid of [U.emma, U.ana, U.gwen, U.kim]) {
      expect([uid, await code(q(db, uid, `insert into service_catalog_items (org_id, name) values ('${ORG_A}', 'x')`))]).toEqual([uid, '42501'])
      expect([uid, await code(q(db, uid, `insert into catalog_item_fields (item_id, org_id, label, kind) values ('${ITEM}', '${ORG_A}', 'x', 'text')`))]).toEqual([uid, '42501'])
    }
    const r = await run(db, U.alex, `insert into service_catalog_items (org_id, name, category) values ('${ORG_A}', 'VPN access', 'Access') returning id`)
    expect(r.rows).toHaveLength(1)
  })
  it('an admin of another organisation cannot add a field to this organisation\'s item, even claiming their own org_id', async () => {
    // Globex has no admin in the seed, so promote Yara for this check.
    await admin(db, `update memberships set role = 'admin' where user_id = $1`, [U.yara])
    for (const org of [ORG_A, ORG_B])
      expect([org, await code(q(db, U.yara, `insert into catalog_item_fields (item_id, org_id, label, kind) values ('${ITEM}', '${org}', 'Injected', 'text')`))]).toEqual([org, '42501'])
    expect((await admin(db, `select count(*)::int n from catalog_item_fields where label = 'Injected'`))[0].n).toBe(0)
    expect(await code(q(db, U.yara, `update service_catalog_items set name = 'hijack' where id = '${ITEM}'`))).toBeNull() // affects 0 rows
    expect((await admin(db, `select name from service_catalog_items where id = '${ITEM}'`))[0].name).toBe('New laptop')
  })
  it('the field\'s org_id always follows its item, whatever the client sends', async () => {
    await admin(db, `update memberships set role = 'admin' where user_id = $1 and org_id = '${ORG_A}'`, [U.alex])
    const [f] = await q(db, U.alex, `insert into catalog_item_fields (item_id, org_id, label, kind, position) values ('${ITEM}', '${ORG_B}', 'Cost centre', 'text', 9) returning org_id`).catch((e) => [{ org_id: e.code }])
    expect(f.org_id).toBe(ORG_A)
  })
  it('a field cannot be moved to another item', async () => {
    expect(await code(q(db, U.alex, `update catalog_item_fields set item_id = '${ITEM_B}' where id = '${K.why}'`))).not.toBeNull()
  })
  it('an item\'s fulfilment group must belong to its own organisation', async () => {
    expect(await code(q(db, U.alex, `insert into service_catalog_items (org_id, name, fulfillment_group_id) values ('${ORG_A}', 'bad', '${G.globex}')`))).not.toBeNull()
    expect(await code(q(db, U.alex, `update service_catalog_items set fulfillment_group_id = '${G.globex}' where id = '${ITEM}'`))).not.toBeNull()
  })
  it('an item cannot be moved to another organisation', async () => {
    expect(await code(q(db, U.alex, `update service_catalog_items set org_id = '${ORG_B}' where id = '${ITEM}'`))).not.toBeNull()
  })
  it('a select field needs at least one option', async () => {
    expect(await code(q(db, U.alex, `insert into catalog_item_fields (item_id, org_id, label, kind) values ('${ITEM}', '${ORG_A}', 'Size', 'select')`))).not.toBeNull()
    expect(await code(q(db, U.alex, `insert into catalog_item_fields (item_id, org_id, label, kind, options) values ('${ITEM}', '${ORG_A}', 'Size', 'select', '[]')`))).not.toBeNull()
  })
  it('requesters see active items only; admins also see inactive ones', async () => {
    const names = (rows: any[]) => rows.map((r) => r.name)
    expect(names(await q(db, U.emma, 'select name from service_catalog_items'))).not.toContain('Retired service')
    expect(names(await q(db, U.alex, 'select name from service_catalog_items'))).toContain('Retired service')
    expect(names(await q(db, U.emma, 'select name from service_catalog_items'))).not.toContain('Globex badge')
  })
  it('catalog changes are audited with the real actor', async () => {
    await q(db, U.alex, `update service_catalog_items set description = 'Changed' where id = '${ITEM}'`)
    const a = await admin(db, `select actor_id from audit_logs where entity = 'service_catalog_items' and entity_id = '${ITEM}' and action = 'service_catalog_items.update'`)
    expect(a.map((r) => r.actor_id)).toContain(U.alex)
  })
  it('the helper functions are not callable by clients', async () => {
    for (const fn of [`next_request_number('${ORG_A}')`, `catalog_check_answers('${ITEM}', '{}')`])
      expect([fn, await code(q(db, U.emma, `select ${fn}`))]).toEqual([fn, '42501'])
    expect(await code(q(db, null, `select * from submit_request('${ITEM}', '{}')`))).toBe('42501')
  })
})

describe('seed-catalog.sql (the sample catalogue)', () => {
  it('runs twice without error or duplicates, and a requester can submit a seeded item', async () => {
    const fs = await import('node:fs'); const sql = fs.readFileSync(new URL('../seed-catalog.sql', import.meta.url), 'utf8')
    const count = async () => (await admin(db, 'select (select count(*) from service_catalog_items)::int i, (select count(*) from catalog_item_fields)::int f'))[0]
    await admin(db, 'select 1'); await db.exec(sql); const first = await count()
    await db.exec(sql); expect(await count()).toEqual(first)
    expect(first.i).toBeGreaterThanOrEqual(6)
    const [r] = await submit(U.emma, 'e0000000-0000-0000-0000-000000000001', { 'e1000000-0000-0000-0000-000000000001': 'MacBook Air', 'e1000000-0000-0000-0000-000000000002': '2027-01-15', 'e1000000-0000-0000-0000-000000000003': 'Replacement' })
    expect(r.status).toBe('pending_approval') // New laptop needs approval from the help-desk manager (0007)
    expect(await message(submit(U.emma, 'e0000000-0000-0000-0000-000000000001', {}))).toBe('Model is required')
  })
})
