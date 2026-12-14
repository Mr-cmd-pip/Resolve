-- Resolve: create YOUR organisation on a fresh project. NOT the demo seed: no fictional people, tickets or shared passwords.
-- Run once, after the migrations (setup-1/2/3) and after you have created your own user under Authentication -> Users.
-- Edit the three values below, then run the whole file in the SQL editor. It refuses to run twice for the same organisation name.
do $$
declare
  v_org_name    text := 'My Company';          -- EDIT: your organisation's name
  v_admin_email text := 'you@example.com';     -- EDIT: the email of the auth user who becomes the administrator
  v_time_zone   text := 'Europe/Copenhagen';   -- EDIT: an IANA zone (the business calendar the SLA clocks run on)
  v_org uuid; v_admin uuid; v_cal uuid; v_group uuid;
begin
  select id into v_admin from auth.users where lower(email) = lower(v_admin_email);
  if v_admin is null then raise exception 'No auth user with email %. Create it under Authentication -> Users first.', v_admin_email; end if;
  if not sla_valid_tz(v_time_zone) then raise exception 'Unknown time zone %', v_time_zone; end if;
  if exists (select 1 from organizations where name = v_org_name) then raise exception 'An organisation named % already exists; nothing was changed.', v_org_name; end if;

  insert into organizations (name) values (v_org_name) returning id into v_org;
  insert into memberships (org_id, user_id, role) values (v_org, v_admin, 'admin');

  -- Priority matrix (impact 1-3 x urgency 1-3), the same as the demo.
  insert into priority_rules (org_id, impact, urgency, priority)
  select v_org, i, u, (array['P1','P2','P3','P2','P3','P4','P3','P4','P5'])[(i-1)*3+u] from generate_series(1,3) i, generate_series(1,3) u;

  -- Business hours Monday-Friday 09:00-17:00 in your zone (minutes from midnight). Change them later in the app's data, not here.
  insert into business_calendars (org_id, name, time_zone, hours)
  values (v_org, 'Business hours', v_time_zone, '{"0":null,"1":[540,1020],"2":[540,1020],"3":[540,1020],"4":[540,1020],"5":[540,1020],"6":null}') returning id into v_cal;

  -- SLA targets in minutes of business time: response / resolution per priority. Edit these numbers if your policy differs.
  insert into sla_definitions (org_id, kind, priority, target_minutes, calendar_id, pause_statuses, stop_statuses)
  select v_org, k.kind, p.pr, case k.kind when 'response' then p.resp else p.res end, v_cal,
         case k.kind when 'resolution' then array['on_hold'] else array[]::text[] end,
         case k.kind when 'response' then array['in_progress','resolved','cancelled'] else array['resolved','cancelled'] end
  from (values ('response'),('resolution')) k(kind), (values ('P1',15,240),('P2',60,480),('P3',240,960),('P4',480,2400),('P5',960,4800)) p(pr,resp,res);

  -- One starting assignment group with the administrator in it, so a new ticket can be routed and assigned. The app can't create groups or add people yet: do that in SQL (see docs/DEPLOYMENT.md, section 4b, step 11).
  insert into assignment_groups (org_id, name) values (v_org, 'Service Desk') returning id into v_group;
  insert into group_members (group_id, user_id) values (v_group, v_admin);
  raise notice 'Created organisation % (%). Sign in as % to add catalog items; people and groups are added in SQL (docs/DEPLOYMENT.md 4b step 11).', v_org_name, v_org, v_admin_email;
end $$;
