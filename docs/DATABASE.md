# Database

Migrations (apply in order): `0001_schema.sql` (35 tables, RLS, numbering), `0002_security_hardening.sql` (fixes below + `saved_views`).
`0001` was never applied to a hosted database, but it is kept as-is; all fixes live in `0002`.

## Defects found by running 0001 on real PostgreSQL (all fixed in 0002)
| Severity | Defect |
|---|---|
| Blocker | **No user could create an incident**: the numbering trigger wrote to `incident_counters` (RLS, no policy) as the invoking user. Same for status-history and audit writes. |
| High | Version lock was bypassable: an UPDATE that simply omitted `version` skipped the check. Now `version` must equal `old.version + 1`. |
| High | Lifecycle (transitions, resolution/hold/cancel requirements, reopen window) existed only in TypeScript. Now enforced by trigger; a test checks parity with `src/domain/lifecycle.ts`. |
| High | `TRUNCATE` is not subject to RLS and Supabase grants it to `authenticated`. Revoked (also writes to audit/history/SLA tables). `anon` has no table access. |
| High | `next_incident_number(org)` was callable by any client for any org (counter burn). Execute revoked. |
| Medium | Child-table `org_id` was client-supplied and not tied to the incident; staff could change `org_id`/`caller_id`; group could belong to another org; assignee need not be in the group. |
| Medium | Requester inserts could carry workflow fields; staff could create tickets for users outside the org. |
| Medium | Requesters could list every co-member's name/email; now only staff, plus staff are visible to requesters. |
| Medium | Knowledge policy was convoluted; agents could edit others' drafts. Rewritten; version history is now automatic. |
| Low | `pgcrypto` extension line removed (`gen_random_uuid()` is core since PG13; the extension is unavailable in the test engine). Added FK indexes. |

## Authorization model (summary)
`memberships(org_id,user_id,role)` is the only source of authority; only an org admin (not for their own row) can write it. Sign-up creates a profile only (`handle_new_user`). SLA, workflow, audit, history and counter tables have no client write policies/privileges; they are written by definer triggers or the service role.
All SECURITY DEFINER functions pin `search_path` (tested).

## Not yet done / known gaps
- Not applied to a real Supabase project; TypeScript types not generated (needs a project): see owner steps.
- Concurrent numbering uses an upsert row lock (correct by design) but the test engine is single-connection, so concurrency itself is **unproven**; run a parallel load test on Supabase.
- `business_calendars` still stores a fixed UTC offset (Phase 2E replaces it with an IANA zone).
- Storage-object policies, article view counters, notifications and SLA writes are untested/unimplemented.
- Priority-rule edits by an admin aren't re-applied to open tickets.

## Owner steps (needs your Supabase account)
1. `brew install supabase/tap/supabase && supabase login`
2. `supabase init` (if no `config.toml`), `supabase link --project-ref <ref>`; prefer a **new empty dev project**.
3. `supabase db push` (applies 0001, 0002).
4. `supabase gen types typescript --linked > src/data/database.types.ts`
5. Create the demo auth users with the fixed ids from `supabase/tests/ids.ts` (Phase 2B adds `scripts/seed-users`), then run `supabase/seed.sql` in the SQL editor.
6. Run the Supabase security/performance advisors and fix any warnings.
