# Testing

| Command | What |
|---|---|
| `npm test` | all unit + DB tests (56) |
| `npm run test:db` | database integration only |

- `src/domain/*.test.ts`, `src/data/store.test.ts`: pure logic and demo store (23).
- `supabase/tests/security.test.ts` (33): runs migrations + seed on **PGlite (real PostgreSQL compiled to WASM)** with stand-ins for Supabase's `auth`/`storage` schemas (`bootstrap.sql`) and role switching (`authenticated`/`anon` + `request.jwt.claim.sub`). Two fictional orgs.
- Covers: org isolation, requester/agent/group visibility, work-note privacy, role escalation, TRUNCATE/audit immutability, SECURITY DEFINER hygiene, DB lifecycle rules, version conflicts, priority override + audit, reopen window, numbering, knowledge publishing, DB↔TS transition parity.
- Limits: this is not Supabase (no PostgREST/GoTrue/Storage/real `auth` schema, single connection, no concurrency). Re-run equivalent checks against a Supabase dev project before trusting production.
- Baseline: against `0001` alone, 15 of these 33 tests fail (see DATABASE.md).
- Playwright E2E: not started (Phase 2G).
