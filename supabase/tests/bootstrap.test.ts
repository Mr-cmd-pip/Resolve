import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { admin, code, makeDb, q } from './harness'

const dir = new URL('../', import.meta.url)
const read = (f: string) => fs.readFileSync(new URL(f, dir), 'utf8')
const UP = '10000000-0000-0000-0000-0000000000a1'

describe('fresh-project setup bundles', () => {
  it('the three parts are exactly the migrations, in order (run `npx tsx scripts/gen-setup.ts` if this fails)', () => {
    const parts = ['setup-1-schema.sql', 'setup-2-security-catalog.sql', 'setup-3-files-reports-assets.sql'].map(read).join('\n')
    const names = fs.readdirSync(new URL('migrations/', dir)).filter((f) => f.endsWith('.sql')).sort()
    let at = 0
    for (const n of names) { const body = read('migrations/' + n).trimEnd(); const i = parts.indexOf(body, at); expect([n, i >= 0]).toEqual([n, true]); at = i + body.length }
  })
})

describe('bootstrap-org.sql (your own organisation on a fresh project)', () => {
  const sql = (email: string, name = 'Initech', tz = 'Europe/Copenhagen') => read('bootstrap-org.sql')
    .replace("'My Company'", `'${name}'`).replace("'you@example.com'", `'${email}'`).replace("'Europe/Copenhagen'", `'${tz}'`)
  const fresh = async () => { const { PGlite } = await import('@electric-sql/pglite'); const db = new PGlite(); await db.exec(fs.readFileSync(new URL('tests/bootstrap.sql', dir), 'utf8'))
    for (const f of fs.readdirSync(new URL('migrations/', dir)).filter((x) => x.endsWith('.sql')).sort()) await db.exec(read('migrations/' + f)); return db as any }

  it('creates a working organisation without any demo data, and an administrator who can then run the service desk', async () => {
    const db = await fresh()
    await db.query('insert into auth.users (id, email) values ($1, $2)', [UP, 'boss@initech.test'])
    await db.exec(sql('boss@initech.test'))
    const c = async (t: string) => (await admin(db, `select count(*)::int n from ${t}`))[0].n
    expect([await c('organizations'), await c('memberships'), await c('priority_rules'), await c('sla_definitions'), await c('business_calendars'), await c('assignment_groups')]).toEqual([1, 1, 9, 10, 1, 1])
    expect([await c('incidents'), await c('profiles'), await c('service_catalog_items')]).toEqual([0, 1, 0]) // no fictional tickets, people or catalog
    const org = (await admin(db, 'select id from organizations'))[0].id
    const t = (await q(db, UP, `insert into incidents (org_id, caller_id, short_description, category, impact, urgency, priority) values ($1,$2,'First ticket','Network',1,1,'P5') returning number, priority`, [org, UP]))[0]
    expect(t).toMatchObject({ number: 'INC0000001', priority: 'P1' }) // the priority matrix works
    expect((await admin(db, `select count(*)::int n from ticket_slas where incident_id = (select id from incidents)`))[0].n).toBe(2) // SLA clocks started
    expect((await q(db, UP, 'select count(*)::int n from assignment_groups'))[0].n).toBe(1)
  })
  it('the add-a-person SQL from docs/DEPLOYMENT.md step 11 works as pasted, and needs the membership first', async () => {
    const db = await fresh()
    await db.query('insert into auth.users (id, email) values ($1, $2)', [UP, 'boss@initech.test'])
    await db.exec(sql('boss@initech.test'))
    await db.query('insert into auth.users (id, email) values ($1, $2)', ['10000000-0000-0000-0000-0000000000a2', 'new@initech.test'])
    const doc = fs.readFileSync(new URL('../docs/DEPLOYMENT.md', dir), 'utf8')
    const block = doc.match(/```sql\n\s*(insert into memberships[\s\S]*?)```/)![1]
    const [addMember, , addToGroup] = block.replace(/--[^\n]*/g, '').split(';').map((x) => x.trim()).filter(Boolean)
    const fill = (x: string) => x.replace(/YOUR ORG/g, 'Initech').replace(/person@example\.com/g, 'new@initech.test')
    expect(await code(db.exec(fill(addToGroup)))).toBeTruthy() // no membership yet: the doc's order matters
    expect((await admin(db, `select count(*)::int n from group_members`))[0].n).toBe(1)
    await db.exec(fill(addMember)); await db.exec(fill(addToGroup))
    expect((await admin(db, `select count(*)::int n from memberships`))[0].n).toBe(2)
    expect((await admin(db, `select count(*)::int n from group_members`))[0].n).toBe(2)
  })
  it('refuses a missing user, an unknown time zone and a second run', async () => {
    const db = await fresh()
    expect(await code(db.exec(sql('nobody@initech.test')))).toBeTruthy()
    await db.query('insert into auth.users (id, email) values ($1, $2)', [UP, 'boss@initech.test'])
    expect(await code(db.exec(sql('boss@initech.test', 'Initech', 'Mars/Phobos')))).toBeTruthy()
    await db.exec(sql('boss@initech.test'))
    expect(await code(db.exec(sql('boss@initech.test')))).toBeTruthy()
    expect((await admin(db, 'select count(*)::int n from organizations'))[0].n).toBe(1)
  })
  it('the three values to edit are exactly where the instructions say', () => {
    const s = read('bootstrap-org.sql'); for (const v of ["'My Company'", "'you@example.com'", "'Europe/Copenhagen'"]) expect(s.split(v).length - 1).toBe(1)
  })
})
