import { describe, expect, it } from 'vitest'
import { groupNameError, holdsMessage, isInviteHash, isStaff, MSG } from './people'

describe('people rules (the database applies the same ones)', () => {
  it('group names: 1 to 120 characters after trimming, and no credentials', () => {
    expect(groupNameError('Field Support')).toBeNull()
    expect(groupNameError('   ')).toBe(MSG.groupName)
    expect(groupNameError('x'.repeat(121))).toBe(MSG.groupName)
    expect(groupNameError('x'.repeat(120))).toBeNull()
    expect(groupNameError('password: hunter2')).toBe(MSG.groupSecret)
  })
  it('what blocks a removal reads like the database message, with singular and plural', () => {
    expect(holdsMessage({ incidents: 0, assets: 0, approvals: 0 })).toBeNull()
    expect(holdsMessage({ incidents: 1, assets: 0, approvals: 0 })).toBe('This person still has 1 open incident. Reassign or return them first.')
    expect(holdsMessage({ incidents: 2, assets: 1, approvals: 3 })).toBe('This person still has 2 open incidents, 1 asset, 3 pending approvals. Reassign or return them first.')
  })
  it('only agents, group managers and administrators are staff', () => {
    expect(['requester', 'agent', 'group_manager', 'admin', 'knowledge_manager'].filter((r) => isStaff(r as any))).toEqual(['agent', 'group_manager', 'admin'])
  })
})

describe('invitation links', () => {
  it('recognises an invite fragment and nothing else', () => {
    expect(isInviteHash('#access_token=a&refresh_token=b&type=invite')).toBe(true)
    expect(isInviteHash('#type=invite')).toBe(true)
    expect(isInviteHash('#access_token=a&type=recovery')).toBe(false)
    expect(isInviteHash('#type=invited')).toBe(false)
    expect(isInviteHash('')).toBe(false)
  })
})
