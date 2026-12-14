import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'
import { USERS } from './ids'

const root = path.resolve(import.meta.dirname, '..')
/** Real PostgreSQL (PGlite/WASM) with Supabase auth/storage stubs. Not Supabase itself: see docs/TESTING.md. */
export async function makeDb(opts: { upTo?: string } = {}) {
  const db = new PGlite()
  await db.exec(fs.readFileSync(path.join(import.meta.dirname, 'bootstrap.sql'), 'utf8'))
  const files = fs.readdirSync(path.join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort()
  for (const f of files) { if (opts.upTo && f > opts.upTo) break; await db.exec(fs.readFileSync(path.join(root, 'migrations', f), 'utf8')) }
  for (const [name, id] of Object.entries(USERS)) await db.query('insert into auth.users (id,email) values ($1,$2)', [id, `${name}@example.test`])
  await db.exec(fs.readFileSync(path.join(root, 'seed.sql'), 'utf8'))
  return db
}

export type Db = Awaited<ReturnType<typeof makeDb>>
/** Run one statement as an authenticated user (or anon when uid is null), with RLS in force. */
export async function q<T = any>(db: Db, uid: string | null, sql: string, params: unknown[] = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${uid ? 'authenticated' : 'anon'}`)
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('reset role') }
}
/** Run as the table owner (RLS bypass): for fixtures only. */
export const admin = async <T = any>(db: Db, sql: string, params: unknown[] = []) => { await db.exec("reset role; select set_config('request.jwt.claim.sub','',false)"); return (await db.query<T>(sql, params)).rows } // trusted context: no JWT subject
export const code = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return (e.code ?? e.message) as string } }

/** Like q() but returns the full result (affectedRows), for write-isolation checks. */
export async function run(db: Db, uid: string | null, sql: string, params: unknown[] = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${uid ? 'authenticated' : 'anon'}`)
  try { return await db.query<any>(sql, params) } finally { await db.exec('reset role') }
}
