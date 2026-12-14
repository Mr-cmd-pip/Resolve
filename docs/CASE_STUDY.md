# Case study: Resolve, an IT service desk where the database enforces the rules

> **Status and honesty note.** Resolve is a portfolio project. It has had no real users, no production traffic and no customers, and all data is fictional. Every number below was produced by a command in this repository (listed at the end); nothing is an estimate of business impact.

## 1. The problem

IT service desks (ServiceNow, Jira Service Management, Freshservice) look simple (a ticket queue) but depend on rules that are easy to get subtly wrong: who may see which ticket, which status changes are legal, what a "business-hours" deadline means across time zones and holidays, and what must be recorded for audit. The goal was a credible small-scale version where those rules are **correct and provable**, not just plausible in the UI.

## 2. Scope

Incident lifecycle, assignment groups, requester portal, priority matrix, SLA monitoring, knowledge base, role-based access, two isolated organisations. Built in phases: MVP → real backend and auth → SLA engine → security review → browser tests → UI refinement → deployment readiness. The service catalog and request submission (Phase 3A), then approvals and fulfilment (Phase 3B) notifications (Phase 3C), incident attachments (Phase 3D) and reports (Phase 3E), came last, built the same way as the security review. Asset management (Phase 3F) is the last piece of the brief. Its tables existed from the first migration, but the review found they were **not** locked down (see the findings table).

**Stack:** React, Vite, TypeScript, Tailwind v4, Supabase (Postgres, Auth, Storage), TanStack Query and Table, dnd-kit, Recharts, Vitest, Playwright, axe-core, Vercel.

## 3. Key decisions and their trade-offs

**The database is the authority, the UI is a convenience.** Lifecycle transitions, required fields, the version lock, priority calculation, work-note privacy, tenant isolation, SLA clocks and credential rejection live in Postgres (row-level security, triggers, privileges). A modified client cannot bypass them. *Cost:* more SQL and a harder test setup; rules exist twice (SQL and TypeScript for instant UI feedback), so parity tests compare them.

**One UI, two backends.** A `Repo` interface has a Supabase implementation and a demo implementation (sample data in the browser, no sign-in). That makes the app reviewable with no setup. *Cost:* two implementations to keep in step, and demo mode needed its own isolation (separate cache, labelled banner) so it can never show live data.

**SLA timing computed in SQL, cross-checked against TypeScript.** Calendars use IANA time zones, per-day windows, holidays and half days; clocks fold an event log (start, pause, resume, stop) into elapsed business minutes; a `pg_cron` job re-evaluates every minute so breaches are detected on idle tickets. The TypeScript copy serves the demo, and shared deterministic cases (Singapore, Manila, London, New York, Sydney, DST gaps and overlaps) must produce identical results in both. *Cost:* DST edge behaviour differs by up to an hour in the repeated fall-back hour between the two engines; the database wins and the difference is documented.

**A real PostgreSQL for tests, not mocks.** Database tests run migrations and seed data in PGlite (PostgreSQL compiled to WASM) and switch roles like Supabase does. *Cost:* it is not Supabase: auth and storage are stubbed, there is one connection, so concurrency is not testable there; that gap is closed separately by a smoke test against a real project.

**Tenant column without a foreign key (known trade-off).** Child tables carry a denormalised `org_id` used by row-level security, with no foreign key to `organizations`; consistency is enforced by policies and triggers and tested, not structurally. A composite foreign key would be stronger and is listed as a future improvement ([ERD.md](ERD.md)).

## 4. What the testing found

Writing tests against the first version of each layer, before fixing it, was the most productive habit in the project. All of the following were real defects, found and fixed:

| Stage | Result before fixing |
|---|---|
| **Database baseline** (migration 0001, 33 tests) | **15 failed.** One blocker: *no user could create an incident* (the numbering trigger was blocked by row-level security on its own counter). Four high-severity: the version lock could be bypassed by omitting a column; lifecycle rules existed only in the browser; `TRUNCATE` was granted to every signed-in user; any client could call the ticket-number function for any organisation. |
| **Security review** (migrations 0001–0004, 33 new checks) | **16 failed.** Examples: a survey could be filed under another organisation and then read by that organisation's staff; clients could rewrite `resolved_at`; staff could assign a new ticket to a non-member; agents could read other people's draft articles through the versions table; tickets inserted as already-closed ran SLA clocks and would have triggered escalations; helper and trigger functions were callable through the API; definer functions lacked `pg_temp` in `search_path`. |
| **Browser tests** | The demo's query cache was shared between accounts, so one person's cached ticket, including internal work notes, could be shown to the next account that signed in. The incident table made the whole page scroll sideways on phones (screen-reader-only text outside its scroll container). |
| **Accessibility and cross-browser tests** | Colour-contrast failures in light and dark themes (axe-core); dialogs did not return focus to their opener in Safari, which does not focus buttons on click. |
| **Service catalog (Phase 3A)** | **44 of 49 new checks failed on the deployed schema**, mostly because the submission function did not exist yet. One gap was real and had been missed by my own security review: `service_requests` was still writable by clients, so a requester could insert a request with a forged number and any agent could reassign or close any request (confirmed by running it). My own tests also caught a `CHECK` that NULL satisfies (a select field with no options got through) and, in the browser suite, an editor that showed stale data after adding a field. |
| **Approvals and fulfilment (Phase 3B)** | 29 of 30 new checks failed on 0006 (nothing existed yet). The test that mattered caught a flaw in my own first draft: in `set_task_status` a user with no role in the organisation made `auth_role()` return NULL, the guard condition became NULL, and `IF NULL` does not raise, so **an administrator of another organisation could have moved this organisation's task**. Users inside the organisation were not affected. Fixed with an explicit `coalesce` before anything was applied, and the other new guards were re-read for the same pattern. |
| **Notifications (Phase 3C)** | 14 of 19 new checks failed on 0007; the other 5 were "nobody is told" checks that pass trivially before the triggers exist. The tests found **no security defect** in the migration; their value was the invariant that every notification points at something its recipient can open, and the negative cases (work notes, the actor, other organisations, no user text in the body). One surprise was a test artefact: the seed script fires the new triggers when it runs after the migrations, which polluted counts until the test cleared the table; the live project is unaffected because it was seeded earlier. |
| **Attachments (Phase 3D)** | The review found that since the MVP any user who could see a ticket could insert any attachment row and upload any object under its folder, so rows and objects were unrelated (evidence: the three older hardening assertions that had to be rewritten). The new tests ran 8 failing against 0008, and the 6 tests about objects following their rows could not run at all. Fixed by a function that is the only way to create a row, plus storage policies that tie each object to its row. Honest limit: the Storage server's size and type limits cannot be reproduced in the test database; they are checked live, and passed. |
| **Reports (Phase 3E)** | 12 of 12 new checks failed on 0009 (the function did not exist). The design decision was how to compute totals without bypassing row-level security: a plain view, a definer function or a materialized view would each have shown every user the whole organisation, so reports are one security-invoker function and the test asserts every total equals a plain select by the same person. A fixture mistake was the only other surprise: the seed's own tickets are dated today and polluted every count until the test cleared them. |
| **Assets (Phase 3F)** | Earlier versions of this case study and the README claimed the asset tables were "locked against client writes". That was wrong, and nobody had tested it. Reading the policies showed the lock covered `asset_assignments` only: any agent could insert, update or **delete** any asset, a delete cascaded away the assignment history, status was free text, two people could hold one asset, and a holder kept read access after leaving the organisation. 12 of 13 new tests failed against 0010. Fixed by locking writes, a guard trigger, one open assignment per asset, and assign and return functions that check the caller's role in the asset's own organisation (the same NULL-role trap found in 3B). |
| **People (Phase 4)** | A test that removed a person and counted what they could still read found that, in every earlier version, someone removed from the organisation kept their tickets, history, requests and notifications and could still reopen, cancel and start an upload, because the policies and three functions asked only "did I raise it?". The same review found administrators could write memberships directly (so a person could be removed while holding open work), requesters could be put in groups and so assigned tickets, and removing someone from a group hid tickets assigned to them. My own first version also let two administrators demote each other at the same instant, leaving nobody in charge; that needed a row lock the single-connection test engine cannot exercise. Review before the screen was built, not after. |
| **Live smoke test** | Everything passed once the data existed. One failure was a bug in the check itself (it read a field that does not exist), fixed before reporting. |

Mistakes in the tests themselves were also found and corrected, including a hand-derived London DST expectation (the engine was right, the arithmetic wrong) and a test helper that leaked the previous user's identity into "trusted" operations. Corrections are recorded in [CHANGELOG.md](../CHANGELOG.md) and [SECURITY.md](SECURITY.md).

## 5. By the numbers (all reproducible)

| | |
|---|---|
| Schema | 37 tables, 56 foreign keys, 59 RLS policies, 45 triggers; 12 migrations |
| Tests | **372** unit and database tests: 108 unit (domain, SLA time zones, board rules, catalog validation, request lifecycle, demo store) and 264 database (people 14, bootstrap 5, assets 13, reports 12, attachments 14, notifications 19, fulfilment 30, catalog 49, security 40, SLA 34, hardening 22, isolation 7, throttling 5) |
| Browser | 63 scenarios (20 from the brief, 11 UX, 6 catalog, 6 approvals, 5 notifications, 3 attachments, 4 reports, 4 assets, 4 people) on Chromium, Firefox and WebKit, plus an axe-core scan of every main screen in two themes: **204 passed, 0 failed** against the production build (the dev run before it had 5 load timeouts that pass alone) with the Vercel headers and CSP; 9 live specs against a real project passed earlier (before the catalog) |
| Live | 39 smoke checks against a Supabase dev project, all passed (15 incident and SLA checks, 12 service-catalog checks, 12 approval and fulfilment checks), including 10 concurrent creates with unique numbers and a verified running SLA scheduler |
| Code | roughly 2,000 lines of TypeScript in `src/` (including unit tests), 730 lines of database tests, 530 lines of browser tests |

## 6. Limitations (stated plainly)

- Not deployed anywhere; deployment files and instructions are ready and verified locally, but they have not been run on Vercel.
- No real users or data; demo accounts share a password and are for a dev project only.
- Database tests do not run on Supabase itself; storage policies are tested only in the stand-in and there is no upload screen.
- No screen-reader session; automated accessibility scanning catches only part of the problems.
- Phase 3A (catalog and request submission) is verified in the test database, the browser and the live dev project. Phase 3B (approvals and fulfilment) is verified in the test database (including applying its migration over existing requests), in the browser and on the live dev project (including one concurrent approve/reject race). In-app notifications (Phase 3C) are verified in the test database and the browser, not yet on the live project, and are in-app only with no retention or preferences. Attachments (Phase 3D) are verified in the test database, the browser and the live dev project (Storage limits and cross-user reads included); contents are never scanned server-side, there are no internal attachments and no delete. Reports (Phase 3E) are verified in the test database and the browser, not yet live, and untested at large volumes. Assets (Phase 3F) are verified in the test database and the browser, not yet live; they have no links to incidents, no relationships and no warranty alerts. Fulfilment is one task per request; there is no UI for editing calendars or SLA targets; the phone layout scrolls the incident table sideways; ordering within a Kanban column is not supported.
- Throttling counts then inserts, so a parallel burst can overshoot slightly.

## 7. Next steps

1. Apply migration 0012 to the dev and live projects, run the live smoke test, then try uploads and the People screen on the deployed site under the production headers (uploads have never been tried there).
2. Replace the denormalised `org_id` pattern with composite foreign keys.
3. Run the database tests against a local Supabase stack (real `auth` and `storage`) in CI, plus concurrency tests (including two administrators changing each other at once).
4. Invite people by email: a small server function holding the service key, which checks the caller is an administrator first. Not built; today a login is created in Supabase and then given a role in the People screen.
5. Do a VoiceOver / NVDA pass on the board and dialogs.

## 8. Reproduce the evidence

```bash
npm test                 # 372 tests
npm run e2e              # browser scenarios, 3 browsers
npm run e2e:prod         # same suite against the production build + headers
npm run erd              # regenerates docs/ERD.md from the migrations
DEMO_PASSWORD=… npx tsx --env-file=.env.local scripts/live-smoke.ts   # needs a Supabase dev project
```

See also: [Architecture](ARCHITECTURE.md) · [Database](DATABASE.md) · [Security](SECURITY.md) · [SLA](SLA.md) · [Testing](TESTING.md) · [ERD](ERD.md)
