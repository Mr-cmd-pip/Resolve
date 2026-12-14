# Architecture

```
React SPA ── Root ─┬─ Demo mode  → demoRepo ─→ in-memory store (localStorage, isolated QueryClient)
                   └─ Live mode  → liveRepo ─→ supabase-js (publishable key + user JWT) ─→ PostgREST ─→ Postgres + RLS
UI (Shell, Queue, Detail, …) only talks to the `Repo` interface (src/data/repo.ts) through TanStack Query.
```
- **One UI, two backends.** `Repo` is the only seam. Demo and live have separate query caches; the live cache is cleared on sign-out.
- **Authority lives in Postgres.** Lifecycle, version lock (`version` must equal old+1), priority calculation/override, org isolation, work-note privacy, workflow routing (`apply_workflows`, system actor), secret rejection and audit are triggers/policies (migrations 0001–0003). The browser only sends intent; the TypeScript domain code is for UX pre-checks and for the demo.
- **SLA**: live tickets are timed by the database (migration 0004, triggers + `sla_tick()` on pg_cron); the browser only displays `ticket_slas`. Demo mode uses `src/domain/incidentSla.ts`. See docs/SLA.md.
- Service-role key is used only by `scripts/seed-users.ts`, run by the owner.

## Known limits (2C)
- Dashboard/aggregates read up to 500 open incidents client-side (flagged in the UI when truncated). Move to SQL views/RPC before large data.
- Article "helpful" counts are visible to staff/knowledge managers only (RLS), and view counts are not tracked.
- Satisfaction rating can be given once. Attachments, notifications, and an in-app audit viewer beyond the per-ticket admin panel are later phases.
- `LiveRepo` is not covered by automated tests in CI (it needs a live project): run `scripts/live-smoke.ts`.

## Tables (2D)
`Queue.tsx` uses TanStack Table v9 as a headless state/model layer only: `manualSorting`, rows come from the query (never copied into state), `features`/`columns` are module-/memo-stable. Sorting/paging/filtering happen in SQL (`order` on a whitelisted column + `range`); the table layout (`hidden`, `sort`, `pageSize`) is stored in `localStorage` per user and inside `saved_views.filters` as `{f, t}`.
