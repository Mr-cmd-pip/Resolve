import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BookOpen, Search } from 'lucide-react'
import { clsx } from 'clsx'
import { Html } from './bits'
import { Async, useAct } from './hooks'
import { useRepo } from '../data/repo'

const STATUS_LABEL = { draft: 'Draft', review: 'In review', published: 'Published', retired: 'Retired' } as const
const STATUS_TONE = { draft: 'bg-slate-200 text-slate-700', review: 'bg-amber-100 text-amber-900', published: 'bg-emerald-100 text-emerald-800', retired: 'bg-slate-200 text-slate-600' } as const

export function Knowledge() {
  const repo = useRepo()
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const { err, run } = useAct()
  const arts = useQuery({ queryKey: ['articles'], queryFn: () => repo.articles() })
  const mgr = repo.me.role === 'knowledge_manager' || repo.me.role === 'admin'
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Knowledge base</h1>
      <div className="card flex items-center gap-2 px-3"><Search size={16} aria-hidden className="text-slate-500" /><input className="w-full bg-transparent py-3 text-sm outline-none" aria-label="Search articles" placeholder="Search articles by title or content" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
      <Async q={arts}>{(all) => {
        const visible = all.filter((a) => a.status === 'published' || mgr)
        const cats = [...new Set(visible.map((a) => a.category).filter(Boolean))].sort()
        const shown = visible.filter((a) => (!cat || a.category === cat) && (a.title + a.body).toLowerCase().includes(q.toLowerCase()))
        const tab = (name: string, label: string, n: number) => <li key={name}><button aria-pressed={cat === name} onClick={() => setCat(name)} className={clsx('flex w-full items-center justify-between rounded-md px-3 py-1.5 text-left text-sm', cat === name ? 'bg-blue-50 font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-200' : 'hover:bg-slate-100 dark:hover:bg-slate-800')}><span>{label}</span><span className="text-xs tabular-nums text-slate-600 dark:text-slate-400">{n}</span></button></li>
        return (
          <div className="grid gap-4 md:grid-cols-[13rem_1fr]">
            <nav aria-label="Categories"><h2 className="mb-1 px-3 text-xs font-semibold text-slate-600 dark:text-slate-400">Categories</h2>
              <ul className="space-y-0.5">{tab('', 'All articles', visible.length)}{cats.map((c) => tab(c, c, visible.filter((a) => a.category === c).length))}</ul></nav>
            <div>
              <p className="mb-2 text-sm text-slate-600 dark:text-slate-400" aria-live="polite">{shown.length} {shown.length === 1 ? 'article' : 'articles'} found</p>
              {shown.length === 0 ? <p className="card p-4 text-sm text-slate-600 dark:text-slate-400">No article matches. Clear the search or pick another category.</p> :
              <div className="grid gap-3 lg:grid-cols-2">
                {shown.map((a) => (
                  <article key={a.id} className="card flex flex-col p-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-200"><BookOpen size={12} aria-hidden />{a.category || 'General'}</span>
                      {a.status !== 'published' && <span className={clsx('rounded px-2 py-0.5 text-xs', STATUS_TONE[a.status])}>{STATUS_LABEL[a.status]}</span>}
                    </div>
                    <h2 className="mb-1 font-semibold">{a.title}</h2>
                    <div className="flex-1 text-sm text-slate-700 dark:text-slate-300"><Html html={a.body} /></div>
                    <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
                      <button className="btn-ghost" onClick={() => void run(() => repo.articleHelpful(a.id))}>Helpful{a.helpful === null ? '' : ` (${a.helpful})`}</button>
                      {mgr && a.status === 'review' && <button className="btn" onClick={() => void run(() => repo.setArticleStatus(a.id, 'published'))}>Approve & publish</button>}
                      {mgr && a.status === 'published' && <button className="btn-ghost" onClick={() => void run(() => repo.setArticleStatus(a.id, 'retired'))}>Retire</button>}
                    </div>
                  </article>))}
              </div>}
            </div>
          </div>)
      }}</Async>
    </div>
  )
}
