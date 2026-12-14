import { useEffect, useState } from 'react'
import { BookOpen, ClipboardList, Inbox, LayoutDashboard, LifeBuoy, LogOut, Moon, Plus, Search, Sun, Timer } from 'lucide-react'
import { advanceClock, canSee, isStaff, resetDemo, useDB, type User } from '../data/store'
import { Dashboard } from './Dashboard'
import { Queue } from './Queue'
import { Detail } from './Detail'
import { NewIncident } from './NewIncident'
import { Knowledge } from './Knowledge'
import { clsx } from 'clsx'

type Route = { page: 'dash' | 'queue' | 'new' | 'kb' | 'mine' } | { page: 'detail'; id: string }

export function App() {
  const db = useDB()
  const [uid, setUid] = useState<string | null>(() => localStorage.getItem('resolve-user'))
  const [route, setRoute] = useState<Route>({ page: 'mine' })
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [q, setQ] = useState('')
  useEffect(() => { document.documentElement.classList.toggle('dark', dark) }, [dark])
  const user = db.users.find((u) => u.id === uid)
  const staff = user ? isStaff(user) : false
  useEffect(() => { if (user) setRoute({ page: isStaff(user) ? 'dash' : 'mine' }) }, [uid]) // eslint-disable-line

  if (!user) return <Login onPick={(id) => { localStorage.setItem('resolve-user', id); setUid(id) }} />
  const go = (r: Route) => setRoute(r)
  const nav = staff
    ? ([['dash', 'Dashboard', LayoutDashboard], ['queue', 'Incidents', Inbox], ['kb', 'Knowledge', BookOpen]] as const)
    : ([['mine', 'My tickets', ClipboardList], ['new', 'Report issue', Plus], ['kb', 'Knowledge', BookOpen]] as const)
  const hits = q.trim() ? db.incidents.filter((i) => canSee(user, i) && (i.number + i.short).toLowerCase().includes(q.toLowerCase())).slice(0, 5) : []

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <nav aria-label="Main" className="flex shrink-0 gap-1 border-b border-slate-200 bg-white p-2 md:w-16 md:flex-col md:items-center md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-900">
        <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-600 text-white" title="Resolve"><LifeBuoy size={18} aria-hidden /></div>
        {nav.map(([p, label, Icon]) => (
          <button key={p} onClick={() => go({ page: p })} aria-label={label} title={label} aria-current={route.page === p}
            className={clsx('grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800', route.page === p && 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300')}><Icon size={18} aria-hidden /></button>
        ))}
        <div className="ml-auto flex gap-1 md:mt-auto md:ml-0 md:flex-col">
          <button className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Toggle theme" onClick={() => setDark(!dark)}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
          <button className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Sign out" onClick={() => { localStorage.removeItem('resolve-user'); setUid(null) }}><LogOut size={18} /></button>
        </div>
      </nav>
      <div className="min-w-0 flex-1">
        <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="relative max-w-md flex-1">
            <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" aria-hidden />
            <input className="input pl-8" placeholder="Search tickets by number or text" aria-label="Global search" value={q} onChange={(e) => setQ(e.target.value)} />
            {hits.length > 0 && (
              <ul className="card absolute z-10 mt-1 w-full shadow-lg">
                {hits.map((i) => <li key={i.id}><button className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => { go({ page: 'detail', id: i.id }); setQ('') }}><b>{i.number}</b> {i.short}</button></li>)}
              </ul>
            )}
          </div>
          <div className="ml-auto flex items-center gap-3 text-sm">
            {staff && <button className="btn-ghost" title="Demo only: move the clock forward to watch SLAs run" onClick={() => advanceClock(4)}><Timer size={14} />+4h</button>}
            <span className="hidden text-right leading-tight sm:block"><b>{user.name}</b><br /><span className="text-xs text-slate-500">{user.role.replace('_', ' ')}</span></span>
          </div>
        </header>
        <main className="mx-auto max-w-7xl p-4">
          {route.page === 'dash' && <Dashboard user={user} open={(id) => go({ page: 'detail', id })} />}
          {(route.page === 'queue' || route.page === 'mine') && <Queue user={user} open={(id) => go({ page: 'detail', id })} mine={route.page === 'mine'} onNew={() => go({ page: 'new' })} />}
          {route.page === 'new' && <NewIncident user={user} done={(id) => go({ page: 'detail', id })} />}
          {route.page === 'kb' && <Knowledge user={user} />}
          {route.page === 'detail' && <Detail user={user} id={route.id} back={() => go({ page: staff ? 'queue' : 'mine' })} />}
        </main>
      </div>
    </div>
  )
}

function Login({ onPick }: { onPick: (id: string) => void }) {
  const db = useDB()
  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-semibold"><LifeBuoy className="text-blue-600" aria-hidden /> Resolve</h1>
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">Demo organization: Acme Corp (fictional). Pick an account. There are no passwords in this demo.</p>
      <ul className="card divide-y divide-slate-200 dark:divide-slate-800">
        {db.users.map((u: User) => (
          <li key={u.id}><button className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => onPick(u.id)}>
            <span><b>{u.name}</b><br /><span className="text-xs text-slate-500">{u.email}</span></span><span className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">{u.role.replace('_', ' ')}</span></button></li>
        ))}
      </ul>
      <button className="btn-ghost mt-4" onClick={() => { if (confirm('Reset all demo data?')) resetDemo() }}>Reset demo data</button>
    </main>
  )
}
