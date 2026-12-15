# Security

Resolve's security rests on **Postgres, not the UI**. The browser holds only the public (publishable) key and the user's session; every rule below is enforced by row-level security (RLS), triggers and privileges that a modified client cannot bypass. The UI hides things for usability only.

## Layers

| Layer | What it enforces |
|---|---|
| Supabase Auth | Identity. Email + password; sign-ups create a *profile only*. |
| `memberships` (RLS-protected) | Org and role. The client never sends a role; the database reads it. |
| RLS policies | Who can read/write each row (org isolation, requester ownership, group scope, work-note privacy). |
| Triggers | Lifecycle (`valid_transition`), optimistic version lock, priority matrix and override-with-reason, immutable columns, server-owned dates, assignee/group checks, credential rejection, audit, SLA clocks, throttling. |
| Privileges | `anon` has no table or function access. Clients cannot write audit, history, SLA, counter or Phase-3 tables. |
| Service-role key | Never in `src/` or the build output (tested). Used only by `scripts/seed-users.ts` on the owner's machine. |

## Organisation isolation

`supabase/tests/isolation.test.ts` runs a matrix over **every table that has an `org_id`** (and the ones that don't):
every role of org A reads zero rows of org B from every table, and the reverse; org B staff and admins update/delete zero org A rows in any table; an org B admin cannot create org A configuration, roles, tickets, audit rows or notifications. A guard asserts the matrix is not vacuous (at least 12 tables hold org A data).

## Function inventory (SECURITY DEFINER)

Definer functions run with their owner's rights, so each has `search_path = public, pg_temp` (test: no function lacks it) and is not callable by clients unless listed under *Callable*.

| Function | Why it is a definer | Callable by signed-in users |
|---|---|---|
| `auth_role`, `is_staff`, `in_group`, `can_see_profile` | RLS helpers; avoid policy recursion | yes (needed by policies) |
| `reopen_incident` | Reopen within 7 days, checks caller | yes (RPC) |
| `submit_request` | The only way to create a service request: validates answers, assigns the number, throttles, routes to approval or fulfilment | yes (RPC, signed-in only; `anon` revoked) |
| `assign_asset`, `return_asset` | The only way to change who holds an asset. Check the caller is staff in the **asset's** organisation and the assignee is a member of it; one generic "not available" message otherwise. | yes |
| `report_summary` | Aggregates for staff. **Security invoker**, so the caller's own row-level security applies to every number; refuses non-staff (42501), over-long ranges and unknown zones (22023). | yes |
| `begin_attachment` | The only way to create an attachment row (client-callable; checks the caller can see the open ticket, the type and size, and chooses the path). | yes |
| `notify` and the five `notify_*` triggers | The only writer of notifications (clients can only read their own and set `read_at`). Skips the actor and non-members. | no |
| `decide_approval`, `set_task_status`, `cancel_request` | The only ways to decide, work or cancel a request. Each locks the request row, re-checks the caller's authority and returns one uniform "not available" for strangers | yes (RPCs, signed-in only) |
| `safe_uuid`, `sla_valid_*`, `valid_transition` | Pure helpers used by policies/constraints (not definers) | yes |
| `set_incident_defaults`, `apply_workflows`, `log_creation`, `check_incident_assignee`, `throttle`, `audit_change`, `check_group_member`, `handle_new_user`, `article_*`, `sla_on_*`, `reject_secrets`, `lock_incident_dates` | Triggers | no (trigger firing does not need EXECUTE) |
| `next_incident_number`, `next_request_number`, `catalog_check_answers`, `route_request`, `open_fulfilment`, `request_approvers`, `request_valid_transition`, `task_valid_transition`, `request_guard`, `approval_guard`, `task_guard`, `catalog_item_guard`, `catalog_field_guard`, `sla_*` engine, `sla_tick`, `sla_backfill` | Write tables clients cannot | no |

Test `clients can execute only the whitelisted functions`: the set of functions `authenticated` can execute equals the list above; `anon` executes none.

## Phase 2F review: findings and fixes

Method: write the tests first, run them against migrations 0001–0004, then fix in `0005_security_review.sql`. **16 of 33 new checks failed on 0001–0004; all pass on 0005.**

| # | Finding | Fix |
|---|---|---|
| 1 | Survey could be filed under another org (`org_id` unchecked) → leaked into that org's staff view | policy ties `org_id` to the incident |
| 2 | Clients could rewrite `resolved_at` / `closed_at` (reopen window, resolution metrics) | server-owned; restored unless the status change sets them |
| 3 | Staff could create a ticket assigned to a non-member / another org's user (check existed on UPDATE only) | insert trigger |
| 4 | Agents could read other people's **draft** article versions | versions inherit article visibility |
| 5 | Tickets inserted already resolved/closed/on hold ran SLA clocks forever and would escalate | stop/pause applied at insert |
| 6 | Phase-3 tables take `org_id` from the client (cross-org task/approval forgery) | client writes revoked until rebuilt |
| 7 | Users could rewrite their own notification text | only `read_at` updatable |
| 8 | "Own asset" policy compared a column with itself (never matched) and the assignment row was unreadable | fixed policy + read policy |
| 9 | Attachment row could point outside its own `<org>/<incident>/` folder | check constraint (new rows) |
| 10 | Role grants and config changes were not audited | audit trigger with the real actor on memberships, groups, group members, priority rules, workflow rules, SLA definitions, calendars |
| 11 | Bucket had no size/type limit; uploads allowed on closed tickets; a malformed object path could raise a cast error inside policies | bucket limits, status check, `safe_uuid` |
| 12 | Definer functions lacked `pg_temp` in `search_path` (temp-table shadowing) | all functions pinned to `public, pg_temp` |
| 13 | Trigger functions were executable via the API | revoked |
| 14 | `anon` could execute helper functions | revoked; allowlist test |
| 15 | No abuse throttling | 30 incidents/hour and 60 comments+notes/10 min per user (SQLSTATE 53400) |
| 16 | `liveRepo` queries were not scoped by org, so a user in two orgs saw both mixed | explicit `org_id` filter (RLS remains the control) |

## Phase 3A review: service catalog (migration 0006)

Verified on the live dev project too (smoke test: forged insert and agent rewrite both return 42501). Method as in 2F: tests first (`supabase/tests/catalog.test.ts`, 49 checks), run against 0005, then fix in `0006_service_catalog.sql`. **44 of the 49 failed on 0005**; most only because `submit_request` did not exist yet. The ones that show real gaps in what was already deployed:

| # | Finding on 0005 | Fix in 0006 |
|---|---|---|
| 1 | **`service_requests` was client-writable (confirmed by running it).** A requester could insert a request with a number of their choice (`REQ-FORGED`); any agent could update any request, changing `requester_id` and `status` (`REQ-HIJACK`, `closed`). 0005 closed the other Phase 3 tables but missed this one. | Insert/update/delete revoked; the two policies dropped; requests are created only by `submit_request`. |
| 2 | `fulfillment_group_id` on a catalogue item could name another organisation's group. | `catalog_item_guard` rejects it; `org_id` of an item is immutable. |
| 3 | Required fields, option lists, dates and types of a request form would have been enforced only in the browser. | `catalog_check_answers` validates on the server; the same 27 cases run against the TypeScript validator and the SQL function and must return identical messages. |
| 4 | Requesters could list inactive (withdrawn) catalogue items. | Select policy: offered items only, except for admins. |
| 5 | `catalog_item_fields.org_id` was client-supplied (the reason 0005 closed writes). | `catalog_field_guard` forces it from the parent item; writes re-opened for admins only; an admin of another org cannot add a field to this org's item (tested with both org ids). |

Defects in my own work caught by the tests before anything was applied: a `CHECK` that let a `select` field with no options through (a `NULL` condition passes a CHECK), fixed in 0006 itself because it had not been applied anywhere; and the isolation matrix reading a table the client rightly cannot read (`request_counters`), which now has all client privileges revoked.

Other properties, each tested: unknown, inactive and other-organisation items all return the same message ("That service is not available") so item ids cannot be probed across organisations; a credential in a text answer is rejected; an item's form edited later does not change a submitted request (the question and answer are snapshotted); catalogue and request changes are audited with the real actor; 30 requests per user per hour, counted under a per-user advisory lock so a parallel burst cannot overshoot (unlike the incident throttle, which is not atomic).

## Phase 3B review: approvals and fulfilment (migration 0007)

Method as before: tests first (`supabase/tests/fulfillment.test.ts`, 30 checks), baseline on 0006 (29 fail: the machinery did not exist), then 0007. Applied to the live dev project and checked by the live smoke test.

Rules, each with a test: approvers are the managers of the item's fulfilment group, else administrators, and **never the requester** (a group manager asking for their own group's item goes to an administrator); if nobody is eligible the request is **refused, not auto-approved**, and no number is used; at the moment of deciding the caller's own standing is re-checked (still an administrator or group manager, and not the requester), so someone demoted after assignment cannot act, while an approval assigned to an administrator stays valid if its group later gains a manager; the first decision wins and the other approvers' rows are withdrawn; rejection needs a reason (no credentials, 500 characters) and is copied to the request because requesters cannot read `approvals`; only members of a task's group, or an administrator, can move it, and only forward; a requester can cancel only before fulfilment starts; a trigger enforces the request, approval and task lifecycles even against the table owner; `approvals` and `fulfillment_tasks` stay closed to direct writes, and the old "approvals decide" policy (which would have let an approver rewrite the row) is dropped.

Defect in my own first draft, caught by the cross-organisation test before anything was applied: `set_task_status` tested `not (auth_role(org) = 'admin' or ...)`. For a user with no role in that organisation `auth_role()` is NULL, so the whole condition was NULL, and `IF NULL` does not raise: **an administrator of another organisation could have moved a task**. Fixed with `coalesce(..., false)`; the other guards in the migration were re-read for the same pattern. Also caught: a PL/pgSQL variable named like a column (`reason`).

Applying to existing data: the migration routes requests already `submitted` (the live project has two); tested by building a database at 0006, creating requests, running 0007 over it, and checking where each ended up. A request whose item needs approval but has no possible approver stays `submitted` and can still be cancelled.

**What can still strand a request:** if the only approver is demoted or leaves, nothing reassigns the approval and there is no administrator override; the requester can cancel and resubmit. A reassignment feature is not built.

Not provable in the test engine, so checked live: an approve and a reject fired at once on one approval produced exactly one outcome (`FOR UPDATE` on the request row). That is one run on a dev project, not a load test; the internal routing functions also returned 42501 to a client.

## Phase 3C review: notifications (migration 0008)

Tests first (`supabase/tests/notifications.test.ts`, 19 checks); baseline on 0007: 14 fail. Rules, each tested: a notification is never sent to the person who caused it; never to a non-member of the organisation; **internal work notes notify nobody** (so a requester can never learn that one exists); the text is the ticket or request number plus the event, **never a comment, reason or description**, so a notification can neither leak internal content nor echo a credential someone typed; clients can read only their own rows and set `read_at` (they cannot insert, rewrite or delete); and the invariant that **every notification's target is readable by its recipient under RLS**, which would catch any "notified about something you cannot open" leak.

Honest notes. (1) The tests found no security defect in this migration; their value is the invariant and the negative cases. (2) `seed.sql` fires the new triggers when it runs after the migrations (as the test database does), so the notification test clears the table first; the live project was seeded before 0008, so it has none. (3) Volume is bounded by existing limits: public comments are throttled to 60 per 10 minutes, requests to 30 per hour, and a new task notifies only its group's staff. (4) There is **no retention**: notifications are never deleted. (5) Delivery is in-app only and polled every 30 seconds; a new notification can appear up to 30 seconds late. (6) There are no per-user preferences. (7) A caller replying on an unassigned ticket notifies nobody, because nobody is responsible yet.

## Phase 3D review: attachments (migration 0009)

Tests first (`supabase/tests/attachments.test.ts`); baseline on 0008: 8 of 14 failed, 6 could not run. **What the review found in 0001–0005:** any user who could see a ticket could insert any attachment row and upload any object under the ticket's folder, so rows and objects were unrelated. A client could upload orphan objects readable by everyone on the ticket, name its own paths, and fill the bucket. **Fix:** clients can no longer write `incident_attachments`; `begin_attachment()` validates and inserts the row with a server-generated path; the storage insert policy requires a row for that exact path made by the same user on a still-open ticket; the storage read policy requires a row readable by the caller, giving the invariant that an object is readable exactly when its row is (tested for every user and object, including an orphan with no row).

Decisions and limits, stated plainly. (1) **No internal attachments:** everything attached is visible to the requester, so the UI says so and there is no attach control on the work-note tab. (2) **Contents are never scanned on the server.** Postgres cannot read a stored file; the browser checks small text files for credential patterns as a courtesy, which a determined user can bypass, and file names are checked in the database. (3) The Content-Type is whatever the uploader's browser claimed, so files are only ever **downloaded** through 60-second signed links, never rendered inline, and SVG and HTML are not allowed. (4) The size and type limits are enforced by the Storage server, which the test database does not reproduce; they are checked live. (5) There is **no delete**, so uploaded files persist, `on delete cascade` does not remove objects, and a failed upload leaves a row with no object. (6) The throttle is 30 files per hour per user. (7) Attaching a file sends no notification. (8) Requests have no attachments.

## Phase 3E review: reports (migration 0010)

Tests first (`supabase/tests/reports.test.ts`); baseline on 0009: 12 of 12 failed. **Design decision that matters:** reports are one `SECURITY INVOKER` function, not a view, a definer function or a materialized view. Views run as their owner and bypass row-level security unless made `security_invoker`; materialized views are never subject to it. With invoker semantics the existing policies on `incidents`, `ticket_slas`, `sla_events` and `satisfaction_surveys` decide what each person can count, which the invariant test confirms for two agents (help desk and network), a group manager and an administrator (every total equals a plain select by the same user). Requesters and knowledge managers are refused, another organisation's staff get nothing, and the output contains no ticket text, so it cannot leak a comment or a credential. The CSV contains the same aggregates and neutralises cells that begin with `=`, `+`, `-` or `@`.

Honest limits. (1) An agent's report is **not** organisation-wide and the page says so; two people's reports for the same range can legitimately differ. (2) The function is untested at volume: it scans the caller's visible tickets with no precomputed tables, bounded only by the 366-day range. (3) Fixtures in the tests set SLA clocks directly, so report arithmetic is verified, not the engine that writes the clocks. (4) The seed's other-organisation administrator (`bob`) was deleted from the live dev project, so the live checks cover a requester from that organisation, not an administrator.

## Phase 3F review: assets (migration 0011)

Tests first (`supabase/tests/assets.test.ts`); baseline on 0010: 12 of 13 failed. **What the review found, in the existing schema:** the earlier claim that asset writes were locked was only true of `asset_assignments`. On `assets`, any staff member (including agents) could insert, update and **delete** any asset in their organisation; a delete cascaded away the whole assignment history; `status` was free text; nothing stopped two open assignments for one asset; and `"assets own read"` had no membership check, so a holder who left the organisation kept read access while the assignment stayed open. **Fix:** writes locked to administrators through row-level security, delete revoked for everyone, a guard trigger (name and serial length, credential pattern, organisation fixed, status rules), a partial unique index for one open assignment, and `assign_asset` / `return_asset` as the only way to change a holder, each wrapping every authorisation test in `coalesce(..., false)` because an administrator of another organisation has no role here and a NULL guard silently passes.

Decisions and limits. (1) Retiring replaces deleting; retired is final. (2) `in_use` can only be set inside the two functions, using a transaction-local setting. Clients of the API cannot set it (PostgREST exposes no `set_config`); someone with direct SQL access as the `authenticated` role could, which Supabase does not hand out, so treat it as a guard against mistakes and API misuse, not against a database login. The `assignments own read` policy now also requires current membership (it did not before 0011). (3) The serial field is a reference, never a licence key; the credential check catches `key: ...` forms and **will not catch a bare key** such as `XXXXX-XXXXX`. (4) Assigning sends no notification. (5) No link between assets and incidents, no relationships, no warranty alerts, no import. (6) Concurrency rests on the row lock and the unique index and is exercised live only by the smoke script, not under load.

## Phase 4 review: people and groups (migration 0012)

Tests first (`supabase/tests/people.test.ts`); baseline on 0011: 13 of 13 failed (the group-removal test and the attachment and stored-file assertions were added afterwards, so they have no recorded baseline). **What the review found, in the existing schema (true of every version up to 0011):**

1. **A removed member kept access to their own history.** The policies for incidents, their status history, service requests and notifications tested only "I raised it", with no membership check, and `reopen_incident`, `cancel_request` and `begin_attachment` checked the same single condition. So someone taken out of the organisation could still read those tickets, reopen or cancel them and start an upload. Found by a test that removed a person and counted the rows they could still read in every table; the same test now proves their attachments and the stored file are unreadable too (they follow the ticket). The notification, request and incident policies and the three functions now also require a current membership.
2. **Memberships could be written directly** by any administrator, so a person could be re-roled or removed while their open incidents, held assets and unanswered approvals stayed behind and their group places remained. Direct writes are now revoked; `add_member`, `set_member_role` and `remove_member` are the only way, and they refuse while the person holds open work (incidents assigned to them, assets, pending approvals), never act on yourself, never act across organisations, and remove group places in the same transaction.
3. **A requester could be put in a group**, and an assignee only had to be in the group, so a requester could be assigned tickets. Only agents, group managers and administrators can now join.
4. **Taking someone out of a group stranded their tickets.** An agent reaches a group's tickets through their place in it, so removing the place hid tickets still assigned to them. A trigger now refuses that, for everyone including the SQL editor.
5. **Group names were not validated.** They now follow the asset-name rules (1 to 120 characters, trimmed, no credentials).
6. **A concurrency flaw in my own first version:** two administrators demoting each other at the same instant could both pass the check and leave no administrator. Each function now re-reads the caller's own row under a share lock. This cannot be proven on the single-connection test engine.

Decisions and limits. (1) Only an account that belongs to no organisation can be added, so an administrator cannot pull another organisation's people in; every refusal (no such account, already a member, member elsewhere) reads "That person is not available". An administrator can still learn that an email belongs to a free account, because adding it succeeds; they are the person who creates those accounts. (2) The screen itself cannot create a login (that needs the secret key, which must never be in the browser); the invite function in Phase 4b does it server-side, and until it is deployed, accounts are created in Supabase and then given a role here. (3) Groups can still be deleted by an administrator through the API; the screen does not offer it. The new trigger also fires when a delete cascades, so a person's profile or a group cannot be deleted while someone holds open tickets in it. (4) A group manager can still change group places for anyone in the organisation (that policy was kept). (5) Changing between staff roles (for example agent to group manager) is not blocked by open work, since the person stays staff. (6) Blocked direct writes used to do nothing silently; they now fail with a permission error, and two older tests were updated to expect that.

## Phase 4b review: invite by email (Edge Function `invite-member`, no migration)

Not a database change, so there is no baseline run on an older migration; the decision logic is unit tested (`supabase/functions/invite-member/handler.test.ts`, 9 tests) with the Supabase clients replaced by recording fakes, so the tests can prove what did **not** happen. Nothing on Supabase's side (Auth, the email service, the deployed function) can be tested here.

How it works. The browser calls the function with the signed-in person's token. The function checks that token itself (`verify_jwt` is off, because projects on the new publishable and secret keys cannot use the platform's check), then calls `add_member` **with the caller's own session**, so the administrator check and the audit entry are the database's, not the function's. Only if that finds nobody to add does it send an invitation (the secret key, held only in the function's environment, is used for that and for removing an account again), then calls `add_member` a second time. If the second call fails, the account it just created is deleted (the email has already gone).

Decisions and limits. (1) A non-administrator is refused by `add_member` **before** anything is sent. (2) Every failed invitation reads "That person is not available", the same words as `add_member`, so the function does not reveal whether an email belongs to an organisation. Two exceptions say what is wrong without revealing anyone: the email service's own sending limit, and "Email address not authorized". (3) The redirect target comes from the function's settings, never from the request, so a caller cannot send an invitation link to another site. (4) Throttle: at most 10 memberships added per administrator per hour, counted from the audit log, so it needs no migration. It counts completed additions, not attempts: an attempt that fails after the email is sent is not counted, so the real ceiling on sends is the email service's own limit. (5) **Delivery:** Supabase's built-in email service only delivers to addresses that belong to your Supabase organisation's team and sends only a few messages an hour; inviting anyone else needs a custom SMTP provider (Authentication, SMTP). (6) The invited person arrives signed in with no password; the app detects `type=invite` in the link and shows the set-password screen first. If they close the page before choosing one, they can use "Forgot password". (7) Before inviting, the function checks whether any account with that email exists (read from `profiles`); if so, nothing is sent and, if a later step fails, nothing is deleted, so an organisation can never delete or re-email another organisation's pending invitation. A second guard deletes only an account created during this call. (8) There is no "resend invitation": removing the person and adding them again adds them without an email, and they would use "Forgot password". (9) The invitation box is off by default, because a mistyped address would otherwise email a stranger an invitation with the chosen role. (10) Whether Supabase's invitation link lands correctly, and what the email looks like, can only be checked by sending one.

## Throttling

Database level, per user, API calls only (trusted contexts with no JWT are exempt). Auth endpoints (sign-in, reset, sign-up) are rate limited by Supabase Auth itself; tune them under Authentication → Rate Limits and **turn public sign-ups off**. The count-then-insert check is not atomic, so a burst of parallel requests can overshoot slightly.

## Decisions and known limits (not fixed on purpose)

- **Group managers and admins see every ticket of their org** (they route work between groups). Agents see only their groups plus unassigned. A group manager can change membership of any group in the org. Tighten if your org needs per-group managers. (Test documents the current rule.)
- **Knowledge HTML** is sanitised in the browser (DOMPurify) when rendered. The database does not sanitise it: a regex blocklist would give false assurance. Only knowledge managers/admins publish.
- Requesters can read `priority_override_reason` of their own tickets through the raw API (not shown in the UI).
- `resolve.system` (the setting that marks automated changes) cannot be set by clients through the API.
- Calendar holidays and incident comments are not in the generic audit trigger.
- Concurrency: incident numbers rely on a row lock on the org counter, with `unique(org_id, number)` as the backstop. The test engine is one connection, so this is **not** tested there; `scripts/live-smoke.ts` fires 10 parallel creates against the real project.
- Storage: policies are tested in the PGlite stand-in with a stubbed `storage` schema, not in Supabase Storage itself.

## What the tests do not prove

They run in PGlite (PostgreSQL compiled to WASM) with stubbed `auth` and `storage`, one connection, not Supabase itself. After applying a migration to the real project, run **Database → Advisors → Security** and `scripts/live-smoke.ts`; treat anything they report as authoritative over this document.

## Reporting

This is a portfolio project; there is no production deployment or customer data. Do not put real credentials into tickets: the database rejects obvious secrets (passwords, API keys, tokens), but that is a guard rail, not a scanner.
