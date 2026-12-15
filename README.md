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
- **Service catalog (Phase 3A):** admins configure items and form fields (text, select, date, yes/no, required or not); requesters fill in the form; the database validates every answer, numbers the request (REQ…) and keeps a snapshot of what was asked. Requests that need approval wait for the managers of the item's group (or an administrator), never the requester; approved requests become a fulfilment task for the group, and the request closes when it is done. Requesters can cancel before fulfilment starts. Rejections carry a reason the requester can read.
- **Assets (Phase 3F):** an inventory of computers, licences and network equipment. Administrators add and edit; staff assign and return; **nobody deletes** (retiring replaces it, and is final); requesters see only what they hold, as "My assets". An asset is held by at most one person, and who holds it changes only through assign and return, which keep the history. The serial field is a reference, **never a licence key**: the credential check catches `key: ...` forms but not a bare key. Not built: links between assets and incidents, relationships between assets, warranty alerts, import.
- **Reports (Phase 3E), staff only:** created and resolved per day, median time to resolve, SLA compliance by clock and priority, open backlog by group and age, and satisfaction, for a chosen date range and time zone, with a data table under every chart and a CSV of the totals (never ticket text). The numbers come from one database function that runs **with the caller's own row-level security**, so an agent's report covers only the tickets they can see and an administrator's covers the organisation. Calendar hours, not business hours; a reopened ticket counts once per resolution for SLA.
- **Attachments (Phase 3D), incidents only:** PNG, JPEG, PDF or plain text up to 10 MB, in a private bucket. Uploads go through a database function that picks the path and records the uploader; storage policies tie every object to its row, so an object is readable exactly when its row is. Files download through 60-second signed links and are never displayed inline. Everyone who can see the ticket, including the requester, can download its files (there are no internal attachments). **File contents are not scanned on the server**, the browser only checks small text files for credentials as a courtesy, and there is no delete.
- **Notifications (Phase 3C), in-app only:** a bell with an unread count and a list that opens the ticket or request. People are told when a ticket is assigned to them, replied to, resolved or reopened, when an approval needs them or is decided, when a task lands on their group, and when an SLA is at risk or breached; never about their own actions, never from internal work notes, and the text carries only the number and the event. It refreshes every 30 seconds and on window focus (no realtime channel); there is no email or push.
- **Knowledge base** with approval flow and suggestions while reporting an issue.
- **Two modes:** *live* (Supabase Auth + Postgres) and *demo* (sample data kept in the browser only, no sign-in), isolated from each other.

## Run it
```bash
npm install
npm run dev          # http://localhost:5173 : choose "Open the demo", no setup needed
```
Live mode needs a Supabase project: copy `.env.example` to `.env.local`, apply `supabase/migrations/0001`–`0012`, `seed.sql` and optionally `seed-catalog.sql`, create users with `scripts/seed-users.ts` (details in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/DATABASE.md](docs/DATABASE.md)). Turn **off** public sign-ups in the Supabase dashboard.

## Verification (what was actually run)
| | |
|---|---|
| `npm test` | **384** tests: unit, database (real PostgreSQL via PGlite) and SQL↔TypeScript SLA parity |
| `npm run e2e` | 64 browser scenarios on Chromium, Firefox and WebKit, plus an axe accessibility scan |
| `npm run e2e:prod` | the same suite against the production build behind the Vercel headers/CSP (204 passed, 0 failed in the last run; scenario 25 is a known flake and passed that time) |
| `scripts/live-smoke.ts` | 59 checks against a real Supabase dev project (all passed when run; that project has since been deleted, so they cannot currently be rerun; all pass, including notifications and the real Storage server): all passed, including 10 parallel creates, the running SLA scheduler, 12 service-catalog checks and 12 approval/fulfilment checks (migrations through 0007 applied there), among them a concurrent approve/reject race |

Limits: the database tests use PGlite with stubbed `auth`/`storage`, not Supabase itself; accessibility has had an automated scan but no screen-reader session; nothing has been deployed to Vercel yet. See [docs/TESTING.md](docs/TESTING.md).

## Not built
Business-hours resolution reports, scheduled or emailed reports, first-response time beyond the response SLA, request reports, multi-step fulfilment, email/push delivery, notification preferences and retention, calendar/SLA-target editing UI, a screen-reader pass, shadcn/ui. The phone layout scrolls the incident table sideways, so priority and status are off-screen without scrolling.

## Documentation
[Case study](docs/CASE_STUDY.md) · [ERD](docs/ERD.md) · [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Security](docs/SECURITY.md) · [SLA](docs/SLA.md) · [Workflows](docs/WORKFLOWS.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [Changelog](CHANGELOG.md)
