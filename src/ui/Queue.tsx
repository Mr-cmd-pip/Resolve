import { useMemo, useState } from 'react'
import { Kanban, Plus, Table2 } from 'lucide-react'
import { ago, PriorityBadge, SlaChip, StatusBadge } from './bits'
import { canSee, isStaff, slaFor, useDB, userName, type User } from '../data/store'
import type { Status } from '../domain/types'

const COLS: Status[] = ['new', 'assigned', 'in_progress', 'on_hold', 'resolved']
type View = { name: string; f: Record<string, string> }
const BUILTIN: View[] = [{ name: 'All', f: {} }, { name: 'Unassigned', f: { assignee: '-' } }, { name: 'Critical', f: { priority: 'P1' } }, { name: 'On hold', f: { status: 'on_hold' } }]

export function Queue({ user, open, mine, onNew }: { user: User; open: (id: string) => void; mine: boolean; onNew: () => void }) {
  const db = useDB()
  const [mode, setMode] = useState<'table' | 'board'>('table')
  const [f, setF] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState<View[]>(() => JSON.parse(localStorage.getItem('resolve-views') ?? '[]'))
  const staff = isStaff(user)
  const rows = useMemo(() => db.incidents.filter((i) => canSee(user, i) && (!mine || i.caller === user.id)
    && (!f.status || i.status === f.status) && (!f.priority || i.priority === f.priority) && (!f.group || i.groupId === f.group)
    && (f.assignee !== '-' || !i.assignee) && (!f.text || (i.number + i.short).toLowerCase().includes(f.text.toLowerCase()))), [db, f, mine, user])
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))
  const saveView = () => { const name = prompt('Name this view'); if (!name) return; const next = [...saved, { name, f }]; setSaved(next); localStorage.setItem('resolve-views', JSON.stringify(next)) }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{mine ? 'My tickets' : 'Incidents'}</h1>
        {mine && <button className="btn ml-auto" onClick={onNew}><Plus size={14} />Report an issue</button>}
        {staff && !mine && (
          <div role="group" aria-label="View mode" className="ml-auto flex gap-1">
            <button className="btn-ghost" aria-pressed={mode === 'table'} onClick={() => setMode('table')}><Table2 size={14} />Table</button>
            <button className="btn-ghost" aria-pressed={mode === 'board'} onClick={() => setMode('board')}><Kanban size={14} />Board</button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="label" htmlFor="q">Search</label><input id="q" className="input" value={f.text ?? ''} onChange={(e) => set('text', e.target.value)} /></div>
        <div><label className="label" htmlFor="st">Status</label><select id="st" className="input" value={f.status ?? ''} onChange={(e) => set('status', e.target.value)}><option value="">Any</option>{(['new', 'assigned', 'in_progress', 'on_hold', 'resolved', 'closed', 'cancelled'] as const).map((s) => <option key={s}>{s}</option>)}</select></div>
        {staff && <>
          <div><label className="label" htmlFor="pr">Priority</label><select id="pr" className="input" value={f.priority ?? ''} onChange={(e) => set('priority', e.target.value)}><option value="">Any</option>{['P1', 'P2', 'P3', 'P4', 'P5'].map((s) => <option key={s}>{s}</option>)}</select></div>
          <div><label className="label" htmlFor="gr">Group</label><select id="gr" className="input" value={f.group ?? ''} onChange={(e) => set('group', e.target.value)}><option value="">Any</option>{db.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
          <div className="flex gap-1">{[...BUILTIN, ...saved].map((v) => <button key={v.name} className="btn-ghost" onClick={() => setF(v.f)}>{v.name}</button>)}<button className="btn-ghost" onClick={saveView}>Save view</button></div>
        </>}
      </div>
      {mode === 'table' || !staff || mine ? (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead><tr><th>Number</th><th>Description</th><th>Priority</th><th>Status</th>{staff && <><th>Group</th><th>Assignee</th><th>SLA</th></>}<th>Opened</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((i) => (
                <tr key={i.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td><button className="font-mono text-blue-700 hover:underline dark:text-blue-400" onClick={() => open(i.id)}>{i.number}</button></td>
                  <td className="max-w-xs truncate">{i.short}</td><td><PriorityBadge p={i.priority} /></td><td><StatusBadge s={i.status} /></td>
                  {staff && <><td>{db.groups.find((g) => g.id === i.groupId)?.name ?? '—'}</td><td>{userName(i.assignee)}</td>
                    <td className="space-x-1">{['new', 'assigned', 'in_progress', 'on_hold'].includes(i.status) && <><SlaChip label="Resp" sla={slaFor(i, 'response')} /><SlaChip label="Res" sla={slaFor(i, 'resolution')} /></>}</td></>}
                  <td className="text-slate-500">{ago(i.createdAt, db.now)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-slate-500">No tickets match.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid gap-3 overflow-x-auto md:grid-cols-5">
          {COLS.map((c) => (
            <section key={c} aria-label={c} className="card min-w-44 p-2">
              <h2 className="mb-2 flex items-center justify-between px-1 text-xs font-semibold uppercase text-slate-500"><span>{c.replace('_', ' ')}</span><span>{rows.filter((i) => i.status === c).length}</span></h2>
              <ul className="space-y-2">{rows.filter((i) => i.status === c).map((i) => (
                <li key={i.id}><button onClick={() => open(i.id)} className="w-full rounded-md border border-slate-200 p-2 text-left text-sm hover:border-blue-400 dark:border-slate-700">
                  <div className="mb-1 flex justify-between"><span className="font-mono text-xs">{i.number}</span><PriorityBadge p={i.priority} /></div>{i.short}</button></li>
              ))}</ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
