import { describe, expect, it } from 'vitest'
import { KIND_LABEL, requestTabOf, targetOf } from './notifications'

describe('notification kinds', () => {
  it('requests and tasks open the Requests workspace; everything else opens a ticket', () => {
    for (const k of ['request.approval', 'request.approved', 'request.rejected', 'request.closed', 'task.assigned']) expect(targetOf(k)).toBe('request')
    for (const k of ['incident.assigned', 'incident.comment', 'incident.resolved', 'incident.reopened', 'sla_warn', 'sla_breach']) expect(targetOf(k)).toBe('incident')
  })
  it('approval and task notifications open their own tab', () => {
    expect([requestTabOf('request.approval'), requestTabOf('task.assigned'), requestTabOf('request.rejected')]).toEqual(['approvals', 'tasks', 'requests'])
  })
  it('every kind the database can write has a label', () => {
    for (const k of ['incident.assigned', 'incident.comment', 'incident.resolved', 'incident.reopened', 'sla_warn', 'sla_breach', 'request.approval', 'request.approved', 'request.rejected', 'request.closed', 'task.assigned']) expect(KIND_LABEL[k]).toBeTruthy()
  })
})
