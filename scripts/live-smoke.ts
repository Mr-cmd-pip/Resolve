/**
 * Exercises the real LiveRepo against YOUR Supabase project as the demo users (needs 0001-0005 applied; catalog checks need 0006 + seed-catalog.sql; approval checks need 0007; notification checks need 0008; attachment checks need 0009; report checks need 0010; asset checks need 0011, users + seed.sql loaded).
 *   DEMO_PASSWORD='...' npx tsx --env-file=.env.local scripts/live-smoke.ts
 * Creates tickets and requests prefixed "SMOKE". Safe on a dev project only.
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
  return Object.assign(liveRepo(sb, me), { sb })
}

const emma = await as('emma'), ben = await as('ben'), zed = await as('zed'), kim = await as('kim')
const id = await emma.createIncident({ short: 'SMOKE vpn down', description: 'cannot connect', category: 'Network', impact: 1, urgency: 1 }).catch((e: Error) => {
  if (/rate limit/.test(e.message)) { console.error('Rate limit: this script creates about 15 tickets as emma and the database allows 30 per hour. Wait an hour since your last run; this is the throttle working, not a failure.'); process.exit(2) }
  throw e
})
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
// ---- Phase 3A service catalog (needs migration 0006 and supabase/seed-catalog.sql). Skipped, not passed, if they are not applied. ----
const cat = await emma.catalog().catch(() => null)
if (!cat || !cat.some((i) => i.name === 'New laptop')) console.log('SKIP  catalog checks: apply supabase/apply-0006.sql and seed-catalog.sql first')
else {
  const laptop = cat.find((i) => i.name === 'New laptop')!
  const fid = (label: string) => laptop.fields.find((f) => f.label === label)!.id
  const good = { [fid('Model')]: 'MacBook Air', [fid('Needed by')]: '2027-01-15', [fid('Business justification')]: 'SMOKE catalog check' }
  check('requester sees offered items with their fields', laptop.fields.length === 3 && cat.every((i) => i.active))
  check('other organisation sees only its own catalog', !(await zed.catalog()).some((i) => i.name === 'New laptop'))
  check('missing required field rejected by the server', /Model is required/.test((await rejects(emma.submitRequest(laptop.id, { ...good, [fid('Model')]: '' }))) ?? ''))
  check('bad date rejected by the server', /valid date/.test((await rejects(emma.submitRequest(laptop.id, { ...good, [fid('Needed by')]: '2027-02-30' }))) ?? ''))
  check('credential in a request rejected', /passwords, keys or tokens/.test((await rejects(emma.submitRequest(laptop.id, { ...good, [fid('Business justification')]: 'password: x' }))) ?? ''))
  check('other organisation cannot request this item', /not available/.test((await rejects(zed.submitRequest(laptop.id, good))) ?? ''))
  const r1 = await emma.submitRequest(laptop.id, good), r2 = await emma.submitRequest(laptop.id, good)
  check('request numbers are sequential and server-assigned', /^REQ\d{7}$/.test(r1.number) && Number(r2.number.slice(3)) === Number(r1.number.slice(3)) + 1, `${r1.number} then ${r2.number}`)
  const mine = await emma.requests(false)
  check('requester sees own request with its answers', mine.some((r) => r.number === r1.number && r.details.length === 3))
  check('another requester sees none of them', !(await (await as('raj')).requests(true)).some((r) => r.number === r1.number))
  const forged = await emma.sb.from('service_requests').insert({ org_id: emma.me.orgId, number: 'REQ-FORGED', requester_id: emma.me.id })
  check('requester cannot insert a request directly (forged number)', !!forged.error, forged.error?.code ?? 'NO ERROR')
  const hijack = await ben.sb.from('service_requests').update({ requester_id: ben.me.id, status: 'closed' }).eq('id', r1.id).select('id')
  check('agent cannot rewrite a request', !!hijack.error || (hijack.data ?? []).length === 0, hijack.error?.code ?? 'no rows')
  const addField = await (await as('alex')).sb.from('catalog_item_fields').insert({ item_id: laptop.id, org_id: emma.me.orgId, label: 'SMOKE', kind: 'text' }).select('id')
  check('admin can add a field (and it is removed again)', !addField.error && (addField.data?.length ?? 0) === 1)
  if (addField.data?.[0]) await (await as('alex')).sb.from('catalog_item_fields').delete().eq('id', addField.data[0].id)
}
// ---- Phase 3B approvals and fulfilment (needs migration 0007). Skipped, not passed, if it is not applied. ----
const lap = (await emma.catalog()).find((i) => i.name === 'New laptop')
if (!lap) console.log('SKIP  approval checks: no sample catalogue')
else {
  const f = (label: string) => lap.fields.find((x) => x.label === label)!.id
  const ans = { [f('Model')]: 'MacBook Air', [f('Needed by')]: '2027-01-15', [f('Business justification')]: 'SMOKE approvals' }
  const gwen = await as('gwen'), ana = await as('ana'), alex = await as('alex')
  const probe = await emma.submitRequest(lap.id, ans); const probeStatus = (await emma.requests(false)).find((r) => r.number === probe.number)?.status
  if (probeStatus === 'submitted') console.log('SKIP  approval checks: apply supabase/apply-0007.sql first')
  else {
    const find = async (u: typeof gwen, n: string) => (await u.approvals()).find((a) => a.requestNumber === n)
    const status = async (n: string) => (await emma.requests(false)).find((r) => r.number === n)?.status
    check('requests made before 0007 were routed (none left "submitted")', !(await emma.requests(false)).some((r) => r.status === 'submitted'))
    check('item needing approval waits for the group manager', probeStatus === 'pending_approval' && (await find(gwen, probe.number))?.decision === 'pending')
    check('an agent has no approvals', (await ana.approvals()).length === 0)
    const direct = await emma.sb.rpc('open_fulfilment', { p_req: probe.id }), routed = await emma.sb.rpc('route_request', { p_req: probe.id })
    check('internal routing functions are not callable by clients', !!direct.error && !!routed.error, `${direct.error?.code} ${routed.error?.code}`)
    const own = await gwen.submitRequest(lap.id, ans)
    check('a manager never approves their own request (goes to the administrator)', !(await find(gwen, own.number)) && (await find(alex, own.number))?.decision === 'pending')
    const ap = (await find(gwen, probe.number))!
    check('an approver from another organisation cannot decide', /not available|authorized/.test((await rejects(zed.decideApproval(ap.id, 'approved'))) ?? ''))
    const directly = await gwen.sb.from('approvals').update({ decision: 'approved' }).eq('id', ap.id).select('id')
    check('approvers cannot write approvals directly', !!directly.error || (directly.data ?? []).length === 0, directly.error?.code ?? 'no rows')
    check('rejection without a reason is refused', /reason is required/.test((await rejects(gwen.decideApproval(ap.id, 'rejected', ''))) ?? ''))
    const race = await Promise.allSettled([gwen.decideApproval(ap.id, 'approved'), gwen.decideApproval(ap.id, 'rejected', 'SMOKE race')])
    const won = race.filter((r) => r.status === 'fulfilled').length, final = await status(probe.number)
    check('concurrent approve and reject: exactly one outcome', won === 1 && (final === 'fulfilling' || final === 'rejected'), `${won} succeeded, request is ${final}`)
    if (final === 'fulfilling') {
      const t = (await ana.tasks()).find((x) => x.requestNumber === probe.number)
      check('the help-desk group\'s task list includes it (client-side filter; the server-side guard is the next check)', !!t && !(await (await as('ben')).tasks()).some((x) => x.requestNumber === probe.number))
      check('a non-member cannot work the task', /not available/.test((await rejects((await as('ben')).setTaskStatus(t!.id, 'done'))) ?? ''))
      await ana.setTaskStatus(t!.id, 'in_progress'); await ana.setTaskStatus(t!.id, 'done')
      check('finishing the only task closes the request', (await status(probe.number)) === 'closed')
    } else check('rejected request shows the reason to the requester', (await emma.requests(false)).find((r) => r.number === probe.number)?.rejectionReason === 'SMOKE race')
    const rj = await emma.submitRequest(lap.id, ans); const rja = (await find(gwen, rj.number))!
    await gwen.decideApproval(rja.id, 'rejected', 'SMOKE over budget')
    check('requester sees why it was rejected', (await emma.requests(false)).find((r) => r.number === rj.number)?.rejectionReason === 'SMOKE over budget')
    const cx = await emma.submitRequest(lap.id, ans); await emma.cancelRequest(cx.id, 'SMOKE cancel')
    check('requester cancels before approval; approver is no longer asked', (await status(cx.number)) === 'cancelled' && (await find(gwen, cx.number))?.decision === 'withdrawn')
    check('only the requester can cancel', /not available/.test((await rejects(gwen.cancelRequest((await emma.submitRequest(lap.id, ans)).id))) ?? ''))
    // ---- Phase 3C notifications (needs migration 0008). Skipped, not passed, if it is not applied. ----
    const approver = (await gwen.notifications()).find((n) => n.kind === 'request.approval' && n.body.startsWith(probe.number))
    if (!approver) console.log('SKIP  notification checks: apply supabase/apply-0008.sql first')
    else {
      check('the approver is notified when a request needs them (number and event only)', approver.body === `${probe.number}: needs your approval` && approver.refId === probe.id)
      check('the requester is notified of a rejection, without the reason in the text', (await emma.notifications()).some((n) => n.kind === 'request.rejected' && n.body === `${rj.number}: rejected`))
      const canary = `SMOKE-CANARY-${Date.now()}`; const before = await emma.unreadCount()
      await ben.addComment(id, `${canary} internal`, true)
      check('a work note notifies nobody (the requester unread count is unchanged)', (await emma.unreadCount()) === before)
      await ben.addComment(id, `${canary} public`, false)
      check('a public reply notifies the requester (and the text is not copied into it)', (await emma.unreadCount()) === before + 1 && !(await emma.notifications()).some((n) => n.body.includes('CANARY')))
      const rows = (await emma.sb.from('notifications').select('user_id')).data ?? []
      check('a user can read only their own notifications', rows.length > 0 && rows.every((r: any) => r.user_id === emma.me.id) && (await (await as('zed')).notifications()).length === 0)
      const forged = await emma.sb.rpc('notify', { p_org: emma.me.orgId, p_user: emma.me.id, p_kind: 'x', p_ref: null, p_body: 'forged' })
      const rewrite = await emma.sb.from('notifications').update({ body: 'forged' }).eq('user_id', emma.me.id).select('id')
      check('clients cannot create or rewrite notifications', !!forged.error && !!rewrite.error, `${forged.error?.code} ${rewrite.error?.code}`)
      const benBefore = await ben.unreadCount(); await emma.markAllRead()
      check('mark all read clears my count and nobody else\'s', (await emma.unreadCount()) === 0 && (await ben.unreadCount()) === benBefore)
    }
  }
}
// ---- Phase 3D attachments (needs migration 0009). These exercise the real Storage server, which the test database cannot. ----
{
  const raj = await as('raj'), probe = await ben.sb.rpc('begin_attachment', { p_incident: id, p_file_name: 'SMOKE probe.png', p_mime: 'image/png', p_size: 8 })
  if (probe.error && /begin_attachment/.test(probe.error.message) && !probe.error.code?.startsWith('P0')) console.log('SKIP  attachment checks: apply supabase/apply-0009.sql first', probe.error.code)
  else {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const png = new File([bytes], 'SMOKE shot.png', { type: 'image/png' })
    const safe = async (name: string, fn: () => Promise<boolean | [boolean, string]>) => { try { const r = await fn(); const [ok, x] = Array.isArray(r) ? r : [r, '']; check(name, ok, x) } catch (e) { check(name, false, `threw: ${(e as Error).message}`) } }
    const stor = (c: typeof emma) => c.sb.storage.from('attachments')
    const rowFor = async (incident: string, name: string, mime: string, size: number) => { const r = await emma.sb.rpc('begin_attachment', { p_incident: incident, p_file_name: name, p_mime: mime, p_size: size }); if (r.error) throw new Error(`begin_attachment: ${r.error.message}`); return (r.data as any).storage_path as string }
    let mine: { id: string } | undefined, path = ''
    await safe('requester uploads a file and sees it listed', async () => { await emma.addAttachment(id, png); mine = (await emma.attachments(id)).find((a) => a.fileName === 'SMOKE shot.png'); path = mine ? (await emma.sb.from('incident_attachments').select('storage_path').eq('id', mine.id).single()).data!.storage_path : ''; return !!mine && !!path })
    if (mine) {
      await safe('an agent downloads the same bytes through a signed link', async () => { const got = new Uint8Array(await (await fetch(await ben.attachmentUrl(mine!.id))).arrayBuffer()); return got.length === 8 && got.every((b, k) => b === bytes[k]) })
      await safe('another requester cannot list the row or sign the object directly (Storage read policy)', async () => { const s = await stor(raj).createSignedUrl(path, 60), d = await stor(raj).download(path); return [(await raj.attachments(id)).length === 0 && !!s.error && !!d.error, `${s.error?.message} | ${d.error?.message}`] })
      await safe('another organisation cannot list the row or sign the object directly (Storage read policy)', async () => { const s = await stor(zed).createSignedUrl(path, 60), d = await stor(zed).download(path); return [(await zed.attachments(id)).length === 0 && !!s.error && !!d.error, `${s.error?.message} | ${d.error?.message}`] })
      await safe('an existing object cannot be overwritten', async () => !!(await stor(emma).upload(path, bytes, { contentType: 'image/png', upsert: false })).error)
    }
    await safe('an upload to a path with no row is refused', async () => { const r = await stor(emma).upload(`${emma.me.orgId}/${id}/${crypto.randomUUID()}`, bytes, { contentType: 'image/png' }); return [!!r.error, r.error?.message ?? ''] })
    await safe('an upload into another organisation folder is refused', async () => !!(await stor(zed).upload(`${emma.me.orgId}/${id}/${crypto.randomUUID()}`, bytes, { contentType: 'image/png' })).error)
    await safe('Storage refuses a text/html upload even with a valid row (bucket type allowlist)', async () => { const r = await stor(emma).upload(await rowFor(id, 'SMOKE page.png', 'image/png', 10), new Blob(['<script>1</script>']), { contentType: 'text/html' }); return [!!r.error && /mime|type|not supported/i.test(r.error.message), r.error?.message ?? 'no error'] })
    await safe('Storage refuses a file over 10 MB even with a valid row (bucket size limit)', async () => { const r = await stor(emma).upload(await rowFor(id, 'SMOKE big.png', 'image/png', 10), new Uint8Array(10 * 1048576 + 1024), { contentType: 'image/png' }); return [!!r.error && /size|exceed|large|413/i.test(r.error.message), r.error?.message ?? 'no error'] })
    await safe('an upload is refused once the ticket is cancelled, even with a row made earlier', async () => {
      const t2 = await emma.createIncident({ short: 'SMOKE attach then close', description: 'x', category: 'Network', impact: 3, urgency: 3 })
      const p = await rowFor(t2, 'SMOKE late.png', 'image/png', 8); const v2 = (await ben.getIncident(t2))!.incident.version
      await ben.updateIncident(t2, { to: 'cancelled', cancelReason: 'SMOKE cancel', expectedVersion: v2 })
      const r = await stor(emma).upload(p, bytes, { contentType: 'image/png' }); return [!!r.error, r.error?.message ?? 'no error']
    })
    await safe('clients cannot write attachment rows directly', async () => { const r = await emma.sb.from('incident_attachments').insert({ incident_id: id, org_id: emma.me.orgId, storage_path: `${emma.me.orgId}/${id}/x`, file_name: 'x', mime_type: 'image/png', size_bytes: 1, uploaded_by: emma.me.id }); return [!!r.error, r.error?.code ?? ''] })
    await safe('the database refuses a disallowed type before any upload', async () => (await emma.sb.rpc('begin_attachment', { p_incident: id, p_file_name: 'a.html', p_mime: 'text/html', p_size: 5 })).error?.code === '22023')
  }
}
// ---- Phase 3E reports (needs migration 0010). READ-ONLY: creates no tickets, so it cannot trip the incident throttle. ----
{
  const gwenR = await as('gwen'), from = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10), to = new Date().toISOString().slice(0, 10)
  const probe = await gwenR.sb.rpc('report_summary', { p_org: gwenR.me.orgId, p_from: from, p_to: to, p_tz: 'UTC' })
  if (probe.error && /report_summary/.test(probe.error.message) && probe.error.code !== '42501') console.log('SKIP  report checks: apply supabase/apply-0010.sql first', probe.error.code)
  else {
    const safe = async (name: string, fn: () => Promise<boolean | [boolean, string]>) => { try { const r = await fn(); const [ok, x] = Array.isArray(r) ? r : [r, '']; check(name, ok, x) } catch (e) { check(name, false, `threw: ${(e as Error).message}`) } }
    const r = await gwenR.report(from, to, 'UTC')
    const count = async (table: string, col: string, extra = '') => { const q = gwenR.sb.from(table).select('id', { count: 'exact', head: true }).eq('org_id', gwenR.me.orgId).gte(col, `${from}T00:00:00Z`).lt(col, `${new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10)}T00:00:00Z`); return (await q).count ?? -1 }
    await safe('report created total equals a direct count under the same visibility', async () => { const n = await count('incidents', 'created_at'); const t = r.volume.reduce((s, v) => s + v.created, 0); return [n === t, `report ${t} direct ${n}`] })
    await safe('report resolved total equals a direct count', async () => { const n = await count('incidents', 'resolved_at'); const t = r.volume.reduce((s, v) => s + v.resolved, 0); return [n === t, `report ${t} direct ${n}`] })
    await safe('report open backlog equals a direct count of open tickets', async () => { const n = (await gwenR.sb.from('incidents').select('id', { count: 'exact', head: true }).eq('org_id', gwenR.me.orgId).in('status', ['new', 'assigned', 'in_progress', 'on_hold'])).count ?? -1; const t = r.backlog.reduce((s, b) => s + b.open, 0); return [n === t, `report ${t} direct ${n}`] })
    await safe('an agent\'s report is no larger than the administrator\'s (it covers fewer tickets)', async () => { const a = await (await as('ana')).report(from, to, 'UTC'), sum = (x: typeof r) => x.volume.reduce((s, v) => s + v.created, 0); return [sum(a) <= sum(await (await as('alex')).report(from, to, 'UTC')), ''] })
    await safe('a requester cannot run a report (42501)', async () => { const e = await (await as('emma')).sb.rpc('report_summary', { p_org: gwenR.me.orgId, p_from: from, p_to: to, p_tz: 'UTC' }); return [e.error?.code === '42501', e.error?.code ?? 'no error'] })
    await safe('another organisation cannot run a report on this one (42501)', async () => { const e = await zed.sb.rpc('report_summary', { p_org: gwenR.me.orgId, p_from: from, p_to: to, p_tz: 'UTC' }); return [e.error?.code === '42501', e.error?.code ?? 'no error'] })
    await safe('a range over 366 days and an unknown zone are refused (22023)', async () => { const a = await gwenR.sb.rpc('report_summary', { p_org: gwenR.me.orgId, p_from: '2024-01-01', p_to: to, p_tz: 'UTC' }), b = await gwenR.sb.rpc('report_summary', { p_org: gwenR.me.orgId, p_from: from, p_to: to, p_tz: 'Mars/Phobos' }); return [a.error?.code === '22023' && b.error?.code === '22023', `${a.error?.code} ${b.error?.code}`] })
  }
}
// ---- Phase 3F assets (needs migration 0011). Creates no tickets; the SMOKE asset is retired at the end (nobody can delete assets). ----
{
  const alexA = await as('alex'), anaA = await as('ana'), emmaA = await as('emma'), rajA = await as('raj'), zedA = await as('zed')
  const probe = await anaA.sb.rpc('assign_asset', { p_asset: '00000000-0000-0000-0000-00000000dead', p_user: emmaA.me.id })
  if (probe.error && /assign_asset/.test(probe.error.message) && probe.error.code !== 'P0002') console.log('SKIP  asset checks: apply supabase/apply-0011.sql first', probe.error.code)
  else {
    const safe = async (name: string, fn: () => Promise<boolean | [boolean, string]>) => { try { const r = await fn(); const [ok, x] = Array.isArray(r) ? r : [r, '']; check(name, ok, x) } catch (e) { check(name, false, `threw: ${(e as Error).message}`) } }
    const serial = `SMOKE-${Date.now()}`, form = { kind: 'computer' as const, name: `SMOKE laptop ${serial}`, serial, status: 'in_stock' as const, warrantyUntil: null }
    let id = ''
    await safe('an administrator creates an asset', async () => { await alexA.saveAsset(null, form); id = (await alexA.assets()).find((a) => a.serial === serial)?.id ?? ''; return !!id })
    if (id) {
      await safe('an agent cannot create or edit assets', async () => { const c = await rejects(anaA.saveAsset(null, { ...form, serial: serial + 'x' })), e = await rejects(anaA.saveAsset(id, { ...form, name: 'hijacked' })); return [!!c && !!e, `${c} | ${e}`] })
      await safe('nobody can delete an asset (not even an administrator)', async () => { const d = await alexA.sb.from('assets').delete().eq('id', id).select('id'); return [!!d.error || (d.data ?? []).length === 0, d.error?.code ?? 'no rows'] })
      await safe('a credential in a serial is refused by the database', async () => { const e = await rejects(alexA.saveAsset(id, { ...form, serial: 'password: hunter2' })); return [/passwords/i.test(e ?? ''), e ?? 'no error'] })
      await safe('an agent assigns it to a requester; it is now in use, and the holder can see it', async () => { await anaA.assignAsset(id, emmaA.me.id); const mine = (await emmaA.assets()).find((a) => a.id === id); return [mine?.status === 'in_use', mine?.status ?? 'not visible'] })
      await safe('another requester cannot see it', async () => !(await rajA.assets()).some((a) => a.id === id))
      await safe('a second assignment is refused', async () => /stock/i.test((await rejects(anaA.assignAsset(id, rajA.me.id))) ?? ''))
      await safe('another organisation cannot see, assign or return it (queried by id, with no organisation filter)', async () => { const a = await rejects(zedA.assignAsset(id, zedA.me.id)), b = await rejects(zedA.returnAsset(id, 'in_stock')), seen = (await zedA.sb.from('assets').select('id').eq('id', id)).data ?? []; return [!!a && !!b && seen.length === 0, `${a} | ${b} | sees ${seen.length}`] })
      await safe('the status cannot be edited around assign and return', async () => { const e = await rejects(alexA.saveAsset(id, { ...form, status: 'retired' })); return [!!e, e ?? 'no error'] })
      await safe('returning removes the holder\'s access and keeps the history', async () => { await anaA.returnAsset(id, 'in_stock'); const hist = await alexA.sb.from('asset_assignments').select('id').eq('asset_id', id); return [!(await emmaA.assets()).some((a) => a.id === id) && (hist.data ?? []).length === 1, `${(hist.data ?? []).length} assignment(s)`] })
      await safe('an administrator retires the SMOKE asset (final)', async () => { await alexA.saveAsset(id, { ...form, status: 'retired' }); const e = await rejects(alexA.saveAsset(id, { ...form, status: 'in_stock' })); return [!!e, e ?? 'no error'] })
    }
  }
}
// ---- Phase 4 people and groups (needs migration 0012). Changes no one's role and removes no one; it creates one SMOKE group and deletes it again. ----
{
  const alexP = await as('alex'), anaP = await as('ana'), gwenP = await as('gwen'), emmaP = await as('emma'), rajP = await as('raj'), zedP = await as('zed')
  const org = alexP.me.orgId
  const probe = await alexP.sb.rpc('set_member_role', { p_org: org, p_user: '00000000-0000-0000-0000-00000000dead', p_role: 'agent' })
  if (probe.error && /set_member_role/.test(probe.error.message) && probe.error.code !== 'P0002') console.log('SKIP  people checks: apply supabase/apply-0012.sql first', probe.error.code)
  else {
    const safe = async (name: string, fn: () => Promise<boolean | [boolean, string]>) => { try { const r = await fn(); const [ok, x] = Array.isArray(r) ? r : [r, '']; check(name, ok, x) } catch (e) { check(name, false, `threw: ${(e as Error).message}`) } }
    const code = async (r: PromiseLike<{ error: { code?: string; message: string } | null }>) => (await r).error
    await safe('an agent, a group manager and a requester cannot add people (42501)', async () => { const c = await Promise.all([anaP, gwenP, emmaP].map(async (u) => (await code(u.sb.rpc('add_member', { p_org: org, p_email: 'nobody@example.invalid', p_role: 'agent' })))?.code)); return [c.every((x) => x === '42501'), c.join(',')] })
    await safe('a requester cannot change a role or remove someone (42501)', async () => { const a = await code(emmaP.sb.rpc('set_member_role', { p_org: org, p_user: rajP.me.id, p_role: 'agent' })), b = await code(emmaP.sb.rpc('remove_member', { p_org: org, p_user: rajP.me.id })); return [a?.code === '42501' && b?.code === '42501', `${a?.code},${b?.code}`] })
    await safe('an administrator cannot change their own role or remove themselves (22023)', async () => { const a = await code(alexP.sb.rpc('set_member_role', { p_org: org, p_user: alexP.me.id, p_role: 'agent' })), b = await code(alexP.sb.rpc('remove_member', { p_org: org, p_user: alexP.me.id })); return [a?.code === '22023' && b?.code === '22023', `${a?.message} | ${b?.message}`] })
    await safe('another organisation\'s administrator-level call is refused (42501)', async () => { const e = await code(alexP.sb.rpc('set_member_role', { p_org: zedP.me.orgId, p_user: zedP.me.id, p_role: 'agent' })); return [e?.code === '42501', e?.code ?? 'no error'] })
    await safe('an unknown email and an existing member are refused in the same words (P0002)', async () => { const a = await code(alexP.sb.rpc('add_member', { p_org: org, p_email: 'nobody@example.invalid', p_role: 'agent' })), b = await code(alexP.sb.rpc('add_member', { p_org: org, p_email: emmaP.me.email, p_role: 'agent' })); return [a?.code === 'P0002' && a.message === b?.message, `${a?.message} | ${b?.message}`] })
    await safe('memberships cannot be written directly, even by an administrator', async () => { const e = await alexP.sb.from('memberships').update({ role: 'admin' }).eq('user_id', emmaP.me.id).select('user_id'); return [!!e.error || (e.data ?? []).length === 0, e.error?.code ?? 'no rows changed'] })
    const gname = `SMOKE group ${Date.now()}`
    await safe('an administrator creates and renames a group; an agent cannot', async () => { await alexP.saveGroup(null, gname); const g = (await alexP.team()).groups.find((x) => x.name === gname); if (!g) return [false, 'not created']; const bad = await rejects(anaP.saveGroup(g.id, 'hijacked')); await alexP.saveGroup(g.id, gname + ' renamed'); return [!!bad && (await alexP.team()).groups.some((x) => x.name === gname + ' renamed'), bad ?? 'no error'] })
    const g = (await alexP.team()).groups.find((x) => x.name.startsWith(gname))
    if (g) {
      await safe('a credential in a group name and a duplicate name are refused', async () => { const a = await rejects(alexP.saveGroup(null, 'password: hunter2')), b = await rejects(alexP.saveGroup(null, g.name)); return [/passwords/i.test(a ?? '') && !!b, `${a} | ${b}`] })
      await safe('a requester cannot be put in a group, an agent can and can be taken out again', async () => { const a = await rejects(alexP.setGroupMember(g.id, emmaP.me.id, true)); await alexP.setGroupMember(g.id, anaP.me.id, true); const inn = (await alexP.team()).people.find((p) => p.id === anaP.me.id)?.groupIds.includes(g.id); await alexP.setGroupMember(g.id, anaP.me.id, false); const out = !(await alexP.team()).people.find((p) => p.id === anaP.me.id)?.groupIds.includes(g.id); return [/Only agents/.test(a ?? '') && !!inn && out, `${a} in=${inn} out=${out}`] })
      await safe('the SMOKE group is deleted again', async () => { const d = await alexP.sb.from('assignment_groups').delete().eq('id', g.id).select('id'); return [!d.error && (d.data ?? []).length === 1, d.error?.message ?? ''] })
    }
  }
}
console.log(failed ? `\n${failed} FAILED` : '\nAll live checks passed'); process.exit(failed ? 1 : 0)
