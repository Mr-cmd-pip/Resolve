import { describe, expect, it } from 'vitest'
import { canStillDecide, canRequestTransition, canTaskTransition, pickApprovers, REQUEST_STATUSES, TASK_STATUSES } from './requestLifecycle'

const P = [{ id: 'gwen', role: 'group_manager', groups: ['hd', 'net'] }, { id: 'alex', role: 'admin', groups: [] }, { id: 'kim', role: 'admin', groups: [] }, { id: 'ana', role: 'agent', groups: ['hd'] }, { id: 'mo', role: 'group_manager', groups: ['sec'] }]
describe('request lifecycle', () => {
  it('rejected, closed and cancelled are final; fulfilling can only close', () => {
    for (const s of ['rejected', 'closed', 'cancelled']) for (const t of REQUEST_STATUSES) expect(canRequestTransition(s, t)).toBe(false)
    expect(REQUEST_STATUSES.filter((t) => canRequestTransition('fulfilling', t))).toEqual(['closed'])
  })
  it('tasks only move forward', () => {
    expect(TASK_STATUSES.flatMap((a) => TASK_STATUSES.filter((b) => canTaskTransition(a, b)).map((b) => `${a}>${b}`))).toEqual(['open>in_progress', 'open>done', 'in_progress>done'])
  })
})
describe('deciding later', () => {
  it('depends on the caller\'s own role, never on who would be picked today', () => {
    expect(canStillDecide('admin', 'alex', 'emma')).toBe(true); expect(canStillDecide('group_manager', 'gwen', 'emma')).toBe(true)
    expect(canStillDecide('agent', 'gwen', 'emma')).toBe(false); expect(canStillDecide('admin', 'emma', 'emma')).toBe(false)
  })
})
describe('approver selection', () => {
  it('group managers of the fulfilment group', () => expect(pickApprovers('emma', 'hd', P)).toEqual(['gwen']))
  it('admins when the group has no manager or the item has no group', () => { expect(pickApprovers('emma', 'sec2', P)).toEqual(['alex', 'kim']); expect(pickApprovers('emma', null, P)).toEqual(['alex', 'kim']) })
  it('never the requester, even an admin or the group manager', () => { expect(pickApprovers('alex', null, P)).toEqual(['kim']); expect(pickApprovers('gwen', 'hd', P)).toEqual(['alex', 'kim']) })
  it('nobody eligible means an empty list (the request is refused)', () => expect(pickApprovers('alex', null, P.filter((p) => p.id !== 'kim'))).toEqual([]))
  it('agents never approve', () => expect(pickApprovers('emma', 'hd', P.filter((p) => p.id !== 'gwen' && p.id !== 'alex' && p.id !== 'kim'))).toEqual([]))
})
