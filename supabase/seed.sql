-- Fictional demo data: two organizations (Acme, Globex) for isolation testing.
-- PREREQUISITE: the auth users below must already exist in auth.users (ids fixed, see src/../supabase/tests/ids.ts).
-- Rows whose user does not exist are skipped. Run it ONCE: the sample incidents are not de-duplicated. Passwords are never stored here.
insert into organizations (id, name) values
  ('a0000000-0000-0000-0000-000000000001','Acme Corp'),
  ('a0000000-0000-0000-0000-000000000002','Globex Inc') on conflict do nothing;

insert into profiles (id, full_name, email)
select u.id, v.n, u.email from (values
  ('00000000-0000-0000-0000-000000000001','Emma Larsen'),('00000000-0000-0000-0000-000000000002','Raj Patel'),
  ('00000000-0000-0000-0000-000000000003','Ana Ruiz'),('00000000-0000-0000-0000-000000000004','Ben Okoro'),
  ('00000000-0000-0000-0000-000000000005','Gwen Tan'),('00000000-0000-0000-0000-000000000006','Alex Admin'),
  ('00000000-0000-0000-0000-000000000007','Kim Knowles'),('00000000-0000-0000-0000-000000000008','Zed Zhang'),
  ('00000000-0000-0000-0000-000000000009','Yara Yilmaz'),('00000000-0000-0000-0000-00000000000a','Bob Boss')
) v(id,n) join auth.users u on u.id = v.id::uuid on conflict do nothing;

insert into assignment_groups (id, org_id, name) values
  ('c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','IT Help Desk'),
  ('c0000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','Network Support'),
  ('c0000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000001','Application Support'),
  ('c0000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000001','Security Operations'),
  ('c0000000-0000-0000-0000-000000000005','a0000000-0000-0000-0000-000000000001','Infrastructure'),
  ('c0000000-0000-0000-0000-000000000006','a0000000-0000-0000-0000-000000000001','Account Management'),
  ('c0000000-0000-0000-0000-000000000007','a0000000-0000-0000-0000-000000000002','Globex Help Desk') on conflict do nothing;

insert into priority_rules (org_id, impact, urgency, priority)
select o.id, i, u, (array['P1','P2','P3','P2','P3','P4','P3','P4','P5'])[(i-1)*3+u]
from organizations o, generate_series(1,3) i, generate_series(1,3) u on conflict do nothing;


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

insert into memberships (org_id, user_id, role)
select v.o::uuid, p.id, v.r::user_role from (values
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','requester'),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','requester'),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','agent'),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000004','agent'),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000005','group_manager'),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000006','admin'),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000007','knowledge_manager'),
  ('a0000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000008','requester'),
  ('a0000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000009','agent'),
  ('a0000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000a','admin')
) v(o,u,r) join profiles p on p.id = v.u::uuid on conflict do nothing;

insert into group_members (group_id, user_id)
select v.g::uuid, p.id from (values
  ('c0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003'),
  ('c0000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000004'),
  ('c0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000005'),
  ('c0000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005'),
  ('c0000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000009')
) v(g,u) join profiles p on p.id = v.u::uuid on conflict do nothing;

-- Trusted seed context (no JWT): status/resolution fields are accepted as given.
insert into incidents (org_id, caller_id, short_description, description, category, impact, urgency, priority, status, assignment_group_id, assigned_to, resolution_code, resolution_notes, resolved_at)
select v.o::uuid, p.id, v.s, v.s || '. Reported by the user.', v.c, v.i, v.u, 'P3', v.st::incident_status, v.g::uuid, v.a::uuid, v.rc, v.rn, v.ra::timestamptz
from (values
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','VPN drops every 10 minutes','Network',2,1,'in_progress','c0000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000004',null,null,null),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','Cannot open shared finance drive','Access',2,2,'assigned','c0000000-0000-0000-0000-000000000006',null,null,null,null),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','Laptop battery swelling','Hardware',2,1,'new',null,null,null,null,null),
  ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','Printer queue stuck on floor 3','Hardware',3,3,'resolved','c0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','fixed','Cleared the spooler and restarted the print service.', now()::text),
  ('a0000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000008','Globex badge reader offline','Hardware',2,2,'assigned','c0000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000009',null,null,null)
) v(o,cu,s,c,i,u,st,g,a,rc,rn,ra) join profiles p on p.id = v.cu::uuid;

insert into incident_work_notes (incident_id, org_id, author_id, body)
select i.id, i.org_id, '00000000-0000-0000-0000-000000000004', 'Gateway firmware is two versions behind.' from incidents i where i.short_description like 'VPN%'
  and exists (select 1 from profiles where id='00000000-0000-0000-0000-000000000004');
insert into incident_comments (incident_id, org_id, author_id, body)
select i.id, i.org_id, '00000000-0000-0000-0000-000000000004', 'Which VPN client version are you using?' from incidents i where i.short_description like 'VPN%'
  and exists (select 1 from profiles where id='00000000-0000-0000-0000-000000000004');

insert into knowledge_articles (org_id, title, body_html, category, status, author_id)
select 'a0000000-0000-0000-0000-000000000001', v.t, v.b, v.c, v.s, p.id from (values
  ('Fixing VPN disconnects','<p>Update your VPN client, then switch to the <b>UDP</b> profile.</p>','Network','published'),
  ('Draft: laptop imaging guide','<p>Pending review.</p>','Hardware','review')) v(t,b,c,s)
  join profiles p on p.id = '00000000-0000-0000-0000-000000000007' where not exists (select 1 from knowledge_articles);

-- Workflow rules (after the tickets above so seeded tickets are not auto-assigned). Category -> group, then status 'assigned'.
insert into workflow_rules (org_id, name, trigger, condition, action)
select 'a0000000-0000-0000-0000-000000000001', 'Route ' || v.c, 'incident.created', jsonb_build_object('category', v.c), jsonb_build_object('type','assign_group','group_id', v.g)
from (values ('Network','c0000000-0000-0000-0000-000000000002'),('Security','c0000000-0000-0000-0000-000000000004'),('Access','c0000000-0000-0000-0000-000000000006'),
             ('Software','c0000000-0000-0000-0000-000000000003'),('Hardware','c0000000-0000-0000-0000-000000000005'),('Email','c0000000-0000-0000-0000-000000000001')) v(c,g)
where exists (select 1 from assignment_groups where id = v.g::uuid) and not exists (select 1 from workflow_rules where name = 'Route ' || v.c);
