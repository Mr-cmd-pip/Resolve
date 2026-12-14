export type WfEvent = { id: string; type: 'incident.created' | 'incident.updated'; ticketId: string; category: string; status: string }
export type WfAction = { type: 'assign_group'; groupId: string } | { type: 'set_status'; status: string }
export type WfRule = { id: string; trigger: WfEvent['type']; when: { category?: string; status?: string }; then: WfAction }

const MAX_DEPTH = 3

/**
 * Evaluates rules for an event. A rule fires at most once per (event, rule) via `executed` keys,
 * and chained events (caused by an action) stop after MAX_DEPTH, preventing loops.
 * `apply` performs the action and returns the follow-up event, if the ticket changed.
 */
export function runWorkflows(
  event: WfEvent, rules: WfRule[], executed: Set<string>,
  apply: (a: WfAction, e: WfEvent) => WfEvent | null, depth = 0,
): string[] {
  if (depth >= MAX_DEPTH) return []
  const fired: string[] = []
  for (const r of rules) {
    const key = `${event.ticketId}:${r.id}:${event.id}`
    const dupeKey = `${event.ticketId}:${r.id}:${JSON.stringify(r.then)}` // same effect never applied twice per ticket
    if (r.trigger !== event.type || executed.has(key) || executed.has(dupeKey)) continue
    if (r.when.category && r.when.category !== event.category) continue
    if (r.when.status && r.when.status !== event.status) continue
    executed.add(key); executed.add(dupeKey); fired.push(r.id)
    const next = apply(r.then, event)
    if (next) fired.push(...runWorkflows(next, rules, executed, apply, depth + 1))
  }
  return fired
}
