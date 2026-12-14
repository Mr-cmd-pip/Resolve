import { describe, expect, it } from 'vitest'
import { BOARD_COLUMNS, dropTargets, needsFor } from './board'
import { TRANSITIONS } from './lifecycle'

describe('kanban rules', () => {
  it('only offers columns the lifecycle allows, for every status', () => {
    for (const s of Object.keys(TRANSITIONS) as (keyof typeof TRANSITIONS)[])
      for (const t of BOARD_COLUMNS) expect([s, t, dropTargets(s).includes(t)]).toEqual([s, t, TRANSITIONS[s].includes(t)])
  })
  it('a new ticket cannot jump to resolved or on hold; a closed one goes nowhere', () => {
    expect(dropTargets('new')).toEqual(['assigned', 'in_progress'])
    expect(dropTargets('closed')).toEqual([])
    expect(dropTargets('new')).not.toContain('resolved')
  })
  it('never offers staying in place', () => { for (const s of BOARD_COLUMNS) expect(dropTargets(s)).not.toContain(s) })
  it('asks for what the move needs', () => {
    expect(needsFor('assigned', false)).toEqual(['group']); expect(needsFor('assigned', true)).toEqual([])
    expect(needsFor('on_hold', true)).toEqual(['holdReason']); expect(needsFor('resolved', true)).toEqual(['resolution'])
    expect(needsFor('in_progress', false)).toEqual([])
  })
})
