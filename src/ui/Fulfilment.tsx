import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Async, useAct } from './hooks'
import { ConfirmModal } from './Dialog'
import { useRepo, type ApprovalRow, type TaskRow } from '../data/repo'
import { TASK_TRANSITIONS } from '../domain/requestLifecycle'
import type { RequestDetail } from '../domain/catalog'

const show = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))
export const Answers = ({ details }: { details: RequestDetail[] }) => (
  <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">{details.map((d, k) => <div key={k} className="contents"><dt className="text-slate-600 dark:text-slate-400">{d.label}</dt><dd>{show(d.value)}</dd></div>)}</dl>)

/** Approvals assigned to me. The database decides who is an approver and re-checks it when I decide. */
export function Approvals() {
  const repo = useRepo()
  const q = useQuery({ queryKey: ['approvals'], queryFn: () => repo.approvals() })
  const { err, run, busy } = useAct()
  const [reject, setReject] = useState<ApprovalRow | null>(null)
  const [reason, setReason] = useState('')
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Approvals</h1>
      {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
      <Async q={q}>{(rows) => rows.length === 0
        ? <p className="card p-4 text-sm text-slate-600 dark:text-slate-400">Nothing is waiting for your approval.</p>
        : <ul className="space-y-2">{rows.map((a) => (
          <li key={a.id} className="card space-y-2 p-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-mono text-sm font-semibold">{a.requestNumber}</span><b>{a.itemName}</b><span className="text-sm text-slate-600 dark:text-slate-400">from {a.requesterName}</span>
              <span className="ml-auto text-xs text-slate-600 dark:text-slate-400">{a.decision === 'pending' ? 'Waiting for you' : a.decision === 'withdrawn' ? 'Decided by someone else or cancelled' : `You ${a.decision}`}</span></div>
            <Answers details={a.details} />
            {a.reason && <p className="text-sm"><span className="text-slate-600 dark:text-slate-400">Your reason: </span>{a.reason}</p>}
            {a.decision === 'pending' && <div className="flex gap-2">
              <button className="btn" disabled={busy} onClick={() => void run(() => repo.decideApproval(a.id, 'approved'))}>Approve<span className="sr-only"> {a.requestNumber}</span></button>
              <button className="btn-ghost" disabled={busy} onClick={() => { setReason(''); setReject(a) }}>Reject<span className="sr-only"> {a.requestNumber}</span></button></div>}
          </li>))}</ul>}
      </Async>
      {reject && <ConfirmModal title={`Reject ${reject.requestNumber}?`} danger confirmLabel="Reject request" busy={busy} error={err} onClose={() => setReject(null)} onConfirm={async () => { if (await run(() => repo.decideApproval(reject.id, 'rejected', reason))) setReject(null) }}>
        <label className="label" htmlFor="rej">Reason (the requester will see this) *</label><textarea id="rej" rows={3} maxLength={500} className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></ConfirmModal>}
    </div>
  )
}

const NEXT_LABEL = { in_progress: 'Start', done: 'Mark done' } as const
/** Fulfilment tasks for my groups (everything, for admins). Only forward moves are offered. */
export function Tasks() {
  const repo = useRepo()
  const q = useQuery({ queryKey: ['tasks'], queryFn: () => repo.tasks() })
  const { err, run, busy } = useAct()
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Fulfillment tasks</h1>
      {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
      <Async q={q}>{(rows: TaskRow[]) => rows.length === 0
        ? <p className="card p-4 text-sm text-slate-600 dark:text-slate-400">No tasks for your groups.</p>
        : <ul className="space-y-2">{[...rows].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done')).map((t) => (
          <li key={t.id} className="card space-y-2 p-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-mono text-sm font-semibold">{t.requestNumber}</span><b>{t.title}</b><span className="text-sm text-slate-600 dark:text-slate-400">for {t.requesterName} · {t.groupName}</span>
              <span className="ml-auto rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{t.status.replace('_', ' ')}</span></div>
            <Answers details={t.details} />
            {t.requestStatus === 'fulfilling' && <div className="flex gap-2">{TASK_TRANSITIONS[t.status].map((n) => <button key={n} className={n === 'done' ? 'btn' : 'btn-ghost'} disabled={busy} onClick={() => void run(() => repo.setTaskStatus(t.id, n))}>{NEXT_LABEL[n as keyof typeof NEXT_LABEL]}<span className="sr-only"> {t.requestNumber}</span></button>)}</div>}
          </li>))}</ul>}
      </Async>
    </div>
  )
}
