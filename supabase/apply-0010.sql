-- 0010: Phase 3E reports (bundle for the SQL editor; identical to migrations/0010_reports.sql)
-- 0010: Phase 3E reports. Tests: supabase/tests/reports.test.ts.
-- ONE function, SECURITY INVOKER: every number is computed under the caller's own row-level security (agents see their groups and unassigned
-- tickets; administrators and group managers see the organisation). It is NOT a view or a definer function, which would bypass RLS.
-- Calendar hours, not business hours. Days are bucketed in the zone you name. No data is stored or changed.
create function report_summary(p_org uuid, p_from date, p_to date, p_tz text, p_now timestamptz default now()) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare now_ timestamptz := coalesce(p_now, now()); vol jsonb; res jsonb; sla jsonb := '{}'; one jsonb; k text; bl jsonb; cs jsonb; n_res int; n_sv int; avg_sv numeric;
begin
  if auth.uid() is null or not coalesce(is_staff(p_org), false) then raise exception 'Reports are for staff' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_tz is null or p_from > p_to or p_to - p_from > 365 then raise exception 'Choose a range of at most 366 days, with the start before the end' using errcode = '22023'; end if;
  if not sla_valid_tz(p_tz) then raise exception 'Unknown time zone' using errcode = '22023'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('day', to_char(g.d, 'YYYY-MM-DD'), 'created', coalesce(c.n, 0), 'resolved', coalesce(r.n, 0)) order by g.d), '[]') into vol
  from generate_series(p_from, p_to, interval '1 day') as g(d)
  left join (select (created_at at time zone p_tz)::date as dd, count(*)::int n from incidents where org_id = p_org group by 1) c on c.dd = g.d::date
  left join (select (resolved_at at time zone p_tz)::date as dd, count(*)::int n from incidents where org_id = p_org and resolved_at is not null group by 1) r on r.dd = g.d::date;

  select count(*)::int, round((percentile_cont(0.5) within group (order by extract(epoch from resolved_at - created_at) / 3600))::numeric, 2) into n_res, avg_sv
  from incidents where org_id = p_org and resolved_at is not null and (resolved_at at time zone p_tz)::date between p_from and p_to;
  res := jsonb_build_object('count', n_res, 'median_hours', avg_sv);

  -- SLA: one entry per clock that STOPPED in the range (placed by its stop event). A reopened ticket has one resolution clock per resolution.
  foreach k in array array['response', 'resolution'] loop
    with clk as (select t.kind, t.breached, d.priority from ticket_slas t join sla_definitions d on d.id = t.definition_id
                 cross join lateral (select min(e.at) at from sla_events e where e.ticket_sla_id = t.id and e.type = 'stop') s
                 where t.org_id = p_org and t.stopped and t.kind = k and s.at is not null and (s.at at time zone p_tz)::date between p_from and p_to)
    select jsonb_build_object('met', count(*) filter (where not breached)::int, 'breached', count(*) filter (where breached)::int,
      'running_breached', (select count(*)::int from ticket_slas t where t.org_id = p_org and t.kind = k and t.active and not t.stopped and t.breached),
      'by_priority', coalesce((select jsonb_agg(jsonb_build_object('priority', priority, 'met', m, 'breached', b) order by priority)
                               from (select priority, (count(*) filter (where not breached))::int m, (count(*) filter (where breached))::int b from clk group by priority) x), '[]'))
    into one from clk;
    sla := sla || jsonb_build_object(k, one);
  end loop;

  -- Backlog is a snapshot of tickets open at p_now; the range does not apply.
  select coalesce(jsonb_agg(jsonb_build_object('group', gname, 'open', n, 'd0', d0, 'd1', d1, 'd3', d3, 'd7', d7) order by gname), '[]') into bl from (
    select case when i.assignment_group_id is null then 'Unassigned' else coalesce(g.name, 'Another group') end gname, count(*)::int n,
      (count(*) filter (where now_ - i.created_at < interval '1 day'))::int d0,
      (count(*) filter (where now_ - i.created_at >= interval '1 day' and now_ - i.created_at < interval '3 days'))::int d1,
      (count(*) filter (where now_ - i.created_at >= interval '3 days' and now_ - i.created_at < interval '7 days'))::int d3,
      (count(*) filter (where now_ - i.created_at >= interval '7 days'))::int d7
    from incidents i left join assignment_groups g on g.id = i.assignment_group_id
    where i.org_id = p_org and i.status in ('new', 'assigned', 'in_progress', 'on_hold') group by 1) x;

  select count(*)::int, round(avg(rating)::numeric, 2) into n_sv, avg_sv from satisfaction_surveys where org_id = p_org and (created_at at time zone p_tz)::date between p_from and p_to;
  cs := jsonb_build_object('count', n_sv, 'average', avg_sv, 'resolved', n_res, 'response_rate', case when n_res = 0 then null else least(1, round(n_sv::numeric / n_res, 2)) end);

  return jsonb_build_object('volume', vol, 'resolution', res, 'sla', sla, 'backlog', bl, 'csat', cs);
end $$;
revoke execute on function report_summary(uuid, date, date, text, timestamptz) from public, anon;
grant execute on function report_summary(uuid, date, date, text, timestamptz) to authenticated;
