-- 0012: Phase 4 people and groups (bundle for the SQL editor; identical to migrations/0012_people.sql)
-- 0012: Phase 4 people and groups. Tests: supabase/tests/people.test.ts (baseline on 0011 in docs/SECURITY.md).
-- Before: an administrator could write the memberships table directly, which let a person be removed while their open incidents, held assets
-- and pending approvals stayed behind, left their group places in place, and let a requester be put in a group (and so be assigned tickets).
-- Group names were not checked. Now: three functions are the only way to add, re-role or remove a member, and each checks who is asking and what the person still holds.
-- Not built: inviting by email (needs a server function with the service key), deleting groups, moving someone's open work in one step.
-- Existing group places that already break the new staff-only rule are left as they are (the pre-check in docs/DEPLOYMENT.md counts them); the rule applies to new ones.

-- ===== 1. Close the direct writes =====
drop policy "admin manage memberships" on memberships;
revoke insert, update, delete on memberships from authenticated, anon;

-- ===== 2. Only staff can be in a group (an assignee must be in the group, so this keeps tickets off requesters) =====
create or replace function check_group_member() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare r user_role;
begin
  select m.role into r from assignment_groups g join memberships m on m.org_id = g.org_id where g.id = new.group_id and m.user_id = new.user_id;
  if r is null then raise exception 'user is not a member of the group''s organization'; end if;
  if r not in ('agent', 'group_manager', 'admin') then raise exception 'Only agents, group managers and administrators can join a group' using errcode = '22023'; end if;
  return new; end $$;

-- ===== 3. Group names are checked, like asset names =====
create function group_guard() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.name := trim(coalesce(new.name, ''));
  if length(new.name) not between 1 and 120 then raise exception 'Name must be 1 to 120 characters' using errcode = '22023'; end if;
  if new.name ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]' then raise exception 'Do not include passwords, keys or tokens in names' using errcode = '22023'; end if;
  if tg_op = 'UPDATE' and new.org_id is distinct from old.org_id then raise exception 'The organisation cannot be changed' using errcode = '22023'; end if;
  return new; end $$;
create trigger assignment_groups_guard before insert or update on assignment_groups for each row execute function group_guard();

-- A person reaches the tickets of a group through their place in it, so taking that place away while tickets are still assigned to them there
-- would hide those tickets from them. Refused until the tickets are reassigned or finished (applies to everyone, including the SQL editor).
create function group_member_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  select count(*) into n from incidents where assignment_group_id = old.group_id and assigned_to = old.user_id and status not in ('resolved', 'closed', 'cancelled');
  if n > 0 then raise exception '%', format('This person still has %s open incident%s assigned in this group. Reassign %s first.', n, case when n = 1 then '' else 's' end, case when n = 1 then 'it' else 'them' end) using errcode = '22023'; end if;
  return old; end $$;
create trigger group_members_keep_work before delete on group_members for each row execute function group_member_guard();

-- ===== 4. What a person still holds (internal; clients cannot call it) =====
create function people_holds(p_org uuid, p_user uuid) returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare i int; a int; v int; parts text[] := '{}';
begin
  select count(*) into i from incidents where org_id = p_org and assigned_to = p_user and status not in ('resolved', 'closed', 'cancelled');
  select count(*) into a from asset_assignments where org_id = p_org and user_id = p_user and to_at is null;
  select count(*) into v from approvals where org_id = p_org and approver_id = p_user and decision = 'pending';
  if i > 0 then parts := parts || (i || ' open incident' || case when i = 1 then '' else 's' end); end if;
  if a > 0 then parts := parts || (a || ' asset' || case when a = 1 then '' else 's' end); end if;
  if v > 0 then parts := parts || (v || ' pending approval' || case when v = 1 then '' else 's' end); end if;
  if cardinality(parts) = 0 then return null; end if;
  return array_to_string(parts, ', '); end $$;

-- ===== 5. The three ways to change who is in the organisation =====
-- Two administrators changing each other at the same instant: each function re-reads the caller's own row under a share lock, so one waits for the
-- other, sees it is no longer an administrator and is refused (or Postgres reports a deadlock and cancels one). Not provable on the single-connection test engine.
-- Every refusal that could reveal whether an account exists reads the same: "That person is not available".
-- Only an account that belongs to no organisation can be added, so an administrator cannot pull another organisation's people in.
create function add_member(p_org uuid, p_email text, p_role user_role) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid;
begin
  if not coalesce(auth_role(p_org) = 'admin', false) then raise exception 'Only administrators can add people' using errcode = '42501'; end if;
  select u.id into v from auth.users u where lower(u.email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if v is null or exists (select 1 from memberships where user_id = v) then raise exception 'That person is not available' using errcode = 'P0002'; end if;
  insert into profiles (id, full_name, email) select u.id, coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1)), u.email from auth.users u where u.id = v on conflict do nothing;
  insert into memberships (org_id, user_id, role) values (p_org, v, p_role);
end $$;

create function set_member_role(p_org uuid, p_user uuid, p_role user_role) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare cur user_role; me user_role; h text;
begin
  if not coalesce(auth_role(p_org) = 'admin', false) then raise exception 'Only administrators can change roles' using errcode = '42501'; end if;
  select role into me from memberships where org_id = p_org and user_id = auth.uid() for share; -- still an administrator after any concurrent change to us finishes
  if me is distinct from 'admin' then raise exception 'Only administrators can change roles' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own role' using errcode = '22023'; end if;
  select role into cur from memberships where org_id = p_org and user_id = p_user for update;
  if cur is null then raise exception 'That person is not available' using errcode = 'P0002'; end if;
  if cur = p_role then return; end if;
  if p_role not in ('agent', 'group_manager', 'admin') then
    h := people_holds(p_org, p_user);
    if h is not null then raise exception 'This person still has %. Reassign or return them first.', h using errcode = '22023'; end if;
    delete from group_members gm using assignment_groups g where gm.group_id = g.id and g.org_id = p_org and gm.user_id = p_user;
  end if;
  update memberships set role = p_role where org_id = p_org and user_id = p_user;
end $$;

create function remove_member(p_org uuid, p_user uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare cur user_role; me user_role; h text;
begin
  if not coalesce(auth_role(p_org) = 'admin', false) then raise exception 'Only administrators can remove people' using errcode = '42501'; end if;
  select role into me from memberships where org_id = p_org and user_id = auth.uid() for share; -- still an administrator after any concurrent change to us finishes
  if me is distinct from 'admin' then raise exception 'Only administrators can remove people' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You cannot remove yourself' using errcode = '22023'; end if;
  select role into cur from memberships where org_id = p_org and user_id = p_user for update;
  if cur is null then raise exception 'That person is not available' using errcode = 'P0002'; end if;
  h := people_holds(p_org, p_user);
  if h is not null then raise exception 'This person still has %. Reassign or return them first.', h using errcode = '22023'; end if;
  delete from group_members gm using assignment_groups g where gm.group_id = g.id and g.org_id = p_org and gm.user_id = p_user;
  delete from memberships where org_id = p_org and user_id = p_user;
end $$;

revoke execute on function add_member(uuid, text, user_role), set_member_role(uuid, uuid, user_role), remove_member(uuid, uuid) from public, anon;
grant execute on function add_member(uuid, text, user_role), set_member_role(uuid, uuid, user_role), remove_member(uuid, uuid) to authenticated;
revoke execute on function people_holds(uuid, uuid), group_guard(), group_member_guard() from public, anon, authenticated;

-- ===== 6. A person who is no longer a member loses access to their own history =====
-- Found while testing removal: "I raised it" alone granted read access (incidents, their status history, service requests, notifications),
-- and reopen, cancel and begin_attachment checked only "I raised it". Each now also needs a current membership, like the asset policies in 0011.
drop policy "incidents read" on incidents;
create policy "incidents read" on incidents for select using (
  (caller_id = auth.uid() and auth_role(org_id) is not null)
  or auth_role(org_id) in ('admin','group_manager')
  or (is_staff(org_id) and (assignment_group_id is null or in_group(assignment_group_id))));
drop policy "requests read" on service_requests;
create policy "requests read" on service_requests for select using ((requester_id = auth.uid() and auth_role(org_id) is not null) or is_staff(org_id));
drop policy "notif own" on notifications; drop policy "notif mark read" on notifications;
create policy "notif own" on notifications for select using (user_id = auth.uid() and auth_role(org_id) is not null);
create policy "notif mark read" on notifications for update using (user_id = auth.uid() and auth_role(org_id) is not null) with check (user_id = auth.uid());

create or replace function reopen_incident(p_id uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare i incidents; begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select * into i from incidents where id = p_id for update;
  if not found or i.caller_id <> auth.uid() or auth_role(i.org_id) is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if i.status <> 'resolved' then raise exception 'only resolved incidents can be reopened'; end if;
  update incidents set status = 'in_progress', version = version + 1 where id = p_id; -- trigger enforces the 7-day window
end $$;
create or replace function cancel_request(p_request uuid, p_reason text default null) returns service_requests language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); r service_requests; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into r from service_requests where id = p_request for update;
  if not found or r.requester_id <> uid or auth_role(r.org_id) is null then raise exception 'That request is not available' using errcode = 'P0002'; end if;
  if r.status not in ('submitted', 'pending_approval', 'approved') then raise exception 'This request can no longer be cancelled' using errcode = '22023'; end if;
  if v_reason is not null and (length(v_reason) > 500 or v_reason ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]') then raise exception 'Reason is too long or contains a credential' using errcode = '22023'; end if;
  update approvals set decision = 'withdrawn', decided_at = now() where request_id = r.id and decision = 'pending';
  update service_requests set status = 'cancelled', cancel_reason = v_reason where id = r.id returning * into r;
  return r;
end $$;
create or replace function begin_attachment(p_incident uuid, p_file_name text, p_mime text, p_size int) returns incident_attachments language plpgsql security definer set search_path = public, pg_temp as $$
declare i incidents; n text := btrim(coalesce(p_file_name, '')); a incident_attachments; c int; begin
  -- same visibility as the "incidents read" policy; definer functions bypass RLS, so it is restated (and tested to match)
  select * into i from incidents x where x.id = p_incident and auth.uid() is not null and coalesce(
    (x.caller_id = auth.uid() and auth_role(x.org_id) is not null) or auth_role(x.org_id) in ('admin', 'group_manager') or (is_staff(x.org_id) and (x.assignment_group_id is null or in_group(x.assignment_group_id))), false);
  if not found then raise exception 'That ticket is not available' using errcode = 'P0002'; end if;
  if i.status in ('closed', 'cancelled') then raise exception 'Files cannot be added to a closed ticket' using errcode = '22023'; end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg', 'application/pdf', 'text/plain') then raise exception 'That file type is not allowed' using errcode = '22023'; end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then raise exception 'Files must be between 1 byte and 10 MB' using errcode = '22023'; end if;
  if length(n) not between 1 and 120 or n ~ '[/\\[:cntrl:]]' then raise exception 'Use a file name of 1 to 120 characters without slashes' using errcode = '22023'; end if;
  if n ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]' then raise exception 'Do not include passwords, keys or tokens in tickets' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('attach:' || auth.uid()::text, 0));
  select count(*) into c from incident_attachments where uploaded_by = auth.uid() and created_at > now() - interval '1 hour';
  if c >= 30 then raise exception 'rate limit: at most 30 files per hour' using errcode = '53400'; end if;
  insert into incident_attachments (incident_id, org_id, storage_path, file_name, mime_type, size_bytes, uploaded_by)
    values (i.id, i.org_id, i.org_id::text || '/' || i.id::text || '/' || gen_random_uuid()::text, n, p_mime, p_size, auth.uid()) returning * into a;
  return a;
end $$;
