import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useAct } from './hooks'
import { useRepo } from '../data/repo'
import { ATTACH_MIMES, MAX_BYTES } from '../domain/attachments'

const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`)

/** Files on a ticket. Downloads only (a short-lived link, never displayed inline), because a file's type is whatever the uploader's browser claimed. */
export function Attachments({ incidentId, open }: { incidentId: string; open: boolean }) {
  const repo = useRepo(), qc = useQueryClient(), input = useRef<HTMLInputElement>(null)
  const q = useQuery({ queryKey: ['attachments', incidentId], queryFn: () => repo.attachments(incidentId) })
  const { err, run, busy } = useAct()
  const upload = async (f: File | undefined) => {
    if (!f) return
    if (await run(() => repo.addAttachment(incidentId, f))) void qc.invalidateQueries({ queryKey: ['attachments', incidentId] })
    if (input.current) input.current.value = ''
  }
  const download = (id: string, name: string) => void run(async () => { const a = document.createElement('a'); a.href = await repo.attachmentUrl(id); a.rel = 'noopener'; a.download = name; a.click() })
  const rows = q.data ?? []
  return (
    <section className="card p-4" aria-label="Attachments">
      <h2 className="mb-2 text-sm font-semibold">Attachments</h2>
      {rows.length === 0 ? <p className="text-sm text-slate-600 dark:text-slate-400">No files.</p> : (
        <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-800">{rows.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2 py-1.5">
            <button className="btn-ghost min-h-9 max-w-full break-all text-left" onClick={() => download(a.id, a.fileName)} aria-label={`Download ${a.fileName}`}>{a.fileName}</button>
            <span className="text-xs text-slate-600 dark:text-slate-400">{kb(a.size)} · {a.uploaderName}</span>
          </li>))}</ul>)}
      {err && <p role="alert" className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
      {open && (
        <div className="mt-3">
          <label className="label" htmlFor="attach">Attach a file</label>
          <input id="attach" ref={input} type="file" className="input file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-sm file:font-medium file:text-slate-900 dark:file:bg-slate-800 dark:file:text-slate-100" accept={ATTACH_MIMES.join(',')} disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">PNG, JPEG, PDF or plain text, up to {MAX_BYTES / 1048576} MB. Everyone who can see this ticket, including the requester, can download it. Do not attach passwords or keys; file contents are not scanned.</p>
        </div>)}
    </section>
  )
}
