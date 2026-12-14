import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ago, PriorityBadge } from './bits'
import { Async } from './hooks'
import { useRepo, type Filters } from '../data/repo'

export function Dashboard({ open, drill, reports, assets }: { open: (id: string) => void; drill: (f: Filters) => void; reports: () => void; assets: () => void }) {
  const repo = useRepo()
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => repo.dashboard(), refetchInterval: repo.mode === 'live' ? 30_000 : false })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">Service desk</h1><button className="btn-ghost ml-auto" onClick={assets}>Assets</button><button className="btn-ghost" onClick={reports}>Reports</button></div>
      <Async q={q} skeleton={6}>{(d) => {
        const a = d.active
        const tiles: [string, number | string, Filters | null, boolean?][] = [ // [label, value, queue filter it opens, needs attention when > 0]
          ['Critical (P1)', a.filter((i) => i.priority === 'P1').length, { priority: 'P1' }, true], ['SLA breaches', d.breached.length, null, true],
          ['Unassigned', a.filter((i) => !i.assigneeId).length, { unassigned: true }, true], ['Open incidents', a.length, {}], ['New', a.filter((i) => i.status === 'new').length, { status: 'new' }],
          ['In progress', a.filter((i) => i.status === 'in_progress').length, { status: 'in_progress' }], ['Avg resolution', d.avgResolutionHours === null ? '—' : `${d.avgResolutionHours.toFixed(1)} h`, null],
        ]
        return (<>
          {d.truncated && <p role="note" className="rounded bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Showing the most recent 500 open incidents; totals may be understated.</p>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {tiles.map(([l, v, f, hot]) => {
              const urgent = hot && Number(v) > 0
              const body = <><div className={'text-2xl font-semibold tabular-nums ' + (urgent ? 'text-red-700 dark:text-red-400' : '')}>{v}</div><div className="text-xs text-slate-600 dark:text-slate-400">{l}{f && <span className="sr-only">, show in incidents</span>}</div></>
              return f ? <button key={l} onClick={() => drill(f)} className={'card p-3 text-left hover:border-blue-400 ' + (urgent ? 'border-red-300 dark:border-red-800' : '')}>{body}</button>
                : <div key={l} className={'card p-3 ' + (urgent ? 'border-red-300 dark:border-red-800' : '')}>{body}</div>
            })}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card p-4" aria-label="Agent workload">
              <h2 className="mb-2 text-sm font-semibold">Agent workload (open assigned)</h2>
              {d.workload.length === 0 ? <p className="text-sm text-slate-600 dark:text-slate-400">No assigned open tickets.</p> :
                <div className="h-52"><ResponsiveContainer><BarChart data={d.workload}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="open" fill="#2563eb" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>}
            </section>
            <section className="card p-4" aria-label="Recent activity">
              <h2 className="mb-2 text-sm font-semibold">Recent activity</h2>
              <ul className="space-y-1.5 text-sm">{d.recent.map((h, k) => <li key={k}><button className="text-left hover:underline" onClick={() => open(h.incidentId)}>{h.text} <span className="text-slate-600 dark:text-slate-400">· {ago(h.at, repo.now().toISOString())}</span></button></li>)}</ul>
            </section>
          </div>
          {d.breached.length > 0 && (
            <section className="card p-4"><h2 className="mb-2 text-sm font-semibold">Needs attention: SLA breached</h2>
              <ul className="space-y-1 text-sm">{d.breached.map((i) => <li key={i.id}><button className="hover:underline" onClick={() => open(i.id)}><PriorityBadge p={i.priority} /> <b>{i.number}</b> {i.short}</button></li>)}</ul></section>
          )}
        </>)
      }}</Async>
    </div>
  )
}
