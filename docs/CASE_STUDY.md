# Case study: Resolve, an IT service desk where the database enforces the rules

> **Status and honesty note.** Resolve is a portfolio project. It has had no real users, no production traffic and no customers, and all data is fictional. Every number below was produced by a command in this repository (listed at the end); nothing is an estimate of business impact.

## 1. The problem

IT service desks (ServiceNow, Jira Service Management, Freshservice) look simple (a ticket queue) but depend on rules that are easy to get subtly wrong: who may see which ticket, which status changes are legal, what a "business-hours" deadline means across time zones and holidays, and what must be recorded for audit. The goal was a credible small-scale version where those rules are **correct and provable**, not just plausible in the UI.

## 2. Scope

Incident lifecycle, assignment groups, requester portal, priority matrix, SLA monitoring, knowledge base, role-based access, two isolated organisations. Built in phases: MVP → real backend and auth → SLA engine → security review → browser tests → UI refinement → deployment readiness. Service catalog, approvals, notifications, attachments, reports and assets were scoped as a later phase and are **not built** (their tables exist, locked against client writes).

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
| **Live smoke test** | Everything passed once the data existed. One failure was a bug in the check itself (it read a field that does not exist), fixed before reporting. |

Mistakes in the tests themselves were also found and corrected, including a hand-derived London DST expectation (the engine was right, the arithmetic wrong) and a test helper that leaked the previous user's identity into "trusted" operations. Corrections are recorded in [CHANGELOG.md](../CHANGELOG.md) and [SECURITY.md](SECURITY.md).

## 5. By the numbers (all reproducible)

| | |
|---|---|
| Schema | 36 tables, 55 foreign keys, 63 RLS policies, 24 triggers; 5 migrations (~870 lines of SQL) |
| Tests | **162** unit and database tests: 54 unit (domain, SLA time zones, board rules, demo store) and 108 database (security 40, SLA 34, hardening 22, isolation 7, throttling 5) |
| Browser | 20 brief scenarios + 11 UX scenarios on Chromium, Firefox and WebKit, an axe-core scan of every main screen in two themes, and 9 production-build checks: **108 passed** against the production build; 9 live specs against a real project, all passed |
| Live | 16 smoke checks against a Supabase dev project, all passed, including 10 concurrent creates with unique numbers and a verified running SLA scheduler |
| Code | roughly 2,000 lines of TypeScript in `src/` (including unit tests), 730 lines of database tests, 530 lines of browser tests |

## 6. Limitations (stated plainly)

- Not deployed anywhere; deployment files and instructions are ready and verified locally, but they have not been run on Vercel.
- No real users or data; demo accounts share a password and are for a dev project only.
- Database tests do not run on Supabase itself; storage policies are tested only in the stand-in and there is no upload screen.
- No screen-reader session; automated accessibility scanning catches only part of the problems.
- Phase 3 (catalog, approvals, notifications, attachments, reports, assets) is not built; there is no UI for editing calendars or SLA targets; the phone layout scrolls the incident table sideways; ordering within a Kanban column is not supported.
- Throttling counts then inserts, so a parallel burst can overshoot slightly.

## 7. Next steps

1. Deploy it and run the checklist in [DEPLOYMENT.md](DEPLOYMENT.md) against the real URL.
2. Replace the denormalised `org_id` pattern with composite foreign keys.
3. Run the database tests against a local Supabase stack (real `auth` and `storage`) in CI, plus a concurrency test.
4. Build the service catalog and approvals on the same pattern: tests first, then triggers and policies.
5. Do a VoiceOver / NVDA pass on the board and dialogs.

## 8. Reproduce the evidence

```bash
npm test                 # 162 tests
npm run e2e              # browser scenarios, 3 browsers
npm run e2e:prod         # same suite against the production build + headers
npm run erd              # regenerates docs/ERD.md from the migrations
DEMO_PASSWORD=… npx tsx --env-file=.env.local scripts/live-smoke.ts   # needs a Supabase dev project
```

See also: [Architecture](ARCHITECTURE.md) · [Database](DATABASE.md) · [Security](SECURITY.md) · [SLA](SLA.md) · [Testing](TESTING.md) · [ERD](ERD.md)
