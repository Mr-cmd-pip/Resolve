import { useState } from 'react'
import { ArrowLeft, Lock, RotateCcw, Star } from 'lucide-react'
import { ago, PriorityBadge, SlaChip, StatusBadge } from './bits'
import { TRANSITIONS } from '../domain/lifecycle'
import { addComment, canSee, commentsFor, isStaff, rate, reopen, setPriority, slaFor, updateIncident, useDB, userName, type User } from '../data/store'
import type { Priority, Status } from '../domain/types'

export function Detail({ user, id, back }: { user: User; id: string; back: () => void }) {
  const db = useDB()
  const i = db.incidents.find((x) => x.id === id)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<'public' | 'internal'>('public')
  const [body, setBody] = useState('')
  const [target, setTarget] = useState<Status | ''>('')
  const [f, setF] = useState({ holdReason: '', resolutionCode: '', resolutionNotes: '', cancelReason: '' })
  if (!i || !canSee(user, i)) return <p role="alert">Ticket not found.</p> // same message for missing and forbidden: no existence leak
  const staff = isStaff(user)
  const run = (fn: () => void) => { try { fn(); setErr('') } catch (e) { setErr((e as Error).message) } }
  const comments = commentsFor(user, i.id)
  const timeline = [
    ...db.history.filter((h) => h.incident === i.id).map((h) => ({ at: h.at, t: h.from ? `${userName(h.actor)} moved ${h.from} → ${h.to}${h.reason ? ` (${h.reason})` : ''}` : `${userName(h.actor)} opened the ticket`, internal: false })),
    ...comments.map((c) => ({ at: c.at, t: `${userName(c.author)}: ${c.body}`, internal: c.internal })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  const group = db.groups.find((g) => g.id === i.groupId)
  const members = db.users.filter((u) => i.groupId && u.groups.includes(i.groupId))
  const canReopenNow = i.caller === user.id && i.status === 'resolved' && (Date.parse(db.now) - Date.parse(i.resolvedAt ?? db.now)) / 864e5 <= 7

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-4">
        <button className="btn-ghost" onClick={back}><ArrowLeft size={14} />Back</button>
        <header className="card p-4">
          <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm text-slate-500">{i.number}</span><PriorityBadge p={i.priority} /><StatusBadge s={i.status} /></div>
          <h1 className="mt-1 text-xl font-semibold">{i.short}</h1>
          <p className="mt-2 whitespace-pre-wrap text-sm">{i.description}</p>
          {i.holdReason && i.status === 'on_hold' && <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">On hold: {i.holdReason}</p>}
          {i.resolutionNotes && ['resolved', 'closed'].includes(i.status) && <p className="mt-2 rounded bg-emerald-50 p-2 text-sm dark:bg-emerald-950"><b>Resolution ({i.resolutionCode}):</b> {i.resolutionNotes}</p>}
        </header>

        {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}

        <section className="card p-4" aria-label="Activity">
          <h2 className="mb-2 text-sm font-semibold">Activity</h2>
          <ol className="space-y-2 border-l border-slate-200 pl-3 dark:border-slate-700">
            {timeline.map((e, k) => (
              <li key={k} className={e.internal ? 'rounded border border-dashed border-amber-400 bg-amber-50 p-1.5 dark:bg-amber-950/40' : ''}>
                {e.internal && <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300"><Lock size={10} aria-hidden />Work note (internal)</span>}
                <span className="text-sm">{e.t}</span> <span className="text-xs text-slate-500">{ago(e.at, db.now)}</span>
              </li>
            ))}
          </ol>
        </section>

        {!['closed', 'cancelled'].includes(i.status) && (
          <form className="card p-4" onSubmit={(e) => { e.preventDefault(); run(() => { addComment(user, i.id, body, tab === 'internal'); setBody('') }) }}>
            {staff && (
              <div role="tablist" className="mb-2 flex gap-1">
                <button type="button" role="tab" aria-selected={tab === 'public'} className="btn-ghost" onClick={() => setTab('public')}>Public comment</button>
                <button type="button" role="tab" aria-selected={tab === 'internal'} className="btn-ghost" onClick={() => setTab('internal')}><Lock size={12} />Work note</button>
              </div>
            )}
            <label className="label" htmlFor="body">{tab === 'internal' ? 'Internal work note (not visible to the requester)' : 'Comment (visible to the requester)'}</label>
            <textarea id="body" rows={3} className={'input ' + (tab === 'internal' ? 'border-amber-400' : '')} value={body} onChange={(e) => setBody(e.target.value)} />
            <button className="btn mt-2">{tab === 'internal' ? 'Add work note' : 'Send comment'}</button>
          </form>
        )}
      </div>

      <aside className="space-y-4">
        <section className="card space-y-1 p-4 text-sm" aria-label="Details">
          <Row k="Caller" v={userName(i.caller)} /><Row k="Category" v={i.category} /><Row k="Group" v={group?.name ?? 'Unassigned'} /><Row k="Assignee" v={userName(i.assignee)} />
          {staff && <div className="space-y-1 pt-2">
            <SlaChip label="Response" sla={slaFor(i, 'response')} /><br /><SlaChip label="Resolution" sla={slaFor(i, 'resolution')} /></div>}
        </section>

        {staff && !['closed', 'cancelled'].includes(i.status) && (
          <section className="card space-y-3 p-4 text-sm" aria-label="Actions">
            <div><label className="label" htmlFor="grp">Assignment group</label>
              <select id="grp" className="input" value={i.groupId ?? ''} onChange={(e) => run(() => updateIncident(user, i.id, { groupId: e.target.value || null, expectedVersion: i.version }))}>
                <option value="">None</option>{db.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
            <div><label className="label" htmlFor="asg">Assigned to</label>
              <select id="asg" className="input" value={i.assignee ?? ''} onChange={(e) => run(() => updateIncident(user, i.id, { assignee: e.target.value || null, expectedVersion: i.version }))}>
                <option value="">Unassigned</option>{members.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
            <div><label className="label" htmlFor="pri">Priority (override needs a reason)</label>
              <select id="pri" className="input" value={i.priority} onChange={(e) => { const r = prompt('Reason for priority override'); if (r !== null) run(() => setPriority(user, i.id, e.target.value as Priority, r)) }}>
                {['P1', 'P2', 'P3', 'P4', 'P5'].map((p) => <option key={p}>{p}</option>)}</select></div>
            <div><label className="label" htmlFor="tr">Move to</label>
              <select id="tr" className="input" value={target} onChange={(e) => setTarget(e.target.value as Status)}><option value="">Choose…</option>{TRANSITIONS[i.status].map((s) => <option key={s}>{s}</option>)}</select></div>
            {target === 'on_hold' && <div><label className="label" htmlFor="hr">Hold reason *</label><input id="hr" className="input" value={f.holdReason} onChange={(e) => setF({ ...f, holdReason: e.target.value })} /></div>}
            {target === 'cancelled' && <div><label className="label" htmlFor="cr">Cancellation reason *</label><input id="cr" className="input" value={f.cancelReason} onChange={(e) => setF({ ...f, cancelReason: e.target.value })} /></div>}
            {target === 'resolved' && <>
              <div><label className="label" htmlFor="rc">Resolution code *</label><select id="rc" className="input" value={f.resolutionCode} onChange={(e) => setF({ ...f, resolutionCode: e.target.value })}><option value="">Choose…</option><option>fixed</option><option>workaround</option><option>no_fault_found</option><option>user_error</option></select></div>
              <div><label className="label" htmlFor="rn">Resolution notes *</label><textarea id="rn" rows={3} className="input" value={f.resolutionNotes} onChange={(e) => setF({ ...f, resolutionNotes: e.target.value })} /></div></>}
            {target && <button className="btn" onClick={() => run(() => { updateIncident(user, i.id, { to: target, expectedVersion: i.version, ...f }); setTarget('') })}>Apply</button>}
          </section>
        )}
        {staff && i.status === 'resolved' && <button className="btn w-full" onClick={() => run(() => updateIncident(user, i.id, { to: 'closed', expectedVersion: i.version }))}>Close ticket</button>}

        {canReopenNow && <button className="btn-ghost w-full" onClick={() => run(() => reopen(user, i.id))}><RotateCcw size={14} />Reopen: not fixed</button>}
        {i.caller === user.id && ['resolved', 'closed'].includes(i.status) && (
          <section className="card p-4 text-sm" aria-label="Feedback"><h2 className="mb-1 font-semibold">How did we do?</h2>
            <div role="radiogroup" aria-label="Rating" className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="radio" aria-checked={i.rating === n} aria-label={`${n} stars`} onClick={() => run(() => rate(user, i.id, n))}><Star size={20} className={(i.rating ?? 0) >= n ? 'fill-amber-400 text-amber-400' : 'text-slate-400'} /></button>))}</div></section>
        )}
      </aside>
    </div>
  )
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-2"><span className="text-slate-500">{k}</span><span>{v}</span></div>
