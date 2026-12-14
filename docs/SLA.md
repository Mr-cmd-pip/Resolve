# SLA calculation

Implemented in `src/domain/sla.ts` (pure functions, injected clock; tests in `src/domain/domain.test.ts`).

- **Business time**: minutes inside the calendar's weekly hours, minus holidays. Calendars use a fixed UTC offset (no DST yet).
- **Elapsed** = sum of business minutes across every running interval in the `sla_events` log (`start`/`pause`/`resume`/`stop`). Duplicate or out-of-order events are ignored. **Due** = now + remaining business minutes (null while paused).
- **Breach** = elapsed > target. **Escalation** thresholds (default 75% and 100%) are emitted once each as `warn`/`breach` events.

| | Response SLA | Resolution SLA |
|---|---|---|
| Starts | ticket created | ticket created |
| Pauses | never | `on_hold`; resumes on leaving it |
| Stops | first public agent comment, or first move to `in_progress` | `resolved` (or `cancelled`) |
| Reassignment | no effect | no effect (clock keeps running) |
| Reopen | no effect (already stopped) | **new instance** starts; prior elapsed time is not carried over |

Default targets (business minutes, response/resolution): P1 15/240, P2 60/480, P3 240/960, P4 480/2400, P5 960/4800.
