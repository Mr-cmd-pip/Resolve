import { useState, type FormEvent } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Logo } from './bits'
import { useAuth } from '../auth/AuthProvider'
import { liveEnabled } from '../lib/supabase'

const Shell = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center p-6">
    <Logo className="mb-4 justify-center" />
    {children}
  </main>
)

export function LoginScreen({ onDemo }: { onDemo: () => void }) {
  const { signIn, requestReset, notice } = useAuth()
  const [mode, setMode] = useState<'in' | 'reset'>('in')
  const [email, setEmail] = useState(''); const [pw, setPw] = useState('')
  const [err, setErr] = useState(''); const [info, setInfo] = useState(''); const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(''); setInfo('')
    if (mode === 'in') setErr((await signIn(email, pw)) ?? '')
    else { const r = await requestReset(email); r ? setErr(r) : setInfo('If an account exists for that address, a reset link is on its way.') }
    setBusy(false)
  }
  return (
    <Shell>
      {liveEnabled ? (
        <form onSubmit={submit} className="card space-y-3 p-4" aria-label={mode === 'in' ? 'Sign in' : 'Reset password'}>
          <h2 className="font-semibold">{mode === 'in' ? 'Sign in' : 'Reset your password'}</h2>
          {notice && <p role="status" className="rounded bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{notice}</p>}
          <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          {mode === 'in' && <div><label className="label" htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" required className="input" value={pw} onChange={(e) => setPw(e.target.value)} /></div>}
          {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
          {info && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{info}</p>}
          <button className="btn w-full justify-center" disabled={busy}>{busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Send reset link'}</button>
          <button type="button" className="text-sm text-blue-700 hover:underline dark:text-blue-400" onClick={() => { setMode(mode === 'in' ? 'reset' : 'in'); setErr(''); setInfo('') }}>{mode === 'in' ? 'Forgot your password?' : 'Back to sign in'}</button>
        </form>
      ) : (
        <p role="alert" className="card p-4 text-sm">Live sign-in is not configured (<code>VITE_SUPABASE_URL</code> / <code>VITE_SUPABASE_ANON_KEY</code> missing).</p>
      )}
      <div className="mt-6 rounded-lg border border-dashed border-slate-300 p-4 text-sm dark:border-slate-700">
        <p className="mb-2 flex items-center gap-1.5 font-semibold"><TriangleAlert size={14} aria-hidden /> Demo mode</p>
        <p className="mb-3 text-slate-600 dark:text-slate-400">Sample data kept only in this browser. It is not connected to the live database, and nothing you do there is saved to your account.</p>
        <button className="btn-ghost" onClick={onDemo}>Open the demo</button>
      </div>
    </Shell>
  )
}

export function SetPasswordScreen() {
  const { setPassword } = useAuth()
  const [pw, setPw] = useState(''); const [err, setErr] = useState('')
  return (
    <Shell>
      <form className="card space-y-3 p-4" onSubmit={async (e) => { e.preventDefault(); setErr((await setPassword(pw)) ?? '') }}>
        <h2 className="font-semibold">Choose a new password</h2>
        <div><label className="label" htmlFor="npw">New password (12+ characters)</label><input id="npw" type="password" autoComplete="new-password" minLength={12} required className="input" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
        {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
        <button className="btn w-full justify-center">Save password</button>
      </form>
    </Shell>
  )
}

export function Blocked({ kind }: { kind: 'no-membership' | 'error' | 'loading' }) {
  const { signOut, notice } = useAuth()
  return (
    <Shell>
      {kind === 'loading' ? <p role="status" aria-live="polite">Loading…</p> : (
        <div className="card space-y-3 p-4 text-sm" role="alert">
          <p>{kind === 'no-membership' ? 'Your account is not part of any organization yet. Ask a Service Desk Administrator to add you.' : notice}</p>
          <button className="btn-ghost" onClick={() => void signOut()}>Sign out</button>
        </div>
      )}
    </Shell>
  )
}
