# Resolve — IT service desk

An IT service management app (incidents, assignment groups, SLA clocks, knowledge base) in the spirit of ServiceNow, Jira Service Management and Freshservice. A **portfolio project**: it has no real users or customers, and all data is fictional. Its point is the engineering: rules that matter (lifecycle, privacy, tenant isolation, SLA timing) are enforced **in the database**, then tested.

![Service desk dashboard](docs/img/dashboard.png)

| Kanban board with lifecycle rules | Ticket page | Phone |
|---|---|---|
| ![Board](docs/img/board.png) | ![Ticket](docs/img/ticket.png) | ![Mobile](docs/img/mobile.png) |

## What works
- **Incident lifecycle:** new → assigned → in progress → on hold → resolved → closed (and cancelled), with required fields per step, a 7-day reopen window and an optimistic version lock. Enforced by Postgres triggers; the UI mirrors it.
- **Priority** from an impact × urgency matrix, calculated by the server, with audited overrides that need a reason.
- **Roles:** requester, agent, group manager, admin, knowledge manager. Requesters see only their tickets and never internal work notes. Two organisations are isolated from each other by row-level security.
- **SLA engine:** business-hours clocks with IANA time zones, holidays and half days, pause/resume, reopen, priority changes, warn/breach notifications once each, run by `pg_cron` every minute. Cross-checked against a TypeScript implementation on shared DST cases.
- **Workflow rules** (auto-routing), **credential rejection** (tickets can't store passwords or keys), audit log, per-user throttling.
- **UI:** sortable/pageable incident table, saved views, Kanban board (drag with the mouse, keyboard, or a "Move to" list; invalid moves are not offered), accessible dialogs, light/dark theme, responsive.
- **Service catalog (Phase 3A):** admins configure items and form fields (text, select, date, yes/no, required or not); requesters fill in the form; the database validates every answer, numbers the request (REQ…) and keeps a snapshot of what was asked. Approvals and fulfilment are not built: a request stays "submitted".
- **Knowledge base** with approval flow and suggestions while reporting an issue.
- **Two modes:** *live* (Supabase Auth + Postgres) and *demo* (sample data kept in the browser only, no sign-in), isolated from each other.

## Run it
```bash
npm install
npm run dev          # http://localhost:5173 : choose "Open the demo", no setup needed
```
Live mode needs a Supabase project: copy `.env.example` to `.env.local`, apply `supabase/migrations/0001`–`0005` and `seed.sql`, create users with `scripts/seed-users.ts` (details in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/DATABASE.md](docs/DATABASE.md)). Turn **off** public sign-ups in the Supabase dashboard.

## Verification (what was actually run)
| | |
|---|---|
| `npm test` | **239** tests: unit, database (real PostgreSQL via PGlite) and SQL↔TypeScript SLA parity |
| `npm run e2e` | 37 browser scenarios on Chromium, Firefox and WebKit, plus an axe accessibility scan |
| `npm run e2e:prod` | the same suite against the production build behind the Vercel headers/CSP (126 passed) |
| `scripts/live-smoke.ts` | 16 checks against a real Supabase dev project: all passed, including 10 parallel creates and the running SLA scheduler |

Limits: the database tests use PGlite with stubbed `auth`/`storage`, not Supabase itself; the catalog is verified in demo mode, the database tests and the browser suite, but migration 0006 has not yet been run against a live Supabase project; accessibility has had an automated scan but no screen-reader session; nothing has been deployed to Vercel yet. See [docs/TESTING.md](docs/TESTING.md).

## Not built
Request approvals and fulfilment tasks, notification centre, file-upload UI, reports beyond the dashboard, asset management (the schema exists, client writes to those tables are deliberately closed until they are rebuilt), calendar/SLA-target editing UI, a screen-reader pass, shadcn/ui. The phone layout scrolls the incident table sideways, so priority and status are off-screen without scrolling.

## Documentation
[Case study](docs/CASE_STUDY.md) · [ERD](docs/ERD.md) · [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Security](docs/SECURITY.md) · [SLA](docs/SLA.md) · [Workflows](docs/WORKFLOWS.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [Changelog](CHANGELOG.md)
