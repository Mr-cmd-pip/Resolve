import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ago, edgeClass, PCOLOR, PriorityBadge, SlaChip, urgency } from './bits'
import { Async } from './hooks'
import { useRepo, type Filters, type IncidentRow } from '../data/repo'
import type { Priority } from '../domain/types'

const PRIOS: Priority[] = ['P1', 'P2', 'P3', 'P4', 'P5']
const isoDay = (d: Date) => d.toISOString().slice(0, 10)

/** Last 90 days. Compliance = resolved within the resolution target / resolved that had a target; tickets still open are not counted, and with none resolved there is no percentage. */
function SlaPerformance({ active }: { active: IncidentRow[] }) {
  const repo = useRepo()
  const now = repo.now(), from = isoDay(new Date(now.getTime() - 89 * 86400000)), to = isoDay(now)
  const q = useQuery({ queryKey: ['report', from, to, 'UTC'], queryFn: () => repo.report(from, to, 'UTC') })
  const by = PRIOS.map((p) => ({ p, n: active.filter((i) => i.priority === p).length }))
  const r = q.data
  const met = r?.sla.resolution.met ?? 0, done = met + (r?.sla.resolution.breached ?? 0)
  const pct = done ? Math.round((met / done) * 100) : null
  return (
    <section className="card p-4" aria-label="SLA performance">
      <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">SLA performance</h2><span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-400">Last 90 days</span></div>
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          {q.isError ? <p className="text-sm text-red-700 dark:text-red-300" role="alert">Could not load SLA figures.</p> : !r ? <p className="text-sm text-slate-600 dark:text-slate-400">Loading…</p> : <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between"><dt className="text-slate-600 dark:text-slate-400">Incidents raised</dt><dd className="font-semibold tabular-nums">{r.volume.reduce((s, v) => s + v.created, 0)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600 dark:text-slate-400">Resolved within SLA</dt><dd className="font-semibold tabular-nums">{met}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600 dark:text-slate-400">Resolved past SLA</dt><dd className="font-semibold tabular-nums">{r.sla.resolution.breached}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600 dark:text-slate-400">SLA compliance</dt><dd className="font-semibold tabular-nums">{pct === null ? '—' : `${pct}%`}</dd></div>
          </dl>}
          {r && <div className="mt-2.5 space-y-2.5">
            <div role="meter" aria-label="SLA compliance" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} aria-valuetext={pct === null ? 'No resolved incidents with a target yet' : `${pct}%`} className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct ?? 0}%` }} /></div>
            {pct === null && <p className="text-xs text-slate-600 dark:text-slate-400">No resolved incident in this period had a resolution target, so there is nothing to measure yet.</p>}
          </div>}
        </div>
        <div className="flex items-center gap-4">
          <div className="relative size-32 shrink-0" role="img" aria-label={`${active.length} open incidents, split by priority in the list beside it`}>
            <ResponsiveContainer><PieChart accessibilityLayer={false}><Pie data={active.length ? by : [{ p: 'none', n: 1 }]} dataKey="n" innerRadius={42} outerRadius={60} stroke="none" isAnimationActive={false}>
              {(active.length ? by : [{ p: 'none', n: 1 }]).map((x) => <Cell key={x.p} fill={active.length ? PCOLOR[x.p as Priority] : '#d6ddda'} />)}</Pie></PieChart></ResponsiveContainer>
            <div className="absolute inset-0 grid place-items-center text-xl font-semibold tabular-nums">{active.length}</div>
          </div>
          <div className="min-w-0 flex-1 text-sm"><h3 className="mb-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">Open now, by priority</h3>
            <ul className="space-y-1.5">{by.map(({ p, n }) => (
              <li key={p} className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-full" style={{ background: PCOLOR[p] }} /><span className="w-7 font-medium">{p}</span>
                <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded bg-slate-200 dark:bg-slate-700"><span className="block h-full rounded" style={{ width: `${active.length ? (n / active.length) * 100 : 0}%`, background: PCOLOR[p] }} /></span>
                <span className="w-16 text-right tabular-nums">{n}{active.length ? <span className="text-slate-600 dark:text-slate-400"> · {Math.round((n / active.length) * 100)}%</span> : null}</span></li>))}</ul>
          </div>
        </div>
      </div>
    </section>)
}

export function Dashboard({ open, drill, reports, assets, people }: { open: (id: string) => void; drill: (f: Filters) => void; reports: () => void; assets: () => void; people: () => void }) {
  const repo = useRepo()
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => repo.dashboard(), refetchInterval: repo.mode === 'live' ? 30_000 : false })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">Service desk</h1><button className="btn-ghost ml-auto" onClick={assets}>Assets</button>{(repo.me.role === 'admin' || repo.me.role === 'group_manager') && <button className="btn-ghost" onClick={people}>People</button>}<button className="btn-ghost" onClick={reports}>Reports</button></div>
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
                  <span className="space-x-1">{i.resp && <SlaChip label="Response" sla={i.resp} />}{i.res && <SlaChip label="Resolution" sla={i.res} />}</span>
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
          <SlaPerformance active={a} />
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
