import type { FieldDef } from './catalog'

/** Shared by the TypeScript validator test and the database test (supabase/tests/catalog.test.ts): same input, same message. */
export const K = { model: 'd1000000-0000-0000-0000-000000000001', due: 'd1000000-0000-0000-0000-000000000002', why: 'd1000000-0000-0000-0000-000000000003', charger: 'd1000000-0000-0000-0000-000000000004' }
export const FIELDS: FieldDef[] = [
  { id: K.model, label: 'Model', kind: 'select', required: true, options: ['MacBook', 'ThinkPad'], position: 1 },
  { id: K.due, label: 'Needed by', kind: 'date', required: true, position: 2 },
  { id: K.why, label: 'Justification', kind: 'text', required: false, position: 3 },
  { id: K.charger, label: 'Needs charger', kind: 'boolean', required: false, position: 4 },
]
const ok = { [K.model]: 'MacBook', [K.due]: '2026-12-31' }
const DATE_MSG = 'Needed by must be a valid date (YYYY-MM-DD)'
export const CASES: { name: string; answers: unknown; error: string | null }[] = [
  { name: 'minimal valid', answers: ok, error: null },
  { name: 'all fields valid', answers: { ...ok, [K.why]: 'Old one died', [K.charger]: false }, error: null },
  { name: 'optional blank is fine', answers: { ...ok, [K.why]: '   ' }, error: null },
  { name: 'optional null is fine', answers: { ...ok, [K.charger]: null }, error: null },
  { name: 'leap day', answers: { ...ok, [K.due]: '2028-02-29' }, error: null },
  { name: 'missing required select', answers: { [K.due]: '2026-12-31' }, error: 'Model is required' },
  { name: 'whitespace-only required', answers: { ...ok, [K.model]: '  \n ' }, error: 'Model is required' },
  { name: 'null required', answers: { ...ok, [K.due]: null }, error: 'Needed by is required' },
  { name: 'select not in options', answers: { ...ok, [K.model]: 'Commodore 64' }, error: 'Model must be one of the listed options' },
  { name: 'select is a number', answers: { ...ok, [K.model]: 1 }, error: 'Model must be one of the listed options' },
  { name: 'impossible date', answers: { ...ok, [K.due]: '2026-02-30' }, error: DATE_MSG },
  { name: 'non-leap 29 Feb', answers: { ...ok, [K.due]: '2027-02-29' }, error: DATE_MSG },
  { name: 'free-text date', answers: { ...ok, [K.due]: 'tomorrow' }, error: DATE_MSG },
  { name: 'date in other format', answers: { ...ok, [K.due]: '31/12/2026' }, error: DATE_MSG },
  { name: 'date before 1900', answers: { ...ok, [K.due]: '1899-12-31' }, error: DATE_MSG },
  { name: 'date after 2100', answers: { ...ok, [K.due]: '2101-01-01' }, error: DATE_MSG },
  { name: 'date as number', answers: { ...ok, [K.due]: 20261231 }, error: DATE_MSG },
  { name: 'boolean as string', answers: { ...ok, [K.charger]: 'yes' }, error: 'Needs charger must be yes or no' },
  { name: 'text as number', answers: { ...ok, [K.why]: 42 }, error: 'Justification must be text' },
  { name: 'text too long', answers: { ...ok, [K.why]: 'x'.repeat(2001) }, error: 'Justification is too long' },
  { name: 'text at the limit', answers: { ...ok, [K.why]: 'x'.repeat(2000) }, error: null },
  { name: 'unknown field', answers: { ...ok, 'd1000000-0000-0000-0000-0000000000ff': 'x' }, error: 'Unknown field: d1000000-0000-0000-0000-0000000000ff' },
  { name: 'label used as key', answers: { ...ok, Model: 'MacBook' }, error: 'Unknown field: Model' },
  { name: 'secret in text', answers: { ...ok, [K.why]: 'my password: hunter2' }, error: 'Do not include passwords, keys or tokens in a request' },
  { name: 'answers is an array', answers: [], error: 'Answers must be an object' },
  { name: 'answers is a string', answers: 'MacBook', error: 'Answers must be an object' },
  { name: 'answers is null', answers: null, error: 'Answers must be an object' },
]
