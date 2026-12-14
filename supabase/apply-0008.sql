-- 0008: Phase 3C in-app notifications (bundle for the SQL editor; identical to migrations/0008_notifications.sql)
-- 0008: Phase 3C in-app notifications. Tests: supabase/tests/notifications.test.ts (baseline on 0007 recorded in docs/SECURITY.md).
-- In-app only: there is no email or push. Clients can still only read their own rows and mark them read (0005); every row is written by notify().
-- No backfill: nothing is created for events that happened before this migration.

-- ===== 1. The one writer =====
-- Skips the actor (nobody is told about what they just did), non-members of the organisation, and nobody. A system caller (no JWT) notifies everyone it names.
create function notify(p_org uuid, p_user uuid, p_kind text, p_ref uuid, p_body text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_user is null or p_user is not distinct from auth.uid() then return; end if;
  if not exists (select 1 from memberships m where m.org_id = p_org and m.user_id = p_user) then return; end if;
  insert into notifications (org_id, user_id, kind, ref_id, body) values (p_org, p_user, p_kind, p_ref, left(p_body, 200));
end $$;
revoke execute on function notify(uuid, uuid, text, uuid, text) from public, anon, authenticated;

-- ===== 2. Incidents: assigned, resolved, reopened =====
-- Bodies carry the number and the event only, never user-written text, so a notification can neither leak a comment nor echo a credential.
create function notify_incident_change() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.assigned_to is not null and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) then
    perform notify(new.org_id, new.assigned_to, 'incident.assigned', new.id, new.number || ': assigned to you'); end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'resolved' then perform notify(new.org_id, new.caller_id, 'incident.resolved', new.id, new.number || ': resolved'); end if;
    if old.status = 'resolved' and new.status in ('assigned', 'in_progress') then perform notify(new.org_id, new.assigned_to, 'incident.reopened', new.id, new.number || ': reopened by the requester'); end if;
  end if;
  return null;
end $$;
create trigger incidents_notify after insert or update on incidents for each row execute function notify_incident_change();

-- ===== 3. Public comments (work notes have no trigger on purpose: they notify nobody) =====
-- Staff reply: tell the caller. Caller reply: tell the assignee (nobody if unassigned: there is no one to tell).
create function notify_comment() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare i incidents; begin
  select * into i from incidents where id = new.incident_id;
  if new.author_id = i.caller_id then perform notify(i.org_id, i.assigned_to, 'incident.comment', i.id, i.number || ': new reply from the requester');
  else perform notify(i.org_id, i.caller_id, 'incident.comment', i.id, i.number || ': new reply'); end if;
  return null;
end $$;
create trigger comments_notify after insert on incident_comments for each row execute function notify_comment();

-- ===== 4. Requests: approval needed, decision, task, closed =====
create function notify_approval() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare n text; begin
  select number into n from service_requests where id = new.request_id;
  perform notify(new.org_id, new.approver_id, 'request.approval', new.request_id, n || ': needs your approval');
  return null;
end $$;
create trigger approvals_notify after insert on approvals for each row execute function notify_approval();

create function notify_request_change() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'fulfilling' and old.status <> 'submitted' then perform notify(new.org_id, new.requester_id, 'request.approved', new.id, new.number || ': approved'); end if;
    if new.status = 'rejected' then perform notify(new.org_id, new.requester_id, 'request.rejected', new.id, new.number || ': rejected'); end if;
    if new.status = 'closed' then perform notify(new.org_id, new.requester_id, 'request.closed', new.id, new.number || ': completed'); end if;
  end if;
  return null;
end $$;
create trigger service_requests_notify after update on service_requests for each row execute function notify_request_change();

-- A new task tells the staff of the group it is assigned to (not the person who caused it).
create function notify_task() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare n text; g record; begin
  select number into n from service_requests where id = new.request_id;
  for g in select gm.user_id from group_members gm join memberships m on m.user_id = gm.user_id and m.org_id = new.org_id
           where gm.group_id = new.assignment_group_id and m.role in ('agent', 'group_manager', 'admin') loop
    perform notify(new.org_id, g.user_id, 'task.assigned', new.request_id, n || ': new task for your group');
  end loop;
  return null;
end $$;
create trigger fulfillment_tasks_notify after insert on fulfillment_tasks for each row execute function notify_task();

revoke execute on function notify_incident_change(), notify_comment(), notify_approval(), notify_request_change(), notify_task() from public, anon, authenticated;
