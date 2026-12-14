import type { Status } from './types'

export const TRANSITIONS: Record<Status, Status[]> = {
  new: ['assigned', 'in_progress', 'cancelled'],
  assigned: ['in_progress', 'on_hold', 'resolved', 'cancelled'],
  in_progress: ['on_hold', 'resolved', 'assigned', 'cancelled'],
  on_hold: ['in_progress', 'assigned', 'cancelled'],
  resolved: ['closed', 'in_progress'], // in_progress == reopen
  closed: [],
  cancelled: [],
}

export const REOPEN_WINDOW_DAYS = 7

export type TransitionInput = {
  from: Status; to: Status
  assignmentGroupId?: string | null
  holdReason?: string
  resolutionCode?: string
  resolutionNotes?: string
  cancelReason?: string
  resolvedAt?: Date | null
  now: Date
}

/** Returns a list of problems; empty means the transition is allowed. */
export function validateTransition(t: TransitionInput): string[] {
  if (!TRANSITIONS[t.from].includes(t.to)) return [`Cannot move from ${t.from} to ${t.to}`]
  const errs: string[] = []
  if (t.to === 'assigned' && !t.assignmentGroupId) errs.push('Assignment group is required')
  if (t.to === 'on_hold' && !t.holdReason?.trim()) errs.push('Hold reason is required')
  if (t.to === 'cancelled' && !t.cancelReason?.trim()) errs.push('Cancellation reason is required')
  if (t.to === 'resolved') {
    if (!t.resolutionCode) errs.push('Resolution code is required')
    if (!t.resolutionNotes?.trim() || t.resolutionNotes.trim().length < 10) errs.push('Resolution notes (min 10 characters) are required')
  }
  if (t.from === 'resolved' && t.to === 'in_progress') {
    const ageDays = t.resolvedAt ? (t.now.getTime() - t.resolvedAt.getTime()) / 86_400_000 : Infinity
    if (ageDays > REOPEN_WINDOW_DAYS) errs.push(`Reopen window of ${REOPEN_WINDOW_DAYS} days has passed`)
  }
  return errs
}

export const canReopen = (status: Status, resolvedAt: Date | null, now: Date) =>
  validateTransition({ from: status, to: 'in_progress', resolvedAt, now }).length === 0 && status === 'resolved'
