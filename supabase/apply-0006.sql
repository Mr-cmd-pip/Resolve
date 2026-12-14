-- 0006: Phase 3A service catalog (bundle for the SQL editor; identical to migrations/0006_service_catalog.sql)
-- 0006: Phase 3A service catalog and request submission. Corrective + additive (0001–0005 are already applied to the hosted project).
-- Failing tests against 0005 are in supabase/tests/catalog.test.ts. Scope: catalogue, dynamic forms, submission. Approvals/fulfilment are Phase 3B.

-- ===== 1. service_requests was still client-writable: a requester could choose the number, any staff could rewrite requester/status =====
revoke insert, update, delete on service_requests from authenticated;
drop policy "requests create" on service_requests;
drop policy "requests staff update" on service_requests;

-- ===== 2. Catalogue shape =====
update service_catalog_items set active = true where active is null;
alter table service_catalog_items alter column active set not null, alter column active set default true;
alter table service_catalog_items add column category text not null default 'General';
alter table catalog_item_fields add column position int not null default 0;
alter table catalog_item_fields add constraint catalog_select_options check (kind <> 'select' or coalesce(jsonb_typeof(options) = 'array' and jsonb_array_length(options) > 0, false)) not valid;
alter table requested_items add column item_name text, add column details jsonb not null default '[]';

-- Requesters see only offered items; admins see everything. Fields follow their item's visibility.
drop policy "service_catalog_items read" on service_catalog_items;
create policy "service_catalog_items read" on service_catalog_items for select using (auth_role(org_id) is not null and (active or auth_role(org_id) = 'admin'));
drop policy "catalog fields read" on catalog_item_fields;
create policy "catalog fields read" on catalog_item_fields for select using (exists (select 1 from service_catalog_items i where i.id = item_id));

-- ===== 3. Guards: org_id follows the parent; the fulfilment group must belong to the same org =====
create function catalog_item_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.org_id is distinct from old.org_id then raise exception 'A catalogue item cannot change organisation' using errcode = '22023'; end if;
  if new.fulfillment_group_id is not null and not exists (select 1 from assignment_groups g where g.id = new.fulfillment_group_id and g.org_id = new.org_id) then
    raise exception 'Fulfilment group must belong to the same organisation' using errcode = '22023'; end if;
  return new;
end $$;
create trigger catalog_items_guard before insert or update on service_catalog_items for each row execute function catalog_item_guard();

create function catalog_field_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.item_id is distinct from old.item_id then raise exception 'A field cannot move to another item' using errcode = '22023'; end if;
  select org_id into new.org_id from service_catalog_items where id = new.item_id; -- never trust the client's org_id
  if new.org_id is null then raise exception 'Unknown catalogue item' using errcode = '23503'; end if;
  return new;
end $$;
create trigger catalog_fields_guard before insert or update on catalog_item_fields for each row execute function catalog_field_guard();
-- 0005 closed these writes because org_id was client-supplied; with the guard it is safe to give them back (admin policy still applies to the forced org).
grant insert, update, delete on catalog_item_fields to authenticated;

-- ===== 4. Numbering (same pattern as incidents: definer-only, no client access) =====
create table request_counters (org_id uuid primary key references organizations on delete cascade, last_value bigint not null default 0);
alter table request_counters enable row level security;
revoke all on request_counters from anon, authenticated;
create function next_request_number(o uuid) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v bigint; begin
  insert into request_counters(org_id, last_value) values (o, 1) on conflict (org_id) do update set last_value = request_counters.last_value + 1 returning last_value into v;
  return 'REQ' || lpad(v::text, 7, '0'); end $$;

-- ===== 5. Server-side validation of answers (mirror of src/domain/catalog.ts: same messages, shared test cases) =====
create function catalog_check_answers(p_item uuid, p_answers jsonb) returns text language plpgsql stable set search_path = public, pg_temp as $$
declare f record; v jsonb; s text; k text; msg_date text; begin
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then return 'Answers must be an object'; end if;
  select kk into k from jsonb_object_keys(p_answers) as kk where kk not in (select id::text from catalog_item_fields where item_id = p_item) order by kk limit 1;
  if k is not null then return 'Unknown field: ' || k; end if;
  for f in select * from catalog_item_fields where item_id = p_item order by position, id loop
    v := p_answers -> f.id::text;
    s := case when jsonb_typeof(v) = 'string' then v #>> '{}' end;
    if v is null or jsonb_typeof(v) = 'null' or (s is not null and s ~ '^\s*$') then
      if f.required then return f.label || ' is required'; end if;
      continue;
    end if;
    if f.kind = 'text' then
      if s is null then return f.label || ' must be text'; end if;
      if length(s) > 2000 then return f.label || ' is too long'; end if;
      if s ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]' then return 'Do not include passwords, keys or tokens in a request'; end if;
    elsif f.kind = 'select' then
      if s is null or not coalesce(f.options ? s, false) then return f.label || ' must be one of the listed options'; end if;
    elsif f.kind = 'date' then
      msg_date := f.label || ' must be a valid date (YYYY-MM-DD)';
      if s is null or s !~ '^\d{4}-\d{2}-\d{2}$' or s < '1900-01-01' or s > '2100-12-31' then return msg_date; end if;
      begin perform s::date; exception when others then return msg_date; end;
    elsif jsonb_typeof(v) <> 'boolean' then return f.label || ' must be yes or no';
    end if;
  end loop;
  return null;
end $$;

-- ===== 6. The only way to create a request =====
create function submit_request(p_item uuid, p_answers jsonb) returns service_requests language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); it service_catalog_items; err text; n int; r service_requests; det jsonb; begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into it from service_catalog_items where id = p_item;
  if not found or not it.active or auth_role(it.org_id) is null then raise exception 'That service is not available' using errcode = 'P0002'; end if; -- one message: no probing for other orgs' items
  perform pg_advisory_xact_lock(hashtextextended('submit_request:' || uid::text, 0)); -- serialises one user's submissions so the throttle count is exact
  select count(*) into n from service_requests where requester_id = uid and created_at > now() - interval '1 hour';
  if n >= 30 then raise exception 'rate limit: at most 30 requests per hour' using errcode = '53400'; end if;
  err := catalog_check_answers(p_item, p_answers);
  if err is not null then raise exception '%', err using errcode = '22023'; end if;
  insert into service_requests (org_id, number, requester_id) values (it.org_id, next_request_number(it.org_id), uid) returning * into r;
  select coalesce(jsonb_agg(jsonb_build_object('label', f.label, 'kind', f.kind, 'value', p_answers -> f.id::text) order by f.position, f.id), '[]') into det
    from catalog_item_fields f where f.item_id = p_item and coalesce(p_answers ->> f.id::text, '') !~ '^\s*$';
  insert into requested_items (request_id, org_id, item_id, answers, item_name, details) values (r.id, it.org_id, it.id, p_answers, it.name, det);
  return r;
end $$;

-- ===== 7. Function privileges (allowlist: only submit_request is client-callable) =====
revoke execute on function catalog_item_guard(), catalog_field_guard(), next_request_number(uuid), catalog_check_answers(uuid, jsonb) from public, anon, authenticated;
revoke execute on function submit_request(uuid, jsonb) from public, anon;
grant execute on function submit_request(uuid, jsonb) to authenticated;

-- ===== 8. Audit catalogue configuration and requests =====
do $$ declare t text; begin
  foreach t in array array['service_catalog_items', 'catalog_item_fields', 'service_requests'] loop
    execute format('create trigger %I after insert or update or delete on %I for each row execute function audit_change()', t || '_audit', t);
  end loop;
end $$;
