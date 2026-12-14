-- Sample service catalogue (fictional). Safe to run more than once; skips organisations that do not exist. Run after seed.sql.
-- Acme: ids e0.. (items) and e1.. (fields). Globex: one item.
insert into service_catalog_items (id, org_id, name, description, category, requires_approval, fulfillment_group_id, active)
select v.id::uuid, o.id, v.name, v.descr, v.cat, v.appr, (select g.id from assignment_groups g where g.id = v.grp::uuid), true
from (values
  ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'New laptop', 'Standard-issue laptop for a new or replacement need.', 'Hardware', true,  'c0000000-0000-0000-0000-000000000001'),
  ('e0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Monitor or keyboard', 'Peripherals for your desk.', 'Hardware', false, 'c0000000-0000-0000-0000-000000000001'),
  ('e0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'VPN access', 'Remote access to the corporate network.', 'Access', true, 'c0000000-0000-0000-0000-000000000002'),
  ('e0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'Shared folder access', 'Read or write access to a team folder.', 'Access', false, 'c0000000-0000-0000-0000-000000000004'),
  ('e0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'Software installation', 'Ask for an approved application to be installed.', 'Software', false, 'c0000000-0000-0000-0000-000000000001'),
  ('e0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000002', 'Badge replacement', 'Replace a lost or damaged building badge.', 'Facilities', false, null)
) as v(id, org, name, descr, cat, appr, grp)
join organizations o on o.id = v.org::uuid
on conflict (id) do nothing;

insert into catalog_item_fields (id, item_id, org_id, label, kind, required, options, position)
select v.id::uuid, i.id, i.org_id, v.label, v.kind, v.req, v.opts::jsonb, v.pos
from (values
  ('e1000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'Model', 'select', true, '["MacBook Air","MacBook Pro","ThinkPad T14"]', 1),
  ('e1000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001', 'Needed by', 'date', true, null, 2),
  ('e1000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001', 'Business justification', 'text', true, null, 3),
  ('e1000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000002', 'Item', 'select', true, '["Monitor","Keyboard","Mouse","Headset"]', 1),
  ('e1000000-0000-0000-0000-000000000005', 'e0000000-0000-0000-0000-000000000002', 'Delivered to my desk', 'boolean', false, null, 2),
  ('e1000000-0000-0000-0000-000000000006', 'e0000000-0000-0000-0000-000000000003', 'Reason for remote access', 'text', true, null, 1),
  ('e1000000-0000-0000-0000-000000000007', 'e0000000-0000-0000-0000-000000000003', 'Access needed until', 'date', false, null, 2),
  ('e1000000-0000-0000-0000-000000000008', 'e0000000-0000-0000-0000-000000000004', 'Folder path', 'text', true, null, 1),
  ('e1000000-0000-0000-0000-000000000009', 'e0000000-0000-0000-0000-000000000004', 'Access level', 'select', true, '["Read only","Read and write"]', 2),
  ('e1000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-000000000005', 'Application', 'text', true, null, 1),
  ('e1000000-0000-0000-0000-00000000000b', 'e0000000-0000-0000-0000-000000000005', 'Licence already owned', 'boolean', false, null, 2),
  ('e1000000-0000-0000-0000-00000000000c', 'e0000000-0000-0000-0000-000000000006', 'Floor', 'select', true, '["1","2","3"]', 1)
) as v(id, item, label, kind, req, opts, pos)
join service_catalog_items i on i.id = v.item::uuid
on conflict (id) do nothing;
