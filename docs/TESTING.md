# Testing

| Command | What |
|---|---|
| `npm test` | all unit + DB tests (316) |
| `npm run test:db` | database integration only |

- `src/domain/*.test.ts`, `src/data/store.test.ts`: pure logic, SLA time-zone cases, board rules and the demo store (54).
- `supabase/tests/security.test.ts` (40; 33 at the Phase 2A baseline): runs migrations + seed on **PGlite (real PostgreSQL compiled to WASM)** with stand-ins for Supabase's `auth`/`storage` schemas (`bootstrap.sql`) and role switching (`authenticated`/`anon` + `request.jwt.claim.sub`). Two fictional orgs.
- Covers: org isolation, requester/agent/group visibility, work-note privacy, role escalation, TRUNCATE/audit immutability, SECURITY DEFINER hygiene, DB lifecycle rules, version conflicts, priority override + audit, reopen window, numbering, knowledge publishing, DB↔TS transition parity.
- Limits: this is not Supabase (no PostgREST/GoTrue/Storage/real `auth` schema, single connection, no concurrency). Re-run equivalent checks against a Supabase dev project before trusting production.
- Baseline: against `0001` alone, 15 of these 33 tests fail (see DATABASE.md).

- `supabase/tests/hardening.test.ts` (22): function/table exposure allowlists, group-scope least privilege, data-integrity findings from the 2F review, privileged-change audit, storage policies, no service-role key in `src/`. Baseline against 0001–0004: most of its checks failed (see docs/SECURITY.md).
- `supabase/tests/catalog.test.ts` (49, Phase 3A): direct request writes closed, `submit_request`, the 27 shared answer cases (`src/domain/catalogCases.ts`, also run against the TypeScript validator in `src/domain/catalog.test.ts`), visibility, admin-only configuration, cross-org field injection, throttle, audit, `seed-catalog.sql` idempotence. Baseline on 0005: 44 of 49 fail (see SECURITY.md).
- `supabase/tests/fulfillment.test.ts` (30, Phase 3B): routing, approver selection, decisions, first-decision-wins, tasks, cancel, direct writes closed, lifecycle trigger and TS parity for every state pair, audit, and **applying 0007 to a database that already holds 0006-era requests** (the path the live apply takes). `src/domain/requestLifecycle.test.ts` (8) covers the TypeScript side. Baseline on 0006: 29 of 30 fail (the machinery did not exist).
- `supabase/tests/attachments.test.ts` (14, Phase 3D) with `src/domain/attachments.test.ts` (3): the begin-upload rules (type, size, name, credentials, closed ticket, throttle), that you can begin an upload on exactly the tickets you can read, and the invariant that **an object is readable if and only if its row is**. Baseline on 0008: 8 of 14 failed and 6 did not run. Three older `hardening.test.ts` storage and attachment tests were rewritten on purpose because they asserted client-written rows and client-chosen paths. **Not provable in the test database:** the Storage server's own size and Content-Type limits, signed links, and real uploads; those are the attachment checks in `scripts/live-smoke.ts`, which need migration 0009 and are not run until you apply it.
- `supabase/tests/notifications.test.ts` (19, Phase 3C) with `src/domain/notifications.test.ts` (3): who is told about what, who is not (actor, work notes, other organisations), bodies free of user text, the invariant that **every notification points at something its recipient can open**, privacy of reads and writes, and applying 0008 over existing history creates nothing. Baseline on 0007: 14 of 19 fail; the other 5 are "nobody is notified" checks that pass trivially before the triggers exist.
- `supabase/tests/isolation.test.ts` (7): two-organisation read/write matrix over every table.
- `supabase/tests/ratelimit.test.ts` (5): per-user throttling and gap-free, unique numbering after rollback.
`UP_TO=0004_sla_engine.sql npx vitest run supabase/tests/hardening.test.ts` re-runs the review against the older migrations.
- `supabase/tests/sla.test.ts` (34): SQL↔TypeScript **parity** on every shared calendar case (DST gaps/overlaps, Singapore/Manila/London/New York/Sydney, holidays, half-days), calendar validation, clock lifecycle (response stop rules, hold pause/resume, reassignment, reopen, priority retarget), deterministic breach/escalation with an injected clock (warn once, breach once, notifications, audit), weekends, pause across days, privileges and visibility.
- `src/domain/sla.tz.test.ts`: the same cases against the TypeScript engine.

## End-to-end (Playwright)

`npm run e2e` runs the 20 scenarios from the brief (`itsm.spec.ts`) plus UX specs for the board, dialogs and navigation (`ux.spec.ts`, 11 scenarios) on Chromium, Firefox and WebKit, and an axe-core accessibility scan (`a11y.spec.ts`, Chromium, light and dark theme). Traces and screenshots are kept for failures (`test-results/`, `npm run e2e:report`).

- **Environment:** the app's *demo mode* (fictional Acme data). Each test gets a fresh browser context, so the seed is identical every time (fixed clock 2026-12-14). No test touches Supabase, so nothing destructive can reach a real database.
- **Scenarios** (`e2e/itsm.spec.ts`, numbered as in the brief): requester login · incident submission · knowledge suggestions · credential detection · agent login · filtering · group assignment · agent assignment · priority override · lifecycle validation · public comments · private work notes · resolution · reopen · satisfaction rating · persistence after refresh · unauthorised access · isolation · mobile navigation · error recovery.
- **Live specs** (`e2e/live.spec.ts`, opt-in, read-only): wrong password, Globex requester sees no Acme tickets, Acme requester has no staff navigation. `E2E_LIVE=1 DEMO_PASSWORD='…' npx playwright test e2e/live.spec.ts`. They need the seeded demo users and are skipped otherwise. **Run against the dev project: 9/9 passed** on the dev server and on the production build.
- **What the e2e suite does not prove:**
  - It exercises the demo store, not Supabase. Authorisation is proven by the database tests; the live specs are the only browser-level check of it.
  - Scenario 17 adapts to the app: there is no URL router (views are in-memory state), so "unauthorised route access" means unknown URLs show no data, requesters have no staff pages, and search cannot reach another requester's ticket.
  - Scenario 18 covers requester-to-requester isolation in demo mode. Cross-organisation isolation is in `isolation.test.ts` and the live spec.
  - Reopen-window expiry (7 days) and optimistic-lock conflicts need a second session or a moved clock; they are covered by the DB tests, not e2e.

Bugs the suite found while it was being written: the demo query cache was shared between accounts (one persona's cached ticket, including work notes, could be shown to the next), and the incident table made the page scroll sideways on phones. Both fixed.

### Accessibility checks (Phase 2H)
- `a11y.spec.ts` scans every main screen (sign-in, requester screens, dashboard, table, board, ticket page, and the board and priority dialogs) against WCAG 2.1 A/AA with axe-core, in light and dark theme. Baseline before 2H: colour-contrast failures (P2 badge, secondary grey text in dark mode). Now zero violations.
- **Limits:** automated scanning catches only part of the possible problems. Keyboard behaviour is covered by specific tests (dialog focus return, skip link, focus moved to the page on navigation, keyboard board moves). **No screen-reader session (VoiceOver/NVDA) has been done**; do one before claiming accessibility.

### Production build (Phase 2I)
`npm run e2e:prod` builds, serves `dist/` with `vercel.json`'s headers and rewrite (`scripts/serve-dist.mjs`) and runs the whole browser suite plus `e2e/prod.spec.ts`: the headers are present, no CSP violation occurs across dashboard, board, dialogs and ticket page, deep links fall back to the app, assets are immutable, and the bundle holds no secret key or JWT. Verified that the violation detector can fire. It cannot prove Vercel itself applies the file; check the response headers after deploying (docs/DEPLOYMENT.md).
