-- 0009: Phase 3D attachments (bundle for the SQL editor; identical to migrations/0009_attachments.sql)
-- 0009: Phase 3D attachments (incidents only). Tests: supabase/tests/attachments.test.ts.
-- Before: a client could insert any attachment row and any object under its ticket folder, so objects and rows were unrelated.
-- Now: begin_attachment() is the only way to create a row (server-chosen path), and the storage policies tie every object to its row.
-- Attachments are always visible to everyone who can see the ticket, including the requester (there is no internal attachment).
-- Not enforceable in Postgres (checked live): the Storage server's size and Content-Type limits. File contents are never scanned.

alter table incident_attachments add constraint incident_attachments_path_unique unique (storage_path);
drop policy "attachments add" on incident_attachments;
revoke insert, update, delete on incident_attachments from authenticated;

create function begin_attachment(p_incident uuid, p_file_name text, p_mime text, p_size int) returns incident_attachments language plpgsql security definer set search_path = public, pg_temp as $$
declare i incidents; n text := btrim(coalesce(p_file_name, '')); a incident_attachments; c int; begin
  -- same visibility as the "incidents read" policy; definer functions bypass RLS, so it is restated (and tested to match)
  select * into i from incidents x where x.id = p_incident and auth.uid() is not null and coalesce(
    x.caller_id = auth.uid() or auth_role(x.org_id) in ('admin', 'group_manager') or (is_staff(x.org_id) and (x.assignment_group_id is null or in_group(x.assignment_group_id))), false);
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
revoke execute on function begin_attachment(uuid, text, text, int) from public, anon;
grant execute on function begin_attachment(uuid, text, text, int) to authenticated;

-- Storage: an object exists only for a row made by the same user on a ticket that is still open, and is readable only by those who can read the row.
drop policy "attachments objects read" on storage.objects;
drop policy "attachments objects write" on storage.objects;
create policy "attachments objects read" on storage.objects for select using (bucket_id = 'attachments' and exists (
  select 1 from incident_attachments a where a.storage_path = name));
create policy "attachments objects write" on storage.objects for insert with check (bucket_id = 'attachments' and exists (
  select 1 from incident_attachments a join incidents i on i.id = a.incident_id
  where a.storage_path = name and a.uploaded_by = auth.uid() and i.status not in ('closed', 'cancelled')));
