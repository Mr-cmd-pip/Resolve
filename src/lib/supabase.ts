import { createClient } from '@supabase/supabase-js'
import type { Database } from '../data/database.types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined // publishable key only; the service-role key must never be used here
import { isInviteHash } from '../domain/people'
/** Read once, before createClient() below removes the fragment: this visit came from an invitation link, so the person still has to choose a password. */
export const arrivedByInvite = typeof location !== 'undefined' && isInviteHash(location.hash)
export const liveEnabled = Boolean(url && key)
export const supabase = liveEnabled ? createClient<Database>(url!, key!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null
