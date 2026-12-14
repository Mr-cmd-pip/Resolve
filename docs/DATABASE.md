# Database

Migrations (apply in order; `0001`–`0007` are applied to the dev Supabase project, `0008` once you run `apply-0008.sql`): `0001_schema.sql` (RLS, numbering), `0002_security_hardening.sql` (fixes below + `saved_views`), `0003_workflows_and_secrets.sql`, `0004_sla_engine.sql`, `0005_security_review.sql` and `0006_service_catalog.sql` and `0007_approvals_fulfilment.sql` and `0008_notifications.sql` and `0009_attachments.sql` and `0010_reports.sql` (see SECURITY.md). 37 tables in total; diagrams in [ERD.md](ERD.md). Applied migrations are never edited: every fix is a new file.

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

## Known gaps
- The test engine is PGlite, not Supabase: stubbed `auth`/`storage`, single connection. Concurrent numbering is covered only by the live smoke test (10 parallel creates, all unique), not by a load test.
- Storage policies are tested in the stand-in only; there is no upload UI yet.
- The catalogue, request submission, approvals and fulfilment tasks are built (0006, 0007); requests move submitted → pending approval → fulfilling → closed (or rejected / cancelled) under a trigger-enforced lifecycle. Assets (0011): administrators insert and update through row-level security, **nobody deletes**, status is one of in_stock, in_use, in_repair, retired and in_use is set only by `assign_asset` and `return_asset` (a transaction-local setting, which a client cannot set), retired is final, at most one open assignment per asset (partial unique index), and assignments are readable by staff and by the holder only while a member. The migration repairs old free-text statuses from the assignments and fails loudly if the live tables hold NULL asset or user ids or two open assignments for one asset.
- Reports: `report_summary(org, from, to, tz, now)` is one `SECURITY INVOKER` function returning JSON; it stores nothing and adds no tables. Definitions: *created/resolved* are bucketed by local day in the named zone; *resolved* uses the current `resolved_at`, which a reopen clears, so a reopened ticket drops out until it is resolved again; *median* is calendar hours from creation to resolution; *SLA* counts clocks that **stopped** in the range (dated by their stop event), one per resolution; *backlog* is a snapshot of open tickets at the moment of the call; *satisfaction response rate* is ratings in the range ÷ tickets resolved in the range, capped at 100%, so it is approximate. Ranges are limited to 366 days. It scans the caller's visible rows with no precomputed tables, so it is untested at large volumes.
- Attachments (incidents only): rows are created only by `begin_attachment()` (type, size, name, credentials-in-name and throttle checks; server-chosen path `<org>/<incident>/<uuid>`); clients cannot insert, update or delete rows or objects. There is no delete, and `on delete cascade` does not remove stored objects, so removing a ticket would leave files behind. Uploading and then failing leaves a row with no object.
- Notifications are in-app only and written by one definer function, `notify()`, from AFTER triggers (assignment, public replies, resolve/reopen, approvals, request decisions, new tasks) and by the SLA engine. There is no retention: rows are never deleted; no per-user preferences; no email or push. Events from before 0008 produced nothing (no backfill).
- Each request has exactly one fulfilment task (named after the item, assigned to its group). `service_catalog_items.tasks` (a task template list) is unused and nothing edits it: multi-step fulfilment is not built.
- A request made before 0007 whose item needs approval but has no possible approver stays `submitted`; the requester can still cancel it.
- `requested_items.answers` keeps raw answers keyed by field id; `details` is the readable snapshot. Deleting a catalogue item that has requests is blocked by its foreign key: switch it off instead.
- Child tables hold `org_id` without a foreign key to `organizations` (see ERD.md); consistency is enforced by policies and triggers.
- Article view counters are not tracked. Priority-rule edits are not re-applied to open tickets. No UI edits calendars or SLA targets.

## Applying to a Supabase project (the sequence that was used and verified on the dev project)
For a **fresh, real** project use the three-file route in `docs/DEPLOYMENT.md` section 4b instead (`setup-1/2/3` plus `bootstrap-org.sql`, no demo data). The list below is how the dev project was built, with the fictional seed.
Use a **new empty dev project**, never production data.
1. Database → Extensions: enable `pg_cron` (before step 2, or SLA breach checks are not scheduled).
2. SQL editor, one query tab each, in order: `supabase/apply-all.sql` (0001+0002), `apply-0003.sql`, `apply-0004.sql`, `apply-0005.sql`, `apply-0006.sql`, `apply-0007.sql`, `apply-0008.sql`, `apply-0009.sql`, `apply-0010.sql`, `apply-0011.sql`, `apply-0012.sql`. The editor warns about "destructive operations" because the migrations drop and recreate policies; that is expected. Don't re-run a file after a partial failure: read the error first.
3. Create the demo auth users: `SUPABASE_SERVICE_ROLE_KEY=… DEMO_PASSWORD='…' npx tsx scripts/seed-users.ts` (key and password stay in your terminal; never in a `VITE_` variable).
4. Run `supabase/seed.sql` once in the SQL editor (it is not idempotent). Then, for the sample catalogue, `supabase/seed-catalog.sql` (safe to repeat; tested twice in a row).
5. `select jobname, schedule, active from cron.job;` should list `resolve-sla-tick`.
6. Run the Security Advisor (Advisors in the dashboard) and `scripts/live-smoke.ts`.
7. Turn off public sign-ups.

Types: `npx tsx scripts/gen-types.ts` generates `src/data/database.types.ts` from the migrations (it can be replaced by `supabase gen types` once the CLI is logged in). ERD: `npm run erd`.

