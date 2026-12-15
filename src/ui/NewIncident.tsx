import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAct } from './hooks'
import { useRepo } from '../data/repo'
import { looksLikeSecret, SECRET_MESSAGE } from '../domain/secrets'
import type { Level } from '../domain/types'

export const CATEGORIES = ['Network', 'Hardware', 'Software', 'Email', 'Access', 'Security']

export function NewIncident({ done }: { done: (id: string) => void }) {
  const repo = useRepo()
  const [v, setV] = useState({ short: '', description: '', category: CATEGORIES[0], impact: 2 as Level, urgency: 2 as Level })
  const { err, run, busy } = useAct()
  const arts = useQuery({ queryKey: ['articles'], queryFn: () => repo.articles() })
  const word = v.short.trim().toLowerCase().split(' ')[0]
  const hints = word.length > 2 ? (arts.data ?? []).filter((a) => a.status === 'published' && (a.title + a.body).toLowerCase().includes(word)).slice(0, 3) : []
  const secret = looksLikeSecret(v.short + ' ' + v.description)
  const lv = (k: 'impact' | 'urgency') => (
    <select id={k} className="input" value={v[k]} onChange={(e) => setV({ ...v, [k]: +e.target.value as Level })}><option value={1}>High</option><option value={2}>Medium</option><option value={3}>Low</option></select>)
  return (
    <form className="card max-w-2xl space-y-3 p-4" onSubmit={async (e) => { e.preventDefault(); let id = ''; if (await run(async () => { id = await repo.createIncident(v) })) done(id) }}>
      <h1 className="text-xl font-semibold">Report an issue</h1>
      <div><label className="label" htmlFor="s">What is wrong? *</label><input id="s" required maxLength={160} className="input" value={v.short} onChange={(e) => setV({ ...v, short: e.target.value })} /></div>
      {hints.length > 0 && <div role="status" className="rounded-md bg-blue-50 p-2 text-sm dark:bg-blue-950">Try these first: {hints.map((a) => <b key={a.id} className="mr-2">{a.title}</b>)}</div>}
      <div><label className="label" htmlFor="d">Details</label><textarea id="d" rows={4} className="input" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Never include passwords, keys, or tokens.</p></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div><label className="label" htmlFor="c">Category</label><select id="c" className="input" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
        <div><label className="label" htmlFor="impact">Impact</label>{lv('impact')}</div>
        <div><label className="label" htmlFor="urgency">Urgency</label>{lv('urgency')}</div>
      </div>
      {(secret || err) && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{secret ? SECRET_MESSAGE : err}</p>}
      <button className="btn" disabled={busy || secret}>{busy ? 'Reporting…' : 'Report an issue'}</button>
    </form>
  )
}
