# Resolve — IT service desk (MVP)

Incident lifecycle, assignment groups, requester portal, priority matrix, business-hour SLA monitoring, knowledge base.
Fictional org "Acme Corp" with 8 demo accounts (pick one on the login screen; there are no passwords).

```
npm install
npm run dev      # http://localhost:5173
npm run e2e      # 20 browser scenarios x 3 browsers (demo mode)
npm test         # 162 unit + database tests (unit + database + SQL/TS SLA parity)
npm run build
```

## Sign-in
Live accounts use Supabase Auth (`.env.local`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`). Users are provisioned by an admin (see `scripts/seed-users.ts`); there is no self-signup UI. **Turn off public sign-ups** in the dashboard (Auth → Sign In / Providers → Email). After sign-in, live accounts currently reach an account page only; incident data is wired in Phase 2C. The login page also offers a clearly labelled, isolated **demo mode** (local data, no database access).

## What is real and what is not
- **Domain logic** (`src/domain`): priority matrix + audited override, lifecycle validation, SLA engine, workflow engine. Tested.
- **UI runs on an in-memory demo store** (`src/data/store.ts`, saved to localStorage) that enforces the same rules. It is **not connected to Supabase**.
- **`supabase/migrations/`** `0001` + `0002`: 36 tables, RLS, numbering, version lock, DB-enforced lifecycle, audit. **Executed and tested on real PostgreSQL (PGlite)**, 33 security tests: see `docs/DATABASE.md`. **Not yet applied to a hosted Supabase project**; the app still does not use it.

## Not built (from the brief)
Service catalog / requests / approvals / fulfillment UI, assets UI, notifications, reports beyond the dashboard, Edge Functions (server-side workflows, SLA ticker, rate limiting), file upload UI, shadcn/ui, dnd-kit (board is read-only: moves need required fields), TanStack Query/Table, Playwright and RLS/isolation tests (need a live database), Vercel config, ERD diagram image.

## Architecture
React + Vite SPA → (target) Supabase Auth/Postgres(RLS)/Storage; Edge Functions with the service role own SLA events, workflow execution and audit writes (no client insert policies exist for them).
Org isolation: every table has `org_id`; policies call `auth_role(org_id)`. Requesters cannot read `incident_work_notes` at all (separate table, staff-only policy).

## ERD (core)
```mermaid
erDiagram
  organizations ||--o{ memberships : has
  profiles ||--o{ memberships : in
  organizations ||--o{ assignment_groups : owns
  assignment_groups ||--o{ group_members : has
  profiles ||--o{ incidents : calls
  assignment_groups ||--o{ incidents : works
  incidents ||--o{ incident_status_history : logs
  incidents ||--o{ incident_comments : public
  incidents ||--o{ incident_work_notes : internal
  incidents ||--o{ ticket_slas : tracked_by
  sla_definitions ||--o{ ticket_slas : defines
  ticket_slas ||--o{ sla_events : timeline
  service_catalog_items ||--o{ requested_items : ordered
  service_requests ||--o{ requested_items : contains
  service_requests ||--o{ approvals : needs
  knowledge_articles ||--o{ knowledge_article_versions : versions
```

See `docs/SLA.md` and `docs/WORKFLOWS.md`. Deploy: static Vite build (`npm run build`, output `dist/`) on Vercel; add Supabase env vars once the data layer is switched over.

Security model, review findings and known limits: [docs/SECURITY.md](docs/SECURITY.md).
Deploying to Vercel: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
