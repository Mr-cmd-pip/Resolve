/** What a notification kind points at, and how to describe it. The database writes the rows (migration 0008: notify() and its triggers); this is only the reading side. */
export type NotificationTarget = 'incident' | 'request'
export const targetOf = (kind: string): NotificationTarget => (kind.startsWith('request.') || kind.startsWith('task.') ? 'request' : 'incident')
/** Which tab of the Requests workspace a request notification should open. */
export const requestTabOf = (kind: string): 'requests' | 'approvals' | 'tasks' => (kind === 'request.approval' ? 'approvals' : kind === 'task.assigned' ? 'tasks' : 'requests')
export const KIND_LABEL: Record<string, string> = {
  'incident.assigned': 'Assigned to you', 'incident.comment': 'New reply', 'incident.resolved': 'Resolved', 'incident.reopened': 'Reopened',
  sla_warn: 'SLA at risk', sla_breach: 'SLA breached', 'request.approval': 'Approval needed', 'request.approved': 'Approved', 'request.rejected': 'Rejected', 'request.closed': 'Completed', 'task.assigned': 'New task',
}
