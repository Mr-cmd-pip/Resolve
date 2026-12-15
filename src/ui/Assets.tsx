import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Modal } from './Dialog'
import { Async, useAct } from './hooks'
import { fmtDay } from './bits'
import { isStaffRole, useRepo, type AssetForm, type AssetRow } from '../data/repo'
import { editableStatuses, KINDS, KIND_LABEL, STATUS_LABEL, STATUSES, type AssetKind, type AssetStatus } from '../domain/assets'

/** Staff: the inventory, with assign and return (administrators also add and edit). Everyone else: what they hold right now. Nobody deletes; retire instead. */
export function Assets() {
  const repo = useRepo(), staff = isStaffRole(repo.me.role), admin = repo.me.role === 'admin'
  const q = useQuery({ queryKey: ['assets'], queryFn: () => repo.assets() })
  const people = useQuery({ queryKey: ['people'], queryFn: () => repo.people(), enabled: staff })
  const { err, run, busy, setErr } = useAct()
  const [edit, setEdit] = useState<AssetRow | 'new' | null>(null), [give, setGive] = useState<AssetRow | null>(null)
  const [status, setStatus] = useState(''), [text, setText] = useState('')
  const open = () => { setErr(''); }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">{staff ? 'Assets' : 'My assets'}</h1>
        {admin && <button className="btn ml-auto" onClick={() => { open(); setEdit('new') }}>Add asset</button>}</div>
      {!staff && <p className="text-sm text-slate-600 dark:text-slate-400">The equipment assigned to you right now. Ask the service desk to change it.</p>}
      {staff && <div className="flex flex-wrap gap-2">
        <div><label className="label" htmlFor="as-s">Status</label><select id="as-s" className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></div>
        <div><label className="label" htmlFor="as-t">Search name or serial</label><input id="as-t" className="input" value={text} onChange={(e) => setText(e.target.value)} /></div></div>}
      {err && !edit && !give && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
      <Async q={q}>{(rows) => {
        const list = rows.filter((a) => (!status || a.status === status) && (!text || `${a.name} ${a.serial}`.toLowerCase().includes(text.toLowerCase())))
        return list.length === 0 ? <p className="card p-4 text-sm text-slate-600 dark:text-slate-400">{staff ? 'No assets match.' : 'You have no assets assigned.'}</p> : (
          <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Assets</caption>
            <thead><tr>{['Name', 'Type', 'Serial or license reference', 'Status', 'Held by', 'Warranty until', ...(staff ? ['Actions'] : [])].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{list.map((a) => (
              <tr key={a.id} className="border-t border-slate-200 dark:border-slate-800">
                <th scope="row" className="px-3 py-2 font-medium">{a.name}</th><td className="px-3 py-2">{KIND_LABEL[a.kind]}</td><td className="px-3 py-2 font-mono text-xs">{a.serial || '—'}</td>
                <td className="px-3 py-2">{STATUS_LABEL[a.status]}</td><td className="px-3 py-2">{a.holderName ?? '—'}</td><td className="px-3 py-2">{a.warrantyUntil ? fmtDay(a.warrantyUntil) : '—'}</td>
                {staff && <td className="flex flex-wrap gap-1 px-3 py-2">
                  {a.status === 'in_stock' && <button className="btn-ghost" onClick={() => { open(); setGive(a) }} aria-label={`Assign ${a.name}`}>Assign</button>}
                  {a.status === 'in_use' && <><button className="btn-ghost" disabled={busy} onClick={() => void run(() => repo.returnAsset(a.id, 'in_stock'))} aria-label={`Return ${a.name} to stock`}>Return</button>
                    <button className="btn-ghost" disabled={busy} onClick={() => void run(() => repo.returnAsset(a.id, 'in_repair'))} aria-label={`Return for repair: ${a.name}`}>Return for repair</button></>}
                  {admin && <button className="btn-ghost" onClick={() => { open(); setEdit(a) }} aria-label={`Edit ${a.name}`}>Edit</button>}</td>}
              </tr>))}</tbody></table></div>)
      }}</Async>
      {edit && <AssetEditor asset={edit === 'new' ? null : edit} busy={busy} err={err} onClose={() => setEdit(null)} onSave={async (f) => { if (await run(() => repo.saveAsset(edit === 'new' ? null : edit.id, f))) setEdit(null) }} />}
      {give && <Modal title={`Assign ${give.name}`} onClose={() => setGive(null)}>
        <form className="space-y-3 text-sm" onSubmit={async (e) => { e.preventDefault(); const to = String(new FormData(e.currentTarget).get('who') ?? ''); if (to && await run(() => repo.assignAsset(give.id, to))) setGive(null) }}>
          <div><label className="label" htmlFor="who">Assign to</label><select id="who" name="who" className="input" required defaultValue=""><option value="" disabled>Choose a person</option>{(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          {err && <p role="alert" className="text-red-700 dark:text-red-300">{err}</p>}
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setGive(null)}>Cancel</button><button className="btn" disabled={busy}>Assign</button></div></form></Modal>}
    </div>
  )
}

function AssetEditor({ asset, busy, err, onSave, onClose }: { asset: AssetRow | null; busy: boolean; err: string; onSave: (f: AssetForm) => void; onClose: () => void }) {
  const [f, setF] = useState<AssetForm>({ kind: asset?.kind ?? 'computer', name: asset?.name ?? '', serial: asset?.serial ?? '', status: asset?.status ?? 'in_stock', warrantyUntil: asset?.warrantyUntil ?? null })
  const choices: AssetStatus[] = asset ? editableStatuses(asset.status) : ['in_stock', 'in_repair']
  return (
    <Modal title={asset ? `Edit ${asset.name}` : 'Add asset'} onClose={onClose}>
      <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); onSave(f) }}>
        <div><label className="label" htmlFor="a-n">Name</label><input id="a-n" className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label className="label" htmlFor="a-k">Type</label><select id="a-k" className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AssetKind })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></div>
        <div><label className="label" htmlFor="a-s">Serial or license reference (never the license key)</label><input id="a-s" className="input" maxLength={120} value={f.serial} onChange={(e) => setF({ ...f, serial: e.target.value })} /></div>
        <div><label className="label" htmlFor="a-st">Status</label><select id="a-st" className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as AssetStatus })} disabled={choices.length === 1}>{choices.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
          {asset?.status === 'in_use' && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Held by {asset.holderName}. Return it first to change its status.</p>}
          {f.status === 'retired' && asset?.status !== 'retired' && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">Retiring is final.</p>}</div>
        <div><label className="label" htmlFor="a-w">Warranty until</label><input id="a-w" type="date" className="input" value={f.warrantyUntil ?? ''} onChange={(e) => setF({ ...f, warrantyUntil: e.target.value || null })} /></div>
        {err && <p role="alert" className="text-red-700 dark:text-red-300">{err}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{asset ? 'Save' : 'Add asset'}</button></div>
      </form>
    </Modal>
  )
}
