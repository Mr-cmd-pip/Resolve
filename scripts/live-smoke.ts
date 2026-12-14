/**
 * Exercises the real LiveRepo against YOUR Supabase project as the demo users (needs 0001-0003 applied, users + seed.sql loaded).
 *   DEMO_PASSWORD='...' npx tsx --env-file=.env.local scripts/live-smoke.ts
 * Creates two tickets prefixed "SMOKE". Safe on a dev project only.
 */
import { createClient } from '@supabase/supabase-js'
import { liveRepo } from '../src/data/liveRepo'
import { USERS } from '../supabase/tests/ids'
import type { Me } from '../src/data/repo'

const url = process.env.VITE_SUPABASE_URL!, key = process.env.VITE_SUPABASE_ANON_KEY!, pw = process.env.DEMO_PASSWORD
if (!url || !key || !pw) { console.error('Need VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, DEMO_PASSWORD'); process.exit(1) }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!ok) failed++ }
const rejects = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }

async function as(name: keyof typeof USERS) {
  const sb = createClient(url, key, { auth: { persistSession: false } })
  const { error } = await sb.auth.signInWithPassword({ email: `${name}.demo@example.com`, password: pw! }); if (error) throw new Error(`${name}: ${error.message}`)
  const m = (await sb.from('memberships').select('org_id, role').eq('user_id', USERS[name]).single()).data as any
  const g = ((await sb.from('group_members').select('group_id').eq('user_id', USERS[name])).data ?? []) as any[]
  const me: Me = { id: USERS[name], name, email: '', role: m.role, orgId: m.org_id, groupIds: g.map((x) => x.group_id) }
  return liveRepo(sb, me)
}

const emma = await as('emma'), ben = await as('ben'), zed = await as('zed'), kim = await as('kim')
const id = await emma.createIncident({ short: 'SMOKE vpn down', description: 'cannot connect', category: 'Network', impact: 1, urgency: 1 })
let d = (await emma.getIncident(id))!
check('create + server priority P1', d.incident.priority === 'P1')
check('workflow routed to a group and assigned', d.incident.status === 'assigned' && !!d.incident.groupId, d.incident.status)
check('history shows system actor', d.timeline.some((t) => t.text.startsWith('System moved')))
check('secret rejected', !!(await rejects(emma.createIncident({ short: 'SMOKE login', description: 'password: abc', category: 'Access', impact: 3, urgency: 3 }))))
await ben.addComment(id, 'internal only', true); await ben.addComment(id, 'public hello', false)
d = (await emma.getIncident(id))!
check('requester sees public comment, not work note', d.timeline.some((t) => t.text.includes('public hello')) && !d.timeline.some((t) => t.internal))
check('agent sees work note', (await ben.getIncident(id))!.timeline.some((t) => t.internal))
check('other org cannot see ticket', (await zed.getIncident(id)) === null)
const v = (await ben.getIncident(id))!.incident.version
await ben.updateIncident(id, { assignee: ben.me.id, expectedVersion: v })
check('stale version -> controlled conflict', /changed by someone else/.test((await rejects(ben.updateIncident(id, { assignee: null, expectedVersion: v }))) ?? ''))
check('resolve without notes rejected', !!(await rejects(ben.updateIncident(id, { to: 'resolved', expectedVersion: v + 1 }))))
check('requester cannot update directly', !!(await rejects(emma.updateIncident(id, { assignee: null, expectedVersion: v + 1 }))))
check('requester cannot override priority', !!(await rejects(emma.setPriority(id, 'P5', 'trying my luck'))))
check('knowledge manager can list drafts', (await kim.articles()).length > 0)
const list = await ben.listIncidents({}, 0, 25)
check('listing paginates with total', list.total >= 1 && list.rows.length <= 25)
// 10 parallel creates: numbers must be unique (the counter row lock serialises them). Also checks the server SLA clocks exist (migration 0004).
const burst = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => emma.createIncident({ short: `SMOKE burst ${i}`, description: 'concurrency', category: 'Other', impact: 3, urgency: 3 })))
const made = burst.filter((r) => r.status === 'fulfilled').length
const nums = new Set((await Promise.all(burst.flatMap((r) => (r.status === 'fulfilled' ? [emma.getIncident(r.value)] : [])))).map((x) => x!.incident.number))
check('10 parallel creates give unique numbers', made === 10 && nums.size === 10, `${made} created, ${nums.size} unique`)
const sl = (await ben.getIncident(id))!.incident
check('server SLA clocks present and recent', !!sl.resp && !!sl.res && !!sl.slaAsOf && Date.now() - Date.parse(sl.slaAsOf) < 10 * 60_000, `resp=${!!sl.resp} res=${!!sl.res} asOf=${sl.slaAsOf}`)
console.log(failed ? `\n${failed} FAILED` : '\nAll live checks passed'); process.exit(failed ? 1 : 0)
