import * as S from './store'
import { validateAsset } from '../domain/assets'
import { buildReport, rangeError } from '../domain/reports'
import { MSG, textLooksSecret, validateFile } from '../domain/attachments'
import { isStaffRole, SORT_IDS, type ArticleRow, type Dashboard, type Filters, type IncidentRow, type Repo, type SavedView } from './repo'

const row = (i: S.Incident, staff: boolean): IncidentRow => ({
  id: i.id, number: i.number, short: i.short, description: i.description, category: i.category, impact: i.impact, urgency: i.urgency, priority: i.priority, status: i.status,
  groupId: i.groupId, assigneeId: i.assignee, callerId: i.caller, version: i.version, createdAt: i.createdAt, resolvedAt: i.resolvedAt, holdReason: i.holdReason,
  resolutionCode: i.resolutionCode, resolutionNotes: i.resolutionNotes, overrideReason: i.overrideReason, rating: i.rating,
  callerName: S.userName(i.caller), assigneeName: S.userName(i.assignee), groupName: S.snapshotDB().groups.find((g) => g.id === i.groupId)?.name ?? '',
  ...(staff && ['new', 'assigned', 'in_progress', 'on_hold'].includes(i.status) ? { resp: S.slaFor(i, 'response'), res: S.slaFor(i, 'resolution') } : {}),
})
const STATUS_ORDER = ['new', 'assigned', 'in_progress', 'on_hold', 'resolved', 'closed', 'cancelled'] // same order as the DB enum
const user = (id: string) => S.snapshotDB().users.find((u) => u.id === id)!

/** Adapter over the in-memory demo store. Isolated: never touches Supabase. */
export function demoRepo(userId: string): Repo {
  const u = user(userId)
  const staff = isStaffRole(u.role)
  const me = { id: u.id, name: u.name, email: u.email, role: u.role, orgId: u.org, groupIds: u.groups }
  const visible = () => S.snapshotDB().incidents.filter((i) => S.canSee(u, i))
  const match = (i: S.Incident, f: Filters) => (!f.mine || i.caller === u.id) && (!f.status || i.status === f.status) && (!f.priority || i.priority === f.priority) && (!f.group || i.groupId === f.group)
    && (!f.unassigned || !i.assignee) && (!f.text || (i.number + ' ' + i.short).toLowerCase().includes(f.text.toLowerCase()))
  const wrap = async <T,>(fn: () => T) => fn()
  return {
    mode: 'demo', me, now: () => new Date(S.snapshotDB().now),
    groups: async () => S.snapshotDB().groups.map((g) => ({ id: g.id, name: g.name })),
    listIncidents: async (f, page, size, sort) => {
      const all = visible().filter((i) => match(i, f))
      const key = sort && SORT_IDS.includes(sort.id) ? sort.id : 'createdAt'
      const val = (i: S.Incident) => (key === 'number' ? i.number : key === 'priority' ? i.priority : key === 'status' ? STATUS_ORDER.indexOf(i.status) : i.createdAt)
      const dir = (sort ? (sort.desc ? -1 : 1) : -1)
      all.sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : a.id.localeCompare(b.id)) * dir)
      return { rows: all.slice(page * size, page * size + size).map((i) => row(i, staff)), total: all.length } },
    search: async (t) => visible().filter((i) => (i.number + i.short).toLowerCase().includes(t.toLowerCase())).slice(0, 5).map((i) => ({ id: i.id, number: i.number, short: i.short })),
    async getIncident(id) {
      const d = S.snapshotDB(); const i = d.incidents.find((x) => x.id === id)
      if (!i || !S.canSee(u, i)) return null
      const timeline = [
        ...d.history.filter((h) => h.incident === id).map((h) => ({ at: h.at, internal: false, text: h.from ? `${S.userName(h.actor)} moved ${h.from} → ${h.to}${h.reason ? ` (${h.reason})` : ''}` : `${S.userName(h.actor)} opened the ticket` })),
        ...S.commentsFor(u, id).map((c) => ({ at: c.at, internal: c.internal, text: `${S.userName(c.author)}: ${c.body}` })),
      ].sort((a, b) => a.at.localeCompare(b.at))
      return { incident: row(i, staff), timeline, members: d.users.filter((x) => i.groupId && x.groups.includes(i.groupId)).map((x) => ({ id: x.id, name: x.name })),
        audit: u.role === 'admin' ? d.audit.filter((a) => a.text.startsWith(i.number)).map((a) => ({ at: a.at, text: a.text })) : [] }
    },
    createIncident: (v) => wrap(() => S.createIncident(u, v).id),
    updateIncident: (id, c) => wrap(() => S.updateIncident(u, id, c)),
    setPriority: (id, p, r) => wrap(() => S.setPriority(u, id, p, r)),
    attachments: async (id) => { const i = S.snapshotDB().incidents.find((x) => x.id === id); if (!i || !S.canSee(u, i)) return []; return S.attachmentsFor(id).map((a) => ({ id: a.id, fileName: a.name, mime: a.mime, size: a.size, uploaderName: S.userName(a.by), createdAt: a.at })) },
    addAttachment: async (id, file) => { const bad = validateFile(file); if (bad) throw new Error(bad); if (await textLooksSecret(file)) throw new Error(MSG.secretText); S.addAttachment(u, id, file) },
    attachmentUrl: async (id) => { const b = S.attachmentBlob(u, id); if (!b) throw new Error('That file is not available (demo files are kept only until you reload).'); return URL.createObjectURL(b) },
    addComment: (id, b, internal) => wrap(() => S.addComment(u, id, b, internal)),
    reopen: (id) => wrap(() => S.reopen(u, id)),
    rate: (id, n) => wrap(() => S.rate(u, id, n)),
    assets: async () => S.assetsFor(u).map((a) => ({ id: a.id, kind: a.kind, name: a.name, serial: a.serial, status: a.status, warrantyUntil: a.warranty, holderId: a.holder, holderName: a.holder ? S.userName(a.holder) : null })),
    saveAsset: async (id, f) => { const bad = validateAsset(f); if (bad) throw new Error(bad); S.saveAsset(u, id, { ...f, warranty: f.warrantyUntil }) },
    assignAsset: async (id, to) => S.assignAsset(u, id, to),
    returnAsset: async (id, st) => S.returnAsset(u, id, st),
    team: async () => S.teamFor(u),
    addMember: async (email, role, invite) => S.addMember(u, email, role, invite),
    setMemberRole: async (id, role) => S.setMemberRole(u, id, role),
    removeMember: async (id) => S.removeMember(u, id),
    saveGroup: async (id, name) => S.saveGroup(u, id, name),
    setGroupMember: async (g, id, on) => S.setGroupMember(u, g, id, on),
    people: async () => S.snapshotDB().users.filter((x) => x.org === u.org).map((x) => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name)),
    report: async (from, to, tz) => {
      const bad = rangeError(from, to, tz); if (bad) throw new Error(bad)
      if (!staff) throw new Error('Reports are for staff')
      const db = S.snapshotDB(), gname = (id: string | null) => db.groups.find((g) => g.id === id)?.name ?? null
      const list = visible().map((i) => { const r = S.slaFor(i, 'resolution'); return { i, rep: { created: i.createdAt, resolved: i.resolvedAt ?? null, status: i.status, group: gname(i.groupId), res: r ? { stopped: r.stopped, breached: r.breached, priority: i.priority } : undefined } } })
      return buildReport({ incidents: list.map((x) => x.rep), surveys: list.filter((x) => x.i.rating && x.i.resolvedAt).map((x) => ({ at: x.i.resolvedAt!, rating: x.i.rating! })), from, to, tz, now: db.now,
        note: 'Demo data: response-time clocks are not recorded here, and satisfaction is dated by the resolution. The live database reports both.' })
    },
    async dashboard(): Promise<Dashboard> {
      const d = S.snapshotDB(); const mine = visible()
      const active = mine.filter((i) => !['resolved', 'closed', 'cancelled'].includes(i.status)).map((i) => row(i, true))
      const done = mine.filter((i) => i.resolvedAt)
      return {
        active, truncated: false, breached: active.filter((i) => i.res?.breached || i.resp?.breached),
        avgResolutionHours: done.length ? done.reduce((a, i) => a + (Date.parse(i.resolvedAt!) - Date.parse(i.createdAt)), 0) / done.length / 3600000 : null,
        recent: d.history.filter((h) => mine.some((i) => i.id === h.incident)).slice(-7).reverse().map((h) => { const i = d.incidents.find((x) => x.id === h.incident)!; return { incidentId: i.id, at: h.at, text: `${i.number} ${h.from ? `${h.from} → ${h.to}` : 'created'} · ${S.userName(h.actor)}` } }),
        workload: d.users.filter((x) => x.role === 'agent' || x.role === 'group_manager').map((x) => ({ name: x.name.split(' ')[0], open: active.filter((i) => i.assigneeId === x.id).length })),
      }
    },
    articles: async (): Promise<ArticleRow[]> => S.snapshotDB().articles.map((a) => ({ id: a.id, title: a.title, body: a.body, category: a.category, status: a.status, helpful: a.helpful })),
    articleHelpful: (id) => wrap(() => S.feedback(id)),
    setArticleStatus: (id, s) => wrap(() => S.setArticleStatus(u, id, s)),
    views: async (): Promise<SavedView[]> => JSON.parse(localStorage.getItem('resolve-demo-views') ?? '[]'),
    saveView: async (name, filters, table) => { const v: SavedView[] = JSON.parse(localStorage.getItem('resolve-demo-views') ?? '[]'); localStorage.setItem('resolve-demo-views', JSON.stringify([...v.filter((x) => x.name !== name), { name, filters, table }])) },
    catalog: async () => S.itemsFor(u).map((i) => ({ id: i.id, name: i.name, description: i.description, category: i.category, requiresApproval: i.requiresApproval, active: i.active, fulfillmentGroupId: i.groupId, fields: [...i.fields].sort((a, b) => a.position - b.position) })),
    submitRequest: (itemId, answers) => wrap(() => { const r = S.submitRequest(u, itemId, answers); return { id: r.id, number: r.number } }),
    requests: async (all) => S.requestsFor(u, all).map((r) => ({ id: r.id, number: r.number, status: r.status, createdAt: r.at, requesterId: r.requester, requesterName: S.userName(r.requester), itemName: r.itemName, details: r.details, rejectionReason: r.rejectionReason, cancelReason: r.cancelReason })),
    notifications: async () => S.notificationsFor(u).slice(0, 50).map((n) => ({ id: n.id, kind: n.kind, body: n.body, refId: n.ref, createdAt: n.at, read: n.read })),
    unreadCount: async () => S.notificationsFor(u).filter((n) => !n.read).length,
    markRead: (id) => wrap(() => S.markRead(u, id)),
    markAllRead: () => wrap(() => S.markAllRead(u)),
    approvals: async () => S.approvalsFor(u).map((a) => { const r = S.snapshotDB().requests.find((x) => x.id === a.request)!; return { id: a.id, decision: a.decision, reason: a.reason, requestNumber: r.number, requestStatus: r.status, requesterName: S.userName(r.requester), itemName: r.itemName, createdAt: a.at, details: r.details } })
      .sort((x, y) => (x.decision === 'pending' ? 0 : 1) - (y.decision === 'pending' ? 0 : 1) || y.createdAt.localeCompare(x.createdAt)),
    decideApproval: (id, d, reason) => wrap(() => S.decideApproval(u, id, d, reason)),
    tasks: async () => S.tasksFor(u).map((t) => { const r = S.snapshotDB().requests.find((x) => x.id === t.request)!; return { id: t.id, title: t.title, status: t.status, groupName: S.snapshotDB().groups.find((g) => g.id === t.groupId)?.name ?? 'No group', requestNumber: r.number, requestStatus: r.status, requesterName: S.userName(r.requester), details: r.details } }),
    setTaskStatus: (id, s) => wrap(() => S.setTaskStatus(u, id, s)),
    cancelRequest: (id, reason) => wrap(() => S.cancelRequest(u, id, reason)),
    saveItem: (v) => wrap(() => S.saveItem(u, v)),
    saveField: (itemId, v) => wrap(() => S.saveField(u, itemId, v)),
    deleteField: (id) => wrap(() => S.deleteField(u, id)),
    advanceClock: (h) => S.advanceClock(h),
  }
}
