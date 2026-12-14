-- 0005: Phase 2F security review. Corrective migration (0001–0004 are already applied to the hosted project).
-- Every item here has a failing test in supabase/tests/{hardening,isolation,ratelimit}.test.ts against 0001–0004.

-- ===== 1. Function hygiene =====
-- search_path must end in pg_temp: otherwise a user with TEMP privilege can shadow a table a SECURITY DEFINER function names unqualified.
-- Trigger functions are never meant to be callable through the API; trigger firing does not check EXECUTE.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.prorettype = 'trigger'::regtype as is_trigger from pg_proc p
           where p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('alter function %s set search_path = public, pg_temp', f.sig);
    if f.is_trigger then execute format('revoke execute on function %s from public, anon, authenticated', f.sig); end if;
  end loop;
end $$;

-- storage policies run as the caller: a malformed path must not raise a cast error, it must simply not match
create function safe_uuid(t text) returns uuid language plpgsql immutable set search_path = public, pg_temp as $$
begin return t::uuid; exception when others then return null; end $$;

-- ===== 2. Phase 3 tables that take org_id from the client are closed to writes until they are rebuilt with org-checking triggers =====
revoke insert, update, delete on fulfillment_tasks, requested_items, approvals, asset_assignments, catalog_item_fields from authenticated;

-- ===== 3. Notifications: users may only mark their own as read =====
revoke insert, update, delete on notifications from authenticated;
grant update (read_at) on notifications to authenticated;

-- ===== 4. Survey cannot be filed under another organisation =====
drop policy "survey add" on satisfaction_surveys;
create policy "survey add" on satisfaction_surveys for insert with check (user_id = auth.uid() and exists (
  select 1 from incidents i where i.id = incident_id and i.org_id = satisfaction_surveys.org_id and i.caller_id = auth.uid() and i.status in ('resolved','closed')));

-- ===== 5. resolved_at / closed_at are server-owned =====
create function lock_incident_dates() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    if not (new.status = 'resolved' and old.status <> 'resolved') and not (old.status = 'resolved' and new.status = 'in_progress') then new.resolved_at := old.resolved_at; end if;
    if not (new.status = 'closed' and old.status <> 'closed') then new.closed_at := old.closed_at; end if;
  end if;
  return new;
end $$;
create trigger incidents_lock_dates before update on incidents for each row execute function lock_incident_dates(); -- sorts after incidents_defaults
revoke execute on function lock_incident_dates() from public, anon, authenticated;

-- ===== 6. Assignee check on INSERT (it only existed on UPDATE) =====
create function check_incident_assignee() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and new.assigned_to is not null and not exists (
       select 1 from memberships m join group_members g on g.user_id = m.user_id
       where m.org_id = new.org_id and m.user_id = new.assigned_to and m.role in ('agent','group_manager','admin') and g.group_id = new.assignment_group_id) then
    raise exception 'assignee must be a staff member of the assignment group' using errcode = '42501'; end if;
  return new;
end $$;
create trigger incidents_assignee before insert on incidents for each row execute function check_incident_assignee();
revoke execute on function check_incident_assignee() from public, anon, authenticated;

-- ===== 7. Article versions follow article visibility (agents saw other people's drafts) =====
drop policy "kb versions read" on knowledge_article_versions;
create policy "kb versions read" on knowledge_article_versions for select
  using (auth_role(org_id) in ('knowledge_manager','admin','agent') and exists (select 1 from knowledge_articles a where a.id = article_id));

-- ===== 8. SLA clocks must not run for tickets that are inserted already resolved / closed / on hold (imports, seeds, automation) =====
create or replace function sla_on_incident_insert() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare t record; begin
  perform sla_start(new, array['response','resolution'], new.created_at);
  for t in select ts.id, ts.org_id, df.pause_statuses, df.stop_statuses from ticket_slas ts join sla_definitions df on df.id = ts.definition_id where ts.incident_id = new.id and ts.active loop
    if new.status::text = any(t.stop_statuses) or new.status::text = 'closed' then insert into sla_events (ticket_sla_id, org_id, type) values (t.id, t.org_id, 'stop') on conflict do nothing;
    elsif new.status::text = any(t.pause_statuses) then insert into sla_events (ticket_sla_id, org_id, type) values (t.id, t.org_id, 'pause') on conflict do nothing; end if;
    perform sla_recalc(t.id, now());
  end loop;
  return null;
end $$;

-- ===== 9. "assets own read" compared asset_assignments.asset_id with its own id, so holders never saw their asset =====
drop policy "assets own read" on assets;
create policy "assets own read" on assets for select using (exists (select 1 from asset_assignments a where a.asset_id = assets.id and a.user_id = auth.uid() and a.to_at is null));

-- ===== 10. Attachment rows must point into their own <org>/<incident>/ folder. NOT VALID: applies to new rows only. =====
alter table incident_attachments add constraint incident_attachments_path check (storage_path like org_id::text || '/' || incident_id::text || '/%') not valid;

-- ===== 11. Audit privileged configuration changes with the real actor =====
create function audit_change() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); o uuid; begin
  o := coalesce((r->>'org_id')::uuid, (select g.org_id from assignment_groups g where g.id = (r->>'group_id')::uuid));
  if o is null then return null; end if; -- parent already deleted (cascade)
  insert into audit_logs (org_id, actor_id, action, entity, entity_id, detail)
  values (o, auth.uid(), tg_table_name || '.' || lower(tg_op), tg_table_name, r->>'id',
          jsonb_build_object('old', case when tg_op <> 'INSERT' then to_jsonb(old) end, 'new', case when tg_op <> 'DELETE' then to_jsonb(new) end));
  return null;
end $$;
revoke execute on function audit_change() from public, anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['memberships','group_members','assignment_groups','priority_rules','workflow_rules','sla_definitions','business_calendars'] loop
    execute format('create trigger %I after insert or update or delete on %I for each row execute function audit_change()', t || '_audit', t);
  end loop;
end $$;

-- ===== 12. Attachments bucket: limits, no uploads to closed tickets, malformed paths never error =====
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/png','image/jpeg','application/pdf','text/plain'] where id = 'attachments';
drop policy "attachments objects read" on storage.objects;
drop policy "attachments objects write" on storage.objects;
create policy "attachments objects read" on storage.objects for select using (bucket_id = 'attachments' and exists (
  select 1 from incidents i where i.id = public.safe_uuid((storage.foldername(name))[2]) and i.org_id = public.safe_uuid((storage.foldername(name))[1])));
create policy "attachments objects write" on storage.objects for insert with check (bucket_id = 'attachments' and array_length(storage.foldername(name), 1) = 2 and exists (
  select 1 from incidents i where i.id = public.safe_uuid((storage.foldername(name))[2]) and i.org_id = public.safe_uuid((storage.foldername(name))[1])
    and i.status not in ('closed','cancelled')));

-- ===== 13. Abuse throttling (per user). Only applies to API users: trusted contexts (auth.uid() null) are not limited.
-- shortcut: count-then-insert is not atomic, so a burst of parallel requests can overshoot slightly; use a counter table if exact limits are needed.
create index on incident_status_history (actor_id, at) where from_status is null;
create index on incident_comments (author_id, created_at);
create index on incident_work_notes (author_id, created_at);
create function throttle() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); n int; begin
  if uid is null then return new; end if;
  if tg_table_name = 'incidents' then
    select count(*) into n from incident_status_history where actor_id = uid and from_status is null and at > now() - interval '1 hour';
    if n >= 30 then raise exception 'rate limit: at most 30 incidents per hour' using errcode = '53400'; end if;
  else
    select (select count(*) from incident_comments where author_id = uid and created_at > now() - interval '10 minutes')
         + (select count(*) from incident_work_notes where author_id = uid and created_at > now() - interval '10 minutes') into n;
    if n >= 60 then raise exception 'rate limit: at most 60 comments and notes per 10 minutes' using errcode = '53400'; end if;
  end if;
  return new;
end $$;
revoke execute on function throttle() from public, anon, authenticated;
create trigger incidents_throttle before insert on incidents for each row execute function throttle();
create trigger comments_throttle before insert on incident_comments for each row execute function throttle();
create trigger worknotes_throttle before insert on incident_work_notes for each row execute function throttle();

-- ===== 14. Asset holders must be able to read their own assignment row, or "assets own read" can never match =====
create policy "assignments own read" on asset_assignments for select using (user_id = auth.uid());

-- ===== 15. Callable-function allowlist: anon executes nothing; signed-in users only the helpers that RLS policies and CHECK constraints need =====
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
           and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.proname in ('auth_role','can_see_profile','in_group','is_staff','reopen_incident','safe_uuid','sla_valid_hours','sla_valid_tz','sla_valid_window','valid_transition') then
      execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
