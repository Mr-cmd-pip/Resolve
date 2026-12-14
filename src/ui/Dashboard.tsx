import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ago, edgeClass, PriorityBadge, SlaChip, urgency } from './bits'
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
        const next = [...a].sort((x, y) => { const ux = urgency(x), uy = urgency(y); return uy.rank - ux.rank || uy.used - ux.used || x.priority.localeCompare(y.priority) }).slice(0, 6)
        const tiles: [string, number | string, Filters | null, boolean?][] = [ // [label, value, queue filter it opens, needs attention when > 0]
          ['Critical (P1)', a.filter((i) => i.priority === 'P1').length, { priority: 'P1' }, true], ['SLA breaches', d.breached.length, null, true],
          ['Unassigned', a.filter((i) => !i.assigneeId).length, { unassigned: true }, true], ['Open incidents', a.length, {}], ['New', a.filter((i) => i.status === 'new').length, { status: 'new' }],
          ['In progress', a.filter((i) => i.status === 'in_progress').length, { status: 'in_progress' }], ['Avg resolution', d.avgResolutionHours === null ? '—' : `${d.avgResolutionHours.toFixed(1)} h`, null],
        ]
        return (<>
          {d.truncated && <p role="note" className="rounded bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Showing the most recent 500 open incidents; totals may be understated.</p>}
          <section className="card overflow-hidden" aria-label="Needs you next">
            <h2 className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-slate-800">Needs you next</h2>
            {next.length === 0 ? <p className="p-4 text-sm text-slate-600 dark:text-slate-400">Nothing is open. New incidents appear here, closest to missing their SLA first.</p> :
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">{next.map((i) => (
                <li key={i.id} className={'flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm ' + edgeClass(urgency(i).rank)}>
                  <PriorityBadge p={i.priority} />
                  <button className="font-medium text-blue-700 hover:underline dark:text-blue-300" onClick={() => open(i.id)}>{i.number}</button>
                  <span className="min-w-0 flex-1 truncate">{i.short}</span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">{i.assigneeName && i.assigneeName !== '—' ? i.assigneeName : 'Unassigned'}</span>
                  <span className="space-x-1">{i.resp && <SlaChip label="Resp" sla={i.resp} />}{i.res && <SlaChip label="Res" sla={i.res} />}</span>
                </li>))}</ul>}
          </section>
          <div className="card grid grid-cols-2 divide-slate-200 overflow-hidden sm:grid-cols-4 lg:grid-cols-7 lg:divide-x dark:divide-slate-800">
            {tiles.map(([l, v, f, hot]) => {
              const urgent = hot && Number(v) > 0
              const body = <><div className={'text-2xl font-semibold tabular-nums ' + (urgent ? 'text-red-700 dark:text-red-400' : '')}>{v}</div><div className="text-xs text-slate-600 dark:text-slate-400">{l}{f && <span className="sr-only">, show in incidents</span>}</div></>
              return f ? <button key={l} onClick={() => drill(f)} className="px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50">{body}</button>
                : <div key={l} className="px-4 py-3">{body}</div>
            })}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card p-4" aria-label="Agent workload">
              <h2 className="mb-2 text-sm font-semibold">Agent workload (open assigned)</h2>
              {d.workload.length === 0 ? <p className="text-sm text-slate-600 dark:text-slate-400">No assigned open tickets.</p> :
                <div className="h-52"><ResponsiveContainer><BarChart data={d.workload}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="open" fill="#237a82" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>}
            </section>
            <section className="card p-4" aria-label="Recent activity">
              <h2 className="mb-2 text-sm font-semibold">Recent activity</h2>
              <ul className="space-y-1.5 text-sm">{d.recent.map((h, k) => <li key={k}><button className="text-left hover:underline" onClick={() => open(h.incidentId)}>{h.text} <span className="text-slate-600 dark:text-slate-400">· {ago(h.at, repo.now().toISOString())}</span></button></li>)}</ul>
            </section>
          </div>
        </>)
      }}</Async>
    </div>
  )
}
