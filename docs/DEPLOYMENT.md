# Deployment (Vercel + Supabase)

Resolve is a static single-page app (Vite build in `dist/`) that talks to Supabase from the browser. There is **no server code to deploy**: the "backend" is your Supabase project (Postgres, Auth, Storage), protected by row-level security.

## Status: what is and is not verified

| | |
|---|---|
| Verified here | Production build; `vercel.json` headers and SPA rewrite served by `scripts/serve-dist.mjs`; the full browser suite (159 tests, 3 browsers) and the live specs against that build under the CSP; no secret key or JWT in the bundle |
| Verified live (dev Supabase project, **since deleted**) | Migrations `0001`–`0011` applied; `scripts/live-smoke.ts` passed 77 of 77 when it was run. The dev project was deleted to free a project slot on the free tier, so these results cannot be reproduced; the smoke test needs a project with the seeded demo users (policies, throttles, Storage limits and cross-user reads, reports, assets). Attachment uploads and downloads were exercised by that script against the real Storage server, **not through the deployed site** |
| Applied to the live project | Migration `0012_people.sql` (People screen). Passes its 14 database tests in the test engine. It was applied directly to the live project (`fdwbqkkawglddngjusrn`) with no staging run, and a read-only check afterwards confirmed it complete: the six new functions, both triggers, no direct write grants on `memberships`, the membership checks on the incident and request policies and `cancel_request`, and `reopen_incident` with a pinned search path. A second paste failed on its first line (the policy was already dropped) and changed nothing. The 10 People checks in `scripts/live-smoke.ts` have **never been run** (they need the seeded demo users) |
| Deployed (option A, demo mode) | Vercel project `resolve`, linked to the GitHub repo, no environment variables, built from `Phase 3E-3F: reports and assets`. The production domain answers publicly (HTTP 200) with the CSP and the other security headers; the `*.vercel.app` aliases are behind Vercel SSO protection and ask a visitor to log in. A real browser run against the public URL created a ticket, reloaded (back to the persona picker, data kept in the browser) and showed no console, CSP or network errors |
| Deployed (option B, live mode) | Separate Vercel project `resolve-live` (same repo, `VITE_SUPABASE_URL` and the publishable key set for Production only), built from `Fresh-project setup for the live version`, public at `resolve-live.vercel.app`. A browser run as an anonymous visitor showed the real sign-in form, refused a wrong password with a generic message, and the server refused self sign-up (HTTP 422); the built bundle contains the project URL and publishable key and no secret-key-shaped string; no CSP violations. **Not yet verified:** a real sign-in, ticket creation, and an attachment upload and download under the production CSP, because those need your credentials |
| **Not done** | Attachment upload/download under the production CSP, reports and assets on the live site, custom domain, uptime monitoring, error reporting |

## 0. Decide what you are deploying

| | **A. Public demo (recommended for a portfolio link)** | **B. Live, connected to Supabase** |
|---|---|---|
| Environment variables | **none** | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` |
| Data | in the visitor's browser only (localStorage), seeded with fictional people; resets are local | your Supabase project |
| Who can sign in | anyone picks a persona; nothing is stored on a server | only users you create (sign-ups are off) |
| Risk | none to your data: there is no backend to reach | the app is as safe as the row-level security and your user list |
| Use it for | showing the product to anyone | you and invited users |

Do A first. It needs no Supabase work at all, and a public link can't reach your database. Move to B only for private use, and **not with the seeded demo users** (they share one password): create real users instead. Because the dev project is full of `SMOKE` test tickets and demo users, point B at a fresh project if you want to use it for anything real.

## 1. Prepare Supabase

1. Apply migrations `0001`–`0012` in order, plus `seed.sql` and `seed-catalog.sql` for a demo project only. Each later migration ships as a bundle, `supabase/apply-00NN.sql`: `pbcopy < supabase/apply-00NN.sql`, paste into the SQL editor, run. The dev project has all eleven applied and the live smoke test (`scripts/live-smoke.ts`) passed 77 of 77 against it. Before `0011` on any project that already has asset rows, run this read-only pre-check in the SQL editor:

   ```sql
   select (select count(*) from assets) assets, (select count(*) from asset_assignments) assignments,
          (select count(*) from asset_assignments where asset_id is null or user_id is null) nulls,
          (select count(*) from (select asset_id from asset_assignments where to_at is null group by 1 having count(*) > 1) x) dup_open,
          (select count(*) from assets a where status = 'retired' and exists (select 1 from asset_assignments x where x.asset_id = a.id and x.to_at is null)) retired_held;
   ```

   `nulls` and `dup_open` must be 0, or the migration stops with an error and changes nothing. `retired_held` rows are left as they are, so tell me if it is not 0. Statuses that disagree with the assignments (in use but nobody holds it, or in stock but held) are repaired by the migration.
2. **Authentication → Sign In / Providers:** turn **off** "Allow new users to sign up" unless you want open registration.
3. **Authentication → URL Configuration** (after you know the Vercel URL):
   - *Site URL*: `https://YOUR-PROJECT.vercel.app` (or your custom domain)
   - *Redirect URLs*: add `https://YOUR-PROJECT.vercel.app/**`, `http://localhost:5173/**`, and for preview deployments `https://YOUR-PROJECT-*.vercel.app/**`.
   Password-reset emails link back to the page's own origin; an address that is not listed here is rejected, which looks like a "reset link goes to localhost" bug.
4. **Database → Extensions:** `pg_cron` enabled (SLA breach detection depends on it; see `docs/SLA.md`).
5. **Production data:** do not run `seed.sql` or `seed-users.ts` on a production project. They create fictional organisations and users that share a password.

## 1b. Applying migration 0012 (People) to an existing project

Do this for **each** project that already has the earlier migrations. Applying it a second time fails on its first line ("policy ... does not exist") and changes nothing; if you see that, check with the query below instead of retrying. **Apply it before deploying code that shows the People button.**

1. **Read-only pre-check** (SQL editor). The new rule keeps non-staff people out of groups; places that already break it are not removed, only counted:
   ```sql
   select count(*) as non_staff_in_groups
   from group_members gm
   join assignment_groups g on g.id = gm.group_id
   join memberships m on m.org_id = g.org_id and m.user_id = gm.user_id
   where m.role not in ('agent', 'group_manager', 'admin');
   ```
   Expect 0. If it is not, those people stay in their groups but cannot be added to another.
2. `pbcopy < supabase/apply-0012.sql`, paste into the SQL editor, run, and confirm the destructive-operations warning (it drops two policies and revokes write access to `memberships`: that is the point).
3. If you have a scratch project with the seeded demo users, run `scripts/live-smoke.ts` there, never on a project holding real data (you run it yourself, with your own demo password: `DEMO_PASSWORD="$(pbpaste)" npx tsx --env-file=.env.local scripts/live-smoke.ts`). The expected total is 87 (77 before plus 10 for people); read the new people lines. It creates one SMOKE group and deletes it again, changes nobody's role and removes nobody.
4. Push the code last. A fresh project does not need this step: `setup-3-files-reports-assets.sql` already includes 0012.

## 1c. Invite by email (Edge Function): set up and deploy

Optional. Without it, **Add person** still works for people whose sign-in you created in Supabase. Deploying it changes your live project and sends real email, so do it deliberately.

1. **Decide about email delivery first.** Supabase's built-in sender delivers only to addresses on your Supabase organisation's team list, and only a few per hour. To invite anyone else, set up an email provider under Authentication, SMTP (Resend, Postmark, SES and so on). Until then, invite an address you control that is on the team list.
2. **URL Configuration** (Authentication, URL Configuration): Site URL `https://resolve-live.vercel.app`; Redirect URLs `https://resolve-live.vercel.app/**` and `http://localhost:5173/**`. Without this the invitation link lands on the wrong page.
3. **Log in to the CLI** (`supabase login`) and deploy. The secret key is supplied by Supabase to the function itself; you never paste it anywhere:
   ```
   supabase secrets set INVITE_REDIRECT_URL=https://resolve-live.vercel.app --project-ref fdwbqkkawglddngjusrn
   supabase functions deploy invite-member --no-verify-jwt --project-ref fdwbqkkawglddngjusrn
   ```
   `--no-verify-jwt` is required on projects that use the new publishable and secret keys; the function checks the caller's token itself. Optional: `ALLOWED_ORIGINS` (comma separated) if you serve the app from another address.
4. **First test:** sign in as an administrator, People, Add person, tick the invitation box, and use an address you control. Open the email, follow the link, and check you are asked to choose a password (at least 12 characters) before anything else.
5. Check the function's logs (Edge Functions, invite-member, Logs) if anything fails. The messages the person sees are deliberately short.

## 2. The code is on GitHub

The repository is pushed (`origin` is the GitHub repo, branch `main`). `.env*` is ignored except `.env.example`; a search of the working tree and the whole git history found neither demo password nor any secret key. Re-check before making the repository public: `git grep -nI "service_role\|sb_secret_"` should only hit the test that asserts their absence.

## 3. Create the Vercel project

**Dashboard (simplest):** Add New → Project → import the repository. Vercel detects Vite; `vercel.json` already sets install (`npm ci`), build (`npm run build`), output (`dist`).

Add these **Environment Variables** (Settings → Environment Variables), for Production and Preview:

| Name | Value | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` | public |
| `VITE_SUPABASE_ANON_KEY` | your `sb_publishable_…` key | public by design; RLS protects the data |
| `VITE_SITE_URL` | optional | only for a custom domain or if the Open Graph image URL must be absolute on previews |

**Never** add the service-role / secret key to Vercel for this app: anything prefixed `VITE_` is shipped to every browser, and the app needs no server secret. (`.env.example` lists it only as a local-script variable.)

Then Deploy. **CLI alternative:**

```bash
npm i -g vercel && vercel login && vercel link
vercel env add VITE_SUPABASE_URL production      # repeat for preview, and for VITE_SUPABASE_ANON_KEY
vercel --prod
```

Variables are baked in at **build** time: after changing one, redeploy.

## 4. Verify the deployment

Open the URL, then:

- [ ] The sign-in page shows (not the "Live sign-in is not configured" notice).
- [ ] Sign in; a wrong password gives "Invalid email or password".
- [ ] Refresh on a deep path such as `/anything`: the app loads (SPA rewrite).
- [ ] Browser console: no Content-Security-Policy errors.
- [ ] "Forgot password" email arrives and its link opens the deployed site, not localhost.
- [ ] Response headers (DevTools → Network → document) include `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`.
- [ ] **Option B only, the untested part:** upload a PNG on a ticket and download it again, with the browser console open. The upload is a `fetch` to `*.supabase.co` (allowed by `connect-src`) and the download is a navigation to a signed link; a CSP error here means a directive needs widening (section 6), and this has never been run against the production headers.
- [ ] Option B only: open Reports and Assets as a staff user, and "My assets" as a requester.
- [ ] Option A only: pick a persona, create a ticket, reload (it persists), and confirm the page says nothing about a live connection.
- [ ] Share the URL in a chat/social card preview: title, description and image appear (some scrapers cache for days).

Against the deployed URL you can run the same checks as the repo does locally: set `baseURL` in `playwright.config.ts` or run `E2E_LIVE=1 DEMO_PASSWORD=… npx playwright test e2e/live.spec.ts` after pointing the config at it.

## 4b. Option B step by step: a live, private instance on a fresh Supabase project

Use a **new** Supabase project, not the dev one (it holds `SMOKE` tickets and shared-password demo users). You do the dashboard parts; everything else is in this repo.

1. **Create the project:** supabase.com → New project. Pick a region near your users and a long database password (store it in a password manager; the app never needs it).
2. **Authentication → Sign In / Providers:** turn **off** "Allow new users to sign up" *before* anything else.
3. **Database → Extensions:** enable `pg_cron` (the SLA clocks tick every minute through it).
4. **Create the schema.** In the SQL editor, run these three files **in order, each pasted as its own query** on the empty project (`pbcopy < supabase/setup-1-schema.sql`, paste, run; then part 2, then part 3). They are generated from the migrations and a test keeps them identical. Each should end "Success. No rows returned"; if one fails, stop and send me the error rather than re-running (a half-applied part can't be re-run cleanly).
5. **Create your own user:** Authentication → Users → Add user → *Create new user* with your real email and a strong password (tick auto-confirm). Don't use the demo users or the demo password.
6. **Create your organisation:** open `supabase/bootstrap-org.sql`, change the three marked values (organisation name, your email, time zone), and run it. It creates the organisation, makes you the administrator, and adds the priority matrix, a Monday–Friday 09:00–17:00 calendar in your zone, the SLA targets, and one group called Service Desk. No fictional people, tickets or catalog items; the script refuses to run twice.
7. **Choose where the live instance lives, then add the app's settings there** (Project → Settings → Environment Variables): `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Supabase → Project Settings → API; the *publishable* key, never the secret one), for **Production only** so previews stay in demo mode.
   - **Same project as the portfolio link:** the public URL then shows a real sign-in form for your project above the "Open the demo" button (the demo keeps working, still with no server). Simple, but your private instance is on your public link.
   - **A second Vercel project** (e.g. `resolve-live`, same GitHub repo, variables set only there): the portfolio project keeps no variables and stays demo-only. Use *that* project's URL in step 9.
   Both work with every other step unchanged.
8. **Redeploy** (Deployments → ⋯ → Redeploy; the variables are read at build time).
9. **Authentication → URL Configuration:** Site URL = the URL of whichever Vercel project got the variables in step 7; Redirect URLs = that URL plus `/**`, and `http://localhost:5173/**`.
10. **Verify by hand** (`scripts/live-smoke.ts` can't run here: it signs in as the seeded demo users, which you must not create on this project). First, in the SQL editor, `select jobname, schedule, active from cron.job;` must list `resolve-sla-tick` (if it is empty, `pg_cron` was not enabled before part 1; enable it under Database → Extensions, then run `create extension if not exists pg_cron; select cron.schedule('resolve-sla-tick', '* * * * *', 'select public.sla_tick()');`, which is exactly what the end of migration 0004 does). Then, with the Option B items in section 4: sign in, create a ticket, attach a PNG and download it again with the console open (the first time uploads meet the production CSP), open Reports and Assets, and use "Forgot password" (Supabase's built-in email sender is rate-limited to a few messages an hour; add your own SMTP under Authentication → Emails if you need more).
11. **Add people and groups.** In Resolve, open the dashboard and choose **People** (administrators; group managers can look and change group places). **Add person** with their email and a role: if they have no account yet, tick the invitation box and they are emailed a link to choose a password (needs the invite function, section 1c). Without it, create their sign-in first under Authentication → Users, then add them here with the same email. Role changes are saved with their own button. A person who still holds open incidents, assets or unanswered approvals cannot be demoted or removed until those are reassigned or returned. Only agents, group managers and administrators can join a group. **Fallback in the SQL editor** (the same rules apply; this SQL is tested as written, in this order, because a group row is refused for someone with no membership):
    ```sql
    insert into memberships (org_id, user_id, role)
    select o.id, u.id, 'agent' from organizations o, auth.users u where o.name = 'YOUR ORG' and u.email = 'person@example.com';  -- role: requester | agent | group_manager | admin | knowledge_manager
    insert into assignment_groups (org_id, name) select id, 'Network' from organizations where name = 'YOUR ORG';  -- once per new group
    insert into group_members (group_id, user_id)
    select g.id, u.id from assignment_groups g, auth.users u where g.name = 'Service Desk' and u.email = 'person@example.com';
    ```

Not covered: backups beyond what your Supabase plan includes, a custom domain, monitoring, and the missing user-management screen (a real gap for anyone but you).

## 5. Environments

- **Separate Supabase projects** for development and production. Preview deployments use whatever the Preview variables point at: point them at the *dev* project, never production data.
- Demo mode needs no backend and works with no variables (the sign-in page then says live sign-in is not configured, and offers the demo).
- Migrations are applied by hand (SQL editor, files in `supabase/`) or with the Supabase CLI against the right project. There is no automatic migration on deploy: a deploy never changes your database.

## 6. Security headers (`vercel.json`)

| Header | Why |
|---|---|
| `Content-Security-Policy` | `script-src 'self'` (no inline or third-party script), `style-src 'self'` (no inline styles), `connect-src` limited to the site and `*.supabase.co`/`wss:`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri`/`form-action` `'self'` |
| `Strict-Transport-Security` | HTTPS only (2 years, subdomains; no `preload` so you can undo it) |
| `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` | standard hardening; camera/mic/geolocation off |
| `Cache-Control` on `/assets/*` | hashed files, cached for a year (`immutable`); the HTML is revalidated |

If you add a custom Supabase domain, a font or analytics, extend the matching CSP directive (`connect-src`, `font-src`, …) or the browser will block it; the console names the blocked URL. The app currently needs no inline styles or scripts, which `npm run e2e:prod` asserts.

## 7. Local production check

```bash
npm run build && PORT=4173 node scripts/serve-dist.mjs   # http://localhost:4173, with the same headers and rewrite
npm run e2e:prod                                           # full browser suite against that build
```

`vite preview` does **not** apply `vercel.json`, which is why the repo has its own small server.

## 8. Rollback and troubleshooting

- **Rollback:** Vercel → Deployments → pick a previous one → Promote to Production. The database is not affected.
- **Blank page / "not configured":** variables missing or set after the build; set them and redeploy.
- **Login works locally, not deployed:** the deployed URL is missing from Supabase Redirect URLs, or the Preview variables point at a different project.
- **CSP errors:** see section 6.
- **Free-tier Supabase projects pause after inactivity:** the app then shows "Could not load" errors until you resume the project in the dashboard.
- **SLA figures marked stale:** the pg_cron job is not running (`select * from cron.job;`).

## Known limits

No custom domain, analytics, error reporting service or uptime monitoring is configured. `VITE_SITE_URL` is needed for an absolute Open Graph image on non-production URLs. The CSP is enforced, not report-only; if a future dependency needs a relaxation, change it deliberately.
