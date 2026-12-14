import type { Level, Priority } from './types'

export type PriorityRule = { impact: Level; urgency: Level; priority: Priority }

/** Default matrix; orgs override rows via the priority_rules table. */
export const DEFAULT_RULES: PriorityRule[] = [
  [1, 1, 'P1'], [1, 2, 'P2'], [1, 3, 'P3'],
  [2, 1, 'P2'], [2, 2, 'P3'], [2, 3, 'P4'],
  [3, 1, 'P3'], [3, 2, 'P4'], [3, 3, 'P5'],
].map(([impact, urgency, priority]) => ({ impact, urgency, priority }) as PriorityRule)

export function calcPriority(impact: Level, urgency: Level, rules = DEFAULT_RULES): Priority {
  const r = rules.find((x) => x.impact === impact && x.urgency === urgency)
  if (!r) throw new Error(`No priority rule for impact=${impact} urgency=${urgency}`)
  return r.priority
}

export type Override = { from: Priority; to: Priority; reason: string; by: string; at: string }

/** Only agents/managers/admins may override; a reason is mandatory and becomes the audit record. */
export function overridePriority(
  current: Priority, to: Priority, reason: string, actor: { id: string; role: string }, now: Date,
): Override {
  if (!['agent', 'group_manager', 'admin'].includes(actor.role)) throw new Error('Not authorized to override priority')
  if (reason.trim().length < 5) throw new Error('Override reason is required (min 5 characters)')
  return { from: current, to, reason: reason.trim(), by: actor.id, at: now.toISOString() }
}
