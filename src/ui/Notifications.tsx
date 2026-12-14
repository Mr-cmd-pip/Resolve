import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { clsx } from 'clsx'
import { Async, useAct } from './hooks'
import { useRepo, type NotificationRow } from '../data/repo'
import { KIND_LABEL, requestTabOf, targetOf } from '../domain/notifications'

/** Refreshes on a timer and when the window regains focus. There is no realtime channel, so a new notification can take up to this long to appear. */
export const POLL_MS = 30_000

/** The header bell. Its accessible name carries the count; the count is not a live region, so polling never makes a screen reader announce. */
export function Bell_({ open }: { open: () => void }) {
  const repo = useRepo()
  const q = useQuery({ queryKey: ['notif-count'], queryFn: () => repo.unreadCount(), refetchInterval: POLL_MS, refetchOnWindowFocus: true })
  const n = q.data ?? 0
  return (
    <button className="relative grid h-10 w-10 place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" onClick={open} aria-label={n ? `Notifications, ${n} unread` : 'Notifications'} title="Notifications">
      <Bell size={18} aria-hidden />
      {n > 0 && <span aria-hidden className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-red-700 px-1 text-center text-[10px] font-bold leading-4 text-white">{n > 9 ? '9+' : n}</span>}
    </button>
  )
}

const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000))
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

export function Notifications({ openIncident, openRequests }: { openIncident: (id: string) => void; openRequests: (tab: 'requests' | 'approvals' | 'tasks') => void }) {
  const repo = useRepo()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => repo.notifications(), refetchInterval: POLL_MS, refetchOnWindowFocus: true })
  const { err, run, busy } = useAct()
  const go = async (n: NotificationRow) => {
    if (!n.read) { await repo.markRead(n.id); void qc.invalidateQueries({ queryKey: ['notif-count'] }); void qc.invalidateQueries({ queryKey: ['notifications'] }) }
    if (targetOf(n.kind) === 'request') openRequests(requestTabOf(n.kind)); else if (n.refId) openIncident(n.refId)
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">Notifications</h1>
        <button className="btn-ghost ml-auto" disabled={busy || !(q.data ?? []).some((n) => !n.read)} onClick={() => void run(() => repo.markAllRead())}>Mark all as read</button>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">In-app only. This list refreshes every 30 seconds and when you return to the window.</p>
      {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
      <Async q={q}>{(rows) => rows.length === 0
        ? <p className="card p-4 text-sm text-slate-600 dark:text-slate-400">You're all caught up.</p>
        : <ul className="card divide-y divide-slate-200 dark:divide-slate-800">{rows.map((n) => (
          <li key={n.id}><button onClick={() => void go(n)} className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800">
            <span aria-hidden className={clsx('h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-blue-600')} />
            <span className="min-w-0 flex-1"><span className={clsx('block text-sm', !n.read && 'font-semibold')}>{!n.read && <span className="sr-only">Unread: </span>}{n.body}</span>
              <span className="block text-xs text-slate-600 dark:text-slate-400">{KIND_LABEL[n.kind] ?? n.kind} · {ago(n.createdAt, repo.now().getTime())}</span></span>
          </button></li>))}</ul>}
      </Async>
    </div>
  )
}
