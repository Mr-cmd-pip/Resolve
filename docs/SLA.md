# SLA calculation

**Authoritative engine: PostgreSQL** (`supabase/migrations/0004_sla_engine.sql`). Persisted tickets are timed only by the database; the browser displays `ticket_slas`.
The TypeScript engine (`src/domain/sla.ts`, Luxon) drives **demo mode** and is held to the SQL engine by a parity test on shared DST/time-zone cases (`src/domain/slaCases.ts`).

## Policy
| | Response SLA | Resolution SLA |
|---|---|---|
| Starts | ticket created | ticket created |
| Pauses | never | `on_hold` (per `sla_definitions.pause_statuses`); resumes on leaving it |
| Stops | first **public** reply by staff (not the caller; work notes don't count), or move to `in_progress`/`resolved`/`cancelled` (`stop_statuses`) | `resolved` or `cancelled` |
| Reassignment | no effect | no effect, the clock keeps running |
| Reopen (`resolved → in_progress`) | no effect | **new instance** starts at reopen time; the previous instance stays as history (`active = false`) |
| Priority change | targets swap to the new priority's definition; elapsed time is kept | same |

Targets are business minutes per priority per organization (`sla_definitions`; seed defaults P1 15/240, P2 60/480, P3 240/960, P4 480/2400, P5 960/4800).

## Business time
- A calendar = IANA `time_zone` + weekly `hours` (`{"1":[540,1020],…}`, minutes after local midnight, `null` = closed) + `calendar_holidays` rows: `hours null` = closed day (holiday), otherwise a replacement window (e.g. half day). Exceptions override weekly hours.
- Windows are computed per **local date** and converted with `timestamp AT TIME ZONE zone`, so DST days are 23 h/25 h long and nonexistent local times (spring-forward gap) move forward. Tested: Singapore, Manila (UTC+8, no DST), London, New York, Sydney, half-days, holidays, windows inside a DST gap.
- Elapsed = Σ business minutes over each running interval of the event log (`sla_events`: start/pause/resume/stop). Duplicate or out-of-order events are ignored. Due = now + remaining business minutes (null while paused/stopped).
- Breach = elapsed > target. Escalation thresholds (`escalation_thresholds`): the lowest threshold below 1 (default 0.75) raises one `warn`; breach raises one `breach`. Each fires **once** (unique index) and: notifies the assignee (warn) or assignee + group managers + org admins (breach), and writes an `audit_logs` row.
- No calendar on a definition ⇒ 24×7.

## When it runs
1. **On ticket events** (triggers): create clocks, pause/resume/stop, reopen, retarget. These work without any scheduler.
2. **Scheduled** `sla_tick()` every minute via **pg_cron** (job `resolve-sla-tick`, created by the migration if the extension is available). It recalculates running clocks so warnings/breaches are detected on idle tickets.
   - **Operational requirement:** enable `pg_cron` (Supabase → Database → Extensions) *before* applying 0004, or run in the SQL editor: `create extension pg_cron; select cron.schedule('resolve-sla-tick','* * * * *','select public.sla_tick()');`
   - Verify: `select jobname, schedule, active from cron.job;` and `select * from cron.job_run_details order by start_time desc limit 5;`
   - If it is not running, the ticket page shows "SLA figures last calculated … ago". Displayed elapsed/due values are as of the last recalculation (≤ 1 min with cron).
   - `sla_tick` handles up to 1000 running clocks per run, oldest-calculated first.

## Clocks and demo mode
Real time is `now()` in the database. `sla_tick(p_now)`/`sla_recalc(p_id, p_now)` take an injectable time **for tests only**; they are revoked from every client role (tested), so no user can skew the clock. The "+4h" control exists only in demo mode's in-memory store and cannot reach live data.

## Known limits
- Calendar boundary inside the *repeated* hour of a fall-back transition: PostgreSQL picks the second occurrence, Luxon the first (≤ 1 h difference in demo only).
- Backfill (`sla_backfill()`) restarts open tickets from `created_at` and approximates holds; closed tickets are not backfilled.
- No UI to edit calendars/definitions yet (admin SQL / dashboard only).
- Only one warn level is emitted even if several thresholds < 1 are configured.
