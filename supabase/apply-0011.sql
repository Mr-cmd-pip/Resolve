-- 0011: Phase 3F assets (bundle for the SQL editor; identical to migrations/0011_assets.sql)
-- 0011: Phase 3F assets. Tests: supabase/tests/assets.test.ts (baseline on 0010 in docs/SECURITY.md).
-- Before: any agent could insert, update or DELETE any asset (deleting cascaded away the assignment history), status was free text,
-- two people could hold one asset, and a holder kept read access after leaving the organisation. Retiring replaces deleting; nobody deletes.
-- Serial or licence reference: NEVER the licence key. The credential check catches "key: ..." forms, not a bare XXXXX-XXXXX key.
-- Not built: asset-to-incident links, CMDB relationships, warranty alerts, import.

-- ===== 1. Repair existing rows first: a status that is free text, or disagrees with the assignments, becomes in_use (open assignment) or in_stock =====
-- (a retired asset with an open assignment is left as it is; the pre-check in docs/DEPLOYMENT.md counts it)
update assets a set status = case when exists (select 1 from asset_assignments x where x.asset_id = a.id and x.to_at is null) then 'in_use' else 'in_stock' end
  where status not in ('in_stock', 'in_use', 'in_repair', 'retired')
     or (status = 'in_use' and not exists (select 1 from asset_assignments x where x.asset_id = a.id and x.to_at is null))
     or (status in ('in_stock', 'in_repair') and exists (select 1 from asset_assignments x where x.asset_id = a.id and x.to_at is null));
alter table assets add constraint assets_status check (status in ('in_stock', 'in_use', 'in_repair', 'retired'));
-- these fail loudly if live data has NULLs or two open assignments for one asset: check first (see docs/DEPLOYMENT.md)
alter table asset_assignments alter column asset_id set not null, alter column user_id set not null;
create unique index asset_assignments_one_open on asset_assignments (asset_id) where to_at is null;
create index on asset_assignments (user_id) where to_at is null;

-- ===== 2. Guards =====
create function asset_guard() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare op text := coalesce(current_setting('resolve.asset_op', true), ''); begin
  if length(btrim(coalesce(new.name, ''))) not between 1 and 120 then raise exception 'Name must be 1 to 120 characters' using errcode = '22023'; end if;
  if new.serial is not null and length(new.serial) > 120 then raise exception 'Serial must be at most 120 characters' using errcode = '22023'; end if;
  if (new.name || ' ' || coalesce(new.serial, '')) ~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]' then raise exception 'Do not include passwords, keys or tokens in tickets' using errcode = '22023'; end if;
  if tg_op = 'INSERT' then
    if new.status not in ('in_stock', 'in_repair') then raise exception 'New assets start in stock or in repair' using errcode = '22023'; end if;
  else
    if new.org_id <> old.org_id then raise exception 'An asset cannot change organisation' using errcode = '22023'; end if;
    if new.status is distinct from old.status then
      if (old.status = 'in_use' or new.status = 'in_use') and op <> 'assignment' then raise exception 'Use assign and return to change who holds an asset' using errcode = '22023'; end if;
      if old.status = 'retired' then raise exception 'A retired asset cannot be changed back' using errcode = '22023'; end if;
    end if;
  end if;
  return new;
end $$;
create trigger assets_guard before insert or update on assets for each row execute function asset_guard();

create function assignment_guard() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare o uuid; begin
  select org_id into o from assets where id = new.asset_id;
  if o is null or o <> new.org_id then raise exception 'Assignment organisation must match the asset' using errcode = '22023'; end if;
  if not exists (select 1 from memberships m where m.org_id = o and m.user_id = new.user_id) then raise exception 'That person is not in this organisation' using errcode = '22023'; end if;
  return new;
end $$;
create trigger asset_assignments_guard before insert on asset_assignments for each row execute function assignment_guard();

-- ===== 3. Access: staff read, administrators write, nobody deletes, holders read what they hold while still members =====
drop policy "assets staff" on assets; drop policy "assets own read" on assets; drop policy "assignments staff" on asset_assignments;
revoke delete on assets from authenticated;
create policy "assets staff read" on assets for select using (is_staff(org_id));
create policy "assets admin insert" on assets for insert with check (auth_role(org_id) = 'admin');
create policy "assets admin update" on assets for update using (auth_role(org_id) = 'admin') with check (auth_role(org_id) = 'admin');
create policy "assets own read" on assets for select using (auth_role(assets.org_id) is not null and exists (
  select 1 from asset_assignments a where a.asset_id = assets.id and a.user_id = auth.uid() and a.to_at is null));
create policy "assignments staff read" on asset_assignments for select using (is_staff(org_id));
-- 0005 #14 let a holder read their own assignment row (needed by "assets own read"), but with no membership check: a person who left kept reading it
drop policy "assignments own read" on asset_assignments;
create policy "assignments own read" on asset_assignments for select using (user_id = auth.uid() and auth_role(org_id) is not null);

-- ===== 4. The only way to change who holds an asset =====
create function assign_asset(p_asset uuid, p_user uuid) returns asset_assignments language plpgsql security definer set search_path = public, pg_temp as $$
declare a assets; r asset_assignments; begin
  select * into a from assets where id = p_asset for update;
  if not found or auth.uid() is null or not coalesce(is_staff(a.org_id), false) then raise exception 'That asset is not available' using errcode = 'P0002'; end if;
  if a.status <> 'in_stock' then raise exception 'Only assets in stock can be assigned' using errcode = '22023'; end if;
  if not exists (select 1 from memberships m where m.org_id = a.org_id and m.user_id = p_user) then raise exception 'That person is not in this organisation' using errcode = '22023'; end if;
  perform set_config('resolve.asset_op', 'assignment', true);
  update assets set status = 'in_use' where id = a.id;
  insert into asset_assignments (asset_id, org_id, user_id) values (a.id, a.org_id, p_user) returning * into r;
  perform set_config('resolve.asset_op', '', true);
  return r;
end $$;
create function return_asset(p_asset uuid, p_status text default 'in_stock') returns asset_assignments language plpgsql security definer set search_path = public, pg_temp as $$
declare a assets; r asset_assignments; begin
  select * into a from assets where id = p_asset for update;
  if not found or auth.uid() is null or not coalesce(is_staff(a.org_id), false) then raise exception 'That asset is not available' using errcode = 'P0002'; end if;
  if p_status is null or p_status not in ('in_stock', 'in_repair') then raise exception 'Return an asset to stock or to repair' using errcode = '22023'; end if;
  update asset_assignments set to_at = now() where asset_id = a.id and to_at is null returning * into r;
  if not found then raise exception 'That asset is not assigned' using errcode = '22023'; end if;
  perform set_config('resolve.asset_op', 'assignment', true);
  update assets set status = p_status where id = a.id;
  perform set_config('resolve.asset_op', '', true);
  return r;
end $$;
revoke execute on function assign_asset(uuid, uuid), return_asset(uuid, text) from public, anon;
grant execute on function assign_asset(uuid, uuid), return_asset(uuid, text) to authenticated;
revoke execute on function asset_guard(), assignment_guard() from public, anon, authenticated;

-- ===== 5. Audit =====
do $$ declare t text; begin
  foreach t in array array['assets', 'asset_assignments'] loop
    execute format('create trigger %I after insert or update or delete on %I for each row execute function audit_change()', t || '_audit', t);
  end loop;
end $$;
