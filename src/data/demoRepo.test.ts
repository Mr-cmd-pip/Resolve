import { beforeEach, describe, expect, it } from 'vitest'
import { demoRepo } from './demoRepo'
import { resetDemo } from './store'

beforeEach(() => resetDemo())

describe('repo list: sorting, paging, scoping', () => {
  it('sorts by priority ascending and descending with a stable tiebreak', async () => {
    const asc = (await demoRepo('gwen').listIncidents({}, 0, 50, { id: 'priority', desc: false })).rows.map((r) => r.priority)
    expect(asc).toEqual([...asc].sort())
    const desc = (await demoRepo('gwen').listIncidents({}, 0, 50, { id: 'priority', desc: true })).rows.map((r) => r.priority)
    expect(desc).toEqual([...asc].reverse().sort().reverse())
  })
  it('defaults to newest first', async () => {
    const r = (await demoRepo('gwen').listIncidents({}, 0, 50)).rows.map((x) => x.createdAt)
    expect(r).toEqual([...r].sort().reverse())
  })
  it('pages without overlap and reports the total', async () => {
    const repo = demoRepo('gwen')
    const p0 = await repo.listIncidents({}, 0, 3, { id: 'number', desc: false })
    const p1 = await repo.listIncidents({}, 1, 3, { id: 'number', desc: false })
    expect(p0.total).toBe(8); expect(p0.rows).toHaveLength(3)
    expect(p1.rows.map((r) => r.id).filter((id) => p0.rows.some((x) => x.id === id))).toEqual([])
    expect(p1.rows[0].number > p0.rows[2].number).toBe(true)
  })
  it('ignores unknown sort columns and keeps requester scoping', async () => {
    const r = await demoRepo('emma').listIncidents({ mine: true }, 0, 50, { id: 'callerName' as never, desc: false })
    expect(r.rows.every((x) => x.callerId === 'emma')).toBe(true)
  })
})
