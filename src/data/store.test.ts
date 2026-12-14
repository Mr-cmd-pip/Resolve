import { beforeEach, describe, expect, it } from 'vitest'
import { addComment, canSee, commentsFor, createIncident, reopen, resetDemo, updateIncident, type User } from './store'
import * as S from './store'

const U = (id: string): User => (S as any).__users().find((u: User) => u.id === id)
beforeEach(() => resetDemo())

describe('store rules', () => {
  it('submits an incident, calculates priority and auto-assigns by category', () => {
    const i = createIncident(U('emma'), { short: 'Switch down', description: 'x', category: 'Network', impact: 1, urgency: 1 })
    expect(i.priority).toBe('P1'); expect(i.groupId).toBe('g-net'); expect(i.status).toBe('assigned'); expect(i.number).toBe('INC0000009')
  })
  it('rejects secrets in tickets', () => {
    expect(() => createIncident(U('emma'), { short: 'login', description: 'password: hunter2', category: 'Access', impact: 3, urgency: 3 })).toThrow(/passwords/)
  })
  it('hides work notes from requesters', () => {
    addComment(U('ben'), 'inc-1', 'secret plan', true)
    expect(commentsFor(U('emma'), 'inc-1').some((c) => c.internal)).toBe(false)
    expect(commentsFor(U('ben'), 'inc-1').some((c) => c.internal)).toBe(true)
    expect(() => addComment(U('emma'), 'inc-1', 'x', true)).toThrow(/staff/)
  })
  it("blocks access to others' tickets and other groups' tickets", () => {
    expect(canSee(U('emma'), (S as any).__incidents().find((i: any) => i.id === 'inc-2'))).toBe(false)
    expect(canSee(U('ben'), (S as any).__incidents().find((i: any) => i.id === 'inc-4'))).toBe(false) // Security group
  })
  it('detects concurrent updates', () => {
    updateIncident(U('ben'), 'inc-1', { assignee: 'ben', expectedVersion: 1 })
    expect(() => updateIncident(U('ben'), 'inc-1', { assignee: null, expectedVersion: 1 })).toThrow(/changed by someone/)
  })
  it('enforces resolution info and reopen rules', () => {
    expect(() => updateIncident(U('ben'), 'inc-1', { to: 'resolved', expectedVersion: 1 })).toThrow(/Resolution/)
    updateIncident(U('ben'), 'inc-1', { to: 'resolved', resolutionCode: 'fixed', resolutionNotes: 'Upgraded gateway firmware.', expectedVersion: 1 })
    expect(() => reopen(U('raj'), 'inc-1')).toThrow(/authorized/)
    reopen(U('emma'), 'inc-1')
    expect((S as any).__incidents().find((i: any) => i.id === 'inc-1').status).toBe('in_progress')
  })
})
