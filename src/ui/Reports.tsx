import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Async } from './hooks'
import { fmtDay } from './bits'
import { useRepo } from '../data/repo'
import { rangeError, toCsv, type Report } from '../domain/reports'

const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const pct = (met: number, breached: number) => (met + breached === 0 ? '—' : `${Math.round((met / (met + breached)) * 100)}%`)
const Data = ({ label, head, rows }: { label: string; head: string[]; rows: (string | number | null)[][] }) => (
  <details className="mt-2 text-sm"><summary className="cursor-pointer text-slate-600 dark:text-slate-400">{label} (data table)</summary>
    <div className="max-h-64 overflow-auto"><table className="mt-1 w-full text-left"><caption className="sr-only">{label}</caption><thead><tr>{head.map((h) => <th key={h} scope="col" className="pr-4 font-semibold">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, k) => <tr key={k}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row" className="pr-4 font-normal">{c}</th> : <td key={j} className="pr-4 tabular-nums">{c ?? '—'}</td>))}</tr>)}</tbody></table></div>
  </details>)

export function Reports() {
  const repo = useRepo()
  const today = repo.now()
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const [from, setFrom] = useState(isoDay(new Date(today.getTime() - 29 * 86400000))), [to, setTo] = useState(isoDay(today)), [tz, setTz] = useState(browserTz)
  const bad = rangeError(from, to, tz)
  const q = useQuery({ queryKey: ['report', from, to, tz], queryFn: () => repo.report(from, to, tz), enabled: !bad })
  const scope = ['admin', 'group_manager'].includes(repo.me.role) ? 'the organization' : 'the tickets you can see (your groups and unassigned)'
  const csv = (r: Report) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([toCsv(r)], { type: 'text/csv' })); a.download = `resolve-report-${from}-to-${to}.csv`; a.click(); URL.revokeObjectURL(a.href) }
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Reports</h1>
      <form className="card flex flex-wrap items-end gap-3 p-3" onSubmit={(e) => e.preventDefault()} aria-label="Report range">
        <div><label className="label" htmlFor="rf">From</label><input id="rf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="rt">To</label><input id="rt" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div><label className="label" htmlFor="rz">Time zone</label><select id="rz" className="input" value={tz} onChange={(e) => setTz(e.target.value)}>{[...new Set([browserTz, 'UTC', 'Europe/Copenhagen', 'America/New_York'])].map((z) => <option key={z}>{z}</option>)}</select></div>
        {q.data && <button type="button" className="btn-ghost" onClick={() => csv(q.data!)}>Export CSV</button>}
      </form>
      {bad && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{bad}</p>}
      <p className="text-sm text-slate-600 dark:text-slate-400">Covers {scope}. Times are calendar hours, not business hours. The CSV contains these totals only, never ticket text.</p>
      {!bad && <Async q={q} skeleton={4}>{(r) => (<>
        {r.note && <p role="note" className="rounded bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{r.note}</p>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([['Created', r.volume.reduce((s, v) => s + v.created, 0)], ['Resolved', r.resolution.count], ['Median time to resolve', r.resolution.median_hours === null ? '—' : `${r.resolution.median_hours} h`],
            ['Satisfaction', r.csat.average === null ? '—' : `${r.csat.average} / 5 (${r.csat.count})`]] as [string, string | number][]).map(([l, v]) => (
            <div key={l} className="card p-3"><div className="text-2xl font-semibold tabular-nums">{v}</div><div className="text-xs text-slate-600 dark:text-slate-400">{l}</div></div>))}
        </div>
        <section className="card p-4" aria-label="Volume"><h2 className="mb-2 text-sm font-semibold">Created and resolved per day</h2>
          <div className="h-56" role="img" aria-label="Bar chart of tickets created and resolved per day; the data table below has the same numbers"><ResponsiveContainer><BarChart data={r.volume}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="day" tick={{ fontSize: 10 }} minTickGap={16} tickFormatter={(d: string) => fmtDay(d, true)} /><YAxis allowDecimals={false} /><Tooltip /><Legend />
            <Bar dataKey="created" name="Created" fill="#0e5c63" /><Bar dataKey="resolved" name="Resolved" fill="#637570" /></BarChart></ResponsiveContainer></div>
          <Data label="Volume per day" head={['Day', 'Created', 'Resolved']} rows={r.volume.map((v) => [fmtDay(v.day), v.created, v.resolved])} />
        </section>
        <section className="card p-4" aria-label="SLA compliance"><h2 className="mb-1 text-sm font-semibold">SLA compliance</h2>
          <p className="mb-2 text-xs text-slate-600 dark:text-slate-400">Clocks that stopped in the range. A ticket that was reopened and resolved again counts once per resolution. "Running and breached" is a snapshot of right now.</p>
          <table className="w-full text-left text-sm"><caption className="sr-only">SLA compliance</caption><thead><tr>{['Clock', 'Met', 'Breached', 'Compliance', 'Running and breached'].map((h) => <th key={h} scope="col" className="pr-3 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{(['response', 'resolution'] as const).map((k) => <tr key={k}><th scope="row" className="pr-3 font-normal capitalize">{k}</th><td className="tabular-nums">{r.sla[k].met}</td><td className="tabular-nums">{r.sla[k].breached}</td><td className="tabular-nums">{pct(r.sla[k].met, r.sla[k].breached)}</td><td className="tabular-nums">{r.sla[k].running_breached}</td></tr>)}</tbody></table>
          <Data label="SLA by priority" head={['Clock and priority', 'Met', 'Breached']} rows={(['response', 'resolution'] as const).flatMap((k) => r.sla[k].by_priority.map((p) => [`${k} ${p.priority}`, p.met, p.breached]))} />
        </section>
        <section className="card p-4" aria-label="Open backlog"><h2 className="mb-1 text-sm font-semibold">Open backlog by group and age</h2>
          <p className="mb-2 text-xs text-slate-600 dark:text-slate-400">Tickets open right now, whatever the date range.</p>
          {r.backlog.length === 0 ? <p className="text-sm">Nothing open.</p> : <div className="h-52" role="img" aria-label="Stacked bar chart of open tickets by group and age; the data table below has the same numbers"><ResponsiveContainer><BarChart data={r.backlog}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="group" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} /><Tooltip /><Legend />
            <Bar dataKey="d0" name="Under 1 day" stackId="a" fill="#637570" /><Bar dataKey="d1" name="1–3 days" stackId="a" fill="#0e5c63" /><Bar dataKey="d3" name="3–7 days" stackId="a" fill="#b45309" /><Bar dataKey="d7" name="7+ days" stackId="a" fill="#b91c1c" /></BarChart></ResponsiveContainer></div>}
          <Data label="Open backlog" head={['Group', 'Open', 'Under 1 day', '1–3 days', '3–7 days', '7+ days']} rows={r.backlog.map((b) => [b.group, b.open, b.d0, b.d1, b.d3, b.d7])} />
        </section>
        <p className="text-sm text-slate-600 dark:text-slate-400">Satisfaction response rate: {r.csat.response_rate === null ? '—' : `${Math.round(r.csat.response_rate * 100)}%`} (ratings in the range divided by tickets resolved in the range; approximate).</p>
      </>)}</Async>}
    </div>
  )
}
