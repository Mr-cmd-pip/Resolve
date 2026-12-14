-- 0003: server-side workflow execution, system actor for automated changes, secret rejection.
-- (0002 is already applied to the hosted project, so this is a new corrective migration.)

create or replace function set_incident_defaults() returns trigger language plpgsql security definer set search_path = public as $$
declare calc text; uid uuid := auth.uid(); h text;
  actor uuid := case when current_setting('resolve.system', true) = '1' then null else auth.uid() end; -- null actor = automated (workflow)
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
    insert into incident_status_history(incident_id,org_id,from_status,to_status,actor_id,reason) values (new.id,new.org_id,old.status,new.status,actor,h);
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
    insert into audit_logs(org_id,actor_id,action,entity,entity_id,detail) values (new.org_id,actor,'incident.update','incident',new.id::text,
      jsonb_build_object('priority',jsonb_build_array(old.priority,new.priority),'group',jsonb_build_array(old.assignment_group_id,new.assignment_group_id),
                         'assignee',jsonb_build_array(old.assigned_to,new.assigned_to),'reason',new.priority_override_reason));
  end if;
  return new;
end $$;

-- Workflow engine (trusted, server-side). Each (rule, ticket, event) runs once: unique key on workflow_execution_logs.
create function apply_workflows() returns trigger language plpgsql security definer set search_path = public as $$
declare r record; fired boolean := false; begin
  perform set_config('resolve.system', '1', true);
  for r in select * from workflow_rules where org_id = new.org_id and active and trigger = 'incident.created'
           and (condition->>'category' is null or condition->>'category' = new.category) order by id loop
    insert into workflow_execution_logs(org_id, rule_id, ticket_id, event_id) values (new.org_id, r.id, new.id, 'created') on conflict do nothing;
    if not found then continue; end if;
    if r.action->>'type' = 'assign_group' then
      update incidents set assignment_group_id = (r.action->>'group_id')::uuid, version = version + 1
        where id = new.id and assignment_group_id is null and exists (select 1 from assignment_groups g where g.id = (r.action->>'group_id')::uuid and g.org_id = new.org_id);
      fired := fired or found;
    end if;
  end loop;
  if fired then update incidents set status = 'assigned', version = version + 1 where id = new.id and status = 'new' and assignment_group_id is not null; end if;
  perform set_config('resolve.system', '0', true);
  return null; end $$;
create trigger incidents_workflow after insert on incidents for each row execute function apply_workflows();

-- Tickets must never carry credentials: enforced here, not only in the browser.
create function reject_secrets() returns trigger language plpgsql set search_path = public as $$
declare j jsonb := to_jsonb(new); t text; begin
  t := concat_ws(' ', j->>'short_description', j->>'description', j->>'body', j->>'resolution_notes');
  if t ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]' then raise exception 'Do not include passwords, keys or tokens in tickets' using errcode = '22023'; end if;
  return new; end $$;
create trigger incidents_secrets before insert or update on incidents for each row execute function reject_secrets();
create trigger comments_secrets before insert or update on incident_comments for each row execute function reject_secrets();
create trigger worknotes_secrets before insert or update on incident_work_notes for each row execute function reject_secrets();

-- Workflow rules (after the tickets above so seeded tickets are not auto-assigned). Category -> group, then status 'assigned'.
insert into workflow_rules (org_id, name, trigger, condition, action)
select 'a0000000-0000-0000-0000-000000000001', 'Route ' || v.c, 'incident.created', jsonb_build_object('category', v.c), jsonb_build_object('type','assign_group','group_id', v.g)
from (values ('Network','c0000000-0000-0000-0000-000000000002'),('Security','c0000000-0000-0000-0000-000000000004'),('Access','c0000000-0000-0000-0000-000000000006'),
             ('Software','c0000000-0000-0000-0000-000000000003'),('Hardware','c0000000-0000-0000-0000-000000000005'),('Email','c0000000-0000-0000-0000-000000000001')) v(c,g)
where exists (select 1 from assignment_groups where id = v.g::uuid) and not exists (select 1 from workflow_rules where name = 'Route ' || v.c);
