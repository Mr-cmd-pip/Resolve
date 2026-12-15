import type { Role } from './types'
import { looksLikeSecret } from './secrets'

// People and groups. The database enforces every rule here (migration 0012); the screen and the demo store use this file so their wording matches.
export const ROLES: Role[] = ['requester', 'agent', 'group_manager', 'admin', 'knowledge_manager']
export const ROLE_LABEL: Record<Role, string> = { requester: 'Requester', agent: 'Agent', group_manager: 'Group manager', admin: 'Administrator', knowledge_manager: 'Knowledge manager' }
export const isStaff = (r: Role) => r === 'agent' || r === 'group_manager' || r === 'admin'

export const MSG = {
  groupName: 'Name must be 1 to 120 characters',
  groupSecret: 'Do not include passwords, keys or tokens in names',
  unavailable: 'That person is not available',
  ownRole: 'You cannot change your own role',
  ownRemove: 'You cannot remove yourself',
  staffOnly: 'Only agents, group managers and administrators can join a group',
}

export const groupNameError = (name: string): string | null => {
  const n = name.trim()
  if (n.length < 1 || n.length > 120) return MSG.groupName
  return looksLikeSecret(n) ? MSG.groupSecret : null
}

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
/** What a person still holds, in the database's words, or null when nothing blocks a demotion or removal. */
export function holdsMessage(h: { incidents: number; assets: number; approvals: number }): string | null {
  const parts = [h.incidents && plural(h.incidents, 'open incident'), h.assets && plural(h.assets, 'asset'), h.approvals && plural(h.approvals, 'pending approval')].filter(Boolean)
  return parts.length ? `This person still has ${parts.join(', ')}. Reassign or return them first.` : null
}

/** True when the page was opened from an invitation link (Supabase puts type=invite in the URL fragment). Read before the Supabase client clears the fragment. */
export const isInviteHash = (hash: string) => /(^#|&)type=invite(&|$)/.test(hash)
