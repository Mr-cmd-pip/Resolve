import { beforeAll, describe, expect, it } from 'vitest'
import { admin, code, makeDb, q, type Db } from './harness'
import { ORG_A, USERS as U } from './ids'

let db: Db
beforeAll(async () => { db = await makeDb(process.env.UP_TO ? { upTo: process.env.UP_TO } : {}) })
const ticket = (uid: string, n: number) => q(db, uid, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ($1,$2,$3,'Other',3,3,'P5') returning id`, [ORG_A, uid, `Rate test ${n}`])

describe('abuse throttling (database-level; auth endpoints are limited by Supabase Auth itself)', () => {
  it('a user can open 30 incidents per hour; the 31st is refused with a controlled error', async () => {
    for (let i = 0; i < 30; i++) await ticket(U.emma, i)
    expect(await code(ticket(U.emma, 31))).toBe('53400')
    expect(await code(ticket(U.raj, 1))).toBeNull() // other users are unaffected
  })
  it('the window slides: old tickets stop counting after an hour', async () => {
    await admin(db, `update incident_status_history set at = now() - interval '2 hours' where actor_id=$1`, [U.emma])
    expect(await code(ticket(U.emma, 99))).toBeNull()
  })
  it('comments and work notes share a 60-per-10-minutes budget per user', async () => {
    const [{ id }] = await q(db, U.raj, `select id from incidents where caller_id=$1 limit 1`, [U.raj])
    for (let i = 0; i < 60; i++) await q(db, U.raj, `insert into incident_comments (incident_id,org_id,author_id,body) values ($1,$2,$3,$4)`, [id, ORG_A, U.raj, `c${i}`])
    expect(await code(q(db, U.raj, `insert into incident_comments (incident_id,org_id,author_id,body) values ($1,$2,$3,'one too many')`, [id, ORG_A, U.raj]))).toBe('53400')
  })
  it('trusted contexts (no user) are not throttled', async () => {
    for (let i = 0; i < 35; i++) await admin(db, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ($1,$2,'import ${i}','x',3,3,'P5')`, [ORG_A, U.emma])
  })
})

describe('incident numbering is transactional', () => {
  it('a rolled-back insert does not burn a number (gap-free) and numbers never repeat', async () => {
    const run1 = async (sql: string) => db.exec(sql)
    await run1(`reset role; select set_config('request.jwt.claim.sub','${U.ben}',false); set role authenticated; begin`)
    const first = (await db.query<any>(`insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ('${ORG_A}','${U.ben}','will roll back','x',3,3,'P5') returning number`)).rows[0].number
    await run1(`rollback; reset role`)
    const [next] = await q(db, U.ben, `insert into incidents (org_id,caller_id,short_description,category,impact,urgency,priority) values ($1,$2,'after rollback','x',3,3,'P5') returning number`, [ORG_A, U.ben])
    expect(next.number).toBe(first)
    const all = (await admin(db, `select number from incidents where org_id=$1`, [ORG_A])).map((r) => r.number)
    expect(new Set(all).size).toBe(all.length)
  })
})
