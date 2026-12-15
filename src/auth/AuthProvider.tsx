import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, liveEnabled, arrivedByInvite } from '../lib/supabase'
import type { Role } from '../domain/types'

export type Membership = { orgId: string; orgName: string; role: Role; groupIds: string[] }
export type Profile = { id: string; fullName: string; email: string }
type Status = 'loading' | 'anon' | 'recovery' | 'ready' | 'no-membership' | 'error'
type Ctx = {
  status: Status; session: Session | null; profile: Profile | null; membership: Membership | null; notice: string
  signIn: (email: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
  requestReset: (email: string) => Promise<string | null>
  setPassword: (password: string) => Promise<string | null>
}
const AuthCtx = createContext<Ctx | null>(null)
export const useAuth = () => { const c = useContext(AuthCtx); if (!c) throw new Error('AuthProvider missing'); return c }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>(liveEnabled ? 'loading' : 'anon')
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [membership, setMembership] = useState<Membership | null>(null)
  const [notice, setNotice] = useState('')
  const signingOut = useRef(false)
  const mustSetPassword = useRef(arrivedByInvite) // an invited person is signed in by the link but has no password yet; set until they choose one, whatever order the auth events arrive in

  // Profile + membership come from RLS-protected tables; the client never decides its own role.
  const load = useCallback(async (s: Session) => {
    const [p, m, g] = await Promise.all([
      supabase!.from('profiles').select('id, full_name, email').eq('id', s.user.id).maybeSingle(),
      supabase!.from('memberships').select('org_id, role, organizations(name)').eq('user_id', s.user.id).order('org_id').limit(1).maybeSingle(),
      supabase!.from('group_members').select('group_id').eq('user_id', s.user.id),
    ])
    if (p.error || m.error || g.error) { setNotice('Could not load your account. Please try again.'); setStatus('error'); return }
    if (!p.data || !m.data) { setProfile(null); setMembership(null); setStatus('no-membership'); return }
    setProfile({ id: p.data.id, fullName: p.data.full_name, email: p.data.email })
    const org = m.data.organizations as unknown as { name: string } | null
    setMembership({ orgId: m.data.org_id, orgName: org?.name ?? '', role: m.data.role as Role, groupIds: (g.data ?? []).map((x) => x.group_id) })
    setStatus(mustSetPassword.current ? 'recovery' : 'ready')
  }, [])

  useEffect(() => {
    if (!supabase) return
    let hadSession = false
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (event === 'PASSWORD_RECOVERY') { mustSetPassword.current = true; setStatus('recovery'); return }
      if (event === 'SIGNED_OUT') {
        mustSetPassword.current = false
        setProfile(null); setMembership(null); setStatus('anon')
        if (hadSession && !signingOut.current) setNotice('Your session has expired. Please sign in again.')
        hadSession = false; return
      }
      if (s) { hadSession = true; setNotice(''); setTimeout(() => void load(s), 0) } // defer: never await supabase calls inside this callback
      else setStatus('anon')
    })
    return () => sub.subscription.unsubscribe()
  }, [load])

  const value = useMemo<Ctx>(() => ({
    status, session, profile, membership, notice,
    async signIn(email, password) {
      const { error } = await supabase!.auth.signInWithPassword({ email: email.trim(), password })
      return error ? (error.status === 400 ? 'Invalid email or password.' : 'Sign-in failed. Please try again.') : null
    },
    async signOut() { signingOut.current = true; await supabase!.auth.signOut(); signingOut.current = false; setNotice('') },
    async requestReset(email) {
      const { error } = await supabase!.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
      return error && error.status === 429 ? 'Too many requests. Wait a minute and try again.' : null // same answer for unknown emails: no account enumeration
    },
    async setPassword(password) {
      if (password.length < 12) return 'Use at least 12 characters.'
      const { error } = await supabase!.auth.updateUser({ password })
      if (error) return error.message
      mustSetPassword.current = false
      setStatus(session ? 'loading' : 'anon'); if (session) void load(session)
      return null
    },
  }), [status, session, profile, membership, notice, load])
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}
