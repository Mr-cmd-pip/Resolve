/**
 * Demo data layer: in-memory, seeded, persisted to localStorage. It enforces the same domain rules
 * as the SQL (lifecycle, priority, work-note privacy) so the UI behaves like the real backend.
 * Swap for supabase-js calls against supabase/migrations/0001_schema.sql to go live.
 */
import { useSyncExternalStore } from 'react'
import { calcPriority, overridePriority } from '../domain/priority'
import { validateTransition } from '../domain/lifecycle'
import { incidentSla, DEFAULT_CAL } from '../domain/incidentSla'
import { looksLikeSecret, SECRET_MESSAGE } from '../domain/secrets'
import { runWorkflows, type WfRule } from '../domain/workflow'
import { validateAnswers, snapshot, type FieldDef, type RequestDetail } from '../domain/catalog'
import { groupNameError, holdsMessage, isStaff as isStaffRole, MSG } from '../domain/people'
import { seedItems } from './demoCatalog'
import { canRequestTransition, canTaskTransition, CANCELLABLE, NO_APPROVER, canStillDecide, pickApprovers, type TaskStatus } from '../domain/requestLifecycle'
import type { Level, Priority, Role, Status } from '../domain/types'

export type User = { id: string; name: string; email: string; role: Role; groups: string[]; org: string }
export type Group = { id: string; name: string; org: string }
export type Incident = {
  id: string; org: string; number: string; caller: string; short: string; description: string
  category: string; impact: Level; urgency: Level; priority: Priority; overrideReason?: string
  groupId: string | null; assignee: string | null; status: Status; holdReason?: string
  resolutionCode?: string; resolutionNotes?: string; resolvedAt?: string; createdAt: string; version: number
  rating?: number
}
export type Comment = { id: string; incident: string; author: string; body: string; at: string; internal: boolean }
export type History = { incident: string; from: Status | null; to: Status; actor: string; at: string; reason?: string }
export type Article = { id: string; org: string; title: string; body: string; category: string; status: 'draft' | 'review' | 'published' | 'retired'; helpful: number; views: number }
export type Item = { id: string; org: string; name: string; description: string; category: string; requiresApproval: boolean; active: boolean; groupId: string | null; fields: FieldDef[] }
export type Req = { id: string; org: string; number: string; requester: string; status: string; at: string; itemId: string; itemName: string; details: RequestDetail[]; rejectionReason?: string; cancelReason?: string }
export type Note = { id: string; org: string; user: string; kind: string; ref: string | null; body: string; at: string; read: boolean }
export type Asset = { id: string; org: string; kind: 'computer' | 'license' | 'network'; name: string; serial: string; status: 'in_stock' | 'in_use' | 'in_repair' | 'retired'; warranty: string | null }
export type Assign = { id: string; asset: string; user: string; from: string; to: string | null }
export type Att = { id: string; incident: string; org: string; name: string; mime: string; size: number; by: string; at: string }
export type Appr = { id: string; request: string; org: string; approver: string; decision: 'pending' | 'approved' | 'rejected' | 'withdrawn'; reason?: string; at: string }
export type Task = { id: string; request: string; org: string; title: string; groupId: string | null; status: TaskStatus }
type DB = { waiting: { id: string; name: string; email: string }[]; assets: Asset[]; assignments: Assign[]; attachments: Att[]; notifications: Note[]; approvals: Appr[]; tasks: Task[]; items: Item[]; requests: Req[]; now: string; users: User[]; groups: Group[]; incidents: Incident[]; comments: Comment[]; history: History[]; articles: Article[]; seq: Record<string, number>; executed: string[]; audit: { at: string; actor: string; text: string }[] }

export const CATEGORIES = ['Network', 'Hardware', 'Software', 'Email', 'Access', 'Security']
export const RULES: WfRule[] = [
  { id: 'wf-net', trigger: 'incident.created', when: { category: 'Network' }, then: { type: 'assign_group', groupId: 'g-net' } },
  { id: 'wf-sec', trigger: 'incident.created', when: { category: 'Security' }, then: { type: 'assign_group', groupId: 'g-sec' } },
  { id: 'wf-acc', trigger: 'incident.created', when: { category: 'Access' }, then: { type: 'assign_group', groupId: 'g-acct' } },
  { id: 'wf-sw', trigger: 'incident.created', when: { category: 'Software' }, then: { type: 'assign_group', groupId: 'g-app' } },
  { id: 'wf-hw', trigger: 'incident.created', when: { category: 'Hardware' }, then: { type: 'assign_group', groupId: 'g-inf' } },
  { id: 'wf-default', trigger: 'incident.created', when: { category: 'Email' }, then: { type: 'assign_group', groupId: 'g-hd' } },
  { id: 'wf-assigned', trigger: 'incident.updated', when: { status: 'new' }, then: { type: 'set_status', status: 'assigned' } },
]
// Mon–Fri 09:00–17:00 UTC; holiday on 2026-12-25.
export const CAL = DEFAULT_CAL

const ORG = 'org-acme'
const seedAssets = (): Asset[] => [
  { id: 'ast-1', org: ORG, kind: 'computer', name: 'Laptop LT-0001', serial: 'DEMO-LT-0001', status: 'in_use', warranty: '2027-09-30' },
  { id: 'ast-2', org: ORG, kind: 'computer', name: 'Laptop LT-0002', serial: 'DEMO-LT-0002', status: 'in_stock', warranty: '2028-01-31' },
  { id: 'ast-3', org: ORG, kind: 'license', name: 'Design software seat', serial: 'DEMO-SEAT-17', status: 'in_stock', warranty: null },
  { id: 'ast-4', org: ORG, kind: 'network', name: 'Switch SW-HQ-2', serial: 'DEMO-SW-0002', status: 'in_repair', warranty: '2026-06-30' },
]
const mk = (id: string, name: string, role: Role, groups: string[] = []): User => ({ id, name, email: `${id}@acme.example`, role, groups, org: ORG })
const t = (h: number) => new Date(Date.parse('2026-12-14T03:00:00Z') - h * 3600_000).toISOString()

function seed(): DB {
  const users = [
    mk('emma', 'Emma Larsen', 'requester'), mk('raj', 'Raj Patel', 'requester'),
    mk('ana', 'Ana Ruiz', 'agent', ['g-hd']), mk('ben', 'Ben Okoro', 'agent', ['g-net']), mk('cleo', 'Cleo Marsh', 'agent', ['g-app', 'g-sec']),
    mk('gwen', 'Gwen Tan', 'group_manager', ['g-hd', 'g-net']), mk('admin', 'Alex Admin', 'admin'), mk('kim', 'Kim Knowles', 'knowledge_manager'),
  ]
  const groups: Group[] = [['g-hd', 'IT Help Desk'], ['g-net', 'Network Support'], ['g-app', 'Application Support'], ['g-sec', 'Security Operations'], ['g-inf', 'Infrastructure'], ['g-acct', 'Account Management']].map(([id, name]) => ({ id, name, org: ORG }))
  const inc = (n: number, caller: string, short: string, category: string, impact: Level, urgency: Level, status: Status, groupId: string | null, assignee: string | null, hrs: number, extra: Partial<Incident> = {}): Incident => ({
    id: `inc-${n}`, org: ORG, number: `INC${String(n).padStart(7, '0')}`, caller, short, description: `${short}. Reported by the user; please investigate.`, category, impact, urgency,
    priority: calcPriority(impact, urgency), groupId, assignee, status, createdAt: t(hrs), version: 1, ...extra })
  const incidents = [
    inc(1, 'emma', 'VPN drops every 10 minutes', 'Network', 2, 1, 'in_progress', 'g-net', 'ben', 30),
    inc(2, 'raj', 'Cannot open shared finance drive', 'Access', 2, 2, 'assigned', 'g-acct', null, 20),
    inc(3, 'emma', 'Outlook crashes on startup', 'Software', 3, 2, 'on_hold', 'g-app', 'cleo', 52, { holdReason: 'Waiting for user to be available' }),
    inc(4, 'raj', 'Phishing email received by whole sales team', 'Security', 1, 1, 'in_progress', 'g-sec', 'cleo', 3),
    inc(5, 'emma', 'Laptop battery swelling', 'Hardware', 2, 1, 'new', null, null, 1),
    inc(6, 'raj', 'Printer queue stuck on floor 3', 'Hardware', 3, 3, 'resolved', 'g-hd', 'ana', 70, { resolutionCode: 'fixed', resolutionNotes: 'Cleared the spooler and restarted the print service.', resolvedAt: t(24) }),
    inc(7, 'emma', 'Wi-Fi unavailable in meeting room B', 'Network', 2, 2, 'new', null, null, 6),
    inc(8, 'raj', 'Request to reset MFA device', 'Access', 3, 2, 'closed', 'g-acct', 'ana', 200, { resolutionCode: 'fixed', resolutionNotes: 'MFA device re-enrolled after identity check.', resolvedAt: t(190) }),
  ]
  const history: History[] = incidents.map((i) => ({ incident: i.id, from: null, to: 'new', actor: i.caller, at: i.createdAt }))
  return {
    waiting: seedWaiting(), assets: seedAssets(), assignments: [{ id: 'as-1', asset: 'ast-1', user: 'emma', from: '2026-11-02T09:00:00.000Z', to: null }], attachments: [], notifications: [], approvals: [], tasks: [], items: seedItems(ORG), requests: [], now: '2026-12-14T03:00:00.000Z', users, groups, incidents, history, seq: { [ORG]: 8 }, executed: [], audit: [],
    comments: [
      { id: 'c1', incident: 'inc-1', author: 'ben', body: 'Seeing packet loss on the gateway. Can you tell me which VPN client version you run?', at: t(28), internal: false },
      { id: 'c2', incident: 'inc-1', author: 'ben', body: 'Gateway firmware is two versions behind; schedule an upgrade window.', at: t(27), internal: true },
      { id: 'c3', incident: 'inc-4', author: 'cleo', body: 'Email quarantined. Hunting for other recipients.', at: t(2), internal: true },
    ],
    articles: [
      { id: 'a1', org: ORG, title: 'Fixing VPN disconnects', category: 'Network', status: 'published', helpful: 14, views: 120, body: '<p>Update your VPN client to the latest version, then switch to the <b>UDP</b> profile.</p>' },
      { id: 'a2', org: ORG, title: 'Reset your MFA device', category: 'Access', status: 'published', helpful: 9, views: 80, body: '<p>Open a request and verify your identity with your manager. Never share codes by chat.</p>' },
      { id: 'a3', org: ORG, title: 'Outlook safe mode startup', category: 'Software', status: 'published', helpful: 6, views: 44, body: '<p>Hold <b>Ctrl</b> while opening Outlook to start in safe mode.</p>' },
      { id: 'a4', org: ORG, title: 'Draft: New laptop imaging guide', category: 'Hardware', status: 'review', helpful: 0, views: 0, body: '<p>Pending review.</p>' },
    ],
  }
}

const KEY = 'resolve-demo-v1'
let db: DB = (() => { try { const s = localStorage.getItem(KEY); if (s) { const d = JSON.parse(s); d.items ??= seedItems(ORG); d.requests ??= []; d.approvals ??= []; d.tasks ??= []; d.notifications ??= []; d.attachments ??= []; d.waiting ??= seedWaiting(); d.assets ??= seedAssets(); d.assignments ??= [{ id: 'as-1', asset: 'ast-1', user: 'emma', from: '2026-11-02T09:00:00.000Z', to: null }]; return d } } catch { /* fall through */ } return seed() })()
const subs = new Set<() => void>()
let snap = { db }
const commit = () => { snap = { db: { ...db } }; try { localStorage.setItem(KEY, JSON.stringify(db)) } catch { /* quota */ } subs.forEach((f) => f()) }
export const useDB = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => snap).db
export const resetDemo = () => { db = seed(); commit() }
export const advanceClock = (hours: number) => { db.now = new Date(Date.parse(db.now) + hours * 3600_000).toISOString(); scanSla(); commit() }
/** Demo stand-in for the database's per-minute scheduler: when the demo clock moves, tell people once about tickets at risk or breached. */
function scanSla() {
  const sent = (user: string, kind: string, ref: string, body: string) => db.notifications.some((n) => n.user === user && n.kind === kind && n.ref === ref && n.body === body)
  for (const i of db.incidents) {
    if (!['new', 'assigned', 'in_progress', 'on_hold'].includes(i.status)) continue
    for (const k of ['response', 'resolution'] as const) {
      const s = slaFor(i, k); if (!s || s.stopped) continue
      const managers = db.users.filter((x) => x.org === i.org && (x.role === 'admin' || (x.role === 'group_manager' && i.groupId !== null && x.groups.includes(i.groupId)))).map((x) => x.id)
      const to = s.breached ? [i.assignee, ...managers] : s.pctUsed >= 0.75 ? [i.assignee] : []
      const kind = s.breached ? 'sla_breach' : 'sla_warn', body = `${i.number}: ${k} SLA ${s.breached ? 'breached' : 'is at risk'}`
      for (const u of new Set(to)) if (u && !sent(u, kind, i.id, body)) notify(null, i.org, u, kind, i.id, body)
    }
  }
}
const nowIso = () => db.now
const audit = (actor: string, text: string) => db.audit.unshift({ at: nowIso(), actor, text })
const byId = (id: string) => db.incidents.find((i) => i.id === id)!
// ---- Notifications (mirrors migration 0008: notify() and its triggers). In-app only. Bodies carry the number and the event, never user-written text. ----
const notify = (actor: string | null, org: string, to: string | null, kind: string, ref: string, body: string) => {
  if (!to || to === actor || !db.users.some((x) => x.id === to && x.org === org)) return // never the actor, never a non-member
  db.notifications.unshift({ id: `n-${db.notifications.length + 1}-${Date.parse(nowIso())}`, org, user: to, kind, ref, body, at: nowIso(), read: false })
}
export const notificationsFor = (u: User) => db.notifications.filter((n) => n.user === u.id && n.org === u.org)
export function markRead(u: User, id: string) { const n = db.notifications.find((x) => x.id === id && x.user === u.id); if (n && !n.read) { n.read = true; commit() } }
export function markAllRead(u: User) { for (const n of db.notifications) if (n.user === u.id && !n.read) n.read = true; commit() }

// ---- Visibility (mirrors RLS) ----
export const canSee = (u: User, i: Incident) =>
  i.caller === u.id || u.role === 'admin' || u.role === 'group_manager' || (u.role === 'agent' && (!i.groupId || u.groups.includes(i.groupId)))
export const isStaff = (u: User) => u.role === 'agent' || u.role === 'group_manager' || u.role === 'admin'
export const commentsFor = (u: User, id: string) => db.comments.filter((c) => c.incident === id && (!c.internal || isStaff(u)))

// ---- Mutations ----
function applyWorkflow(i: Incident, type: 'incident.created' | 'incident.updated', evId: string) {
  runWorkflows({ id: evId, type, ticketId: i.id, category: i.category, status: i.status }, RULES, new Set(db.executed), (a) => {
    if (a.type === 'assign_group') { i.groupId = a.groupId; audit('workflow', `${i.number} auto-assigned to ${db.groups.find((g) => g.id === a.groupId)?.name}`) }
    if (a.type === 'set_status') { if (i.groupId && i.status === 'new') move(i, 'assigned', 'workflow', {}, true) }
    db.executed.push(`${i.id}:${evId}`)
    return { id: evId + '+', type: 'incident.updated', ticketId: i.id, category: i.category, status: i.status }
  })
}
function move(i: Incident, to: Status, actor: string, f: Partial<Incident>, silent = false) {
  db.history.push({ incident: i.id, from: i.status, to, actor, at: nowIso(), reason: f.holdReason ?? f.resolutionNotes })
  Object.assign(i, f, { status: to }); i.version++
  if (to === 'resolved') i.resolvedAt = nowIso()
  if (!silent) commit()
}

export function createIncident(u: User, v: { short: string; description: string; category: string; impact: Level; urgency: Level }) {
  if (v.short.trim().length < 3) throw new Error('Short description is required')
  if (looksLikeSecret(v.description + ' ' + v.short)) throw new Error(SECRET_MESSAGE)
  const n = ++db.seq[u.org]
  const i: Incident = { id: `inc-${n}`, org: u.org, number: `INC${String(n).padStart(7, '0')}`, caller: u.id, short: v.short.trim(), description: v.description, category: v.category,
    impact: v.impact, urgency: v.urgency, priority: calcPriority(v.impact, v.urgency), groupId: null, assignee: null, status: 'new', createdAt: nowIso(), version: 1 }
  db.incidents.unshift(i); db.history.push({ incident: i.id, from: null, to: 'new', actor: u.id, at: i.createdAt })
  applyWorkflow(i, 'incident.created', `created-${i.id}`)
  commit(); return i
}

export type Change = { to?: Status; groupId?: string | null; assignee?: string | null; holdReason?: string; resolutionCode?: string; resolutionNotes?: string; cancelReason?: string; expectedVersion: number }
export function updateIncident(u: User, id: string, c: Change) {
  const i = byId(id)
  if (!canSee(u, i) || !isStaff(u)) throw new Error('Not authorized')
  if (i.version !== c.expectedVersion) throw new Error('This incident was changed by someone else. Reload to see the latest.')
  if (c.groupId !== undefined) { i.groupId = c.groupId; i.assignee = null; audit(u.id, `${i.number} reassigned to ${db.groups.find((g) => g.id === c.groupId)?.name ?? 'none'}`) }
  if (c.assignee !== undefined) { const was = i.assignee; i.assignee = c.assignee; audit(u.id, `${i.number} assignee → ${c.assignee}`); if (c.assignee !== was) notify(u.id, i.org, c.assignee, 'incident.assigned', i.id, `${i.number}: assigned to you`) }
  if (c.to) {
    const errs = validateTransition({ from: i.status, to: c.to, assignmentGroupId: i.groupId, holdReason: c.holdReason, resolutionCode: c.resolutionCode, resolutionNotes: c.resolutionNotes, cancelReason: c.cancelReason, now: new Date(nowIso()), resolvedAt: i.resolvedAt ? new Date(i.resolvedAt) : null })
    if (errs.length) throw new Error(errs.join('. '))
    move(i, c.to, u.id, { holdReason: c.holdReason, resolutionCode: c.resolutionCode, resolutionNotes: c.resolutionNotes ?? c.cancelReason }, true)
    if (c.to === 'resolved') notify(u.id, i.org, i.caller, 'incident.resolved', i.id, `${i.number}: resolved`)
  } else i.version++
  commit()
}
export function setPriority(u: User, id: string, to: Priority, reason: string) {
  const i = byId(id); const o = overridePriority(i.priority, to, reason, u, new Date(nowIso()))
  i.priority = to; i.overrideReason = o.reason; i.version++; audit(u.id, `${i.number} priority ${o.from}→${o.to}: ${o.reason}`); commit()
}
// ---- Attachments (mirrors begin_attachment). Metadata persists; the bytes live only in memory and are lost on reload, since localStorage cannot hold them. ----
const blobs = new Map<string, Blob>()
export const attachmentsFor = (incident: string) => db.attachments.filter((a) => a.incident === incident)
export function addAttachment(u: User, incident: string, file: File) {
  const i = byId(incident)
  if (!i || !canSee(u, i)) throw new Error('That ticket is not available')
  if (['closed', 'cancelled'].includes(i.status)) throw new Error('Files cannot be added to a closed ticket')
  if (db.attachments.filter((a) => a.by === u.id && Date.parse(a.at) > Date.parse(nowIso()) - 3600_000).length >= 30) throw new Error('rate limit: at most 30 files per hour')
  const a: Att = { id: crypto.randomUUID(), incident, org: i.org, name: file.name.trim(), mime: file.type, size: file.size, by: u.id, at: nowIso() }
  blobs.set(a.id, file); db.attachments.push(a); audit(u.id, `${i.number} attachment added`); commit()
}
export const attachmentBlob = (u: User, id: string) => { const a = db.attachments.find((x) => x.id === id); const i = a && byId(a.incident); return i && canSee(u, i) ? blobs.get(id) : undefined }
// ---- People and groups (mirrors migration 0012: add_member, set_member_role, remove_member, group_guard, check_group_member) ----
function seedWaiting() { return [{ id: 'nina', name: 'Nina Ortiz', email: 'nina@acme.example' }] } // an account that exists but belongs to no organisation yet
const needAdmin = (u: User, what: string) => { if (u.role !== 'admin') throw new Error(`Only administrators can ${what}`) }
const holds = (org: string, id: string) => holdsMessage({
  incidents: db.incidents.filter((i) => i.org === org && i.assignee === id && !['resolved', 'closed', 'cancelled'].includes(i.status)).length,
  assets: db.assignments.filter((a) => a.user === id && !a.to).length,
  approvals: db.approvals.filter((a) => a.org === org && a.approver === id && a.decision === 'pending').length })
export const teamFor = (u: User) => ({ people: db.users.filter((x) => x.org === u.org).map((x) => ({ id: x.id, name: x.name, email: x.email, role: x.role, groupIds: x.groups })), groups: db.groups.filter((g) => g.org === u.org).map((g) => ({ id: g.id, name: g.name })) })
export function addMember(u: User, email: string, role: Role, invite = false) {
  needAdmin(u, 'add people')
  const e = email.trim().toLowerCase()
  let w = db.waiting.find((x) => x.email.toLowerCase() === e)
  if (!w && invite && !db.users.some((x) => x.email.toLowerCase() === e)) { // same rule as the invite function: no such account, so one is created (demo: nothing is sent)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Enter a valid email address.')
    w = { id: crypto.randomUUID(), name: e.split('@')[0], email: e }
  }
  if (!w) throw new Error(MSG.unavailable)
  db.waiting = db.waiting.filter((x) => x !== w); db.users.push({ id: w.id, name: w.name, email: w.email, role, groups: [], org: u.org }); audit(u.id, `${w.name} added as ${role}`); commit()
}
export function setMemberRole(u: User, id: string, role: Role) {
  needAdmin(u, 'change roles')
  if (id === u.id) throw new Error(MSG.ownRole)
  const t = db.users.find((x) => x.id === id && x.org === u.org); if (!t) throw new Error(MSG.unavailable)
  if (t.role === role) return
  if (!isStaffRole(role)) { const h = holds(u.org, id); if (h) throw new Error(h); t.groups = [] }
  t.role = role; audit(u.id, `${t.name} is now ${role}`); commit()
}
export function removeMember(u: User, id: string) {
  needAdmin(u, 'remove people')
  if (id === u.id) throw new Error(MSG.ownRemove)
  const t = db.users.find((x) => x.id === id && x.org === u.org); if (!t) throw new Error(MSG.unavailable)
  const h = holds(u.org, id); if (h) throw new Error(h)
  t.groups = []; t.org = '' // the account and its tickets stay; it belongs to no organisation, so it can be added again
  db.waiting.push({ id: t.id, name: t.name, email: t.email }); audit(u.id, `${t.name} removed`); commit()
}
export function saveGroup(u: User, id: string | null, name: string) {
  needAdmin(u, 'change groups')
  const bad = groupNameError(name); if (bad) throw new Error(bad)
  const n = name.trim()
  if (db.groups.some((g) => g.org === u.org && g.name === n && g.id !== id)) throw new Error('That already exists.')
  const g = id ? db.groups.find((x) => x.id === id && x.org === u.org) : null
  if (id && !g) throw new Error('Only administrators can change groups.')
  if (g) g.name = n; else db.groups.push({ id: crypto.randomUUID(), name: n, org: u.org })
  audit(u.id, `group ${n} ${g ? 'renamed' : 'created'}`); commit()
}
export function setGroupMember(u: User, groupId: string, id: string, on: boolean) {
  if (u.role !== 'admin' && u.role !== 'group_manager') throw new Error('You are not authorized to do that.')
  const g = db.groups.find((x) => x.id === groupId && x.org === u.org), t = db.users.find((x) => x.id === id && x.org === u.org)
  if (!g || !t) throw new Error(MSG.unavailable)
  if (on && !isStaffRole(t.role)) throw new Error(MSG.staffOnly)
  if (!on) { const n = db.incidents.filter((i) => i.org === u.org && i.groupId === groupId && i.assignee === id && !['resolved', 'closed', 'cancelled'].includes(i.status)).length
    if (n) throw new Error(`This person still has ${n} open incident${n === 1 ? '' : 's'} assigned in this group. Reassign ${n === 1 ? 'it' : 'them'} first.`) }
  t.groups = on ? [...new Set([...t.groups, groupId])] : t.groups.filter((x) => x !== groupId); audit(u.id, `${t.name} ${on ? 'added to' : 'removed from'} ${g.name}`); commit()
}
// ---- Assets (mirrors migration 0011: asset_guard, assign_asset, return_asset, RLS). Nobody deletes; retiring replaces it. ----
const holderOf = (id: string) => db.assignments.find((a) => a.asset === id && !a.to)
export const assetsFor = (u: User) => db.assets.filter((a) => a.org === u.org && (isStaff(u) || holderOf(a.id)?.user === u.id)).map((a) => ({ ...a, holder: holderOf(a.id)?.user ?? null }))
export function saveAsset(u: User, id: string | null, f: { kind: Asset['kind']; name: string; serial: string; status: Asset['status']; warranty: string | null }) {
  if (u.role !== 'admin') throw new Error('Only administrators can change assets.')
  const a = id ? db.assets.find((x) => x.id === id && x.org === u.org) : null
  if (id && !a) throw new Error('Only administrators can change assets.')
  if (!id && !['in_stock', 'in_repair'].includes(f.status)) throw new Error('New assets start in stock or in repair')
  if (a && f.status !== a.status && (a.status === 'in_use' || f.status === 'in_use')) throw new Error('Use assign and return to change who holds an asset')
  if (a && a.status === 'retired' && f.status !== 'retired') throw new Error('A retired asset cannot be changed back')
  const next = { kind: f.kind, name: f.name.trim(), serial: f.serial.trim(), status: f.status, warranty: f.warranty || null }
  if (a) Object.assign(a, next); else db.assets.push({ id: crypto.randomUUID(), org: u.org, ...next })
  audit(u.id, `asset ${next.name} ${a ? 'updated' : 'created'}`); commit()
}
export function assignAsset(u: User, id: string, to: string) {
  const a = db.assets.find((x) => x.id === id && x.org === u.org)
  if (!a || !isStaff(u)) throw new Error('That asset is not available')
  if (a.status !== 'in_stock') throw new Error('Only assets in stock can be assigned')
  if (!db.users.some((x) => x.id === to && x.org === u.org)) throw new Error('That person is not in this organization')
  a.status = 'in_use'; db.assignments.push({ id: crypto.randomUUID(), asset: a.id, user: to, from: nowIso(), to: null }); audit(u.id, `asset ${a.name} assigned`); commit()
}
export function returnAsset(u: User, id: string, status: 'in_stock' | 'in_repair') {
  const a = db.assets.find((x) => x.id === id && x.org === u.org)
  if (!a || !isStaff(u)) throw new Error('That asset is not available')
  if (!['in_stock', 'in_repair'].includes(status)) throw new Error('Return an asset to stock or to repair')
  const h = holderOf(a.id); if (!h) throw new Error('That asset is not assigned')
  h.to = nowIso(); a.status = status; audit(u.id, `asset ${a.name} returned`); commit()
}
export function addComment(u: User, id: string, body: string, internal: boolean) {
  const i = byId(id)
  if (!canSee(u, i)) throw new Error('Not authorized')
  if (internal && !isStaff(u)) throw new Error('Only staff may add work notes')
  if (!body.trim()) throw new Error('Comment is empty')
  db.comments.push({ id: crypto.randomUUID(), incident: id, author: u.id, body: body.trim(), at: nowIso(), internal })
  if (!internal) { if (u.id === i.caller) notify(u.id, i.org, i.assignee, 'incident.comment', i.id, `${i.number}: new reply from the requester`); else notify(u.id, i.org, i.caller, 'incident.comment', i.id, `${i.number}: new reply`) } // work notes notify nobody
  commit()
}
export function reopen(u: User, id: string) {
  const i = byId(id)
  if (i.caller !== u.id) throw new Error('Not authorized')
  const errs = validateTransition({ from: i.status, to: 'in_progress', now: new Date(nowIso()), resolvedAt: i.resolvedAt ? new Date(i.resolvedAt) : null })
  if (i.status !== 'resolved' || errs.length) throw new Error(errs[0] ?? 'Only resolved incidents can be reopened')
  move(i, 'in_progress', u.id, {}, true); notify(u.id, i.org, i.assignee, 'incident.reopened', i.id, `${i.number}: reopened by the requester`); commit()
}
export function rate(u: User, id: string, rating: number) {
  const i = byId(id)
  if (i.caller !== u.id || !['resolved', 'closed'].includes(i.status)) throw new Error('Not eligible')
  i.rating = rating; commit()
}
export const feedback = (id: string) => { const a = db.articles.find((x) => x.id === id)!; a.helpful++; commit() }
export function setArticleStatus(u: User, id: string, status: Article['status']) {
  if (u.role !== 'knowledge_manager' && u.role !== 'admin') throw new Error('Only knowledge managers can publish')
  db.articles.find((a) => a.id === id)!.status = status; commit()
}

// ---- SLA derived from history + comments (shared with the live repo) ----
export function slaFor(i: Incident, kind: 'response' | 'resolution') {
  const h = db.history.filter((x) => x.incident === i.id)
  const replies = db.comments.filter((c) => c.incident === i.id && !c.internal && c.author !== i.caller).map((c) => c.at)
  const r = incidentSla(i, h, replies, new Date(nowIso()))
  return kind === 'response' ? r.resp : r.res
}
export const userName = (id: string | null) => db.users.find((u) => u.id === id)?.name ?? '—'
// test hooks
export const snapshotDB = () => db
export const __users = () => db.users
export const __incidents = () => db.incidents

// ---- Service catalog (mirrors migration 0006: submit_request, catalog_item_guard, RLS) ----
export const itemsFor = (u: User) => db.items.filter((i) => i.org === u.org && (i.active || u.role === 'admin'))
export const requestsFor = (u: User, all: boolean) => db.requests.filter((r) => r.org === u.org && (r.requester === u.id || (all && isStaff(u))))
const people = (org: string) => db.users.filter((x) => x.org === org).map((x) => ({ id: x.id, role: x.role, groups: x.groups }))
const SECRET_RE = /(password|passwd|api[_ -]?key|secret|token)\s*[:=]/i
const cleanReason = (v?: string) => { const r = (v ?? '').trim() || undefined; if (r && (r.length > 500 || SECRET_RE.test(r))) throw new Error('Reason is too long or contains a credential'); return r }
const openFulfilment = (r: Req, actor: string) => {
  const it = db.items.find((i) => i.id === r.itemId)!
  db.tasks.push({ id: `task-${r.id}`, request: r.id, org: r.org, title: it.name, groupId: it.groupId, status: 'open' }); r.status = 'fulfilling'
  for (const x of db.users) if (it.groupId && x.org === r.org && x.groups.includes(it.groupId) && (x.role === 'agent' || x.role === 'group_manager' || x.role === 'admin')) notify(actor, r.org, x.id, 'task.assigned', r.id, `${r.number}: new task for your group`)
}
export function submitRequest(u: User, itemId: string, answers: Record<string, unknown>) {
  const it = db.items.find((i) => i.id === itemId)
  if (!it || !it.active || it.org !== u.org) throw new Error('That service is not available')
  const recent = db.requests.filter((r) => r.requester === u.id && Date.parse(r.at) > Date.parse(nowIso()) - 3600_000).length
  if (recent >= 30) throw new Error('rate limit: at most 30 requests per hour')
  const err = validateAnswers(it.fields, answers); if (err) throw new Error(err)
  const approvers = it.requiresApproval ? pickApprovers(u.id, it.groupId, people(u.org)) : []
  if (it.requiresApproval && !approvers.length) throw new Error(NO_APPROVER) // fail closed, before anything is numbered or stored
  const n = (db.seq[`req:${u.org}`] ?? 0) + 1; db.seq[`req:${u.org}`] = n
  const r: Req = { id: `req-${u.org}-${n}`, org: u.org, number: `REQ${String(n).padStart(7, '0')}`, requester: u.id, status: 'submitted', at: nowIso(), itemId: it.id, itemName: it.name, details: snapshot(it.fields, answers) }
  db.requests.unshift(r)
  if (it.requiresApproval) { r.status = 'pending_approval'; for (const a of approvers) { db.approvals.push({ id: `appr-${r.id}-${a}`, request: r.id, org: u.org, approver: a, decision: 'pending', at: nowIso() }); notify(u.id, u.org, a, 'request.approval', r.id, `${r.number}: needs your approval`) } }
  else openFulfilment(r, u.id)
  audit(u.id, `${r.number} submitted (${it.name})`); commit(); return r
}
export const approvalsFor = (u: User) => db.approvals.filter((a) => a.approver === u.id && a.org === u.org)
export function decideApproval(u: User, id: string, decision: 'approved' | 'rejected', reason?: string) {
  const a = db.approvals.find((x) => x.id === id)
  if (!a || a.approver !== u.id) throw new Error('That approval is not available')
  const r = db.requests.find((x) => x.id === a.request)!
  if (a.decision !== 'pending' || r.status !== 'pending_approval') throw new Error('This request has already been decided')
  if (!canStillDecide(u.role, u.id, r.requester)) throw new Error('You can no longer approve this request') // own standing, not the recomputed approver set (see 0007)
  const why = cleanReason(reason); if (decision === 'rejected' && !why) throw new Error('A reason is required to reject a request')
  a.decision = decision; a.reason = why
  for (const o of db.approvals) if (o.request === r.id && o.id !== a.id && o.decision === 'pending') o.decision = 'withdrawn'
  if (decision === 'approved') { openFulfilment(r, u.id); notify(u.id, r.org, r.requester, 'request.approved', r.id, `${r.number}: approved`) } else { r.status = 'rejected'; r.rejectionReason = why; notify(u.id, r.org, r.requester, 'request.rejected', r.id, `${r.number}: rejected`) }
  audit(u.id, `${r.number} ${decision}`); commit()
}
export const tasksFor = (u: User) => db.tasks.filter((t) => t.org === u.org && (u.role === 'admin' || (isStaff(u) && t.groupId !== null && u.groups.includes(t.groupId))))
export function setTaskStatus(u: User, id: string, status: TaskStatus) {
  const t = db.tasks.find((x) => x.id === id)
  if (!t || !tasksFor(u).includes(t)) throw new Error('That task is not available')
  const r = db.requests.find((x) => x.id === t.request)!
  if (r.status !== 'fulfilling') throw new Error('This request is no longer being fulfilled')
  if (!canTaskTransition(t.status, status)) throw new Error(`A ${t.status} task cannot become ${status}`)
  t.status = status
  if (db.tasks.filter((x) => x.request === r.id).every((x) => x.status === 'done') && canRequestTransition(r.status, 'closed')) { r.status = 'closed'; notify(u.id, r.org, r.requester, 'request.closed', r.id, `${r.number}: completed`) }
  audit(u.id, `${r.number} task ${status}`); commit()
}
export function cancelRequest(u: User, id: string, reason?: string) {
  const r = db.requests.find((x) => x.id === id)
  if (!r || r.requester !== u.id) throw new Error('That request is not available')
  if (!CANCELLABLE.includes(r.status as never)) throw new Error('This request can no longer be cancelled')
  const why = cleanReason(reason)
  for (const a of db.approvals) if (a.request === r.id && a.decision === 'pending') a.decision = 'withdrawn'
  r.status = 'cancelled'; r.cancelReason = why; audit(u.id, `${r.number} cancelled`); commit()
}
const adminOnly = (u: User) => { if (u.role !== 'admin') throw new Error('You are not authorized to do that.') }
export function saveItem(u: User, v: { id?: string; name: string; description: string; category: string; requiresApproval: boolean; active: boolean; fulfillmentGroupId: string | null }) {
  adminOnly(u)
  if (!v.name.trim()) throw new Error('Name is required')
  if (v.fulfillmentGroupId && !db.groups.some((g) => g.id === v.fulfillmentGroupId && g.org === u.org)) throw new Error('Fulfillment group must belong to the same organisation')
  const ex = v.id ? db.items.find((i) => i.id === v.id && i.org === u.org) : undefined
  if (v.id && !ex) throw new Error('You are not authorized to do that.')
  const rec = { name: v.name.trim(), description: v.description, category: v.category.trim() || 'General', requiresApproval: v.requiresApproval, active: v.active, groupId: v.fulfillmentGroupId }
  if (ex) Object.assign(ex, rec); else db.items.push({ id: `item-${db.items.length + 1}-${db.items.length * 7919}`, org: u.org, fields: [], ...rec })
  const id = ex?.id ?? db.items[db.items.length - 1].id
  audit(u.id, `catalog item ${rec.name} ${ex ? 'changed' : 'created'}`); commit(); return id
}
export function saveField(u: User, itemId: string, f: Omit<FieldDef, 'id'> & { id?: string }) {
  adminOnly(u)
  const it = db.items.find((i) => i.id === itemId && i.org === u.org); if (!it) throw new Error('You are not authorized to do that.')
  if (!f.label.trim()) throw new Error('Label is required')
  if (f.kind === 'select' && !(f.options ?? []).length) throw new Error('A select field needs at least one option')
  const rec = { label: f.label.trim(), kind: f.kind, required: f.required, options: f.kind === 'select' ? f.options : null, position: f.position }
  const ex = f.id ? it.fields.find((x) => x.id === f.id) : undefined
  if (ex) Object.assign(ex, rec); else it.fields.push({ id: `fld-${Date.parse(nowIso())}-${it.fields.length}-${Math.round(it.fields.length * 977)}`, ...rec })
  audit(u.id, `catalog field ${rec.label} saved on ${it.name}`); commit()
}
export function deleteField(u: User, id: string) {
  adminOnly(u)
  const it = db.items.find((i) => i.org === u.org && i.fields.some((f) => f.id === id)); if (!it) throw new Error('You are not authorized to do that.')
  it.fields = it.fields.filter((f) => f.id !== id); audit(u.id, `catalog field removed from ${it.name}`); commit()
}
