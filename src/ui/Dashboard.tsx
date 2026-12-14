import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ago, PriorityBadge } from './bits'
import { canSee, slaFor, useDB, userName, type User } from '../data/store'

export function Dashboard({ user, open }: { user: User; open: (id: string) => void }) {
  const db = useDB()
  const mine = db.incidents.filter((i) => canSee(user, i))
  const active = mine.filter((i) => !['resolved', 'closed', 'cancelled'].includes(i.status))
  const sla = active.map((i) => ({ i, res: slaFor(i, 'resolution'), resp: slaFor(i, 'response') }))
  const breached = sla.filter((s) => s.res.breached || s.resp.breached)
  // Average resolution time: resolved/closed incidents with a resolved_at only (in-flight and cancelled excluded), wall-clock hours.
  const done = mine.filter((i) => i.resolvedAt)
  const avg = done.length ? done.reduce((a, i) => a + (Date.parse(i.resolvedAt!) - Date.parse(i.createdAt)), 0) / done.length / 3600000 : null
  const tiles: [string, number | string][] = [
    ['Open incidents', active.length], ['New', active.filter((i) => i.status === 'new').length],
    ['In progress', active.filter((i) => i.status === 'in_progress').length], ['Critical (P1)', active.filter((i) => i.priority === 'P1').length],
    ['Unassigned', active.filter((i) => !i.assignee).length], ['SLA breaches', breached.length],
    ['Avg resolution', avg === null ? '—' : `${avg.toFixed(1)} h`],
  ]
  const load = db.users.filter((u) => u.role === 'agent' || u.role === 'group_manager').map((u) => ({ name: u.name.split(' ')[0], open: active.filter((i) => i.assignee === u.id).length }))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Service desk</h1>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map(([l, v]) => <div key={l} className="card p-3"><div className="text-2xl font-semibold">{v}</div><div className="text-xs text-slate-500">{l}</div></div>)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-4" aria-label="Agent workload">
          <h2 className="mb-2 text-sm font-semibold">Agent workload (open assigned)</h2>
          <div className="h-52"><ResponsiveContainer><BarChart data={load}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="open" fill="#2563eb" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
        </section>
        <section className="card p-4" aria-label="Recent activity">
          <h2 className="mb-2 text-sm font-semibold">Recent activity</h2>
          <ul className="space-y-1.5 text-sm">
            {db.history.filter((h) => mine.some((i) => i.id === h.incident)).slice(-7).reverse().map((h, k) => {
              const i = db.incidents.find((x) => x.id === h.incident)!
              return <li key={k}><button className="text-left hover:underline" onClick={() => open(i.id)}><b>{i.number}</b> {h.from ? `${h.from} → ${h.to}` : 'created'} <span className="text-slate-500">· {userName(h.actor)} · {ago(h.at, db.now)}</span></button></li>
            })}
          </ul>
        </section>
      </div>
      {breached.length > 0 && (
        <section className="card p-4"><h2 className="mb-2 text-sm font-semibold">Needs attention: SLA breached</h2>
          <ul className="space-y-1 text-sm">{breached.map(({ i }) => <li key={i.id}><button className="hover:underline" onClick={() => open(i.id)}><PriorityBadge p={i.priority} /> <b>{i.number}</b> {i.short}</button></li>)}</ul></section>
      )}
    </div>
  )
}
