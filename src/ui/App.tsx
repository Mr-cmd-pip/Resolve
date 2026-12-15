import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, ClipboardList, Inbox, ListChecks, ShoppingBag, LayoutDashboard, LifeBuoy, LogOut, Moon, Plus, Search, Sun, Timer } from 'lucide-react'
import { clsx } from 'clsx'
import { isStaffRole, RepoProvider, type Filters, type Repo } from '../data/repo'
import { demoRepo } from '../data/demoRepo'
import { resetDemo, useDB } from '../data/store'
import { useDebounced } from './hooks'
import { Logo } from './bits'
import { ROLE_LABEL } from '../domain/people'
import { Dashboard } from './Dashboard'
import { Queue } from './Queue'
import { Detail } from './Detail'
import { NewIncident } from './NewIncident'
import { Knowledge } from './Knowledge'
import { ConfirmModal } from './Dialog'
import { Catalog, CatalogAdmin, Requests } from './Catalog'
import { Bell_, Notifications } from './Notifications'
import { Reports } from './Reports'
import { Assets } from './Assets'
import { People } from './People'

type Route = { page: 'dash' | 'new' | 'kb' | 'mine' | 'catalog' | 'catalog-admin' | 'notifications' | 'reports' | 'assets' | 'people' } | { page: 'requests'; tab?: 'requests' | 'approvals' | 'tasks' } | { page: 'queue'; filters?: Filters } | { page: 'detail'; id: string }
const TITLES = { dash: 'Service desk', queue: 'Incidents', new: 'Report an issue', kb: 'Knowledge base', mine: 'My tickets', detail: 'Ticket', catalog: 'Service catalog', requests: 'Requests', 'catalog-admin': 'Manage catalog', notifications: 'Notifications', reports: 'Reports', assets: 'Assets', people: 'People' }

/** The signed-in application; backend-agnostic (demo or live repo). */
export function Shell({ repo, onSignOut }: { repo: Repo; onSignOut: () => void }) {
  const staff = isStaffRole(repo.me.role)
  const qc = useQueryClient()
  const [route, setRoute] = useState<Route>({ page: staff ? 'dash' : 'mine' })
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  useEffect(() => { document.documentElement.classList.toggle('dark', dark) }, [dark])
  const hits = useQuery({ queryKey: ['search', dq], queryFn: () => repo.search(dq), enabled: dq.trim().length > 1 })
  const go = (r: Route) => setRoute(r)
  const main = useRef<HTMLElement>(null)
  const first = useRef(true)
  useEffect(() => { // a single-page app must move focus itself, or keyboard and screen-reader users stay on the old button
    document.title = `${TITLES[route.page]} · Resolve`
    if (first.current) { first.current = false; return }
    main.current?.focus()
  }, [route])
  const nav = staff
    ? ([['dash', 'Dashboard', LayoutDashboard], ['queue', 'Incidents', Inbox], ['catalog', 'Catalog', ShoppingBag], ['requests', 'Requests', ListChecks], ['kb', 'Knowledge', BookOpen]] as const)
    : ([['mine', 'My tickets', ClipboardList], ['new', 'Report issue', Plus], ['catalog', 'Catalog', ShoppingBag], ['requests', 'Requests', ListChecks], ['kb', 'Knowledge', BookOpen]] as const)

  return (
    <RepoProvider value={repo}>
      <a href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus() }} className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-30 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:shadow dark:focus:bg-slate-900">Skip to content</a>
      <div className="flex min-h-screen flex-col md:flex-row">
        {repo.mode === 'demo' && <div role="note" className="fixed bottom-2 right-2 z-20 rounded bg-amber-100 px-2 py-1 text-xs text-amber-900 shadow dark:bg-amber-900 dark:text-amber-100">Demo · local data only</div>}
        <nav aria-label="Main" className="flex shrink-0 gap-1 border-b border-slate-200 bg-white p-2 md:w-[4.75rem] md:flex-col md:items-center md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-900">
          <div className="grid h-10 w-10 place-items-center rounded-lg bg-blue-600 text-white" title="Resolve"><LifeBuoy size={18} aria-hidden /></div>
          {nav.map(([p, label, Icon]) => (
            <button key={p} onClick={() => go({ page: p })} aria-label={label} title={label} aria-current={route.page === p}
              className={clsx('grid h-10 w-10 place-items-center rounded-lg hover:bg-slate-100 md:h-14 md:w-16 md:gap-0.5 md:py-1 dark:hover:bg-slate-800', route.page === p && 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300')}><Icon size={18} aria-hidden /><span aria-hidden className="hidden text-[11px] leading-none md:block">{label}</span></button>
          ))}
          <div className="ml-auto flex gap-1 md:ml-0 md:mt-auto md:flex-col">
            <button className="grid h-10 w-10 place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Toggle theme" onClick={() => setDark(!dark)}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
            <button className="grid h-10 w-10 place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Sign out" onClick={onSignOut}><LogOut size={18} /></button>
          </div>
        </nav>
        <div className="min-w-0 flex-1">
          <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative max-w-md flex-1">
              <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" aria-hidden />
              <input className="input pl-8" placeholder="Search tickets by number or text" aria-label="Global search" value={q} onChange={(e) => setQ(e.target.value)} />
              {q.trim().length > 1 && hits.data && hits.data.length > 0 && (
                <ul className="card absolute z-10 mt-1 w-full shadow-lg">
                  {hits.data.map((i) => <li key={i.id}><button className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => { go({ page: 'detail', id: i.id }); setQ('') }}><b>{i.number}</b> {i.short}</button></li>)}
                </ul>
              )}
            </div>
            <div className="ml-auto flex items-center gap-3 text-sm">
              <Bell_ open={() => go({ page: 'notifications' })} />
              {repo.advanceClock && staff && <button className="btn-ghost" title="Demo only: move the demo clock forward" onClick={() => { repo.advanceClock!(4); void qc.invalidateQueries() }}><Timer size={14} />+4h</button>}
              <span className="hidden text-right leading-tight sm:block"><b>{repo.me.name}</b><br /><span className="text-xs text-slate-600 dark:text-slate-400">{ROLE_LABEL[repo.me.role]}</span></span>
            </div>
          </header>
          <main id="main" ref={main} tabIndex={-1} className="mx-auto max-w-7xl p-4 outline-none">
            {route.page === 'dash' && <Dashboard people={() => go({ page: 'people' })} assets={() => go({ page: 'assets' })} reports={() => go({ page: 'reports' })} open={(id) => go({ page: 'detail', id })} drill={(filters) => go({ page: 'queue', filters })} />}
            {route.page === 'mine' && !staff && <div className="mb-2 flex justify-end"><button className="btn-ghost" onClick={() => go({ page: 'assets' })}>My assets</button></div>}
            {(route.page === 'queue' || route.page === 'mine') && <Queue key={route.page === 'queue' ? JSON.stringify(route.filters ?? {}) : 'mine'} initial={route.page === 'queue' ? route.filters : undefined} open={(id) => go({ page: 'detail', id })} mine={route.page === 'mine'} onNew={() => go({ page: 'new' })} />}
            {route.page === 'new' && <NewIncident done={(id) => go({ page: 'detail', id })} />}
            {route.page === 'kb' && <Knowledge />}
            {route.page === 'catalog' && <Catalog manage={() => go({ page: 'catalog-admin' })} seeRequests={() => go({ page: 'requests' })} />}
            {route.page === 'requests' && <Requests key={route.tab ?? 'requests'} initial={route.tab} />}
            {route.page === 'reports' && <Reports />}
            {route.page === 'assets' && <Assets />}
            {route.page === 'people' && (repo.me.role === 'admin' || repo.me.role === 'group_manager') && <People />}
            {route.page === 'notifications' && <Notifications openIncident={(id) => go({ page: 'detail', id })} openRequests={(tab) => go({ page: 'requests', tab })} />}
            {route.page === 'catalog-admin' && <CatalogAdmin back={() => go({ page: 'catalog' })} />}
            {route.page === 'detail' && <Detail id={route.id} back={() => go({ page: staff ? 'queue' : 'mine' })} />}
          </main>
        </div>
      </div>
    </RepoProvider>
  )
}

/** Demo-mode account picker: local sample data only, never the live database. */
export function DemoApp({ onExit }: { onExit: () => void }) {
  const db = useDB()
  const qc = useQueryClient()
  const [uid, setUid] = useState<string | null>(null)
  const [resetting, setResetting] = useState(false)
  if (!uid) return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center p-6">
      <p role="note" className="mb-4 rounded bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"><b>Demo mode</b>: sample data stored only in this browser. <button className="underline" onClick={onExit}>Back to sign in</button></p>
      <Logo className="mb-1" />
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">Demo organization: Acme Corp (fictional). Pick an account. There are no passwords in demo mode.</p>
      <ul className="card divide-y divide-slate-200 dark:divide-slate-800">
        {db.users.filter((u) => u.org).map((u) => ( // a removed person (no organisation) can no longer sign in
          <li key={u.id}><button className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => setUid(u.id)}>
            <span><b>{u.name}</b><br /><span className="text-xs text-slate-600 dark:text-slate-400">{u.email}</span></span><span className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">{ROLE_LABEL[u.role]}</span></button></li>
        ))}
      </ul>
      <button className="btn-ghost mt-4 self-start" onClick={() => setResetting(true)}>Reset demo data</button>
      {resetting && <ConfirmModal title="Reset demo data?" danger confirmLabel="Reset" onClose={() => setResetting(false)} onConfirm={() => { resetDemo(); setResetting(false) }}><p>This restores the original sample tickets and discards everything you changed in this browser.</p></ConfirmModal>}
    </main>
  )
  return <Shell key={uid} repo={demoRepo(uid)} onSignOut={() => { qc.clear(); setUid(null) }} /> // never carry one persona's cached tickets (incl. work notes) into the next
}
