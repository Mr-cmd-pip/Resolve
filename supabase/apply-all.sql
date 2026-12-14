-- Resolve schema. Every tenant table carries org_id; RLS keys off memberships.

create type user_role as enum ('requester','agent','group_manager','admin','knowledge_manager');
create type incident_status as enum ('new','assigned','in_progress','on_hold','resolved','closed','cancelled');

create table organizations (id uuid primary key default gen_random_uuid(), name text not null, created_at timestamptz default now());
create table profiles (id uuid primary key references auth.users on delete cascade, full_name text not null, email text not null);
create table memberships (
  org_id uuid not null references organizations on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  role user_role not null default 'requester',
  department_id uuid, primary key (org_id, user_id));
create table departments (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, name text not null);
create table assignment_groups (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, name text not null, unique(org_id,name));
create table group_members (group_id uuid references assignment_groups on delete cascade, user_id uuid references profiles on delete cascade, primary key (group_id,user_id));

create table priority_rules (org_id uuid not null references organizations on delete cascade, impact smallint check (impact between 1 and 3), urgency smallint check (urgency between 1 and 3), priority text not null check (priority in ('P1','P2','P3','P4','P5')), primary key (org_id,impact,urgency));

create table incident_counters (org_id uuid primary key references organizations on delete cascade, last_value bigint not null default 0);

create table incidents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  number text not null, caller_id uuid not null references profiles,
  short_description text not null check (length(short_description) between 3 and 160),
  description text not null default '', category text not null, subcategory text,
  impact smallint not null check (impact between 1 and 3), urgency smallint not null check (urgency between 1 and 3),
  priority text not null check (priority in ('P1','P2','P3','P4','P5')),
  priority_override_reason text,
  assignment_group_id uuid references assignment_groups, assigned_to uuid references profiles,
  status incident_status not null default 'new',
  hold_reason text, resolution_code text, resolution_notes text, resolved_at timestamptz, closed_at timestamptz,
  version int not null default 1,            -- optimistic concurrency
  fts tsvector generated always as (to_tsvector('english', short_description || ' ' || description)) stored,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(org_id, number),
  check (status not in ('resolved','closed') or (resolution_code is not null and length(coalesce(resolution_notes,'')) >= 10)));
create index on incidents (org_id, status, priority);
create index on incidents (org_id, assignment_group_id, status);
create index on incidents (caller_id);
create index on incidents using gin (fts);

create table incident_status_history (id bigserial primary key, incident_id uuid not null references incidents on delete cascade, org_id uuid not null, from_status incident_status, to_status incident_status not null, actor_id uuid, reason text, at timestamptz not null default now());
create table incident_comments (id uuid primary key default gen_random_uuid(), incident_id uuid not null references incidents on delete cascade, org_id uuid not null, author_id uuid not null references profiles, body text not null, created_at timestamptz default now());
-- Work notes are a separate table so requester RLS can exclude them entirely.
create table incident_work_notes (id uuid primary key default gen_random_uuid(), incident_id uuid not null references incidents on delete cascade, org_id uuid not null, author_id uuid not null references profiles, body text not null, created_at timestamptz default now());
create table incident_attachments (id uuid primary key default gen_random_uuid(), incident_id uuid not null references incidents on delete cascade, org_id uuid not null, storage_path text not null, file_name text not null, mime_type text not null check (mime_type in ('image/png','image/jpeg','application/pdf','text/plain')), size_bytes int not null check (size_bytes <= 10485760), uploaded_by uuid references profiles, created_at timestamptz default now());

create table service_catalog_items (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, name text not null, description text, requires_approval boolean not null default false, fulfillment_group_id uuid references assignment_groups, tasks jsonb not null default '[]', active boolean default true);
create table catalog_item_fields (id uuid primary key default gen_random_uuid(), item_id uuid not null references service_catalog_items on delete cascade, org_id uuid not null, label text not null, kind text not null check (kind in ('text','select','date','boolean')), required boolean default false, options jsonb);
create table service_requests (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, number text not null, requester_id uuid not null references profiles, status text not null default 'submitted' check (status in ('submitted','pending_approval','approved','rejected','fulfilling','closed','cancelled')), rejection_reason text, created_at timestamptz default now(), unique(org_id,number));
create table requested_items (id uuid primary key default gen_random_uuid(), request_id uuid not null references service_requests on delete cascade, org_id uuid not null, item_id uuid not null references service_catalog_items, answers jsonb not null default '{}');
create table fulfillment_tasks (id uuid primary key default gen_random_uuid(), request_id uuid not null references service_requests on delete cascade, org_id uuid not null, title text not null, assignment_group_id uuid references assignment_groups, status text not null default 'open' check (status in ('open','in_progress','done')));
create table approvals (id uuid primary key default gen_random_uuid(), request_id uuid not null references service_requests on delete cascade, org_id uuid not null, approver_id uuid not null references profiles, decision text not null default 'pending' check (decision in ('pending','approved','rejected')), reason text, decided_at timestamptz, check (decision <> 'rejected' or length(coalesce(reason,'')) > 0));

create table workflow_rules (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, name text not null, trigger text not null, condition jsonb not null default '{}', action jsonb not null, active boolean default true);
create table workflow_execution_logs (id bigserial primary key, org_id uuid not null, rule_id uuid references workflow_rules, ticket_id uuid not null, event_id text not null, at timestamptz default now(), unique (rule_id, ticket_id, event_id)); -- unique key = duplicate-execution guard

create table business_calendars (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, name text not null, utc_offset_minutes int not null default 0, hours jsonb not null);
create table calendar_holidays (calendar_id uuid references business_calendars on delete cascade, day date not null, name text, primary key (calendar_id, day));
create table sla_definitions (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, kind text not null check (kind in ('response','resolution')), priority text not null, target_minutes int not null check (target_minutes > 0), calendar_id uuid references business_calendars, pause_statuses text[] not null default '{}', stop_statuses text[] not null default '{}', escalation_thresholds numeric[] not null default '{0.75,1}', unique (org_id, kind, priority));
create table ticket_slas (id uuid primary key default gen_random_uuid(), org_id uuid not null, incident_id uuid not null references incidents on delete cascade, definition_id uuid not null references sla_definitions, breached boolean not null default false, active boolean not null default true);
create table sla_events (id bigserial primary key, ticket_sla_id uuid not null references ticket_slas on delete cascade, org_id uuid not null, type text not null check (type in ('start','pause','resume','stop','warn','breach')), at timestamptz not null default now(), unique (ticket_sla_id, type, at));

create table knowledge_bases (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, name text not null);
create table knowledge_articles (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, kb_id uuid references knowledge_bases, title text not null, body_html text not null, category text, status text not null default 'draft' check (status in ('draft','review','published','retired')), version int not null default 1, author_id uuid references profiles, related_incident_ids uuid[] default '{}', view_count int default 0, fts tsvector generated always as (to_tsvector('english', title || ' ' || regexp_replace(body_html, '<[^>]+>', ' ', 'g'))) stored, updated_at timestamptz default now());
create index on knowledge_articles using gin (fts);
create table knowledge_article_versions (id bigserial primary key, article_id uuid references knowledge_articles on delete cascade, org_id uuid not null, version int not null, title text, body_html text, edited_by uuid, at timestamptz default now());
create table knowledge_feedback (id bigserial primary key, article_id uuid references knowledge_articles on delete cascade, org_id uuid not null, user_id uuid references profiles, helpful boolean not null, unique(article_id,user_id));

create table assets (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade, kind text not null check (kind in ('computer','license','network')), name text not null, serial text, status text not null default 'in_stock', warranty_until date); -- no credential columns by design
create table asset_assignments (id uuid primary key default gen_random_uuid(), asset_id uuid references assets on delete cascade, org_id uuid not null, user_id uuid references profiles, from_at timestamptz default now(), to_at timestamptz);
create table notifications (id uuid primary key default gen_random_uuid(), org_id uuid not null, user_id uuid not null references profiles, kind text not null, ref_id uuid, body text not null, read_at timestamptz, created_at timestamptz default now());
create table satisfaction_surveys (id uuid primary key default gen_random_uuid(), incident_id uuid unique references incidents on delete cascade, org_id uuid not null, user_id uuid references profiles, rating smallint not null check (rating between 1 and 5), comment text, created_at timestamptz default now());
create table audit_logs (id bigserial primary key, org_id uuid not null, actor_id uuid, action text not null, entity text not null, entity_id text, detail jsonb, at timestamptz default now());

-- ===== helpers (security definer so RLS policies don't recurse) =====
create function auth_role(o uuid) returns user_role language sql stable security definer set search_path = public as
$$ select role from memberships where org_id = o and user_id = auth.uid() $$;
create function is_staff(o uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(auth_role(o) in ('agent','group_manager','admin'), false) $$;
create function in_group(g uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from group_members where group_id = g and user_id = auth.uid()) $$;

-- Transaction-safe numbering: row lock on the counter serialises concurrent creators.
create function next_incident_number(o uuid) returns text language plpgsql as $$
declare v bigint; begin
  insert into incident_counters(org_id,last_value) values (o,1)
    on conflict (org_id) do update set last_value = incident_counters.last_value + 1 returning last_value into v;
  return 'INC' || lpad(v::text, 7, '0'); end $$;

-- Server-side priority from the org's matrix.
create function set_incident_defaults() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.number := next_incident_number(new.org_id);
    new.caller_id := coalesce(new.caller_id, auth.uid());
  end if;
  if tg_op = 'INSERT' or (new.impact,new.urgency) is distinct from (old.impact,old.urgency) then
    if new.priority_override_reason is null or tg_op = 'INSERT' then
      select priority into new.priority from priority_rules where org_id=new.org_id and impact=new.impact and urgency=new.urgency;
      if new.priority is null then raise exception 'no priority rule for % / %', new.impact, new.urgency; end if;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if new.version <> old.version then raise exception 'concurrent update: incident changed (have v%, db v%)', new.version, old.version using errcode='40001'; end if;
    new.version := old.version + 1; new.updated_at := now();
    if old.status in ('closed','cancelled') and new.status <> old.status then raise exception 'terminal state'; end if;
    if new.status = 'resolved' and old.status <> 'resolved' then new.resolved_at := now(); end if;
    if new.status = 'closed' then new.closed_at := coalesce(old.closed_at, now()); end if;
    if new.priority is distinct from old.priority and (new.priority_override_reason is null or length(trim(new.priority_override_reason)) < 5) and
       (new.impact,new.urgency) is not distinct from (old.impact,old.urgency) then raise exception 'priority override requires a reason'; end if;
    if new.status is distinct from old.status then
      insert into incident_status_history(incident_id,org_id,from_status,to_status,actor_id,reason) values (new.id,new.org_id,old.status,new.status,auth.uid(),coalesce(new.hold_reason,new.resolution_notes));
    end if;
    if new.priority is distinct from old.priority or new.assignment_group_id is distinct from old.assignment_group_id or new.assigned_to is distinct from old.assigned_to then
      insert into audit_logs(org_id,actor_id,action,entity,entity_id,detail) values (new.org_id,auth.uid(),'incident.update','incident',new.id::text,
        jsonb_build_object('priority',jsonb_build_array(old.priority,new.priority),'group',jsonb_build_array(old.assignment_group_id,new.assignment_group_id),'assignee',jsonb_build_array(old.assigned_to,new.assigned_to),'reason',new.priority_override_reason));
    end if;
  end if;
  return new; end $$;
create trigger incidents_defaults before insert or update on incidents for each row execute function set_incident_defaults();

create function log_creation() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into incident_status_history(incident_id,org_id,from_status,to_status,actor_id) values (new.id,new.org_id,null,new.status,auth.uid()); return new; end $$;
create trigger incidents_created after insert on incidents for each row execute function log_creation();

-- ===== RLS =====
do $$ declare t text; begin
  foreach t in array array['organizations','profiles','memberships','departments','assignment_groups','group_members','priority_rules','incident_counters','incidents','incident_status_history','incident_comments','incident_work_notes','incident_attachments','service_catalog_items','catalog_item_fields','service_requests','requested_items','fulfillment_tasks','approvals','workflow_rules','workflow_execution_logs','business_calendars','calendar_holidays','sla_definitions','ticket_slas','sla_events','knowledge_bases','knowledge_articles','knowledge_article_versions','knowledge_feedback','assets','asset_assignments','notifications','satisfaction_surveys','audit_logs']
  loop execute format('alter table %I enable row level security', t); end loop; end $$;

-- Org-scoped read for reference data; writes limited to admins.
do $$ declare t text; begin
  foreach t in array array['departments','assignment_groups','priority_rules','service_catalog_items','business_calendars','sla_definitions','knowledge_bases']
  loop
    execute format('create policy "%1$s read" on %1$I for select using (auth_role(org_id) is not null)', t);
    execute format('create policy "%1$s admin write" on %1$I for all using (auth_role(org_id)=''admin'') with check (auth_role(org_id)=''admin'')', t);
  end loop; end $$;
create policy "org read" on organizations for select using (auth_role(id) is not null);
create policy "own profile" on profiles for select using (id = auth.uid() or exists (select 1 from memberships a join memberships b on a.org_id=b.org_id where a.user_id=auth.uid() and b.user_id=profiles.id));
create policy "own membership" on memberships for select using (user_id = auth.uid() or is_staff(org_id));
create policy "group members read" on group_members for select using (exists (select 1 from assignment_groups g where g.id=group_id and auth_role(g.org_id) is not null));
create policy "group members admin" on group_members for all using (exists (select 1 from assignment_groups g where g.id=group_id and auth_role(g.org_id) in ('admin','group_manager')));
create policy "catalog fields read" on catalog_item_fields for select using (auth_role(org_id) is not null);
create policy "catalog fields admin" on catalog_item_fields for all using (auth_role(org_id)='admin');
create policy "holidays read" on calendar_holidays for select using (exists (select 1 from business_calendars c where c.id=calendar_id and auth_role(c.org_id) is not null));

-- Incidents: requesters see own; staff see own-org tickets in their groups (admins/managers see all in org).
create policy "incidents read" on incidents for select using (
  caller_id = auth.uid()
  or auth_role(org_id) in ('admin','group_manager')
  or (is_staff(org_id) and (assignment_group_id is null or in_group(assignment_group_id))));
create policy "incidents create" on incidents for insert with check (auth_role(org_id) is not null and caller_id = auth.uid() and status = 'new' and assigned_to is null and assignment_group_id is null
  or is_staff(org_id));
create policy "incidents staff update" on incidents for update using (is_staff(org_id) and (auth_role(org_id) in ('admin','group_manager') or assignment_group_id is null or in_group(assignment_group_id)));
-- Requester reopen goes through reopen_incident() below, not a direct update policy.

create function reopen_incident(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare i incidents; begin
  select * into i from incidents where id=p_id for update;
  if i.caller_id <> auth.uid() then raise exception 'forbidden'; end if;
  if i.status <> 'resolved' or i.resolved_at < now() - interval '7 days' then raise exception 'not eligible for reopen'; end if;
  update incidents set status='in_progress', version=version where id=p_id; end $$;

create policy "history read" on incident_status_history for select using (exists (select 1 from incidents i where i.id=incident_id));
-- Comments: visible/addable by anyone who can see the incident (RLS on incidents applies in subquery).
create policy "comments read" on incident_comments for select using (exists (select 1 from incidents i where i.id=incident_id));
create policy "comments add" on incident_comments for insert with check (author_id=auth.uid() and exists (select 1 from incidents i where i.id=incident_id));
-- Work notes: staff only. Requesters get zero rows and cannot insert.
create policy "worknotes read" on incident_work_notes for select using (is_staff(org_id) and exists (select 1 from incidents i where i.id=incident_id));
create policy "worknotes add" on incident_work_notes for insert with check (is_staff(org_id) and author_id=auth.uid() and exists (select 1 from incidents i where i.id=incident_id));
create policy "attachments read" on incident_attachments for select using (exists (select 1 from incidents i where i.id=incident_id));
create policy "attachments add" on incident_attachments for insert with check (uploaded_by=auth.uid() and exists (select 1 from incidents i where i.id=incident_id));

create policy "requests read" on service_requests for select using (requester_id=auth.uid() or is_staff(org_id));
create policy "requests create" on service_requests for insert with check (requester_id=auth.uid() and auth_role(org_id) is not null and status='submitted');
create policy "requests staff update" on service_requests for update using (is_staff(org_id));
create policy "req items read" on requested_items for select using (exists (select 1 from service_requests r where r.id=request_id));
create policy "req items add" on requested_items for insert with check (exists (select 1 from service_requests r where r.id=request_id and r.requester_id=auth.uid()));
create policy "tasks read" on fulfillment_tasks for select using (exists (select 1 from service_requests r where r.id=request_id));
create policy "tasks staff" on fulfillment_tasks for all using (is_staff(org_id));
create policy "approvals read" on approvals for select using (approver_id=auth.uid() or is_staff(org_id));
create policy "approvals decide" on approvals for update using (approver_id=auth.uid()) with check (approver_id=auth.uid());

create policy "wf admin" on workflow_rules for all using (auth_role(org_id)='admin');
create policy "wf logs admin" on workflow_execution_logs for select using (auth_role(org_id)='admin');
create policy "ticket_slas read" on ticket_slas for select using (is_staff(org_id));
create policy "sla_events read" on sla_events for select using (is_staff(org_id));
-- sla/workflow/audit/counter writes: service role only (Edge Functions), so no insert policies exist.
create policy "audit admin" on audit_logs for select using (auth_role(org_id)='admin');

create policy "kb read" on knowledge_articles for select using (auth_role(org_id) is not null and (status='published' or auth_role(org_id) in ('knowledge_manager','admin','agent','group_manager') and author_id is not null));
create policy "kb write" on knowledge_articles for all using (auth_role(org_id) in ('knowledge_manager','admin') or (auth_role(org_id)='agent' and author_id=auth.uid() and status in ('draft','review')))
  with check (auth_role(org_id) in ('knowledge_manager','admin') or (auth_role(org_id)='agent' and author_id=auth.uid() and status in ('draft','review'))); -- only managers publish/retire
create policy "kb versions read" on knowledge_article_versions for select using (auth_role(org_id) in ('knowledge_manager','admin','agent'));
create policy "kb feedback add" on knowledge_feedback for insert with check (user_id=auth.uid() and auth_role(org_id) is not null);
create policy "kb feedback read" on knowledge_feedback for select using (is_staff(org_id) or auth_role(org_id)='knowledge_manager');

create policy "assets staff" on assets for all using (is_staff(org_id));
create policy "assets own read" on assets for select using (exists (select 1 from asset_assignments a where a.asset_id=id and a.user_id=auth.uid() and a.to_at is null));
create policy "assignments staff" on asset_assignments for all using (is_staff(org_id));
create policy "notif own" on notifications for select using (user_id=auth.uid());
create policy "notif mark read" on notifications for update using (user_id=auth.uid()) with check (user_id=auth.uid());
create policy "survey add" on satisfaction_surveys for insert with check (user_id=auth.uid() and exists (select 1 from incidents i where i.id=incident_id and i.caller_id=auth.uid() and i.status in ('resolved','closed')));
create policy "survey read" on satisfaction_surveys for select using (user_id=auth.uid() or is_staff(org_id));

-- Private attachments bucket; path convention: <org_id>/<incident_id>/<file>
insert into storage.buckets (id, name, public) values ('attachments','attachments', false) on conflict do nothing;
create policy "attachments objects read" on storage.objects for select using (bucket_id='attachments' and exists (select 1 from incidents i where i.id = ((storage.foldername(name))[2])::uuid and i.org_id = ((storage.foldername(name))[1])::uuid));
create policy "attachments objects write" on storage.objects for insert with check (bucket_id='attachments' and exists (select 1 from incidents i where i.id = ((storage.foldername(name))[2])::uuid and i.org_id = ((storage.foldername(name))[1])::uuid));
-- Corrective migration for 0001 (found by supabase/tests/security.test.ts). 0001 is left untouched.

-- ===== 1. Schema additions =====
alter table incidents add column cancel_reason text;
create table saved_views (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations on delete cascade,
  user_id uuid not null references profiles on delete cascade default auth.uid(), name text not null check (length(name) between 1 and 60),
  filters jsonb not null default '{}', created_at timestamptz default now(), unique (user_id, name));
alter table saved_views enable row level security;
create policy "own views" on saved_views for all using (user_id = auth.uid() and auth_role(org_id) is not null) with check (user_id = auth.uid() and auth_role(org_id) is not null);

create index on incident_comments (incident_id, created_at);
create index on incident_work_notes (incident_id, created_at);
create index on incident_status_history (incident_id, at);
create index on incident_attachments (incident_id);
create index on incidents (assigned_to) where assigned_to is not null;
create index on memberships (user_id);
create index on group_members (user_id);
create index on notifications (user_id, read_at);
create index on audit_logs (org_id, at desc);
create index on ticket_slas (incident_id);
create index on sla_events (ticket_sla_id);
create index on knowledge_articles (org_id, status);

-- ===== 2. Privileges: RLS is not enough (TRUNCATE ignores it) =====
revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke insert, update, delete on audit_logs, incident_status_history, ticket_slas, sla_events, workflow_execution_logs, incident_counters from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;

-- ===== 3. Transition table (mirrors src/domain/lifecycle.ts; a test enforces parity) =====
create function valid_transition(a incident_status, b incident_status) returns boolean language sql immutable as $$
  select (a::text, b::text) in (
    ('new','assigned'),('new','in_progress'),('new','cancelled'),
    ('assigned','in_progress'),('assigned','on_hold'),('assigned','resolved'),('assigned','cancelled'),
    ('in_progress','on_hold'),('in_progress','resolved'),('in_progress','assigned'),('in_progress','cancelled'),
    ('on_hold','in_progress'),('on_hold','assigned'),('on_hold','cancelled'),
    ('resolved','closed'),('resolved','in_progress')) $$;

-- ===== 4. Numbering: definer-only, not callable by clients =====
create or replace function next_incident_number(o uuid) returns text language plpgsql security definer set search_path = public as $$
declare v bigint; begin
  insert into incident_counters(org_id,last_value) values (o,1)
    on conflict (org_id) do update set last_value = incident_counters.last_value + 1 returning last_value into v;
  return 'INC' || lpad(v::text, 7, '0'); end $$;
revoke execute on function next_incident_number(uuid) from public, anon, authenticated;

-- ===== 5. Incident trigger: lifecycle, version lock, immutability, priority & audit rules =====
create or replace function set_incident_defaults() returns trigger language plpgsql security definer set search_path = public as $$
declare calc text; uid uuid := auth.uid(); h text;
begin
  if new.assignment_group_id is not null and not exists (select 1 from assignment_groups g where g.id = new.assignment_group_id and g.org_id = new.org_id) then
    raise exception 'assignment group belongs to another organization' using errcode = '42501'; end if;

  if tg_op = 'INSERT' then
    new.number := next_incident_number(new.org_id);
    new.caller_id := coalesce(new.caller_id, uid);
    new.version := 1; new.created_at := now(); new.updated_at := now();
    if uid is not null then new.status := 'new'; new.resolved_at := null; new.closed_at := null; end if; -- clients always start at 'new'
    select priority into calc from priority_rules where org_id = new.org_id and impact = new.impact and urgency = new.urgency;
    if calc is null then raise exception 'no priority rule for impact % urgency %', new.impact, new.urgency; end if;
    new.priority := calc;
    return new;
  end if;

  -- UPDATE
  if (new.org_id, new.number, new.caller_id, new.created_at) is distinct from (old.org_id, old.number, old.caller_id, old.created_at) then
    raise exception 'immutable column changed' using errcode = '42501'; end if;
  if new.version <> old.version + 1 then
    raise exception 'version conflict: incident changed since you loaded it' using errcode = '40001'; end if;
  if old.status in ('closed','cancelled') then raise exception 'incident is % and can no longer be changed', old.status; end if;
  new.updated_at := now();

  if new.status is distinct from old.status then
    if not valid_transition(old.status, new.status) then raise exception 'illegal transition % -> %', old.status, new.status; end if;
    if new.status = 'assigned' and new.assignment_group_id is null then raise exception 'assignment group is required'; end if;
    if new.status = 'on_hold' and length(trim(coalesce(new.hold_reason,''))) = 0 then raise exception 'hold reason is required'; end if;
    if new.status = 'cancelled' and length(trim(coalesce(new.cancel_reason,''))) = 0 then raise exception 'cancellation reason is required'; end if;
    if new.status = 'resolved' and (new.resolution_code is null or length(trim(coalesce(new.resolution_notes,''))) < 10) then
      raise exception 'resolution code and notes (min 10 chars) are required'; end if;
    if old.status = 'resolved' and new.status = 'in_progress' then
      if old.resolved_at < now() - interval '7 days' then raise exception 'reopen window of 7 days has passed'; end if;
      new.resolved_at := null; end if;
    if new.status = 'resolved' then new.resolved_at := now(); end if;
    if new.status = 'closed' then new.closed_at := now(); end if;
    h := case new.status when 'on_hold' then new.hold_reason when 'cancelled' then new.cancel_reason when 'resolved' then new.resolution_notes end;
    if old.status = 'on_hold' and new.status <> 'on_hold' then new.hold_reason := null; end if;
    insert into incident_status_history(incident_id,org_id,from_status,to_status,actor_id,reason) values (new.id,new.org_id,old.status,new.status,uid,h);
  end if;

  -- priority: re-triage recalculates (and clears any override); a manual change needs staff + a fresh reason
  if (new.impact,new.urgency) is distinct from (old.impact,old.urgency) then
    select priority into calc from priority_rules where org_id = new.org_id and impact = new.impact and urgency = new.urgency;
    if calc is null then raise exception 'no priority rule for impact % urgency %', new.impact, new.urgency; end if;
    new.priority := calc; new.priority_override_reason := null;
  elsif new.priority is distinct from old.priority then
    if uid is not null and not is_staff(new.org_id) then raise exception 'not authorized to override priority' using errcode = '42501'; end if;
    if length(trim(coalesce(new.priority_override_reason,''))) < 5 or new.priority_override_reason is not distinct from old.priority_override_reason then
      raise exception 'priority override requires a new reason (min 5 chars)'; end if;
  end if;

  -- assignee must belong to the (same-org) group; a group change drops an assignee who isn't a member
  if new.assignment_group_id is distinct from old.assignment_group_id and new.assigned_to is not distinct from old.assigned_to
     and new.assigned_to is not null and not exists (select 1 from group_members m where m.group_id = new.assignment_group_id and m.user_id = new.assigned_to) then
    new.assigned_to := null; end if;
  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null and not exists (select 1 from group_members m where m.group_id = new.assignment_group_id and m.user_id = new.assigned_to) then
    raise exception 'assignee is not a member of the assignment group'; end if;

  if (new.priority, new.assignment_group_id, new.assigned_to) is distinct from (old.priority, old.assignment_group_id, old.assigned_to) then
    insert into audit_logs(org_id,actor_id,action,entity,entity_id,detail) values (new.org_id,uid,'incident.update','incident',new.id::text,
      jsonb_build_object('priority',jsonb_build_array(old.priority,new.priority),'group',jsonb_build_array(old.assignment_group_id,new.assignment_group_id),
                         'assignee',jsonb_build_array(old.assigned_to,new.assigned_to),'reason',new.priority_override_reason));
  end if;
  return new;
end $$;

create or replace function reopen_incident(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare i incidents; begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select * into i from incidents where id = p_id for update;
  if not found or i.caller_id <> auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
  if i.status <> 'resolved' then raise exception 'only resolved incidents can be reopened'; end if;
  update incidents set status = 'in_progress', version = version + 1 where id = p_id; -- trigger enforces the 7-day window
end $$;
revoke execute on function reopen_incident(uuid) from public, anon;
grant execute on function reopen_incident(uuid) to authenticated;

-- ===== 6. Policies =====
drop policy "incidents create" on incidents;
create policy "incidents create" on incidents for insert with check (
  auth_role(org_id) is not null
  and exists (select 1 from memberships m where m.org_id = incidents.org_id and m.user_id = incidents.caller_id)
  and ((caller_id = auth.uid() and status = 'new' and assigned_to is null and assignment_group_id is null and resolution_code is null
        and resolution_notes is null and hold_reason is null and cancel_reason is null and priority_override_reason is null)
       or is_staff(org_id)));
drop policy "incidents staff update" on incidents;
create policy "incidents staff update" on incidents for update
  using (is_staff(org_id) and (auth_role(org_id) in ('admin','group_manager') or assignment_group_id is null or in_group(assignment_group_id)))
  with check (is_staff(org_id)); -- check is looser so agents can reassign to groups they are not in

-- child tables: org_id must match the incident, comments only while open
drop policy "history read" on incident_status_history;
create policy "history read" on incident_status_history for select using (exists (select 1 from incidents i where i.id = incident_id and i.org_id = incident_status_history.org_id));
drop policy "comments read" on incident_comments; drop policy "comments add" on incident_comments;
create policy "comments read" on incident_comments for select using (exists (select 1 from incidents i where i.id = incident_id and i.org_id = incident_comments.org_id));
create policy "comments add" on incident_comments for insert with check (author_id = auth.uid()
  and exists (select 1 from incidents i where i.id = incident_id and i.org_id = incident_comments.org_id and i.status not in ('closed','cancelled')));
drop policy "worknotes read" on incident_work_notes; drop policy "worknotes add" on incident_work_notes;
create policy "worknotes read" on incident_work_notes for select using (is_staff(org_id) and exists (select 1 from incidents i where i.id = incident_id and i.org_id = incident_work_notes.org_id));
create policy "worknotes add" on incident_work_notes for insert with check (is_staff(org_id) and author_id = auth.uid()
  and exists (select 1 from incidents i where i.id = incident_id and i.org_id = incident_work_notes.org_id and i.status not in ('closed','cancelled')));
drop policy "attachments read" on incident_attachments; drop policy "attachments add" on incident_attachments;
create policy "attachments read" on incident_attachments for select using (exists (select 1 from incidents i where i.id = incident_id and i.org_id = incident_attachments.org_id));
create policy "attachments add" on incident_attachments for insert with check (uploaded_by = auth.uid()
  and exists (select 1 from incidents i where i.id = incident_id and i.org_id = incident_attachments.org_id and i.status not in ('closed','cancelled')));

-- memberships: admins manage their own org only; nobody edits their own privileges via the client
create policy "admin manage memberships" on memberships for all using (auth_role(org_id) = 'admin' and user_id <> auth.uid()) with check (auth_role(org_id) = 'admin' and user_id <> auth.uid());

-- profiles: self, or people you legitimately work with (requesters see staff, not each other)
create function can_see_profile(p uuid) returns boolean language sql stable security definer set search_path = public as $$
  select p = auth.uid() or exists (
    select 1 from memberships a join memberships b on a.org_id = b.org_id
    where a.user_id = auth.uid() and b.user_id = p
      and (a.role in ('agent','group_manager','admin') or b.role in ('agent','group_manager','admin','knowledge_manager'))) $$;
drop policy "own profile" on profiles;
create policy "visible profiles" on profiles for select using (can_see_profile(id));

create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, full_name, email) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)), new.email) on conflict do nothing;
  return new; end $$; -- creates a profile ONLY; org membership/role is granted by an admin, never by the signup payload
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- group membership: the user must belong to the group's organisation
create function check_group_member() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from assignment_groups g join memberships m on m.org_id = g.org_id where g.id = new.group_id and m.user_id = new.user_id) then
    raise exception 'user is not a member of the group''s organization'; end if;
  return new; end $$;
create trigger group_members_org before insert or update on group_members for each row execute function check_group_member();

-- knowledge: only knowledge managers/admins publish or retire; authors edit their own drafts; version history is automatic
drop policy "kb read" on knowledge_articles; drop policy "kb write" on knowledge_articles;
create policy "kb read" on knowledge_articles for select using (auth_role(org_id) is not null and (status = 'published' or auth_role(org_id) in ('knowledge_manager','admin') or author_id = auth.uid()));
create policy "kb insert" on knowledge_articles for insert with check (author_id = auth.uid() and (auth_role(org_id) in ('knowledge_manager','admin') or (auth_role(org_id) in ('agent','group_manager') and status in ('draft','review'))));
create policy "kb update" on knowledge_articles for update using (auth_role(org_id) in ('knowledge_manager','admin') or (author_id = auth.uid() and auth_role(org_id) in ('agent','group_manager') and status in ('draft','review')))
  with check (auth_role(org_id) in ('knowledge_manager','admin') or (author_id = auth.uid() and auth_role(org_id) in ('agent','group_manager') and status in ('draft','review')));
create policy "kb delete" on knowledge_articles for delete using (auth_role(org_id) in ('knowledge_manager','admin'));
create function article_versioning() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if (new.org_id) is distinct from (old.org_id) then raise exception 'immutable column changed' using errcode = '42501'; end if;
    if (new.title, new.body_html) is distinct from (old.title, old.body_html) then new.version := old.version + 1; end if;
    new.updated_at := now();
  end if;
  return new; end $$;
create trigger kb_before before update on knowledge_articles for each row execute function article_versioning();
create function article_snapshot() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.version <> old.version then
    insert into knowledge_article_versions(article_id, org_id, version, title, body_html, edited_by) values (new.id, new.org_id, new.version, new.title, new.body_html, auth.uid()); end if;
  return new; end $$;
create trigger kb_after after insert or update on knowledge_articles for each row execute function article_snapshot();
