import { TRANSITIONS } from './lifecycle'
import type { Status } from './types'

/** Kanban columns. Closed and cancelled are final states reached from the ticket page, not by dragging. */
export const BOARD_COLUMNS: Status[] = ['new', 'assigned', 'in_progress', 'on_hold', 'resolved']

/** Columns a card may move to. Derived from the lifecycle table, the same one the server enforces. */
export const dropTargets = (from: Status): Status[] => BOARD_COLUMNS.filter((c) => TRANSITIONS[from].includes(c))

export type Need = 'group' | 'holdReason' | 'resolution'
/** Extra information the move needs before it can be submitted (so the board asks instead of failing). */
export const needsFor = (to: Status, hasGroup: boolean): Need[] =>
  to === 'assigned' ? (hasGroup ? [] : ['group']) : to === 'on_hold' ? ['holdReason'] : to === 'resolved' ? ['resolution'] : []
