import { looksLikeSecret } from './secrets'

/** Same limits and wording as begin_attachment() (migration 0009) and the bucket. Contents are never scanned on the server; the text check below is advisory. */
export const ATTACH_MIMES = ['image/png', 'image/jpeg', 'application/pdf', 'text/plain'] as const
export const MAX_BYTES = 10 * 1024 * 1024
export const MAX_NAME = 120
export const MSG = { type: 'That file type is not allowed', size: 'Files must be between 1 byte and 10 MB', name: 'Use a file name of 1 to 120 characters without slashes', secretName: 'Do not include passwords, keys or tokens in tickets', secretText: 'This text file looks like it contains a password, key or token. Remove it before attaching.' }

export function validateFile(f: { name: string; type: string; size: number }): string | null {
  const n = f.name.trim()
  if (!(ATTACH_MIMES as readonly string[]).includes(f.type)) return MSG.type
  if (!(f.size >= 1 && f.size <= MAX_BYTES)) return MSG.size
  if (n.length < 1 || n.length > MAX_NAME || /[\\/\u0000-\u001f\u007f]/.test(n)) return MSG.name
  if (looksLikeSecret(n)) return MSG.secretName
  return null
}
/** Advisory only: a determined user can rename or encode a file. Plain text under 1 MB is checked in the browser before upload. */
export async function textLooksSecret(f: { type: string; size: number; text: () => Promise<string> }) {
  return f.type === 'text/plain' && f.size <= 1_000_000 && looksLikeSecret(await f.text())
}
