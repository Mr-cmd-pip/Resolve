import { createContext, useContext } from 'react'
import type { Level, Priority, Role, Status } from '../domain/types'
import type { SlaState } from '../domain/sla'
import type { FieldDef, RequestDetail } from '../domain/catalog'

export type PersonRow = { id: string; name: string; email: string; role: Role; groupIds: string[] }
export type TeamView = { people: PersonRow[]; groups: { id: string; name: string }[] }
export type Me = { id: string; name: string; email: string; role: Role; orgId: string; groupIds: string[] }
export const isStaffRole = (r: Role) => r === 'agent' || r === 'group_manager' || r === 'admin'
export type Filters = { text?: string; status?: Status; priority?: Priority; group?: string; unassigned?: boolean; mine?: boolean }
export type Page<T> = { rows: T[]; total: number }
export type IncidentRow = {
  id: string; number: string; short: string; description: string; category: string; impact: Level; urgency: Level; priority: Priority
  status: Status; groupId: string | null; assigneeId: string | null; callerId: string; version: number; createdAt: string; resolvedAt?: string
  holdReason?: string; resolutionCode?: string; resolutionNotes?: string; overrideReason?: string; rating?: number
  callerName: string; assigneeName: string; groupName: string; resp?: SlaState; res?: SlaState
  /** live only: when the server last recalculated this ticket's SLA clocks */ slaAsOf?: string
}
export type TimelineItem = { at: string; text: string; internal: boolean }
export type IncidentDetail = { incident: IncidentRow; timeline: TimelineItem[]; members: { id: string; name: string }[]; audit: { at: string; text: string }[] }
export type Change = { to?: Status; groupId?: string | null; assignee?: string | null; holdReason?: string; resolutionCode?: string; resolutionNotes?: string; cancelReason?: string; expectedVersion: number }
export type NewIncidentInput = { short: string; description: string; category: string; impact: Level; urgency: Level }
export type ArticleRow = { id: string; title: string; body: string; category: string; status: 'draft' | 'review' | 'published' | 'retired'; helpful: number | null }
export type CatalogItem = { id: string; name: string; description: string; category: string; requiresApproval: boolean; active: boolean; fulfillmentGroupId: string | null; fields: FieldDef[] }
export type ItemInput = Omit<CatalogItem, 'id' | 'fields'> & { id?: string }
export type FieldInput = Omit<FieldDef, 'id'> & { id?: string }
export type RequestRow = { id: string; number: string; status: string; createdAt: string; requesterId: string; requesterName: string; itemName: string; details: RequestDetail[]; rejectionReason?: string; cancelReason?: string }
export type ApprovalRow = { id: string; decision: 'pending' | 'approved' | 'rejected' | 'withdrawn'; reason?: string; requestNumber: string; requestStatus: string; requesterName: string; itemName: string; createdAt: string; details: RequestDetail[] }
export type TaskRow = { id: string; title: string; status: 'open' | 'in_progress' | 'done'; groupName: string; requestNumber: string; requestStatus: string; requesterName: string; details: RequestDetail[] }
export type NotificationRow = { id: string; kind: string; body: string; refId: string | null; createdAt: string; read: boolean }
export type AttachmentRow = { id: string; fileName: string; mime: string; size: number; uploaderName: string; createdAt: string }
import type { Report } from '../domain/reports'
import type { AssetKind, AssetStatus } from '../domain/assets'
export type AssetRow = { id: string; kind: AssetKind; name: string; serial: string; status: AssetStatus; warrantyUntil: string | null; holderId: string | null; holderName: string | null }
export type AssetForm = { kind: AssetKind; name: string; serial: string; status: AssetStatus; warrantyUntil: string | null }
export const SORT_IDS = ['number', 'priority', 'status', 'createdAt'] as const
export type SortId = (typeof SORT_IDS)[number]
export type Sort = { id: SortId; desc: boolean }
export const PAGE_SIZES = [25, 50, 100] as const
/** Per-user table layout; stored with saved views and remembered per user. */
export type TableConfig = { hidden: string[]; sort?: Sort; pageSize?: number }
export type SavedView = { name: string; filters: Filters; table?: TableConfig }
export type Dashboard = {
  active: IncidentRow[]; avgResolutionHours: number | null; breached: IncidentRow[]; truncated: boolean
  recent: { at: string; text: string; incidentId: string }[]; workload: { name: string; open: number }[]
}

export interface Repo {
  readonly mode: 'demo' | 'live'
  readonly me: Me
  now(): Date
  groups(): Promise<{ id: string; name: string }[]>
  listIncidents(f: Filters, page: number, pageSize: number, sort?: Sort): Promise<Page<IncidentRow>>
  search(text: string): Promise<{ id: string; number: string; short: string }[]>
  getIncident(id: string): Promise<IncidentDetail | null>
  createIncident(v: NewIncidentInput): Promise<string>
  updateIncident(id: string, c: Change): Promise<void>
  setPriority(id: string, p: Priority, reason: string): Promise<void>
  addComment(id: string, body: string, internal: boolean): Promise<void>
  /** Files on a ticket (incidents only). Everyone who can see the ticket can see them, including the requester: there are no internal attachments. */
  attachments(incidentId: string): Promise<AttachmentRow[]>
  addAttachment(incidentId: string, file: File): Promise<void>
  /** A short-lived link that downloads (never displays) the file. Contents are not scanned server-side. */
  attachmentUrl(id: string): Promise<string>
  reopen(id: string): Promise<void>
  rate(id: string, rating: number): Promise<void>
  dashboard(): Promise<Dashboard>
  /** Staff see every asset in the organisation; anyone else sees only what they hold right now. */
  assets(): Promise<AssetRow[]>
  /** Administrators only. Editing never assigns, deletes or un-retires: use assign and return. Nobody deletes an asset. */
  saveAsset(id: string | null, f: AssetForm): Promise<void>
  assignAsset(id: string, userId: string): Promise<void>
  returnAsset(id: string, to: 'in_stock' | 'in_repair'): Promise<void>
  /** Administrators (and group managers, read only): everyone in the organisation, with their role and groups. */
  team(): Promise<TeamView>
  /** Administrators only. Gives an existing account that belongs to no organisation a role here; any other case says "That person is not available". */
  /** invite: also send an invitation when no account with that email exists yet (live: through the invite-member function; demo: no email is sent). */
  addMember(email: string, role: Role, invite?: boolean): Promise<void>
  /** Administrators only. Not your own. Moving someone to a non-staff role also removes them from their groups, and is refused while they hold open work. */
  setMemberRole(userId: string, role: Role): Promise<void>
  /** Administrators only. Not yourself, and refused while they hold open work. Their tickets stay; they lose access. */
  removeMember(userId: string): Promise<void>
  /** Administrators only. Names are checked like asset names. */
  saveGroup(id: string | null, name: string): Promise<void>
  /** Administrators and group managers. Only agents, group managers and administrators can be members. */
  setGroupMember(groupId: string, userId: string, on: boolean): Promise<void>
  /** Staff: members of the organisation, for choosing an assignee. */
  people(): Promise<{ id: string; name: string }[]>
  /** Staff only. Computed by the database under the caller's own visibility (an agent's numbers cover the tickets they can see, not the organisation). Calendar hours; days bucketed in `tz`. */
  report(from: string, to: string, tz: string): Promise<Report>
  articles(): Promise<ArticleRow[]>
  articleHelpful(id: string): Promise<void>
  setArticleStatus(id: string, s: ArticleRow['status']): Promise<void>
  views(): Promise<SavedView[]>
  saveView(name: string, filters: Filters, table?: TableConfig): Promise<void>
  /** Offered services (admins also get inactive ones) with their form fields. */
  catalog(): Promise<CatalogItem[]>
  /** Server-validated; answers are keyed by field id. Returns the new request. */
  submitRequest(itemId: string, answers: Record<string, unknown>): Promise<{ id: string; number: string }>
  /** `all` is for staff; everyone else only ever receives their own. */
  requests(all: boolean): Promise<RequestRow[]>
  /** Approvals assigned to me (pending first). The database picks approvers: managers of the item's group, else admins, never the requester. */
  approvals(): Promise<ApprovalRow[]>
  decideApproval(id: string, decision: 'approved' | 'rejected', reason?: string): Promise<void>
  /** Fulfilment tasks I may work: my groups' (all, for admins). */
  tasks(): Promise<TaskRow[]>
  setTaskStatus(id: string, status: TaskRow['status']): Promise<void>
  /** Requester only, and only before fulfilment starts. */
  cancelRequest(id: string, reason?: string): Promise<void>
  /** Admin only. */
  saveItem(v: ItemInput): Promise<string>
  saveField(itemId: string, v: FieldInput): Promise<void>
  deleteField(id: string): Promise<void>
  /** In-app only (no email or push): my newest 50, and how many are unread. Both refresh on a timer; there is no realtime channel. */
  notifications(): Promise<NotificationRow[]>
  unreadCount(): Promise<number>
  markRead(id: string): Promise<void>
  markAllRead(): Promise<void>
  /** Demo only: moving the clock never exists for live data. */
  advanceClock?(hours: number): void
}

const Ctx = createContext<Repo | null>(null)
export const RepoProvider = Ctx.Provider
export const useRepo = () => { const r = useContext(Ctx); if (!r) throw new Error('RepoProvider missing'); return r }
