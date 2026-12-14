import type { Calendar, Window } from './sla'

/** Deterministic calendar cases shared by the TypeScript engine and the SQL engine (parity test). Expected values are hand-derived. */
const W: Record<number, Window | null> = { 0: null, 1: [540, 1020], 2: [540, 1020], 3: [540, 1020], 4: [540, 1020], 5: [540, 1020], 6: null }
const ALL: Record<number, Window | null> = { 0: [0, 1440], 1: [0, 1440], 2: [0, 1440], 3: [0, 1440], 4: [0, 1440], 5: [0, 1440], 6: [0, 1440] }
const SUN_GAP: Record<number, Window | null> = { 0: [90, 210], 1: null, 2: null, 3: null, 4: null, 5: null, 6: null } // Sunday 01:30–03:30
const cal = (timeZone: string, hours = W, exceptions: Record<string, Window | null> = {}): Calendar => ({ timeZone, hours, exceptions })
const HOL = { '2026-12-25': null, '2026-12-24': [540, 780] as Window }

export const MINUTES_CASES: { name: string; cal: Calendar; start: string; end: string; expected: number }[] = [
  { name: 'Singapore full day', cal: cal('Asia/Singapore'), start: '2026-01-05T00:00:00Z', end: '2026-01-05T23:00:00Z', expected: 480 },
  { name: 'Manila full day', cal: cal('Asia/Manila'), start: '2026-01-05T00:00:00Z', end: '2026-01-05T10:00:00Z', expected: 480 },
  { name: 'same instants: Singapore', cal: cal('Asia/Singapore'), start: '2026-01-05T08:00:00Z', end: '2026-01-05T12:00:00Z', expected: 60 },
  { name: 'same instants: London (winter)', cal: cal('Europe/London'), start: '2026-01-05T08:00:00Z', end: '2026-01-05T12:00:00Z', expected: 180 },
  { name: 'same instants: New York (before opening)', cal: cal('America/New_York'), start: '2026-01-05T08:00:00Z', end: '2026-01-05T12:00:00Z', expected: 0 },
  { name: 'NY spring-forward across weekend', cal: cal('America/New_York'), start: '2026-03-06T21:00:00Z', end: '2026-03-09T14:00:00Z', expected: 120 },
  { name: 'NY fall-back across weekend', cal: cal('America/New_York'), start: '2026-10-30T20:00:00Z', end: '2026-11-02T15:00:00Z', expected: 120 },
  { name: 'NY spring-forward day is 23h (24h calendar)', cal: cal('America/New_York', ALL), start: '2026-03-08T00:00:00Z', end: '2026-03-09T04:00:00Z', expected: 1680 },
  { name: 'NY fall-back day is 25h (24h calendar)', cal: cal('America/New_York', ALL), start: '2026-11-01T04:00:00Z', end: '2026-11-02T05:00:00Z', expected: 1500 },
  { name: 'NY gap hour skipped (24h calendar)', cal: cal('America/New_York', ALL), start: '2026-03-08T06:00:00Z', end: '2026-03-08T09:00:00Z', expected: 180 },
  { name: 'window starting inside the spring-forward gap', cal: cal('America/New_York', SUN_GAP), start: '2026-03-08T06:00:00Z', end: '2026-03-08T08:00:00Z', expected: 60 },
  { name: 'Sydney DST end (Mon after)', cal: cal('Australia/Sydney'), start: '2026-04-05T22:00:00Z', end: '2026-04-06T08:00:00Z', expected: 480 },
  { name: 'London spring-forward Monday', cal: cal('Europe/London'), start: '2026-03-29T22:00:00Z', end: '2026-03-30T10:00:00Z', expected: 120 },
  { name: 'half-day exception + holiday + weekend (Singapore)', cal: cal('Asia/Singapore', W, HOL), start: '2026-12-24T04:00:00Z', end: '2026-12-28T02:00:00Z', expected: 120 },
]
export const ADD_CASES: { name: string; cal: Calendar; start: string; minutes: number; expected: string }[] = [
  { name: 'NY across spring-forward weekend', cal: cal('America/New_York'), start: '2026-03-06T21:00:00Z', minutes: 120, expected: '2026-03-09T14:00:00.000Z' },
  { name: 'NY across fall-back weekend', cal: cal('America/New_York'), start: '2026-10-30T20:00:00Z', minutes: 120, expected: '2026-11-02T15:00:00.000Z' },
  { name: 'Singapore Friday→Monday', cal: cal('Asia/Singapore'), start: '2026-01-09T08:00:00Z', minutes: 120, expected: '2026-01-12T02:00:00.000Z' },
  { name: 'Manila Friday→Monday', cal: cal('Asia/Manila'), start: '2026-01-09T08:00:00Z', minutes: 120, expected: '2026-01-12T02:00:00.000Z' },
  { name: 'holiday + half day (Singapore)', cal: cal('Asia/Singapore', W, HOL), start: '2026-12-24T04:00:00Z', minutes: 120, expected: '2026-12-28T02:00:00.000Z' },
  { name: 'London starts after closing → next morning', cal: cal('Europe/London'), start: '2026-01-05T18:00:00Z', minutes: 30, expected: '2026-01-06T09:30:00.000Z' },
]
