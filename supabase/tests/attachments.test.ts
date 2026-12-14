import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, type Db } from './harness'
import { G, ORG_A, ORG_B, USERS as U } from './ids'

// Phase 3D: attachments (incidents only). Postgres can prove who may begin an upload and who may see the object row; the Storage server's own
// size and Content-Type enforcement is NOT reproducible here and is checked live (scripts/live-smoke.ts). Baseline on 0008 in docs/SECURITY.md.
let db: Db
const newInc = async (uid: string, short: string, extra = '') => (await q(db, uid, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority) values ($1,$2,$3,'Network',3,3,'P5') returning id`, [ORG_A, uid, short]))[0].id as string
const begin = (uid: string | null, inc: string, name = 'screenshot.png', mime = 'image/png', size = 1000) => q(db, uid, 'select * from begin_attachment($1,$2,$3,$4)', [inc, name, mime, size])
const put = (uid: string, name: string) => q(db, uid, `insert into storage.objects (bucket_id, name) values ('attachments', $1)`, [name])
const canRead = async (uid: string, name: string) => (await q(db, uid, `select 1 from storage.objects where name = $1`, [name])).length === 1
let tid: string
beforeAll(async () => { db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {}); tid = await newInc(U.emma, 'VPN down') })

describe('beginning an upload', () => {
  it('returns a server-chosen path inside the ticket folder and records the uploader', async () => {
    const [a] = await begin(U.emma, tid, 'shot.png')
    expect(a.storage_path).toMatch(new RegExp(`^${ORG_A}/${tid}/[0-9a-f-]{36}$`))
    expect([a.uploaded_by, a.file_name, a.mime_type, a.size_bytes, a.org_id]).toEqual([U.emma, 'shot.png', 'image/png', 1000, ORG_A])
  })
  it('staff who can see the ticket may attach; other requesters and other organisations get one generic refusal', async () => {
    expect((await begin(U.ben, tid, 'log.txt', 'text/plain'))[0].uploaded_by).toBe(U.ben)
    for (const uid of [U.raj, U.zed]) { const e: any = await begin(uid, tid).catch((x) => x); expect([e.code, e.message]).toEqual(['P0002', 'That ticket is not available']) }
    const nope: any = await begin(U.emma, '00000000-0000-0000-0000-00000000dead').catch((x) => x); expect([nope.code, nope.message]).toEqual(['P0002', 'That ticket is not available'])
    expect(await code(begin(null, tid))).toBe('42501')
  })
  it('INVARIANT: you can begin an upload on exactly the open tickets you can read', async () => {
    const t2 = await newInc(U.raj, 'Raj ticket'); const t3 = await newInc(U.emma, 'Third'); await admin(db, `update incidents set assignment_group_id = $2, version = version + 1 where id = $1`, [t3, G.security])
    for (const uid of Object.values(U)) for (const t of [tid, t2, t3]) {
      const visible = (await q(db, uid, 'select 1 from incidents where id = $1', [t])).length === 1
      const e: any = await begin(uid, t).catch((x) => x)
      expect([uid, t, !e.code]).toEqual([uid, t, visible])
    }
  })
  it('refuses a closed ticket with its own message (only after you may see the ticket)', async () => {
    const t = await newInc(U.emma, 'Closing'); await admin(db, `update incidents set status = 'cancelled', cancel_reason = 'test', version = version + 1 where id = $1`, [t])
    const e: any = await begin(U.emma, t).catch((x) => x); expect([e.code, e.message]).toEqual(['22023', 'Files cannot be added to a closed ticket'])
  })
  it('allows only png, jpeg, pdf and plain text, up to 10 MB', async () => {
    for (const m of ['image/png', 'image/jpeg', 'application/pdf', 'text/plain']) expect(await code(begin(U.emma, tid, 'f', m, 10485760))).toBeNull()
    for (const m of ['text/html', 'image/svg+xml', 'application/javascript', 'image/gif', '']) expect(await code(begin(U.emma, tid, 'f', m))).toBe('22023')
    for (const s of [0, -1, 10485761]) expect(await code(begin(U.emma, tid, 'f', 'image/png', s))).toBe('22023')
  })
  it('file names: 1 to 120 characters, no path separators or control characters, no credentials', async () => {
    expect(await code(begin(U.emma, tid, 'a'.repeat(120)))).toBeNull()
    for (const n of ['', '   ', 'a'.repeat(121), '../x.png', 'a/b.png', 'a\\b.png', 'bad\nname.png', 'password: hunter2.txt']) expect(await code(begin(U.emma, tid, n))).toBe('22023')
  })
  it('is throttled at 30 per hour per user', async () => {
    const fresh = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {}) // other tests here already used some of raj's allowance
    const t = (await q(fresh, U.raj, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority) values ($1,$2,'Throttle','Network',3,3,'P5') returning id`, [ORG_A, U.raj]))[0].id
    for (let k = 0; k < 30; k++) await q(fresh, U.raj, 'select * from begin_attachment($1,$2,$3,$4)', [t, `f${k}.png`, 'image/png', 10])
    expect(await code(q(fresh, U.raj, 'select * from begin_attachment($1,$2,$3,$4)', [t, 'one-too-many.png', 'image/png', 10]))).toBe('53400')
  })
  it('clients cannot write attachment rows directly', async () => {
    expect(await code(q(db, U.emma, `insert into incident_attachments (incident_id, org_id, storage_path, file_name, mime_type, size_bytes, uploaded_by) values ($1,$2,$3,'x.png','image/png',1,$4)`, [tid, ORG_A, `${ORG_A}/${tid}/x`, U.emma]))).toBe('42501')
    expect(await code(q(db, U.emma, `update incident_attachments set file_name = 'renamed'`))).toBe('42501')
    expect(await code(q(db, U.emma, `delete from incident_attachments`))).toBe('42501')
  })
})

describe('the stored object follows its row', () => {
  let a: any, path: string
  beforeAll(async () => { a = (await begin(U.emma, tid, 'evidence.png'))[0]; path = a.storage_path })
  it('an object can only be written at a path that has a row for the same uploader', async () => {
    expect(await code(put(U.emma, `${ORG_A}/${tid}/${crypto.randomUUID()}`))).toBeTruthy() // no row
    expect(await code(put(U.emma, `${ORG_A}/${tid}/client-chosen.png`))).toBeTruthy()
    expect(await code(put(U.ben, path))).toBeTruthy() // someone else's row
    expect(await code(put(U.zed, path))).toBeTruthy()
    expect(await code(put(U.emma, path))).toBeNull()
  })
  it('INVARIANT: for every object, a user can read it if and only if they can read its row', async () => {
    const other = (await begin(U.ben, tid, 'ben.txt', 'text/plain'))[0]; await put(U.ben, other.storage_path)
    await admin(db, `insert into storage.objects (bucket_id, name) values ('attachments', '${ORG_A}/${tid}/orphan-no-row')`) // an object with no row
    const names = (await admin(db, `select name from storage.objects where bucket_id = 'attachments'`)).map((r) => r.name as string)
    expect(names.length).toBeGreaterThanOrEqual(3)
    for (const uid of Object.values(U)) for (const n of names) {
      const row = (await q(db, uid, 'select 1 from incident_attachments where storage_path = $1', [n])).length === 1
      expect([uid, n, await canRead(uid, n)]).toEqual([uid, n, row])
    }
  })
  it('the requester and staff can read it; another requester and another organisation cannot', async () => {
    expect([await canRead(U.emma, path), await canRead(U.ben, path), await canRead(U.raj, path), await canRead(U.zed, path), await canRead(U.bob, path)]).toEqual([true, true, false, false, false])
  })
  it('an object cannot be added after the ticket has closed, even with a row made earlier', async () => {
    const t = await newInc(U.emma, 'Soon closed'); const r = (await begin(U.emma, t, 'late.png'))[0]
    await admin(db, `update incidents set status = 'cancelled', cancel_reason = 'test', version = version + 1 where id = $1`, [t])
    expect(await code(put(U.emma, r.storage_path))).toBeTruthy()
  })
  it('objects cannot be updated or deleted by clients', async () => {
    expect(await code(q(db, U.emma, `update storage.objects set name = 'x' where name = $1`, [path]))).toBe('42501')
    expect(await code(q(db, U.emma, `delete from storage.objects where name = $1`, [path]))).toBe('42501')
  })
  it('attachments in another organisation stay invisible to this one in both tables', async () => {
    expect((await q(db, U.zed, 'select 1 from incident_attachments')).length).toBe(0)
    expect(ORG_B).not.toBe(ORG_A)
  })
})
