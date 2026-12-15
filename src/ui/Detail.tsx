import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Attachments } from './Attachments'
import { ArrowLeft, Lock, RotateCcw, Star } from 'lucide-react'
import { ago, PriorityBadge, SlaChip, StatusBadge, statusLabel } from './bits'
import { Async, useAct } from './hooks'
import { ConfirmModal, Modal } from './Dialog'
import { TRANSITIONS } from '../domain/lifecycle'
import { isStaffRole, useRepo } from '../data/repo'
import type { Priority, Status } from '../domain/types'

export function Detail({ id, back }: { id: string; back: () => void }) {
  const repo = useRepo()
  const staff = isStaffRole(repo.me.role)
  const q = useQuery({ queryKey: ['incident', id], queryFn: () => repo.getIncident(id), refetchInterval: repo.mode === 'live' ? 20_000 : false })
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => repo.groups(), enabled: staff })
  const { err, run, busy } = useAct()
  const [tab, setTab] = useState<'public' | 'internal'>('public')
  const [body, setBody] = useState('')
  const [prio, setPrio] = useState<Priority | null>(null)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState<'close' | 'cancel' | null>(null)
  const [target, setTarget] = useState<Status | ''>('')
  const [f, setF] = useState({ holdReason: '', resolutionCode: '', resolutionNotes: '', cancelReason: '' })
  const now = repo.now().toISOString()

  return (
    <Async q={q}>{(d) => {
      if (!d) return <p role="alert">Ticket not found.</p> // same answer for missing and forbidden: no existence leak
      const i = d.incident
      const canReopen = i.callerId === repo.me.id && i.status === 'resolved' && !!i.resolvedAt && (Date.parse(now) - Date.parse(i.resolvedAt)) / 864e5 <= 7
      return (
        <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-4">
            <button className="btn-ghost" onClick={back}><ArrowLeft size={14} />Back</button>
            <header className="card p-4">
              <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm text-slate-600 dark:text-slate-400">{i.number}</span><PriorityBadge p={i.priority} /><StatusBadge s={i.status} /></div>
              <h1 className="mt-1 text-xl font-semibold">{i.short}</h1>
              {staff && i.resp && <div className="mt-2 flex flex-wrap gap-2" aria-label="SLA status"><SlaChip label="Response" sla={i.resp} />{i.res && <SlaChip label="Resolution" sla={i.res} />}</div>}
              <p className="mt-2 whitespace-pre-wrap text-sm">{i.description}</p>
              {i.holdReason && i.status === 'on_hold' && <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">On hold: {i.holdReason}</p>}
              {i.resolutionNotes && ['resolved', 'closed'].includes(i.status) && <p className="mt-2 rounded bg-emerald-50 p-2 text-sm dark:bg-emerald-950"><b>Resolution ({i.resolutionCode}):</b> {i.resolutionNotes}</p>}
            </header>
            {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
            <section className="card p-4" aria-label="Activity">
              <h2 className="mb-2 text-sm font-semibold">Activity</h2>
              <ol className="space-y-2 border-l border-slate-200 pl-3 dark:border-slate-700">
                {d.timeline.map((e, k) => (
                  <li key={k} className={e.internal ? 'rounded border border-dashed border-amber-400 bg-amber-50 p-1.5 dark:bg-amber-950/40' : ''}>
                    {e.internal && <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300"><Lock size={10} aria-hidden />Work note (internal)</span>}
                    <span className="text-sm">{e.text}</span> <span className="text-xs text-slate-600 dark:text-slate-400">{ago(e.at, now)}</span>
                  </li>
                ))}
              </ol>
            </section>
            <Attachments incidentId={i.id} open={!['closed', 'cancelled'].includes(i.status)} />
            {!['closed', 'cancelled'].includes(i.status) && (
              <form className="card p-4" onSubmit={async (e) => { e.preventDefault(); if (await run(() => repo.addComment(i.id, body, tab === 'internal'))) setBody('') }}>
                {staff && (
                  <div role="tablist" className="mb-2 flex gap-1">
                    <button type="button" role="tab" aria-selected={tab === 'public'} className="btn-ghost aria-selected:border-blue-600 aria-selected:bg-blue-50 aria-selected:font-semibold dark:aria-selected:bg-blue-950" onClick={() => setTab('public')}>Public comment</button>
                    <button type="button" role="tab" aria-selected={tab === 'internal'} className="btn-ghost aria-selected:border-blue-600 aria-selected:bg-blue-50 aria-selected:font-semibold dark:aria-selected:bg-blue-950" onClick={() => setTab('internal')}><Lock size={12} />Work note</button>
                  </div>
                )}
                <label className="label" htmlFor="body">{tab === 'internal' ? 'Internal work note (not visible to the requester)' : 'Comment (visible to the requester)'}</label>
                <textarea id="body" rows={3} className={'input ' + (tab === 'internal' ? 'border-amber-400' : '')} value={body} onChange={(e) => setBody(e.target.value)} />
                <button className="btn mt-2" disabled={busy}>{tab === 'internal' ? 'Add work note' : 'Send comment'}</button>
              </form>
            )}
          </div>
          <aside className="space-y-4">
            <section className="card space-y-1 p-4 text-sm" aria-label="Details">
              <Row k="Caller" v={i.callerName} /><Row k="Category" v={i.category} /><Row k="Group" v={i.groupName || 'Unassigned'} /><Row k="Assignee" v={i.assigneeName} />
              {staff && i.resp && <div className="space-y-1 pt-2">{i.slaAsOf && Date.now() - Date.parse(i.slaAsOf) > 5 * 60_000 && <p role="note" className="text-xs text-amber-800 dark:text-amber-300">SLA figures last calculated {ago(i.slaAsOf, now)}. If this stays stale, the SLA scheduler (pg_cron) is not running.</p>}</div>}
            </section>
            {staff && !['closed', 'cancelled'].includes(i.status) && (
              <section className="card space-y-3 p-4 text-sm" aria-label="Actions">
                <div><label className="label" htmlFor="grp">Group</label>
                  <select id="grp" className="input" disabled={busy} value={i.groupId ?? ''} onChange={(e) => void run(() => repo.updateIncident(i.id, { groupId: e.target.value || null, expectedVersion: i.version }))}>
                    <option value="">None</option>{groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
                <div><label className="label" htmlFor="asg">Assignee</label>
                  <select id="asg" className="input" disabled={busy} value={i.assigneeId ?? ''} onChange={(e) => void run(() => repo.updateIncident(i.id, { assignee: e.target.value || null, expectedVersion: i.version }))}>
                    <option value="">Unassigned</option>{d.members.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
                <div><label className="label" htmlFor="pri">Priority (override needs a reason)</label>
                  <select id="pri" className="input" disabled={busy} value={i.priority} onChange={(e) => { setReason(''); setPrio(e.target.value as Priority) }}>
                    {['P1', 'P2', 'P3', 'P4', 'P5'].map((p) => <option key={p}>{p}</option>)}</select></div>
                <div><label className="label" htmlFor="tr">Move to</label>
                  <select id="tr" className="input" value={target} onChange={(e) => setTarget(e.target.value as Status)}><option value="">Choose…</option>{TRANSITIONS[i.status].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></div>
                {target === 'on_hold' && <div><label className="label" htmlFor="hr">Hold reason *</label><input id="hr" className="input" value={f.holdReason} onChange={(e) => setF({ ...f, holdReason: e.target.value })} /></div>}
                {target === 'cancelled' && <div><label className="label" htmlFor="cr">Cancellation reason *</label><input id="cr" className="input" value={f.cancelReason} onChange={(e) => setF({ ...f, cancelReason: e.target.value })} /></div>}
                {target === 'resolved' && <>
                  <div><label className="label" htmlFor="rc">Resolution code *</label><select id="rc" className="input" value={f.resolutionCode} onChange={(e) => setF({ ...f, resolutionCode: e.target.value })}><option value="">Choose…</option><option>fixed</option><option>workaround</option><option>no_fault_found</option><option>user_error</option></select></div>
                  <div><label className="label" htmlFor="rn">Resolution notes *</label><textarea id="rn" rows={3} className="input" value={f.resolutionNotes} onChange={(e) => setF({ ...f, resolutionNotes: e.target.value })} /></div></>}
                {target && <button className="btn" disabled={busy} onClick={async () => { if (target === 'cancelled') return setConfirm('cancel'); if (await run(() => repo.updateIncident(i.id, { to: target, expectedVersion: i.version, ...f }))) setTarget('') }}>Apply</button>}
              </section>
            )}
            {staff && i.status === 'resolved' && <button className="btn w-full" disabled={busy} onClick={() => setConfirm('close')}>Close ticket</button>}
            {canReopen && <button className="btn-ghost w-full" disabled={busy} onClick={() => void run(() => repo.reopen(i.id))}><RotateCcw size={14} />Reopen: not fixed</button>}
            {i.callerId === repo.me.id && ['resolved', 'closed'].includes(i.status) && (
              <section className="card p-4 text-sm" aria-label="Feedback"><h2 className="mb-1 font-semibold">How did we do?</h2>
                <div role="radiogroup" aria-label="Rating" className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} role="radio" aria-checked={i.rating === n} aria-label={`${n} stars`} disabled={!!i.rating} onClick={() => void run(() => repo.rate(i.id, n))}><Star size={20} className={(i.rating ?? 0) >= n ? 'fill-amber-400 text-amber-400' : 'text-slate-400'} /></button>))}</div></section>
            )}
            {d.audit.length > 0 && (
              <section className="card p-4 text-xs" aria-label="Audit history"><h2 className="mb-1 text-sm font-semibold">Audit history</h2>
                <ul className="space-y-1">{d.audit.map((a, k) => <li key={k}>{a.text} <span className="text-slate-600 dark:text-slate-400">· {ago(a.at, now)}</span></li>)}</ul></section>
            )}
          </aside>
          {prio && prio !== i.priority && (
            <Modal title={`Change priority ${i.priority} → ${prio}`} onClose={() => setPrio(null)}>
              <form className="space-y-3 text-sm" onSubmit={async (e) => { e.preventDefault(); if (await run(() => repo.setPriority(i.id, prio, reason))) setPrio(null) }}>
                <p className="text-slate-600 dark:text-slate-400">Priority normally comes from impact and urgency. An override is recorded in the audit history with your name and this reason.</p>
                <div><label className="label" htmlFor="why">Reason for the override *</label><textarea id="why" required autoFocus rows={3} className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
                {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
                <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setPrio(null)}>Cancel</button><button className="btn" disabled={busy}>Override priority</button></div>
              </form>
            </Modal>
          )}
          {confirm === 'close' && (
            <ConfirmModal title={`Close ${i.number}?`} confirmLabel="Close ticket" busy={busy} error={err} onClose={() => setConfirm(null)}
              onConfirm={async () => { if (await run(() => repo.updateIncident(i.id, { to: 'closed', expectedVersion: i.version }))) setConfirm(null) }}>
              <p>Closed tickets are final: they can no longer be reopened or commented on.</p>
            </ConfirmModal>
          )}
          {confirm === 'cancel' && (
            <ConfirmModal title={`Cancel ${i.number}?`} danger confirmLabel="Cancel ticket" dismissLabel="Keep ticket" busy={busy} error={err} onClose={() => setConfirm(null)}
              onConfirm={async () => { if (await run(() => repo.updateIncident(i.id, { to: 'cancelled', expectedVersion: i.version, ...f }))) { setConfirm(null); setTarget('') } }}>
              <p>Cancelled tickets are final. {f.cancelReason.trim() ? <>Reason: <b>{f.cancelReason}</b></> : 'Enter a cancellation reason first.'}</p>
            </ConfirmModal>
          )}
        </div>
      )
    }}</Async>
  )
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-2"><span className="text-slate-600 dark:text-slate-400">{k}</span><span>{v}</span></div>
