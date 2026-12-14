-- 0004: IANA time-zone calendars, server-side SLA engine (authoritative), scheduled breach detection.
-- Policy per docs/SLA.md. All functions here are server-only: execute is revoked from clients.

-- ===== Calendars =====
create function sla_valid_window(j jsonb) returns boolean language sql immutable as $$
  select j is null or jsonb_typeof(j) = 'null' or (jsonb_typeof(j) = 'array' and jsonb_array_length(j) = 2
    and jsonb_typeof(j->0) = 'number' and jsonb_typeof(j->1) = 'number' and (j->>0)::numeric >= 0 and (j->>1)::numeric <= 1440 and (j->>0)::numeric < (j->>1)::numeric) $$;
create function sla_valid_hours(j jsonb) returns boolean language sql immutable as $$
  select jsonb_typeof(j) = 'object' and coalesce((select bool_and(key ~ '^[0-6]$' and sla_valid_window(value)) from jsonb_each(j)), true) $$;
create function sla_valid_tz(z text) returns boolean language sql stable as $$ select exists (select 1 from pg_timezone_names where name = z) $$;

alter table business_calendars add column time_zone text not null default 'UTC';
alter table business_calendars drop column utc_offset_minutes;
alter table business_calendars add constraint business_calendars_tz check (sla_valid_tz(time_zone));
alter table business_calendars add constraint business_calendars_hours check (sla_valid_hours(hours));
-- calendar_holidays doubles as "calendar exceptions": hours null = closed (holiday), otherwise replacement window [startMin,endMin]
alter table calendar_holidays add column hours jsonb;
alter table calendar_holidays add constraint calendar_holidays_hours check (sla_valid_window(hours));

alter table ticket_slas add column kind text check (kind in ('response','resolution'));
update ticket_slas t set kind = d.kind from sla_definitions d where d.id = t.definition_id;
alter table ticket_slas alter column kind set not null;
alter table ticket_slas add column elapsed_minutes numeric not null default 0, add column due_at timestamptz, add column running boolean not null default false,
  add column stopped boolean not null default false, add column last_calc_at timestamptz, add column created_at timestamptz not null default now();
create unique index ticket_slas_one_active on ticket_slas (incident_id, kind) where active;
create unique index sla_events_once on sla_events (ticket_sla_id, type) where type in ('warn','breach');
create index ticket_slas_tick on ticket_slas (last_calc_at nulls first) where active and running;

drop policy "ticket_slas read" on ticket_slas; drop policy "sla_events read" on sla_events;
create policy "ticket_slas read" on ticket_slas for select using (is_staff(org_id) and exists (select 1 from incidents i where i.id = incident_id));
create policy "sla_events read" on sla_events for select using (is_staff(org_id) and exists (select 1 from ticket_slas t where t.id = ticket_sla_id));

-- ===== Business-time arithmetic (DST-aware via `timestamp AT TIME ZONE`) =====
create function sla_window(c business_calendars, d date) returns tstzrange language plpgsql stable set search_path = public as $$
declare h jsonb; ex calendar_holidays; begin
  select * into ex from calendar_holidays where calendar_id = c.id and day = d;
  if found then h := ex.hours; else h := c.hours -> ((extract(dow from d))::int)::text; end if;
  if h is null or jsonb_typeof(h) = 'null' then return null; end if;
  return tstzrange((d::timestamp + make_interval(mins => (h->>0)::int)) at time zone c.time_zone, (d::timestamp + make_interval(mins => (h->>1)::int)) at time zone c.time_zone);
end $$;

-- p_cal null => 24x7
create function sla_business_minutes(p_cal uuid, a timestamptz, b timestamptz) returns numeric language plpgsql stable set search_path = public as $$
declare c business_calendars; d0 date; d1 date; w tstzrange; lo timestamptz; hi timestamptz; total numeric := 0; begin
  if b <= a then return 0; end if;
  select * into c from business_calendars where id = p_cal;
  if not found then return extract(epoch from (b - a)) / 60; end if;
  d0 := (a at time zone c.time_zone)::date; d1 := (b at time zone c.time_zone)::date;
  for i in 0 .. (d1 - d0) loop
    w := sla_window(c, d0 + i);
    if w is not null then lo := greatest(lower(w), a); hi := least(upper(w), b); if hi > lo then total := total + extract(epoch from (hi - lo)) / 60; end if; end if;
  end loop;
  return total;
end $$;

create function sla_add_business_minutes(p_cal uuid, p_start timestamptz, p_minutes numeric) returns timestamptz language plpgsql stable set search_path = public as $$
declare c business_calendars; d0 date; w tstzrange; f timestamptz; avail numeric; rem numeric := p_minutes; begin
  select * into c from business_calendars where id = p_cal;
  if not found then return p_start + (p_minutes::float8 * interval '1 minute'); end if;
  d0 := (p_start at time zone c.time_zone)::date;
  for i in 0 .. 3660 loop
    w := sla_window(c, d0 + i);
    if w is not null and p_start < upper(w) then
      f := greatest(p_start, lower(w)); avail := extract(epoch from (upper(w) - f)) / 60;
      if rem <= avail then return f + (rem::float8 * interval '1 minute'); end if;
      rem := rem - avail;
    end if;
  end loop;
  raise exception 'calendar % has no working time', p_cal;
end $$;

-- ===== Escalation: notifications + audit, once per threshold =====
create function sla_escalate(t ticket_slas, d sla_definitions, p_kind text) returns void language plpgsql security definer set search_path = public as $$
declare i incidents; begin
  select * into i from incidents where id = t.incident_id;
  insert into notifications (org_id, user_id, kind, ref_id, body)
  select distinct i.org_id, u.uid, 'sla_' || p_kind, i.id, format('%s: %s SLA %s', i.number, d.kind, case p_kind when 'warn' then 'is at risk' else 'breached' end)
  from (
    select i.assigned_to as uid where i.assigned_to is not null
    union select m.user_id from memberships m where p_kind = 'breach' and m.org_id = i.org_id and m.role = 'admin'
    union select gm.user_id from group_members gm join memberships m on m.user_id = gm.user_id and m.org_id = i.org_id
      where p_kind = 'breach' and gm.group_id = i.assignment_group_id and m.role = 'group_manager') u;
  insert into audit_logs (org_id, actor_id, action, entity, entity_id, detail)
  values (i.org_id, null, 'sla.' || p_kind, 'incident', i.id::text, jsonb_build_object('sla', d.kind, 'priority', i.priority, 'target_minutes', d.target_minutes, 'elapsed_minutes', t.elapsed_minutes));
end $$;

-- ===== Recalculation: folds the event log into elapsed business time (same fold as src/domain/sla.ts) =====
create function sla_recalc(p_id uuid, p_now timestamptz default now()) returns void language plpgsql security definer set search_path = public as $$
declare t ticket_slas; d sla_definitions; ev record; started boolean := false; is_stopped boolean := false; since timestamptz;
        el numeric := 0; run boolean; due timestamptz; is_breached boolean; warn_at numeric; begin
  select * into t from ticket_slas where id = p_id for update;
  if not found then return; end if;
  select * into d from sla_definitions where id = t.definition_id;
  for ev in select type, at from sla_events where ticket_sla_id = p_id and type in ('start','pause','resume','stop') order by at, id loop
    exit when is_stopped;
    if ev.type = 'start' and not started then started := true; since := ev.at;
    elsif ev.type = 'resume' and started and since is null then since := ev.at;
    elsif ev.type in ('pause','stop') and since is not null then el := el + sla_business_minutes(d.calendar_id, since, ev.at); since := null;
    end if;
    if ev.type = 'stop' and started then is_stopped := true; end if;
  end loop;
  run := since is not null;
  if run then
    el := el + sla_business_minutes(d.calendar_id, since, p_now);
    due := sla_add_business_minutes(d.calendar_id, p_now, greatest(0, d.target_minutes - el));
  end if;
  is_breached := el > d.target_minutes;
  update ticket_slas set elapsed_minutes = el, due_at = due, running = run, stopped = is_stopped, breached = is_breached, active = not is_stopped, last_calc_at = p_now where id = p_id;
  t.elapsed_minutes := el;
  if is_breached then
    insert into sla_events (ticket_sla_id, org_id, type, at) values (p_id, t.org_id, 'breach', p_now) on conflict do nothing;
    if found then perform sla_escalate(t, d, 'breach'); end if;
  elsif run then
    select min(x) into warn_at from unnest(d.escalation_thresholds) x where x < 1;
    if warn_at is not null and el / d.target_minutes >= warn_at then
      insert into sla_events (ticket_sla_id, org_id, type, at) values (p_id, t.org_id, 'warn', p_now) on conflict do nothing;
      if found then perform sla_escalate(t, d, 'warn'); end if;
    end if;
  end if;
end $$;

create function sla_emit(p_incident uuid, p_kind text, p_type text, p_at timestamptz default now()) returns void language plpgsql security definer set search_path = public as $$
declare t record; begin
  for t in select id, org_id from ticket_slas where incident_id = p_incident and active and (p_kind is null or kind = p_kind) loop
    insert into sla_events (ticket_sla_id, org_id, type, at) values (t.id, t.org_id, p_type, p_at) on conflict do nothing;
    perform sla_recalc(t.id, p_at);
  end loop;
end $$;

create function sla_start(i incidents, p_kinds text[] default array['response','resolution'], p_at timestamptz default now()) returns void language plpgsql security definer set search_path = public as $$
declare d record; tid uuid; begin
  for d in select * from sla_definitions where org_id = i.org_id and priority = i.priority and kind = any(p_kinds) loop
    insert into ticket_slas (org_id, incident_id, definition_id, kind) values (i.org_id, i.id, d.id, d.kind) returning id into tid;
    insert into sla_events (ticket_sla_id, org_id, type, at) values (tid, i.org_id, 'start', p_at);
    perform sla_recalc(tid, greatest(p_at, now()));
  end loop;
end $$;

-- Scheduled check (pg_cron, every minute). p_now is injectable for tests; clients cannot call this.
create function sla_tick(p_now timestamptz default now()) returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; begin
  for r in select id from ticket_slas where active and running order by last_calc_at nulls first limit 1000 loop perform sla_recalc(r.id, p_now); n := n + 1; end loop;
  return n;
end $$;

-- ===== Lifecycle hooks =====
create function sla_on_incident_insert() returns trigger language plpgsql security definer set search_path = public as $$
begin perform sla_start(new, array['response','resolution'], new.created_at); return null; end $$;
create trigger incidents_sla_ins after insert on incidents for each row execute function sla_on_incident_insert();

create function sla_on_incident_update() returns trigger language plpgsql security definer set search_path = public as $$
declare t record; d record; begin
  if new.priority is distinct from old.priority then -- retarget the running clocks; elapsed time is kept
    update ticket_slas ts set definition_id = d2.id from sla_definitions d1, sla_definitions d2
      where ts.incident_id = new.id and ts.active and d1.id = ts.definition_id and d2.org_id = new.org_id and d2.kind = d1.kind and d2.priority = new.priority;
    for t in select id from ticket_slas where incident_id = new.id and active loop perform sla_recalc(t.id, now()); end loop;
  end if;
  if new.status is distinct from old.status then
    if old.status = 'resolved' and new.status = 'in_progress' then -- reopen: response untouched, resolution restarts as a new instance
      update ticket_slas set active = false where incident_id = new.id and kind = 'resolution';
      perform sla_start(new, array['resolution'], now());
    else
      for t in select ts.id, ts.org_id, df.pause_statuses, df.stop_statuses from ticket_slas ts join sla_definitions df on df.id = ts.definition_id where ts.incident_id = new.id and ts.active loop
        if new.status::text = any(t.stop_statuses) then insert into sla_events (ticket_sla_id, org_id, type) values (t.id, t.org_id, 'stop') on conflict do nothing;
        elsif new.status::text = any(t.pause_statuses) then insert into sla_events (ticket_sla_id, org_id, type) values (t.id, t.org_id, 'pause') on conflict do nothing;
        elsif old.status::text = any(t.pause_statuses) then insert into sla_events (ticket_sla_id, org_id, type) values (t.id, t.org_id, 'resume') on conflict do nothing;
        end if;
        perform sla_recalc(t.id, now());
      end loop;
    end if;
  end if;
  return null;
end $$;
create trigger incidents_sla_upd after update on incidents for each row execute function sla_on_incident_update();

-- First public reply by staff (not the caller) stops the response clock.
create function sla_on_comment() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from incidents i join memberships m on m.org_id = i.org_id and m.user_id = new.author_id
             where i.id = new.incident_id and i.caller_id <> new.author_id and m.role in ('agent','group_manager','admin')) then
    perform sla_emit(new.incident_id, 'response', 'stop');
  end if;
  return null;
end $$;
create trigger comments_sla after insert on incident_comments for each row execute function sla_on_comment();

-- One-off helper for incidents that existed before this migration (approximate: restarts from created_at; holds paused from updated_at).
create function sla_backfill() returns int language plpgsql security definer set search_path = public as $$
declare i incidents; n int := 0; begin
  for i in select * from incidents where status in ('new','assigned','in_progress','on_hold') and not exists (select 1 from ticket_slas where incident_id = incidents.id) loop
    perform sla_start(i, array['response','resolution'], i.created_at);
    if i.status = 'on_hold' then perform sla_emit(i.id, 'resolution', 'pause', i.updated_at); end if;
    if i.status = 'in_progress' then perform sla_emit(i.id, 'response', 'stop', i.updated_at); end if;
    n := n + 1;
  end loop; return n;
end $$;

-- ===== Privileges: none of the engine is callable by clients =====
revoke execute on function sla_window(business_calendars, date), sla_business_minutes(uuid, timestamptz, timestamptz), sla_add_business_minutes(uuid, timestamptz, numeric),
  sla_escalate(ticket_slas, sla_definitions, text), sla_recalc(uuid, timestamptz), sla_emit(uuid, text, text, timestamptz), sla_start(incidents, text[], timestamptz),
  sla_tick(timestamptz), sla_backfill() from public, anon, authenticated;

-- ===== Scheduling =====
-- Requires the pg_cron extension (Supabase: Database → Extensions → pg_cron). Without it the engine still reacts to ticket events
-- but breach/warning detection while idle will NOT run: see docs/SLA.md.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('resolve-sla-tick', '* * * * *', 'select public.sla_tick()');
  else
    raise notice 'pg_cron is not available: SLA breach/warning checks are NOT scheduled.';
  end if;
end $$;

-- Business calendars and SLA policy (before the tickets, so seeded tickets get SLA clocks).
insert into business_calendars (id, org_id, name, time_zone, hours)
select v.id::uuid, o.id, v.name, v.tz, v.hours::jsonb from (values
  ('b0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Acme HQ (Singapore)','Asia/Singapore','{"0":null,"1":[540,1020],"2":[540,1020],"3":[540,1020],"4":[540,1020],"5":[540,1020],"6":null}'),
  ('b0000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000002','Globex (New York)','America/New_York','{"0":null,"1":[540,1020],"2":[540,1020],"3":[540,1020],"4":[540,1020],"5":[540,1020],"6":null}')
) v(id, org, name, tz, hours) join organizations o on o.id = v.org::uuid on conflict do nothing; -- skipped for organizations that don't exist yet
insert into calendar_holidays (calendar_id, day, name, hours)
select c.id, v.day::date, v.name, v.hours::jsonb from (values
  ('b0000000-0000-0000-0000-000000000001','2026-12-25','Christmas Day',null),
  ('b0000000-0000-0000-0000-000000000001','2026-12-24','Christmas Eve (half day)','[540,780]')
) v(cal, day, name, hours) join business_calendars c on c.id = v.cal::uuid on conflict do nothing;
insert into sla_definitions (org_id, kind, priority, target_minutes, calendar_id, pause_statuses, stop_statuses)
select c.org_id, k.kind, p.pr, case k.kind when 'response' then p.resp else p.res end, c.id,
       case k.kind when 'resolution' then array['on_hold'] else array[]::text[] end,
       case k.kind when 'response' then array['in_progress','resolved','cancelled'] else array['resolved','cancelled'] end
from business_calendars c, (values ('response'),('resolution')) k(kind),
     (values ('P1',15,240),('P2',60,480),('P3',240,960),('P4',480,2400),('P5',960,4800)) p(pr,resp,res)
on conflict do nothing;

select public.sla_backfill() as tickets_backfilled;
