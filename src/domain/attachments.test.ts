import { describe, expect, it } from 'vitest'
import { MAX_BYTES, MSG, textLooksSecret, validateFile } from './attachments'

const f = (name: string, type = 'image/png', size = 100) => ({ name, type, size })
describe('validateFile (mirrors begin_attachment)', () => {
  it('accepts the four types up to 10 MB and names up to 120 characters', () => {
    for (const t of ['image/png', 'image/jpeg', 'application/pdf', 'text/plain']) expect(validateFile(f('a', t, MAX_BYTES))).toBeNull()
    expect(validateFile(f('a'.repeat(120)))).toBeNull()
  })
  it('refuses other types, bad sizes and unsafe names with the database wording', () => {
    for (const t of ['text/html', 'image/svg+xml', 'image/gif', '']) expect(validateFile(f('a', t))).toBe(MSG.type)
    for (const s of [0, -1, MAX_BYTES + 1]) expect(validateFile(f('a', 'image/png', s))).toBe(MSG.size)
    for (const n of ['', '  ', 'a'.repeat(121), '../x.png', 'a/b', 'a\\b', 'x\ny']) expect(validateFile(f(n))).toBe(MSG.name)
    expect(validateFile(f('password: x.txt', 'text/plain'))).toBe(MSG.secretName)
  })
  it('text files are scanned for credentials in the browser (advisory); other types are not', async () => {
    const t = (type: string, s: string) => ({ type, size: s.length, text: async () => s })
    expect(await textLooksSecret(t('text/plain', 'api_key = abc'))).toBe(true)
    expect(await textLooksSecret(t('text/plain', 'all good'))).toBe(false)
    expect(await textLooksSecret(t('application/pdf', 'api_key = abc'))).toBe(false)
  })
})
