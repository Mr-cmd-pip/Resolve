/** Service-request and task lifecycles. The database (migration 0007: request_valid_transition, task_valid_transition and the guard triggers) is authoritative; shared cases prove both agree. */
export const REQUEST_STATUSES = ['submitted', 'pending_approval', 'approved', 'rejected', 'fulfilling', 'closed', 'cancelled'] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]
/** 'submitted' only exists for requests made before 0007 that had no approver; 'approved' is a valid but unused resting state (approval moves straight to fulfilling). */
export const REQUEST_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  submitted: ['pending_approval', 'fulfilling', 'cancelled'], pending_approval: ['fulfilling', 'rejected', 'cancelled'], approved: ['fulfilling', 'cancelled'],
  fulfilling: ['closed'], rejected: [], closed: [], cancelled: [],
}
export const canRequestTransition = (from: string, to: string) => (REQUEST_TRANSITIONS[from as RequestStatus] ?? []).includes(to as RequestStatus)
export const CANCELLABLE: RequestStatus[] = ['submitted', 'pending_approval', 'approved']

export const TASK_STATUSES = ['open', 'in_progress', 'done'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]
export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = { open: ['in_progress', 'done'], in_progress: ['done'], done: [] }
export const canTaskTransition = (from: string, to: string) => (TASK_TRANSITIONS[from as TaskStatus] ?? []).includes(to as TaskStatus)

type Candidate = { id: string; role: string; groups: string[] }
/** Who may approve: managers of the item's fulfilment group, else admins; never the requester. An empty result means the request must be refused (fail closed). */
export function pickApprovers(requester: string, groupId: string | null, people: Candidate[]): string[] {
  const managers = people.filter((p) => p.id !== requester && p.role === 'group_manager' && groupId !== null && p.groups.includes(groupId))
  if (managers.length) return managers.map((p) => p.id)
  return people.filter((p) => p.id !== requester && p.role === 'admin').map((p) => p.id)
}
/** At decision time only the caller's own standing counts. Recomputing the approver set would strand an approval whenever a group gains a manager or an item changes group. */
export const canStillDecide = (role: string, userId: string, requester: string) => userId !== requester && (role === 'admin' || role === 'group_manager')
export const NO_APPROVER = 'No approver is available for this service'
