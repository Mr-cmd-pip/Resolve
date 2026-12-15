import { describe, expect, it } from 'vitest'
import { editableStatuses, MSG, validateAsset } from './assets'

describe('validateAsset (mirrors asset_guard)', () => {
  it('accepts normal names and serials, refuses empty or long ones and credentials, with the database wording', () => {
    expect(validateAsset({ name: 'Laptop LT-0001', serial: 'SN-123' })).toBeNull(); expect(validateAsset({ name: 'a'.repeat(120), serial: 's'.repeat(120) })).toBeNull()
    expect(validateAsset({ name: '  ', serial: '' })).toBe(MSG.name); expect(validateAsset({ name: 'a'.repeat(121), serial: '' })).toBe(MSG.name); expect(validateAsset({ name: 'x', serial: 's'.repeat(121) })).toBe(MSG.serial)
    expect(validateAsset({ name: 'License', serial: 'password: hunter2' })).toBe(MSG.secret); expect(validateAsset({ name: 'api_key = abc', serial: '' })).toBe(MSG.secret)
  })
  it('a bare licence key is not caught (documented limit)', () => { expect(validateAsset({ name: 'Office', serial: 'XXXXX-XXXXX-XXXXX' })).toBeNull() })
})
describe('editableStatuses', () => {
  it('in use and retired assets cannot be moved by editing', () => {
    expect(editableStatuses('in_use')).toEqual(['in_use']); expect(editableStatuses('retired')).toEqual(['retired']); expect(editableStatuses('in_stock')).toEqual(['in_stock', 'in_repair', 'retired'])
  })
})
