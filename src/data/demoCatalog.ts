import type { Item } from './store'

/** Same sample catalogue as supabase/seed-catalog.sql (fictional), for demo mode. */
export function seedItems(org: string): Item[] {
  const f = (id: string, label: string, kind: 'text' | 'select' | 'date' | 'boolean', required: boolean, position: number, options: string[] | null = null) => ({ id, label, kind, required, position, options })
  const it = (id: string, name: string, description: string, category: string, requiresApproval: boolean, groupId: string | null, fields: Item['fields']): Item =>
    ({ id, org, name, description, category, requiresApproval, active: true, groupId, fields })
  return [
    it('item-laptop', 'New laptop', 'Standard-issue laptop for a new or replacement need.', 'Hardware', true, 'g-hd', [
      f('f-lap-model', 'Model', 'select', true, 1, ['MacBook Air', 'MacBook Pro', 'ThinkPad T14']), f('f-lap-due', 'Needed by', 'date', true, 2), f('f-lap-why', 'Business justification', 'text', true, 3)]),
    it('item-periph', 'Monitor or keyboard', 'Peripherals for your desk.', 'Hardware', false, 'g-hd', [
      f('f-per-item', 'Item', 'select', true, 1, ['Monitor', 'Keyboard', 'Mouse', 'Headset']), f('f-per-desk', 'Delivered to my desk', 'boolean', false, 2)]),
    it('item-vpn', 'VPN access', 'Remote access to the corporate network.', 'Access', true, 'g-net', [
      f('f-vpn-why', 'Reason for remote access', 'text', true, 1), f('f-vpn-until', 'Access needed until', 'date', false, 2)]),
    it('item-folder', 'Shared folder access', 'Read or write access to a team folder.', 'Access', false, 'g-sec', [
      f('f-fol-path', 'Folder path', 'text', true, 1), f('f-fol-level', 'Access level', 'select', true, 2, ['Read only', 'Read and write'])]),
    it('item-software', 'Software installation', 'Ask for an approved application to be installed.', 'Software', false, 'g-hd', [
      f('f-sw-app', 'Application', 'text', true, 1), f('f-sw-lic', 'License already owned', 'boolean', false, 2)]),
  ]
}
