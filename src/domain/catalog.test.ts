import { describe, expect, it } from 'vitest'
import { snapshot, validateAnswers } from './catalog'
import { CASES, FIELDS, K } from './catalogCases'

describe('catalog answer validation (TypeScript side; the database runs the same cases)', () => {
  for (const c of CASES) it(c.name, () => expect(validateAnswers(FIELDS, c.answers)).toBe(c.error))
  it('snapshot keeps label, kind and value in form order and skips blanks', () => {
    expect(snapshot(FIELDS, { [K.due]: '2026-12-31', [K.model]: 'MacBook', [K.why]: ' ', [K.charger]: false }))
      .toEqual([{ label: 'Model', kind: 'select', value: 'MacBook' }, { label: 'Needed by', kind: 'date', value: '2026-12-31' }, { label: 'Needs charger', kind: 'boolean', value: false }])
  })
})
