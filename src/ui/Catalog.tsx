import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Settings } from 'lucide-react'
import { clsx } from 'clsx'
import { Async, useAct } from './hooks'
import { Answers, Approvals, Tasks } from './Fulfilment'
import { ConfirmModal, Modal } from './Dialog'
import { isStaffRole, useRepo, type CatalogItem, type RequestRow } from '../data/repo'
import { CANCELLABLE } from '../domain/requestLifecycle'
import { DATE_MAX, DATE_MIN, MAX_TEXT, validateAnswers, type FieldDef, type FieldKind } from '../domain/catalog'

const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

/** Browse the offered services; each opens a form built from the item's field definitions. */
export function Catalog({ manage, seeRequests }: { manage: () => void; seeRequests: () => void }) {
  const repo = useRepo()
  const q = useQuery({ queryKey: ['catalog'], queryFn: () => repo.catalog() })
  const [open, setOpen] = useState<CatalogItem | null>(null)
  const [done, setDone] = useState('')
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">Service catalog</h1>
        {repo.me.role === 'admin' && <button className="btn-ghost ml-auto" onClick={manage}><Settings size={14} aria-hidden /> Manage catalog</button>}
      </div>
      {done && <p role="status" className="rounded-md bg-green-50 p-2 text-sm text-green-900 dark:bg-green-950 dark:text-green-200">Request <b>{done}</b> submitted. <button className="underline" onClick={seeRequests}>View my requests</button></p>}
      <Async q={q}>{(items) => {
        const offered = items.filter((i) => i.active)
        if (!offered.length) return <p className="card p-4 text-sm text-slate-600 dark:text-slate-400">No services are offered yet.</p>
        const cats = [...new Set(offered.map((i) => i.category))]
        return <>{cats.map((c) => (
          <section key={c} aria-labelledby={`cat-${c}`}>
            <h2 id={`cat-${c}`} className="mb-2 text-sm font-semibold text-slate-600 dark:text-slate-400">{c}</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {offered.filter((i) => i.category === c).map((i) => (
                <article key={i.id} className="card flex flex-col gap-2 p-4">
                  <h3 className="font-semibold">{i.name}</h3>
                  <p className="flex-1 text-sm text-slate-600 dark:text-slate-400">{i.description}</p>
                  <div className="flex items-center gap-2"><button className="btn" onClick={() => { setDone(''); setOpen(i) }}>Request<span className="sr-only">: {i.name}</span></button>
                    {i.requiresApproval && <span className="text-xs text-slate-600 dark:text-slate-400">Will need approval</span>}</div>
                </article>
              ))}
            </div>
          </section>
        ))}</>
      }}</Async>
      {open && <RequestForm item={open} onClose={() => setOpen(null)} onDone={(n) => { setOpen(null); setDone(n) }} />}
    </div>
  )
}

function RequestForm({ item, onClose, onDone }: { item: CatalogItem; onClose: () => void; onDone: (number: string) => void }) {
  const repo = useRepo()
  const { err, run, busy, setErr } = useAct()
  const [a, setA] = useState<Record<string, unknown>>(() => Object.fromEntries(item.fields.filter((f) => f.kind === 'boolean').map((f) => [f.id, false])))
  const set = (id: string, v: unknown) => setA({ ...a, [id]: v })
  const clean = () => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== ''))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const bad = validateAnswers(item.fields, clean()); if (bad) { setErr(bad); return } // same rules the database applies; it remains the authority
    let n = ''; if (await run(async () => { n = (await repo.submitRequest(item.id, clean())).number })) onDone(n)
  }
  return (
    <Modal title={item.name} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-3 text-sm">
        {item.description && <p className="text-slate-600 dark:text-slate-400">{item.description}</p>}
        {item.fields.map((f) => <FieldInput key={f.id} f={f} value={a[f.id]} onChange={(v) => set(f.id, v)} />)}
        {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
        <p className="text-xs text-slate-600 dark:text-slate-400">Never include passwords, keys, or tokens.</p>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</button></div>
      </form>
    </Modal>
  )
}

function FieldInput({ f, value, onChange }: { f: FieldDef; value: unknown; onChange: (v: unknown) => void }) {
  const id = `f-${f.id}`
  const label = <label htmlFor={id} className="label">{f.label}{f.required && <span aria-hidden> *</span>}</label>
  const req = f.required ? { 'aria-required': true as const } : {}
  if (f.kind === 'boolean') return <div className="flex items-center gap-2"><input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /><label htmlFor={id}>{f.label}</label></div>
  if (f.kind === 'select') return <div>{label}<select id={id} className="input" {...req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{(f.options ?? []).map((o) => <option key={o}>{o}</option>)}</select></div>
  if (f.kind === 'date') return <div>{label}<input id={id} type="date" className="input" {...req} min={DATE_MIN} max={DATE_MAX} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} /></div>
  return <div>{label}<textarea id={id} rows={3} maxLength={MAX_TEXT} className="input" {...req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} /></div>
}

const BADGE: Record<string, string> = {
  pending_approval: 'bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100', rejected: 'bg-red-100 text-red-900 dark:bg-red-900 dark:text-red-100', fulfilling: 'bg-blue-100 text-blue-900 dark:bg-blue-900 dark:text-blue-100',
  closed: 'bg-green-100 text-green-900 dark:bg-green-900 dark:text-green-100',
}
const LABEL: Record<string, string> = { pending_approval: 'waiting for approval', fulfilling: 'being fulfilled', submitted: 'submitted' }

/** The requests workspace: everyone has their requests; staff also get the approvals assigned to them and their groups' tasks. */
export function Requests({ initial }: { initial?: 'requests' | 'approvals' | 'tasks' }) {
  const repo = useRepo()
  const staff = isStaffRole(repo.me.role)
  const [tab, setTab] = useState<'requests' | 'approvals' | 'tasks'>(initial ?? 'requests')
  const pending = useQuery({ queryKey: ['approvals'], queryFn: () => repo.approvals(), enabled: staff })
  const waiting = (pending.data ?? []).filter((a) => a.decision === 'pending').length
  const tabs = [['requests', 'Requests'], ...(staff ? [['approvals', waiting ? `Approvals (${waiting})` : 'Approvals'], ['tasks', 'Tasks']] : [])] as [typeof tab, string][]
  return (
    <div className="space-y-3">
      {tabs.length > 1 && <div role="group" aria-label="Requests workspace" className="flex gap-1 border-b border-slate-200 dark:border-slate-800">
        {tabs.map(([id, label]) => <button key={id} aria-current={tab === id ? 'true' : undefined} onClick={() => setTab(id)}
          className={clsx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === id ? 'border-blue-600 text-blue-700 dark:text-blue-300' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100')}>{label}</button>)}</div>}
      <div>
        {tab === 'requests' && <RequestList />}{tab === 'approvals' && <Approvals />}{tab === 'tasks' && <Tasks />}
      </div>
    </div>
  )
}

function RequestList() {
  const repo = useRepo()
  const staff = isStaffRole(repo.me.role)
  const [all, setAll] = useState(false)
  const [cancel, setCancel] = useState<RequestRow | null>(null)
  const [why, setWhy] = useState('')
  const { err, run, busy } = useAct()
  const q = useQuery({ queryKey: ['requests', all], queryFn: () => repo.requests(all) })
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{all ? 'All requests' : 'My requests'}</h1>
        {staff && <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Everyone's requests</label>}
      </div>
      {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
      <Async q={q}>{(rows: RequestRow[]) => rows.length === 0
        ? <p className="card p-4 text-sm text-slate-600 dark:text-slate-400">No requests yet. Pick a service from the catalog.</p>
        : <ul className="space-y-2">{rows.map((r) => (
          <li key={r.id} className="card p-3">
            <details>
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-sm font-semibold">{r.number}</span><span className="font-medium">{r.itemName}</span>
                <span className={clsx('rounded px-2 py-0.5 text-xs', BADGE[r.status] ?? 'bg-slate-100 dark:bg-slate-800')}>{LABEL[r.status] ?? r.status.replace('_', ' ')}</span>
                <span className="ml-auto text-xs text-slate-600 dark:text-slate-400">{all ? `${r.requesterName} · ` : ''}{fmt(r.createdAt)}</span>
              </summary>
              <div className="mt-2 space-y-2"><Answers details={r.details} />
                {r.rejectionReason && <p className="rounded-md bg-red-50 p-2 text-sm text-red-900 dark:bg-red-950 dark:text-red-200"><b>Rejected:</b> {r.rejectionReason}</p>}
                {r.cancelReason && <p className="text-sm text-slate-600 dark:text-slate-400">Cancelled: {r.cancelReason}</p>}
                {r.requesterId === repo.me.id && CANCELLABLE.includes(r.status as never) && <button className="btn-ghost" onClick={() => { setWhy(''); setCancel(r) }}>Cancel request<span className="sr-only"> {r.number}</span></button>}
              </div>
            </details>
          </li>))}</ul>}
      </Async>
      {cancel && <ConfirmModal title={`Cancel ${cancel.number}?`} danger confirmLabel="Cancel request" dismissLabel="Keep request" busy={busy} error={err} onClose={() => setCancel(null)} onConfirm={async () => { if (await run(() => repo.cancelRequest(cancel.id, why))) setCancel(null) }}>
        <p>Nobody will be asked to approve or work on it. This can't be undone.</p><label className="label" htmlFor="why">Reason (optional)</label><input id="why" maxLength={500} className="input" value={why} onChange={(e) => setWhy(e.target.value)} /></ConfirmModal>}
    </div>
  )
}

const KINDS: FieldKind[] = ['text', 'select', 'date', 'boolean']
/** Admin: create and edit items and their form fields. Changes apply to new requests only; submitted requests keep their own snapshot. */
export function CatalogAdmin({ back }: { back: () => void }) {
  const repo = useRepo()
  const q = useQuery({ queryKey: ['catalog'], queryFn: () => repo.catalog() })
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => repo.groups() })
  const [edit, setEdit] = useState<string | null>(null) // an item id, or 'new'; the item itself is read from the query so the editor never shows stale fields
  const cur = q.data?.find((i) => i.id === edit) ?? null
  if (repo.me.role !== 'admin') return <p className="card p-4 text-sm">Only administrators can manage the catalog.</p>
  return (
    <div className="space-y-3">
      <button className="btn-ghost" onClick={back}><ArrowLeft size={14} aria-hidden />Back to catalog</button>
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">Manage catalog</h1><button className="btn ml-auto" onClick={() => setEdit('new')}>Add item</button></div>
      <p className="text-sm text-slate-600 dark:text-slate-400">Items that require approval wait for the managers of their fulfillment group (or an administrator if the group has none; never the requester). A request for such an item is refused if nobody else could approve it. Changes apply to new requests only.</p>
      <Async q={q}>{(items) => <ul className="space-y-2">{items.map((i) => (
        <li key={i.id} className="card flex flex-wrap items-center gap-2 p-3"><b>{i.name}</b><span className="text-xs text-slate-600 dark:text-slate-400">{i.category} · {i.fields.length} field{i.fields.length === 1 ? '' : 's'}</span>
          {!i.active && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-900 dark:text-amber-100">Not offered</span>}
          <button className="btn-ghost ml-auto" onClick={() => setEdit(i.id)}>Edit<span className="sr-only">: {i.name}</span></button></li>))}</ul>}
      </Async>
      {edit && (edit === 'new' || cur) && <ItemEditor key={edit} item={edit === 'new' ? null : cur} groups={groups.data ?? []} onClose={() => setEdit(null)} />}
    </div>
  )
}

function ItemEditor({ item, groups, onClose }: { item: CatalogItem | null; groups: { id: string; name: string }[]; onClose: () => void }) {
  const repo = useRepo()
  const { err, run, busy } = useAct()
  const [v, setV] = useState({ name: item?.name ?? '', description: item?.description ?? '', category: item?.category ?? 'General', requiresApproval: item?.requiresApproval ?? false, active: item?.active ?? true, fulfillmentGroupId: item?.fulfillmentGroupId ?? null as string | null })
  const [nf, setNf] = useState({ label: '', kind: 'text' as FieldKind, required: false, options: '' })
  const [del, setDel] = useState<FieldDef | null>(null)
  const next = (item?.fields.reduce((m, f) => Math.max(m, f.position), 0) ?? 0) + 1
  return (
    <Modal title={item ? `Edit ${item.name}` : 'Add catalog item'} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(async () => { await repo.saveItem({ ...v, id: item?.id }) })) { if (!item) onClose() } }}>
          <div><label className="label" htmlFor="ci-name">Name *</label><input id="ci-name" required className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></div>
          <div><label className="label" htmlFor="ci-desc">Description</label><textarea id="ci-desc" rows={2} className="input" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="ci-cat">Category</label><input id="ci-cat" className="input" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} /></div>
            <div><label className="label" htmlFor="ci-grp">Fulfillment group</label><select id="ci-grp" className="input" value={v.fulfillmentGroupId ?? ''} onChange={(e) => setV({ ...v, fulfillmentGroupId: e.target.value || null })}><option value="">None</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Offered to requesters</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={v.requiresApproval} onChange={(e) => setV({ ...v, requiresApproval: e.target.checked })} /> Requires approval</label>
          <button className="btn" disabled={busy}>{item ? 'Save item' : 'Add item'}</button>
        </form>
        {item && <fieldset className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700"><legend className="font-semibold">Form fields</legend>
          {item.fields.length === 0 && <p className="text-slate-600 dark:text-slate-400">No fields yet.</p>}
          <ul className="space-y-1">{item.fields.map((f) => <li key={f.id} className="flex items-center gap-2"><span>{f.label}</span><span className="text-xs text-slate-600 dark:text-slate-400">{f.kind}{f.required ? ', required' : ''}{f.options ? `: ${f.options.join(', ')}` : ''}</span>
            <button className="btn-ghost ml-auto" onClick={() => setDel(f)}>Remove<span className="sr-only"> field {f.label}</span></button></li>)}</ul>
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await run(async () => { await repo.saveField(item.id, { label: nf.label, kind: nf.kind, required: nf.required, options: nf.kind === 'select' ? nf.options.split(',').map((s) => s.trim()).filter(Boolean) : null, position: next }) })) setNf({ label: '', kind: 'text', required: false, options: '' }) }}>
            <div><label className="label" htmlFor="nf-label">New field label</label><input id="nf-label" required className="input" value={nf.label} onChange={(e) => setNf({ ...nf, label: e.target.value })} /></div>
            <div><label className="label" htmlFor="nf-kind">Type</label><select id="nf-kind" className="input" value={nf.kind} onChange={(e) => setNf({ ...nf, kind: e.target.value as FieldKind })}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></div>
            {nf.kind === 'select' && <div className="sm:col-span-2"><label className="label" htmlFor="nf-opts">Options (comma separated)</label><input id="nf-opts" className="input" value={nf.options} onChange={(e) => setNf({ ...nf, options: e.target.value })} /></div>}
            <label className="flex items-center gap-2"><input type="checkbox" checked={nf.required} onChange={(e) => setNf({ ...nf, required: e.target.checked })} /> Required</label>
            <div className="sm:text-right"><button className="btn" disabled={busy}>Add field</button></div>
          </form></fieldset>}
        {err && <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
        <div className="flex justify-end"><button type="button" className="btn-ghost" onClick={onClose}>Close</button></div>
      </div>
      {del && <ConfirmModal title="Remove this field?" danger confirmLabel="Remove" busy={busy} onClose={() => setDel(null)} onConfirm={async () => { if (await run(() => repo.deleteField(del.id))) setDel(null) }}>
        <p>Remove <b>{del.label}</b> from the form. Requests already submitted keep their answers.</p></ConfirmModal>}
    </Modal>
  )
}
