import { useMemo, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, useAuth } from '../auth/AuthProvider'
import { Blocked, LoginScreen, SetPasswordScreen } from './AuthScreens'
import { DemoApp, Shell } from './App'
import { liveRepo } from '../data/liveRepo'
import { supabase } from '../lib/supabase'

// Separate caches per backend so demo data can never appear in a live session (and vice versa).
const mkClient = () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000, refetchOnWindowFocus: true }, mutations: { retry: 0 } } })

function Gate() {
  const { status, profile, membership, signOut } = useAuth()
  const [demo, setDemo] = useState(() => sessionStorage.getItem('resolve-mode') === 'demo')
  const demoClient = useMemo(mkClient, [])
  const liveClient = useMemo(mkClient, [profile?.id])
  const repo = useMemo(() => (status === 'ready' && profile && membership
    ? liveRepo(supabase!, { id: profile.id, name: profile.fullName, email: profile.email, role: membership.role, orgId: membership.orgId, groupIds: membership.groupIds })
    : null), [status, profile, membership])

  if (demo) return <QueryClientProvider client={demoClient}><DemoApp onExit={() => { sessionStorage.removeItem('resolve-mode'); setDemo(false) }} /></QueryClientProvider>
  if (status === 'loading') return <Blocked kind="loading" />
  if (status === 'recovery') return <SetPasswordScreen />
  if (repo) return <QueryClientProvider client={liveClient}><Shell repo={repo} onSignOut={() => { liveClient.clear(); void signOut() }} /></QueryClientProvider>
  if (status === 'no-membership' || status === 'error') return <Blocked kind={status} />
  return <LoginScreen onDemo={() => { sessionStorage.setItem('resolve-mode', 'demo'); setDemo(true) }} />
}
export const Root = () => <AuthProvider><Gate /></AuthProvider>
