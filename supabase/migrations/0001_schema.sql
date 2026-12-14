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
