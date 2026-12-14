/** [instant, IANA zone, local calendar day]. Run against both Intl (src/domain/reports.ts) and Postgres (supabase/tests/reports.test.ts). */
export const DAY_CASES: [string, string, string][] = [
  ['2026-12-05T23:30:00Z', 'Europe/Copenhagen', '2026-12-06'], // winter: UTC+1, so late evening UTC is already tomorrow
  ['2026-12-05T22:59:59Z', 'Europe/Copenhagen', '2026-12-05'],
  ['2026-07-01T22:00:00Z', 'Europe/Copenhagen', '2026-07-02'], // summer: UTC+2
  ['2026-12-14T03:00:00Z', 'America/New_York', '2026-12-13'], // behind UTC
  ['2026-03-29T00:30:00Z', 'Europe/Copenhagen', '2026-03-29'], // the spring-forward night
  ['2026-03-29T01:30:00Z', 'Europe/Copenhagen', '2026-03-29'],
  ['2026-12-31T23:59:59Z', 'UTC', '2026-12-31'],
  ['2026-12-31T16:00:00Z', 'Asia/Tokyo', '2027-01-01'], // ahead of UTC, across a year boundary
]
