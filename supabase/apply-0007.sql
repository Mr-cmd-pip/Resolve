-- 0007: Phase 3B approvals and fulfilment (bundle for the SQL editor; identical to migrations/0007_approvals_fulfilment.sql)
-- 0007: Phase 3B approvals and fulfilment. Tests: supabase/tests/fulfillment.test.ts (baseline on 0006 recorded in docs/SECURITY.md).
-- Clients still cannot write requests, approvals or tasks: every change goes through the definer functions below.

-- ===== 1. Shape =====
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'approvals'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%pending%' loop
    execute format('alter table approvals drop constraint %I', c.conname); end loop; end $$;
alter table approvals add constraint approvals_decision_values check (decision in ('pending', 'approved', 'rejected', 'withdrawn'));
alter table approvals add constraint approvals_one_per_approver unique (request_id, approver_id);
alter table service_requests add column cancel_reason text;
-- The old policy let an approver rewrite any column of their approval row (request_id included). Writes are revoked anyway; remove the trap.
drop policy "approvals decide" on approvals;
drop policy "tasks staff" on fulfillment_tasks;

-- ===== 2. Lifecycles (pure; mirrored by src/domain/requestLifecycle.ts with shared tests) =====
create function request_valid_transition(f text, t text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select (f, t) in (('submitted','pending_approval'), ('submitted','fulfilling'), ('submitted','cancelled'), ('pending_approval','fulfilling'), ('pending_approval','rejected'),
                    ('pending_approval','cancelled'), ('approved','fulfilling'), ('approved','cancelled'), ('fulfilling','closed')) $$;
create function task_valid_transition(f text, t text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select (f, t) in (('open','in_progress'), ('open','done'), ('in_progress','done')) $$;

create function request_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (new.org_id, new.number, new.requester_id, new.created_at) is distinct from (old.org_id, old.number, old.requester_id, old.created_at) then
    raise exception 'A request''s identity cannot change' using errcode = '22023'; end if;
  if new.status is distinct from old.status and not request_valid_transition(old.status, new.status) then
    raise exception 'A % request cannot become %', old.status, new.status using errcode = '22023'; end if;
  return new;
end $$;
create trigger service_requests_guard before update on service_requests for each row execute function request_guard();

create function approval_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (new.request_id, new.approver_id, new.org_id) is distinct from (old.request_id, old.approver_id, old.org_id) then raise exception 'An approval''s identity cannot change' using errcode = '22023'; end if;
  if old.decision <> 'pending' then raise exception 'A decision cannot be changed' using errcode = '22023'; end if;
  return new;
end $$;
create trigger approvals_guard before update on approvals for each row execute function approval_guard();

create function task_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (new.request_id, new.org_id, new.assignment_group_id) is distinct from (old.request_id, old.org_id, old.assignment_group_id) then raise exception 'A task''s identity cannot change' using errcode = '22023'; end if;
  if new.status is distinct from old.status and not task_valid_transition(old.status, new.status) then raise exception 'A % task cannot become %', old.status, new.status using errcode = '22023'; end if;
  return new;
end $$;
create trigger fulfillment_tasks_guard before update on fulfillment_tasks for each row execute function task_guard();

-- ===== 3. Who approves: managers of the item's fulfilment group, else admins; never the requester =====
create function request_approvers(p_item uuid, p_requester uuid) returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  with it as (select org_id, fulfillment_group_id g from service_catalog_items where id = p_item),
  mgr as (select m.user_id from memberships m join it on m.org_id = it.org_id join group_members gm on gm.user_id = m.user_id and gm.group_id = it.g
          where m.role = 'group_manager' and m.user_id <> p_requester),
  adm as (select m.user_id from memberships m join it on m.org_id = it.org_id where m.role = 'admin' and m.user_id <> p_requester)
  select user_id from mgr union select user_id from adm where not exists (select 1 from mgr) $$;

-- ===== 4. Routing (used by submit_request and by the backfill below) =====
create function open_fulfilment(p_req uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r service_requests; it service_catalog_items; begin
  select * into r from service_requests where id = p_req;
  select i.* into it from service_catalog_items i join requested_items ri on ri.item_id = i.id where ri.request_id = p_req;
  insert into fulfillment_tasks (request_id, org_id, title, assignment_group_id) values (p_req, r.org_id, it.name, it.fulfillment_group_id);
  update service_requests set status = 'fulfilling' where id = p_req;
end $$;

create function route_request(p_req uuid) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare r service_requests; it service_catalog_items; ap uuid[]; begin
  select * into r from service_requests where id = p_req for update;
  if r.status <> 'submitted' then return r.status; end if;
  select i.* into it from service_catalog_items i join requested_items ri on ri.item_id = i.id where ri.request_id = p_req;
  if it.requires_approval then
    select array_agg(a) into ap from request_approvers(it.id, r.requester_id) a;
    if ap is null then raise exception 'No approver is available for this service'; end if; -- fail closed: never auto-approve
    insert into approvals (request_id, org_id, approver_id) select p_req, r.org_id, unnest(ap);
    update service_requests set status = 'pending_approval' where id = p_req;
    return 'pending_approval';
  end if;
  perform open_fulfilment(p_req);
  return 'fulfilling';
end $$;

-- submit_request from 0006, now ending in routing. The whole thing is one transaction: a refusal leaves no request and burns no number.
create or replace function submit_request(p_item uuid, p_answers jsonb) returns service_requests language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); it service_catalog_items; err text; n int; r service_requests; det jsonb; begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into it from service_catalog_items where id = p_item;
  if not found or not it.active or auth_role(it.org_id) is null then raise exception 'That service is not available' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('submit_request:' || uid::text, 0));
  select count(*) into n from service_requests where requester_id = uid and created_at > now() - interval '1 hour';
  if n >= 30 then raise exception 'rate limit: at most 30 requests per hour' using errcode = '53400'; end if;
  err := catalog_check_answers(p_item, p_answers);
  if err is not null then raise exception '%', err using errcode = '22023'; end if;
  insert into service_requests (org_id, number, requester_id) values (it.org_id, next_request_number(it.org_id), uid) returning * into r;
  select coalesce(jsonb_agg(jsonb_build_object('label', f.label, 'kind', f.kind, 'value', p_answers -> f.id::text) order by f.position, f.id), '[]') into det
    from catalog_item_fields f where f.item_id = p_item and coalesce(p_answers ->> f.id::text, '') !~ '^\s*$';
  insert into requested_items (request_id, org_id, item_id, answers, item_name, details) values (r.id, it.org_id, it.id, p_answers, it.name, det);
  perform route_request(r.id);
  select * into r from service_requests where id = r.id;
  return r;
end $$;

-- ===== 5. Decisions =====
create function decide_approval(p_approval uuid, p_decision text, p_reason text default null) returns service_requests language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); a approvals; r service_requests; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected' using errcode = '22023'; end if;
  select * into a from approvals where id = p_approval;
  if not found or a.approver_id <> uid then raise exception 'That approval is not available' using errcode = 'P0002'; end if;
  select * into r from service_requests where id = a.request_id for update; -- two approvers deciding at once are serialised here: the second sees the first's outcome
  select * into a from approvals where id = p_approval;
  if a.decision <> 'pending' or r.status <> 'pending_approval' then raise exception 'This request has already been decided' using errcode = '22023'; end if;
  -- The caller's own standing, not membership of a recomputed set: the set changes when a group gains a manager or an item changes group, which would strand an approval already assigned.
  if uid = r.requester_id or not exists (select 1 from memberships m where m.org_id = r.org_id and m.user_id = uid and m.role in ('admin', 'group_manager')) then
    raise exception 'You can no longer approve this request' using errcode = '42501'; end if;
  if p_decision = 'rejected' then
    if v_reason is null then raise exception 'A reason is required to reject a request' using errcode = '22023'; end if;
  end if;
  if v_reason is not null and (length(v_reason) > 500 or v_reason ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]') then raise exception 'Reason is too long or contains a credential' using errcode = '22023'; end if;
  update approvals set decision = p_decision, reason = v_reason, decided_at = now() where id = a.id;
  update approvals set decision = 'withdrawn', decided_at = now() where request_id = r.id and id <> a.id and decision = 'pending';
  if p_decision = 'approved' then perform open_fulfilment(r.id);
  else update service_requests set status = 'rejected', rejection_reason = v_reason where id = r.id; end if; -- copied so the requester, who cannot read approvals, can see why
  select * into r from service_requests where id = r.id;
  return r;
end $$;

create function set_task_status(p_task uuid, p_status text) returns fulfillment_tasks language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); t fulfillment_tasks; r service_requests; begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into t from fulfillment_tasks where id = p_task;
  -- coalesce: for someone with no role in the org auth_role() is NULL, and NOT NULL is NULL, which IF treats as false (the guard would not fire)
  if not found or not coalesce(auth_role(t.org_id) = 'admin' or (is_staff(t.org_id) and t.assignment_group_id is not null
       and exists (select 1 from group_members gm where gm.group_id = t.assignment_group_id and gm.user_id = uid)), false) then
    raise exception 'That task is not available' using errcode = 'P0002'; end if;
  select * into r from service_requests where id = t.request_id for update;
  select * into t from fulfillment_tasks where id = p_task;
  if r.status <> 'fulfilling' then raise exception 'This request is no longer being fulfilled' using errcode = '22023'; end if;
  if not task_valid_transition(t.status, p_status) then raise exception 'A % task cannot become %', t.status, p_status using errcode = '22023'; end if;
  update fulfillment_tasks set status = p_status where id = t.id returning * into t;
  if not exists (select 1 from fulfillment_tasks where request_id = r.id and status <> 'done') then update service_requests set status = 'closed' where id = r.id; end if;
  return t;
end $$;

create function cancel_request(p_request uuid, p_reason text default null) returns service_requests language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); r service_requests; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into r from service_requests where id = p_request for update;
  if not found or r.requester_id <> uid then raise exception 'That request is not available' using errcode = 'P0002'; end if;
  if r.status not in ('submitted', 'pending_approval', 'approved') then raise exception 'This request can no longer be cancelled' using errcode = '22023'; end if;
  if v_reason is not null and (length(v_reason) > 500 or v_reason ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]') then raise exception 'Reason is too long or contains a credential' using errcode = '22023'; end if;
  update approvals set decision = 'withdrawn', decided_at = now() where request_id = r.id and decision = 'pending';
  update service_requests set status = 'cancelled', cancel_reason = v_reason where id = r.id returning * into r;
  return r;
end $$;

-- ===== 6. Privileges: three RPCs for signed-in users, everything else internal =====
revoke execute on function request_valid_transition(text, text), task_valid_transition(text, text), request_guard(), approval_guard(), task_guard(),
  request_approvers(uuid, uuid), open_fulfilment(uuid), route_request(uuid) from public, anon, authenticated;
revoke execute on function decide_approval(uuid, text, text), set_task_status(uuid, text), cancel_request(uuid, text), submit_request(uuid, jsonb) from public, anon;
grant execute on function decide_approval(uuid, text, text), set_task_status(uuid, text), cancel_request(uuid, text), submit_request(uuid, jsonb) to authenticated;

-- ===== 7. Audit =====
do $$ declare t text; begin
  foreach t in array array['approvals', 'fulfillment_tasks'] loop
    execute format('create trigger %I after insert or update or delete on %I for each row execute function audit_change()', t || '_audit', t);
  end loop;
end $$;

-- ===== 8. Requests made before this migration are still 'submitted': route them now. One with no possible approver stays 'submitted' (still cancellable). =====
do $$ declare r record; begin
  for r in select id from service_requests where status = 'submitted' order by created_at loop
    begin perform route_request(r.id); exception when others then raise notice 'request % was not routed and stays submitted: %', r.id, sqlerrm; end;
  end loop;
end $$;
