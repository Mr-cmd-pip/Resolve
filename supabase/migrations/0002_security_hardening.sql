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
