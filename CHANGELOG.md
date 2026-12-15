# Changelog
## Unreleased (Phase 2A)
- Validated schema on real PostgreSQL; found 1 blocker, 4 high-severity defects (see docs/DATABASE.md).
- Added `0002_security_hardening.sql`, `seed.sql` (2 fictional orgs), PGlite test harness, 33 DB security tests, `saved_views`.

## Phase 2B (auth)
- Supabase Auth (email+password): login, logout, session restore/refresh, password reset + set-new-password, expiry notice, loading/error/no-membership states. `src/auth/AuthProvider.tsx`, `src/ui/AuthScreens.tsx`, `src/ui/Root.tsx`.
- Profile and membership/role are read from RLS-protected tables; the client never sends or chooses a role. Sign-up creates a profile only (DB test).
- Demo mode is isolated (own store, no Supabase session) and labelled in-app.
- `scripts/seed-users.ts` (run by the owner with the service-role key) and `scripts/gen-types.ts`.

## Phase 2C (persistent data layer)
- `Repo` interface with `demoRepo` and `liveRepo` (Supabase); UI rewritten onto TanStack Query (loading/error/retry, cache invalidation, 20–30s background refresh in live mode, server-side filtering + pagination).
- Migration `0003`: server-side workflow routing with duplicate guard, system actor (null) for automated changes, DB-level credential rejection.
- Persisted: incidents, updates, assignment, priority overrides, transitions, comments, work notes, history, reopen, ratings, knowledge, saved views, per-ticket audit (admin).
- `scripts/live-smoke.ts` for verifying the live path with the demo users.

## Phase 2D (TanStack Query & Table)
- Dependency audit: `@tanstack/react-table` was **not** installed (installed now: v9, current `latest`; API differs from v8). Removed unused `react-router-dom`, `motion`, `zod`, `@types/dompurify` (dompurify ships its own types). Added `tsx` (scripts used it via npx). Re-add zod/react-hook-form with the Phase 3 dynamic forms.
- Incident table on TanStack Table: server-side sorting (number, priority, status, opened; whitelisted) and pagination (25/50/100), column visibility menu, `aria-sort` + sr-only caption, layout remembered per user and saved with saved views. Query-key includes filters, page, size and sort.
- Not done on purpose: row selection (no bulk action exists to use it), client-side filtering (server does it).
- TanStack Query was already in use (2C). Mutations stay on the small `useAct` wrapper rather than `useMutation`: it adds nothing the wrapper doesn't (busy/error + invalidate).

## Phase 2E (SLA engine)
- Calendars are IANA time-zone aware (Luxon in TS; `AT TIME ZONE` in SQL): DST, holidays, half-day exceptions. `utc_offset_minutes` dropped (was unused).
- Migration `0004`: server-side SLA engine (`ticket_slas`/`sla_events` populated by triggers), pause/resume/stop/reopen/retarget, once-only warn/breach escalation with notifications + audit, `sla_tick()` scheduled by pg_cron, backfill helper, clients locked out of the engine.
- Live UI now displays server-calculated SLA and flags stale figures; demo clock stays demo-only.
- 68 new tests (124 total) including TS↔SQL parity on shared DST/time-zone cases.
- Fixed in tests: a hand-derived London case disagreed with the engine; the engine was right.

## Phase 2F (security review)
- `0005_security_review.sql`: 16 findings fixed (survey org forgery, writable `resolved_at`/`closed_at`, assignee check on insert, draft leak via article versions, SLA clocks on closed inserts, Phase-3 tables closed to client writes, notification rewrite, asset policy, attachment path check, audit of role/config changes, storage limits and status check, `search_path` pinning, trigger/anon function privileges, throttling).
- New tests: hardening, two-organisation isolation matrix, throttling (34 new, 158 total). 16 of 33 DB checks written for the review failed on 0001–0004.
- `liveRepo` scopes every query by org. `docs/SECURITY.md`. `scripts/live-smoke.ts` adds a 10-way concurrent-create check.

## Phase 2G (end-to-end tests)
- Playwright: 20 scenarios × Chromium/Firefox/WebKit against demo mode (deterministic fixtures, traces and screenshots on failure); opt-in read-only live specs. 120/120 passed over two repeated runs.
- Fixed two defects found by the suite: demo query cache leaked between accounts; incident table overflowed horizontally on mobile.

## Phase 2H (UI/UX)
- **Kanban board** (`@dnd-kit/core`): drag by handle; invalid columns are not drop targets (rules come from the same lifecycle table the server enforces, unit-tested in `domain/board.test.ts`); moves that need data (group, hold reason, resolution) open a form instead of failing; keyboard dragging (space, arrows jump to the next *allowed* column, space) plus a "Move to" list on every card; screen-reader announcements.
- **Dialogs** on the native `<dialog>` (focus trap, Escape, focus returns to the opener, works in Safari): priority override reason, close/cancel ticket confirmation, save view, reset demo data. Browser `prompt()`/`confirm()` removed.
- Dashboard: attention tiles first (P1, SLA breaches, unassigned) and clickable, opening the filtered queue. Empty states with a way out and "Clear filters". Saved views now also restore sorting, columns and page size. SLA status moved into the ticket header. Selected comment tab is visible.
- Skip link, focus moved to the page on navigation, page titles, 40px touch targets.
- Colour contrast fixed (axe baseline), component CSS moved into the `components` layer so utility classes can override it (fixed the search icon overlapping its placeholder).
- Defects found by the new tests: dialog focus return failed in Safari; demo query cache and mobile overflow (see 2G).
- Not done: shadcn/ui (the app's own components already meet the needs; adding Radix + a generator would replace working code), dnd-kit sortable ordering within a column (the board changes status, not rank), a screen-reader pass.

## Phase 2I (deployment readiness)
- `vercel.json`: Vite build, SPA rewrite, security headers (strict CSP with no inline script/style, HSTS, frame/nosniff/referrer/permissions/COOP), immutable asset caching.
- `.env.example` (and `.gitignore` fixed so it is not ignored), favicon, Open Graph image and metadata, `ErrorBoundary`, `docs/DEPLOYMENT.md`.
- `scripts/serve-dist.mjs` serves `dist/` with those headers; `npm run e2e:prod` runs the browser suite against the production build (108 passed), including live sign-in under the CSP, headers, deep-link fallback and a no-secret-in-bundle check.
- **Not deployed:** requires the owner's Vercel account. The Git repository exists but the 2A–2I work is uncommitted.

## Documentation pass
- `docs/ERD.md` and `docs/erd/*` (Mermaid, SVG, PNG) generated from the real schema by `npm run erd`: overview plus seven domain diagrams; the generator fails if a table is not mapped to a group.
- `docs/CASE_STUDY.md` (figures reproducible from the repo; limitations stated). README rewritten with screenshots and current status.
- Corrected stale claims in README, DATABASE.md and TESTING.md (the app is connected to Supabase; all five migrations are applied to the dev project; the live path and e2e have been run).

## Phase 3A: service catalog and request submission
- Migration `0006_service_catalog.sql` (+ `apply-0006.sql`, `seed-catalog.sql`): configurable items and form fields, `submit_request` RPC with server-side validation, per-organisation request numbers, snapshot of questions and answers, audit, atomic throttle. **Fixes a gap in the deployed schema: `service_requests` was writable by clients (forged numbers, any agent could rewrite or close any request).**
- UI: service catalog grouped by category with dynamic forms, My/All requests, admin editor for items and fields; same rules in demo mode (shared validator `src/domain/catalog.ts`).
- Tests: 77 new unit/database tests (239 total), 6 new browser scenarios (37), catalog screens added to the axe scan, 12 live-smoke checks, all passed on the dev project after 0006 and the seed were applied.
- Found and fixed while testing: a CHECK that NULL satisfied; an editor that showed stale fields after adding one.
- Not in this phase: approvals, fulfilment tasks, notifications, attachments (3B–3D).

## Phase 3B: approvals and fulfilment
- Migration `0007_approvals_fulfilment.sql` (+ `apply-0007.sql`): requests are routed at submission: no approval needed → a fulfilment task for the item's group; approval needed → approvals for the managers of that group, else administrators, never the requester; nobody eligible → the request is refused (fail closed). `decide_approval`, `set_task_status`, `cancel_request` are the only ways to change them; a trigger enforces the request, approval and task lifecycles whoever writes. First decision wins; the others are withdrawn. A rejection reason is copied to the request so the requester can read it. Existing `submitted` requests are routed by the migration itself.
- UI: Requests workspace with tabs (requests, approvals, tasks) for staff, status and rejection reason and Cancel for requesters; same rules in demo mode (`src/domain/requestLifecycle.ts`).
- Tests: 38 new unit/database tests (277 total), 6 new browser scenarios (43), approvals and tasks screens in the axe scan, 12 new live-smoke checks, all passed on the dev project after 0007 was applied, including a concurrent approve/reject race.
- Found and fixed while testing: a NULL in an authorization check that would have let another organisation's administrator move a task; a column/variable name clash in SQL; reject/cancel dialogs that showed server errors outside the dialog.
- Not in this phase: notifications (3C), attachments (3D), multi-step fulfilment.

## Phase 3C: notifications (in-app)
- Migration `0008_notifications.sql` (+ `apply-0008.sql`): `notify()` is the single writer; AFTER triggers notify on assignment, public replies (not work notes), resolve/reopen, approval needed, request decided or closed, and new tasks for a group. Never the actor, never a non-member, text limited to number and event. No backfill.
- UI: bell with unread count (accessible name carries the count; not a live region), notifications page with mark read / mark all read, links into the ticket or the right Requests tab; refresh every 30 s and on focus. Demo mode mirrors the events, and raises SLA notifications when the demo clock is moved.
- Tests: 22 new unit/database tests (299 total), 5 new browser scenarios (48), bell and page in the axe scan, 9 new live-smoke checks, all passing on the live dev project.
- Limits: in-app only (no email/push), no retention, no preferences, up to 30 s late, no realtime.
- Doc fix: the README had said migrations `0001`–`0005` since Phase 3A.

## Phase 3D: attachments (incidents)
- Migration `0009_attachments.sql` (+ `apply-0009.sql`): `begin_attachment()` is the only way to create a row (server-chosen path, type/size/name/credential checks, 30 per hour); clients can no longer write `incident_attachments`; storage policies tie each object to its row and uploader, so an object is readable exactly when its row is. Fixes a gap where rows and objects were unrelated and client-chosen.
- UI: Attachments panel on the ticket (upload, list, download via 60-second signed link, never inline). Demo mode keeps metadata only; bytes are lost on reload.
- Tests: 17 new unit/database tests (316 total), 3 new browser scenarios (51), 11 new live-smoke checks against the real Storage server, all passing (59 total). Three older hardening tests rewritten on purpose.
- Limits: contents not scanned server-side, no internal attachments, no delete, no request attachments, Storage limits only verifiable live.

## Phase 3E: reports (staff)
- Migration `0010_reports.sql` (+ `apply-0010.sql`): `report_summary()`, one security-invoker function, so every figure respects the caller's own row-level security. Volume per day, median time to resolve, SLA compliance (clocks stopped in the range, by priority), open backlog by group and age, satisfaction. Range up to 366 days, day buckets in a named time zone.
- UI: Reports page from the dashboard, with a data table under every chart, an agent-scope label and a CSV of totals only (formula-safe). Demo mode builds the same report from its store and says plainly which parts it cannot supply (no response-clock history).
- Tests: 18 new unit/database tests (334 total), 4 browser scenarios (55), reports in the axe scan, 7 read-only live checks.
- Limits: calendar hours not business hours, no scheduled or emailed reports, untested at large volumes.

## Phase 3F: assets
- Migration `0011_assets.sql` (+ `apply-0011.sql`): fixes the unlocked asset tables (any agent could write or delete any asset), adds the status rules, one open assignment per asset, `assign_asset` / `return_asset`, audit, and a holder-must-still-be-a-member read rule. Repairs old free-text statuses.
- UI: Assets page (staff: filter, assign, return; administrators: add, edit, retire) from the dashboard, and "My assets" for requesters from My tickets. Demo mode mirrors the rules with four fictional assets.
- Tests: 16 new unit/database tests (350 total), 4 browser scenarios (59), assets in the axe scan, 11 live-smoke checks that create no tickets.
- Limits: no delete, no incident links, no relationships, no warranty alerts, no import; a bare licence key is not detected.
- Docs fix: README and CASE_STUDY had claimed the asset tables were locked against client writes; they were not.

## UI refresh
- Restyled through the theme: the blue and slate scales are redefined as a deep teal and a cool green-grey, set in IBM Plex Sans (bundled, so the CSP is unchanged), with equal-width digits in tables.
- Ticket rows get an SLA urgency edge (amber at risk, red breached; the chip still says it in words). The dashboard opens with "Needs you next", ordered by closeness to breaching, and the seven cards became one strip. Desktop navigation shows labels.
- Fixed unreadable chart tooltips in dark mode (found by the accessibility scan). The staff-screens accessibility test got a 120 s limit (it takes about 30 s alone).

## Phase 4 (people and groups)
- Migration `0012_people.sql` (+ `apply-0012.sql`, and the fresh-project setup files regenerated): `add_member`, `set_member_role`, `remove_member` are the only way to change memberships (direct writes revoked); each refuses on yourself, across organisations, and while the person holds open incidents, assets or pending approvals; a demotion also removes group places; only staff can join groups; taking someone out of a group is refused while tickets are assigned to them there; group names are checked.
- Found and fixed: a removed member kept read access to their incidents, status history, service requests and notifications, and could still reopen, cancel and begin uploads (every version before 0012).
- UI: People screen (dashboard button for administrators and group managers): roles saved with their own button, add, remove with confirmation, groups. Demo mode mirrors the rules (Nina Ortiz is a demo account you can add). A removed demo person is no longer offered at sign-in.
- Tests: 17 new unit/database tests (372 total), 4 browser scenarios (63), People in the axe scan, 10 new live-smoke checks (never run: the dev project was deleted before they could be). Dev browser run: 190 passed, 5 load timeouts that pass alone; production run: 204 passed, 0 failed.
- Not built: invite by email (needs a server function with the service key), deleting groups from the screen. Concurrency between two administrators is protected by a lock but not tested.

- Applied `0012` directly to the live project (no staging project was left), verified by read-only queries afterwards. See DEPLOYMENT.md.

## Phase 4b (invite by email)
- Edge Function `supabase/functions/invite-member` (not deployed by this change): checks the caller's token, runs `add_member` with the caller's own session (so the administrator check and audit are the database's), emails an invitation only when no account exists, then adds the new account; deletes it again if that fails. Fixed redirect, 10 additions per administrator per hour, identical "not available" answers.
- App: People, Add person gets "Send an invitation if they have no account yet" (on by default on a live project; the demo creates the person and sends nothing). An invitation link opens the set-password screen first.
- Tests: 12 new unit tests (384 total), scenario 64 (64 in all). The review caught that the cleanup could have deleted another organisation's pending invitation account; the function now checks for an existing account first and only deletes one it created. Not testable here: delivery, the link, the deployed function. Needs a custom SMTP provider before anyone outside your Supabase team can be invited.
