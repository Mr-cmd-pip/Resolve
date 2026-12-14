import { SECRET_MESSAGE, looksLikeSecret } from './secrets'

export type FieldKind = 'text' | 'select' | 'date' | 'boolean'
export type FieldDef = { id: string; label: string; kind: FieldKind; required: boolean; options?: string[] | null; position: number }
export const MAX_TEXT = 2000
export const DATE_MIN = '1900-01-01'
export const DATE_MAX = '2100-12-31'
export const REQUEST_SECRET_MESSAGE = SECRET_MESSAGE.replace('tickets', 'a request')

const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && /^\s*$/.test(v))
const isDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s < DATE_MIN || s > DATE_MAX) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/**
 * Early feedback for the form and the demo store. The database function catalog_check_answers() (migration 0006) is authoritative;
 * both must return the same message for the same input (shared cases in catalogCases.ts, tested in both places).
 * Answers are keyed by field id, not label, so renaming a label never orphans an answer.
 */
export function validateAnswers(fields: FieldDef[], answers: unknown): string | null {
  if (answers === null || typeof answers !== 'object' || Array.isArray(answers)) return 'Answers must be an object'
  const a = answers as Record<string, unknown>
  const known = new Set(fields.map((f) => f.id))
  const unknown = Object.keys(a).filter((k) => !known.has(k)).sort()[0]
  if (unknown !== undefined) return `Unknown field: ${unknown}`
  const ordered = [...fields].sort((x, y) => x.position - y.position || (x.id < y.id ? -1 : 1))
  for (const f of ordered) {
    const v = a[f.id]
    if (blank(v)) { if (f.required) return `${f.label} is required`; continue }
    const s = typeof v === 'string' ? v : null
    if (f.kind === 'text') {
      if (s === null) return `${f.label} must be text`
      if (Array.from(s).length > MAX_TEXT) return `${f.label} is too long`
      if (looksLikeSecret(s)) return REQUEST_SECRET_MESSAGE
    } else if (f.kind === 'select') {
      if (s === null || !(f.options ?? []).includes(s)) return `${f.label} must be one of the listed options`
    } else if (f.kind === 'date') {
      if (s === null || !isDate(s)) return `${f.label} must be a valid date (YYYY-MM-DD)`
    } else if (typeof v !== 'boolean') return `${f.label} must be yes or no`
  }
  return null
}

export type RequestDetail = { label: string; kind: FieldKind; value: unknown }
/** Snapshot of what was asked and answered, kept with the request so later edits to the form don't rewrite history. */
export function snapshot(fields: FieldDef[], answers: Record<string, unknown>): RequestDetail[] {
  return [...fields].sort((x, y) => x.position - y.position || (x.id < y.id ? -1 : 1))
    .filter((f) => !blank(answers[f.id])).map((f) => ({ label: f.label, kind: f.kind, value: answers[f.id] }))
}
