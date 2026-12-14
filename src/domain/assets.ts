import { looksLikeSecret } from './secrets'

/** Same rules and wording as asset_guard() / assign_asset() (migration 0011). Retiring replaces deleting: nobody deletes an asset. */
export const KINDS = ['computer', 'license', 'network'] as const
export const STATUSES = ['in_stock', 'in_use', 'in_repair', 'retired'] as const
export type AssetKind = (typeof KINDS)[number]
export type AssetStatus = (typeof STATUSES)[number]
export const STATUS_LABEL: Record<AssetStatus, string> = { in_stock: 'In stock', in_use: 'In use', in_repair: 'In repair', retired: 'Retired' }
export const KIND_LABEL: Record<AssetKind, string> = { computer: 'Computer', license: 'Licence', network: 'Network' }
export const MSG = { name: 'Name must be 1 to 120 characters', serial: 'Serial must be at most 120 characters', secret: 'Do not include passwords, keys or tokens in tickets', stock: 'Only assets in stock can be assigned', returnTo: 'Return an asset to stock or to repair' }

export function validateAsset(f: { name: string; serial: string }): string | null {
  const n = f.name.trim()
  if (n.length < 1 || n.length > 120) return MSG.name
  if (f.serial.length > 120) return MSG.serial
  return looksLikeSecret(`${n} ${f.serial}`) ? MSG.secret : null
}
/** Status changes an administrator may make by editing. in_use is only ever set by assign and return; retired is final and needs the asset free. */
export function editableStatuses(current: AssetStatus): AssetStatus[] {
  if (current === 'retired') return ['retired']
  if (current === 'in_use') return ['in_use']
  return ['in_stock', 'in_repair', 'retired']
}
