/** Client-side early warning only: the database trigger reject_secrets() is authoritative. Keep the regex in sync with migration 0003. */
export const looksLikeSecret = (text: string) => /(password|passwd|api[_ -]?key|secret|token)\s*[:=]/i.test(text)
export const SECRET_MESSAGE = 'Do not include passwords, keys or tokens in tickets'
