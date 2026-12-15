import type { SupabaseClient } from '@supabase/supabase-js'
import type { SlaState } from '../domain/sla'
import { rangeError, type Report } from '../domain/reports'
import { validateAsset } from '../domain/assets'
import { MSG, textLooksSecret, validateFile } from '../domain/attachments'
import { looksLikeSecret, SECRET_MESSAGE } from '../domain/secrets'
import { groupNameError } from '../domain/people'
import type { Priority, Role, Status } from '../domain/types'
import type { FieldDef } from '../domain/catalog'
import { isStaffRole, SORT_IDS, type ApprovalRow, type AssetRow, type AttachmentRow, type ArticleRow, type CatalogItem, type NotificationRow, type RequestRow, type TaskRow, type Dashboard, type Filters, type IncidentRow, type Me, type Repo, type SavedView, type TimelineItem } from './repo'

/* eslint-disable @typescript-eslint/no-explicit-any */
// Embedded selects are not expressible with the generated types (no relationship metadata), so rows are typed locally.
const SEL = 'id, number, caller_id, short_description, description, category, impact, urgency, priority, priority_override_reason, assignment_group_id, assigned_to, status, hold_reason, resolution_code, resolution_notes, resolved_at, created_at, version, caller:profiles!incidents_caller_id_fkey(full_name), assignee:profiles!incidents_assigned_to_fkey(full_name), assignment_groups(name), satisfaction_surveys(rating), ticket_slas(kind, active, running, stopped, breached, due_at, elapsed_minutes, last_calc_at, created_at, sla_definitions(target_minutes))'
const one = <T,>(x: T | T[] | null | undefined): T | undefined => (Array.isArray(x) ? x[0] : x ?? undefined)

export function fail(e: { code?: string; message: string }): never {
  if (e.code === '40001') throw new Error('This incident was changed by someone else. Reload to see the latest.')
  if (e.code === '42501') throw new Error('You are not authorized to do that.')
  if (e.code === '22023' || e.code === 'P0002' || e.code === '53400') throw new Error(e.message) // validation, 'not available', rate limit: all written for users
  if (e.code === '23505') throw new Error('That already exists.')
  if (e.code === 'P0001') throw new Error(e.message) // our triggers' own RAISE messages are written for users
  throw new Error('Something went wrong. Please try again.') // never surface raw DB errors
}
const ok = <T,>(r: { data: T; error: any }): T => { if (r.error) fail(r.error); return r.data }

const SORT_COLUMN = { number: 'number', priority: 'priority', status: 'status', createdAt: 'created_at' } as const // whitelist: user input never reaches order()
const sanitize = (t: string) => t.replace(/[,()%*\\]/g, ' ').trim().slice(0, 80) // PostgREST filter-syntax characters

export function liveRepo(sb0: SupabaseClient<any>, me: Me): Repo {
  const sb = sb0 as SupabaseClient<any>
  const staff = isStaffRole(me.role)
  // SLA figures are calculated by the database (sla_recalc / sla_tick); the browser only displays them.
  const slaOf = (r: any, kind: string): { s: SlaState; asOf: string | null } | undefined => {
    const all = ((r.ticket_slas ?? []) as any[]).filter((t) => t.kind === kind).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    const t = all.find((x) => x.active) ?? all[0]
    if (!t) return undefined
    const target = one<any>(t.sla_definitions)?.target_minutes ?? 1
    return { s: { elapsedMinutes: Number(t.elapsed_minutes), running: t.running, stopped: t.stopped, breached: t.breached, dueAt: t.due_at ? new Date(t.due_at) : null, pctUsed: Number(t.elapsed_minutes) / target }, asOf: t.active ? t.last_calc_at : null }
  }
  const mapRow = (r: any): IncidentRow => ({
    id: r.id, number: r.number, short: r.short_description, description: r.description, category: r.category, impact: r.impact, urgency: r.urgency, priority: r.priority,
    status: r.status, groupId: r.assignment_group_id, assigneeId: r.assigned_to, callerId: r.caller_id, version: r.version, createdAt: r.created_at, resolvedAt: r.resolved_at ?? undefined,
    holdReason: r.hold_reason ?? undefined, resolutionCode: r.resolution_code ?? undefined, resolutionNotes: r.resolution_notes ?? undefined, overrideReason: r.priority_override_reason ?? undefined,
    rating: one<any>(r.satisfaction_surveys)?.rating, callerName: one<any>(r.caller)?.full_name ?? '—', assigneeName: one<any>(r.assignee)?.full_name ?? '—', groupName: one<any>(r.assignment_groups)?.name ?? '',
    ...(staff ? { resp: slaOf(r, 'response')?.s, res: slaOf(r, 'resolution')?.s, slaAsOf: [slaOf(r, 'response')?.asOf, slaOf(r, 'resolution')?.asOf].filter(Boolean).sort()[0] ?? undefined } : {}),
  })
  const names = async (ids: (string | null)[]) => {
    const u = [...new Set(ids.filter(Boolean))] as string[]
    if (!u.length) return new Map<string, string>()
    const d = ok(await sb.from('profiles').select('id, full_name').in('id', u)) as any[]
    return new Map(d.map((p) => [p.id as string, p.full_name as string]))
  }

  return {
    mode: 'live', me, now: () => new Date(),
    async groups() { return ok(await sb.from('assignment_groups').select('id, name').eq('org_id', me.orgId).order('name')) as any },
    async listIncidents(f: Filters, page, size, sort) {
      const col = sort && SORT_IDS.includes(sort.id) ? SORT_COLUMN[sort.id] : 'created_at'
      let q = sb.from('incidents').select(SEL, { count: 'exact' }).eq('org_id', me.orgId).order(col, { ascending: sort ? !sort.desc : false }).order('id').range(page * size, page * size + size - 1)
      if (f.mine) q = q.eq('caller_id', me.id)
      if (f.status) q = q.eq('status', f.status)
      if (f.priority) q = q.eq('priority', f.priority)
      if (f.group) q = q.eq('assignment_group_id', f.group)
      if (f.unassigned) q = q.is('assigned_to', null)
      if (f.text && sanitize(f.text)) { const t = sanitize(f.text); q = q.or(`number.ilike.%${t}%,short_description.ilike.%${t}%`) }
      const r = await q; if (r.error) fail(r.error)
      return { rows: (r.data as any[]).map(mapRow), total: r.count ?? 0 }
    },
    async search(text) {
      const t = sanitize(text); if (!t) return []
      const d = ok(await sb.from('incidents').select('id, number, short_description').eq('org_id', me.orgId).or(`number.ilike.%${t}%,short_description.ilike.%${t}%`).order('created_at', { ascending: false }).limit(5)) as any[]
      return d.map((x) => ({ id: x.id, number: x.number, short: x.short_description }))
    },
    async getIncident(id) {
      const r = await sb.from('incidents').select(SEL).eq('id', id).maybeSingle(); if (r.error) fail(r.error)
      if (!r.data) return null
      const inc = mapRow(r.data)
      const [h, c, n] = await Promise.all([
        sb.from('incident_status_history').select('from_status, to_status, actor_id, reason, at').eq('incident_id', id).order('id'),
        sb.from('incident_comments').select('author_id, body, created_at').eq('incident_id', id).order('created_at'),
        staff ? sb.from('incident_work_notes').select('author_id, body, created_at').eq('incident_id', id).order('created_at') : Promise.resolve({ data: [], error: null }),
      ])
      const hist = ok(h) as any[]; const com = ok(c) as any[]; const notes = ok(n as any) as any[]
      const nm = await names([...hist.map((x) => x.actor_id), ...com.map((x) => x.author_id), ...notes.map((x) => x.author_id)])
      const who = (x: string | null) => (x ? nm.get(x) ?? 'Someone' : 'System')
      const timeline: TimelineItem[] = [
        ...hist.map((x) => ({ at: x.at, internal: false, text: x.from_status ? `${who(x.actor_id)} moved ${x.from_status} → ${x.to_status}${x.reason ? ` (${x.reason})` : ''}` : `${who(x.actor_id)} opened the ticket` })),
        ...com.map((x) => ({ at: x.created_at, internal: false, text: `${who(x.author_id)}: ${x.body}` })),
        ...notes.map((x) => ({ at: x.created_at, internal: true, text: `${who(x.author_id)}: ${x.body}` })),
      ].sort((a, b) => a.at.localeCompare(b.at))
      let members: { id: string; name: string }[] = []
      if (staff && inc.groupId) members = (ok(await sb.from('group_members').select('user_id, profiles(full_name)').eq('group_id', inc.groupId)) as any[]).map((m) => ({ id: m.user_id, name: one<any>(m.profiles)?.full_name ?? 'Unknown' }))
      let audit: { at: string; text: string }[] = []
      if (me.role === 'admin') audit = (ok(await sb.from('audit_logs').select('at, action, detail').eq('entity_id', id).order('at', { ascending: false }).limit(20)) as any[])
        .map((a) => ({ at: a.at, text: `${a.action}${a.detail?.priority && a.detail.priority[0] !== a.detail.priority[1] ? `: priority ${a.detail.priority[0]}→${a.detail.priority[1]}${a.detail.reason ? ` (${a.detail.reason})` : ''}` : ': assignment changed'}` }))
      return { incident: inc, timeline, members, audit }
    },
    async createIncident(v) {
      if (looksLikeSecret(v.short + ' ' + v.description)) throw new Error(SECRET_MESSAGE)
      // priority is a placeholder: the database trigger always recalculates it from the org's matrix.
      const r = await sb.from('incidents').insert({ org_id: me.orgId, caller_id: me.id, short_description: v.short.trim(), description: v.description, category: v.category, impact: v.impact, urgency: v.urgency, priority: 'P5' }).select('id').single()
      return (ok(r) as any).id
    },
    async updateIncident(id, c) {
      const p: Record<string, unknown> = { version: c.expectedVersion + 1 } // DB rejects anything but old.version+1 (40001)
      if (c.groupId !== undefined) p.assignment_group_id = c.groupId
      if (c.assignee !== undefined) p.assigned_to = c.assignee
      if (c.to) {
        p.status = c.to
        if (c.to === 'on_hold') p.hold_reason = c.holdReason ?? ''
        if (c.to === 'cancelled') p.cancel_reason = c.cancelReason ?? ''
        if (c.to === 'resolved') { p.resolution_code = c.resolutionCode || null; p.resolution_notes = c.resolutionNotes ?? '' }
      }
      const r = await sb.from('incidents').update(p).eq('id', id).select('id'); const d = ok(r) as any[]
      if (!d.length) throw new Error('You are not authorized to change this incident.')
    },
    async setPriority(id, pr: Priority, reason) {
      const cur = ok(await sb.from('incidents').select('version').eq('id', id).single()) as any
      const d = ok(await sb.from('incidents').update({ priority: pr, priority_override_reason: reason.trim(), version: cur.version + 1 }).eq('id', id).select('id')) as any[]
      if (!d.length) throw new Error('You are not authorized to override priority.')
    },
    async addComment(id, body, internal) {
      if (!body.trim()) throw new Error('Comment is empty')
      if (looksLikeSecret(body)) throw new Error(SECRET_MESSAGE)
      const row = { incident_id: id, org_id: me.orgId, author_id: me.id, body: body.trim() }
      const r = await sb.from(internal ? 'incident_work_notes' : 'incident_comments').insert(row); if (r.error) fail(r.error)
    },
    async attachments(incidentId) {
      const d = ok(await sb.from('incident_attachments').select('id, file_name, mime_type, size_bytes, created_at, uploaded_by').eq('org_id', me.orgId).eq('incident_id', incidentId).order('created_at')) as any[]
      const nm = await names(d.map((a) => a.uploaded_by))
      return d.map((a): AttachmentRow => ({ id: a.id, fileName: a.file_name, mime: a.mime_type, size: a.size_bytes, uploaderName: nm.get(a.uploaded_by) ?? '—', createdAt: a.created_at }))
    },
    async addAttachment(incidentId, file) {
      const bad = validateFile(file); if (bad) throw new Error(bad)
      if (await textLooksSecret(file)) throw new Error(MSG.secretText)
      const r = await sb.rpc('begin_attachment', { p_incident: incidentId, p_file_name: file.name, p_mime: file.type, p_size: file.size }); if (r.error) fail(r.error)
      const row = r.data as any
      const up = await sb.storage.from('attachments').upload(row.storage_path, file, { upsert: false, contentType: file.type })
      if (up.error) throw new Error('The file could not be uploaded. Try again.') // the row stays; it downloads nothing until an object exists (documented limit: no delete)
    },
    async attachmentUrl(id) {
      const a = ok(await sb.from('incident_attachments').select('storage_path, file_name').eq('id', id).eq('org_id', me.orgId).single()) as any
      const s = await sb.storage.from('attachments').createSignedUrl(a.storage_path, 60, { download: a.file_name })
      if (s.error || !s.data) throw new Error('That file is not available.')
      return s.data.signedUrl
    },
    async reopen(id) { const r = await sb.rpc('reopen_incident', { p_id: id }); if (r.error) fail(r.error) },
    async rate(id, rating) { const r = await sb.from('satisfaction_surveys').insert({ incident_id: id, org_id: me.orgId, user_id: me.id, rating }); if (r.error) fail(r.error) },
    async dashboard(): Promise<Dashboard> {
      const LIMIT = 500
      const [a, d, h] = await Promise.all([
        sb.from('incidents').select(SEL).eq('org_id', me.orgId).in('status', ['new', 'assigned', 'in_progress', 'on_hold']).order('created_at', { ascending: false }).limit(LIMIT),
        sb.from('incidents').select('created_at, resolved_at').eq('org_id', me.orgId).not('resolved_at', 'is', null).order('resolved_at', { ascending: false }).limit(LIMIT),
        sb.from('incident_status_history').select('incident_id, from_status, to_status, actor_id, at, incidents(number)').eq('org_id', me.orgId).order('id', { ascending: false }).limit(8),
      ])
      const activeRaw = ok(a) as any[]; const active = activeRaw.map(mapRow); const done = ok(d) as any[]; const hist = ok(h) as any[]
      const nm = await names(hist.map((x) => x.actor_id))
      const load = new Map<string, number>()
      active.forEach((i) => i.assigneeId && load.set(i.assigneeName.split(' ')[0], (load.get(i.assigneeName.split(' ')[0]) ?? 0) + 1))
      return {
        active, truncated: activeRaw.length >= LIMIT, breached: active.filter((i) => i.res?.breached || i.resp?.breached),
        avgResolutionHours: done.length ? done.reduce((s, x) => s + (Date.parse(x.resolved_at) - Date.parse(x.created_at)), 0) / done.length / 3600000 : null,
        recent: hist.map((x) => ({ incidentId: x.incident_id, at: x.at, text: `${one<any>(x.incidents)?.number ?? ''} ${x.from_status ? `${x.from_status} → ${x.to_status}` : 'created'} · ${x.actor_id ? nm.get(x.actor_id) ?? 'Someone' : 'System'}` })),
        workload: [...load].map(([name, open]) => ({ name, open })),
      }
    },
    async assets() {
      const d = ok(await sb.from('assets').select('id, kind, name, serial, status, warranty_until, asset_assignments(user_id, to_at)').eq('org_id', me.orgId).order('name').limit(500)) as any[]
      const holders = d.map((a) => ((a.asset_assignments ?? []) as any[]).find((x) => !x.to_at)?.user_id ?? null)
      const nm = await names(holders)
      return d.map((a, k): AssetRow => ({ id: a.id, kind: a.kind, name: a.name, serial: a.serial ?? '', status: a.status, warrantyUntil: a.warranty_until, holderId: holders[k], holderName: holders[k] ? nm.get(holders[k]) ?? '—' : null }))
    },
    async saveAsset(id, f) {
      const bad = validateAsset(f); if (bad) throw new Error(bad)
      const row = { kind: f.kind, name: f.name.trim(), serial: f.serial.trim() || null, warranty_until: f.warrantyUntil || null }
      const r = id ? await sb.from('assets').update({ ...row, status: f.status }).eq('id', id).select('id') : await sb.from('assets').insert({ ...row, org_id: me.orgId, status: f.status }).select('id')
      if (r.error) fail(r.error); if (!(r.data ?? []).length) throw new Error('Only administrators can change assets.')
    },
    async assignAsset(id, userId) { const r = await sb.rpc('assign_asset', { p_asset: id, p_user: userId }); if (r.error) fail(r.error) },
    async returnAsset(id, to) { const r = await sb.rpc('return_asset', { p_asset: id, p_status: to }); if (r.error) fail(r.error) },
    async team() {
      const m = ok(await sb.from('memberships').select('user_id, role').eq('org_id', me.orgId).limit(500)) as any[]
      const ids = m.map((x) => x.user_id as string)
      const prof = ids.length ? ok(await sb.from('profiles').select('id, full_name, email').in('id', ids)) as any[] : []
      const groups = ok(await sb.from('assignment_groups').select('id, name').eq('org_id', me.orgId).order('name')) as { id: string; name: string }[]
      const gm = groups.length ? ok(await sb.from('group_members').select('group_id, user_id').in('group_id', groups.map((g) => g.id)).limit(2000)) as any[] : []
      const by = new Map(prof.map((p) => [p.id as string, p]))
      return { groups, people: m.map((x) => ({ id: x.user_id as string, name: by.get(x.user_id)?.full_name ?? '—', email: by.get(x.user_id)?.email ?? '', role: x.role as Role, groupIds: gm.filter((g) => g.user_id === x.user_id).map((g) => g.group_id as string) })).sort((a, b) => a.name.localeCompare(b.name)) }
    },
    async addMember(email, role, invite) {
      if (!invite) { const r = await sb.rpc('add_member', { p_org: me.orgId, p_email: email, p_role: role }); if (r.error) fail(r.error); return }
      const r = await sb.functions.invoke('invite-member', { body: { org_id: me.orgId, email, role } })
      if (!r.error) return
      const ctx = (r.error as { context?: Response }).context
      if (!ctx) throw new Error('Could not reach the invitation service. It may not be set up on this project yet.')
      if (ctx.status === 404) throw new Error("Invitations aren't set up on this project yet.")
      const said = ctx && typeof ctx.json === 'function' ? await ctx.json().then((j: { error?: string }) => j.error).catch(() => undefined) : undefined
      throw new Error(said ?? 'Could not send the invitation. Try again.')
    },
    async setMemberRole(id, role) { const r = await sb.rpc('set_member_role', { p_org: me.orgId, p_user: id, p_role: role }); if (r.error) fail(r.error) },
    async removeMember(id) { const r = await sb.rpc('remove_member', { p_org: me.orgId, p_user: id }); if (r.error) fail(r.error) },
    async saveGroup(id, name) {
      const bad = groupNameError(name); if (bad) throw new Error(bad)
      const r = id ? await sb.from('assignment_groups').update({ name }).eq('id', id).select('id') : await sb.from('assignment_groups').insert({ org_id: me.orgId, name }).select('id')
      if (r.error) fail(r.error); if (!(r.data ?? []).length) throw new Error('Only administrators can change groups.')
    },
    async setGroupMember(groupId, userId, on) {
      const r = on ? await sb.from('group_members').insert({ group_id: groupId, user_id: userId }) : await sb.from('group_members').delete().eq('group_id', groupId).eq('user_id', userId)
      if (r.error) fail(r.error)
    },
    async people() {
      const d = ok(await sb.from('memberships').select('user_id').eq('org_id', me.orgId).limit(500)) as any[]
      const nm = await names(d.map((x) => x.user_id))
      return d.map((x) => ({ id: x.user_id as string, name: nm.get(x.user_id) ?? '—' })).sort((a, b) => a.name.localeCompare(b.name))
    },
    async report(from, to, tz) {
      const bad = rangeError(from, to, tz); if (bad) throw new Error(bad)
      const r = await sb.rpc('report_summary', { p_org: me.orgId, p_from: from, p_to: to, p_tz: tz }); if (r.error) fail(r.error)
      return r.data as unknown as Report
    },
    async articles() {
      const a = ok(await sb.from('knowledge_articles').select('id, title, body_html, category, status').eq('org_id', me.orgId).order('title').limit(200)) as any[]
      let counts = new Map<string, number>()
      if (staff || me.role === 'knowledge_manager') {
        const f = ok(await sb.from('knowledge_feedback').select('article_id').eq('helpful', true).in('article_id', a.map((x) => x.id))) as any[]
        f.forEach((x) => counts.set(x.article_id, (counts.get(x.article_id) ?? 0) + 1))
      } else counts = new Map()
      return a.map((x): ArticleRow => ({ id: x.id, title: x.title, body: x.body_html, category: x.category ?? '', status: x.status, helpful: staff || me.role === 'knowledge_manager' ? counts.get(x.id) ?? 0 : null }))
    },
    async catalog() {
      const d = ok(await sb.from('service_catalog_items').select('id, name, description, category, requires_approval, active, fulfillment_group_id, catalog_item_fields(id, label, kind, required, options, position)').eq('org_id', me.orgId).order('category').order('name')) as any[]
      return d.map((i): CatalogItem => ({ id: i.id, name: i.name, description: i.description ?? '', category: i.category, requiresApproval: i.requires_approval, active: i.active, fulfillmentGroupId: i.fulfillment_group_id,
        fields: ((i.catalog_item_fields ?? []) as any[]).map((f): FieldDef => ({ id: f.id, label: f.label, kind: f.kind, required: !!f.required, options: f.options, position: f.position })).sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1)) }))
    },
    async submitRequest(itemId, answers) {
      const r = await sb.rpc('submit_request', { p_item: itemId, p_answers: answers }); if (r.error) fail(r.error)
      return { id: (r.data as any).id, number: (r.data as any).number }
    },
    async requests(all) {
      let q = sb.from('service_requests').select('id, number, status, created_at, requester_id, requester:profiles!service_requests_requester_id_fkey(full_name), rejection_reason, cancel_reason, requested_items(item_name, details)').eq('org_id', me.orgId).order('created_at', { ascending: false }).limit(200)
      if (!all || !staff) q = q.eq('requester_id', me.id)
      return (ok(await q) as any[]).map((r): RequestRow => ({ id: r.id, number: r.number, status: r.status, createdAt: r.created_at, requesterId: r.requester_id, requesterName: one<any>(r.requester)?.full_name ?? '—',
        itemName: one<any>(r.requested_items)?.item_name ?? '', details: one<any>(r.requested_items)?.details ?? [], rejectionReason: r.rejection_reason ?? undefined, cancelReason: r.cancel_reason ?? undefined }))
    },
    async notifications() {
      const d = ok(await sb.from('notifications').select('id, kind, body, ref_id, created_at, read_at').eq('org_id', me.orgId).eq('user_id', me.id).order('created_at', { ascending: false }).limit(50)) as any[]
      return d.map((n): NotificationRow => ({ id: n.id, kind: n.kind, body: n.body, refId: n.ref_id, createdAt: n.created_at, read: !!n.read_at }))
    },
    async unreadCount() { const r = await sb.from('notifications').select('id', { count: 'exact', head: true }).eq('org_id', me.orgId).eq('user_id', me.id).is('read_at', null); if (r.error) fail(r.error); return r.count ?? 0 },
    async markRead(id) { ok(await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).eq('user_id', me.id).is('read_at', null).select('id')) },
    async markAllRead() { ok(await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('org_id', me.orgId).eq('user_id', me.id).is('read_at', null).select('id')) },
    async approvals() {
      const d = ok(await sb.from('approvals').select('id, decision, reason, decided_at, service_requests(number, status, created_at, requester:profiles!service_requests_requester_id_fkey(full_name), requested_items(item_name, details))').eq('org_id', me.orgId).eq('approver_id', me.id).limit(200)) as any[]
      return d.map((a): ApprovalRow => { const r = one<any>(a.service_requests); return { id: a.id, decision: a.decision, reason: a.reason ?? undefined, requestNumber: r?.number ?? '', requestStatus: r?.status ?? '', requesterName: one<any>(r?.requester)?.full_name ?? '—',
        itemName: one<any>(r?.requested_items)?.item_name ?? '', createdAt: r?.created_at ?? '', details: one<any>(r?.requested_items)?.details ?? [] } })
        .sort((x, y) => (x.decision === 'pending' ? 0 : 1) - (y.decision === 'pending' ? 0 : 1) || y.createdAt.localeCompare(x.createdAt))
    },
    async decideApproval(id, decision, reason) { const r = await sb.rpc('decide_approval', { p_approval: id, p_decision: decision, p_reason: reason ?? null }); if (r.error) fail(r.error) },
    async tasks() {
      const d = ok(await sb.from('fulfillment_tasks').select('id, title, status, assignment_group_id, assignment_groups(name), service_requests(number, status, requester:profiles!service_requests_requester_id_fkey(full_name), requested_items(details))').eq('org_id', me.orgId).limit(300)) as any[]
      return d.filter((t) => me.role === 'admin' || (t.assignment_group_id && me.groupIds.includes(t.assignment_group_id))).map((t): TaskRow => { const r = one<any>(t.service_requests); return { id: t.id, title: t.title, status: t.status, groupName: one<any>(t.assignment_groups)?.name ?? 'No group',
        requestNumber: r?.number ?? '', requestStatus: r?.status ?? '', requesterName: one<any>(r?.requester)?.full_name ?? '—', details: one<any>(r?.requested_items)?.details ?? [] } })
    },
    async setTaskStatus(id, status) { const r = await sb.rpc('set_task_status', { p_task: id, p_status: status }); if (r.error) fail(r.error) },
    async cancelRequest(id, reason) { const r = await sb.rpc('cancel_request', { p_request: id, p_reason: reason ?? null }); if (r.error) fail(r.error) },
    async saveItem(v) {
      const row = { name: v.name.trim(), description: v.description, category: v.category.trim() || 'General', requires_approval: v.requiresApproval, active: v.active, fulfillment_group_id: v.fulfillmentGroupId }
      if (!row.name) throw new Error('Name is required')
      if (v.id) { const d = ok(await sb.from('service_catalog_items').update(row).eq('id', v.id).select('id')) as any[]; if (!d.length) throw new Error('You are not authorized to do that.'); return v.id }
      return (ok(await sb.from('service_catalog_items').insert({ ...row, org_id: me.orgId }).select('id').single()) as any).id
    },
    async saveField(itemId, v) {
      if (!v.label.trim()) throw new Error('Label is required')
      if (v.kind === 'select' && !(v.options ?? []).length) throw new Error('A select field needs at least one option')
      const row = { label: v.label.trim(), kind: v.kind, required: v.required, options: v.kind === 'select' ? v.options : null, position: v.position }
      if (v.id) { const d = ok(await sb.from('catalog_item_fields').update(row).eq('id', v.id).select('id')) as any[]; if (!d.length) throw new Error('You are not authorized to do that.'); return }
      ok(await sb.from('catalog_item_fields').insert({ ...row, item_id: itemId, org_id: me.orgId }).select('id'))
    },
    async deleteField(id) {
      const d = ok(await sb.from('catalog_item_fields').delete().eq('id', id).select('id')) as any[]; if (!d.length) throw new Error('You are not authorized to do that.')
    },
    async articleHelpful(id) {
      const r = await sb.from('knowledge_feedback').insert({ article_id: id, org_id: me.orgId, user_id: me.id, helpful: true })
      if (r.error && r.error.code !== '23505') fail(r.error) // already voted: fine
    },
    async setArticleStatus(id, s) {
      const d = ok(await sb.from('knowledge_articles').update({ status: s }).eq('id', id).select('id')) as any[]
      if (!d.length) throw new Error('Only knowledge managers can publish or retire articles.')
    },
    async views(): Promise<SavedView[]> { // stored as { f: filters, t: table config }; plain filter objects from earlier versions still load
      return (ok(await sb.from('saved_views').select('name, filters').eq('org_id', me.orgId).order('name')) as any[]).map((v) => (v.filters && 'f' in v.filters ? { name: v.name, filters: v.filters.f, table: v.filters.t } : { name: v.name, filters: v.filters }))
    },
    async saveView(name, filters, table) {
      const r = await sb.from('saved_views').insert({ org_id: me.orgId, user_id: me.id, name: name.trim().slice(0, 60), filters: { f: filters, t: table ?? null } }); if (r.error) { if (r.error.code === '23505') throw new Error('A view with that name already exists.'); fail(r.error) }
    },
  }
}
export type { Status }
