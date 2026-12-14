import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Html } from './bits'
import { Async, useAct } from './hooks'
import { useRepo } from '../data/repo'

export function Knowledge() {
  const repo = useRepo()
  const [q, setQ] = useState('')
  const { err, run } = useAct()
  const arts = useQuery({ queryKey: ['articles'], queryFn: () => repo.articles() })
  const mgr = repo.me.role === 'knowledge_manager' || repo.me.role === 'admin'
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Knowledge base</h1>
      <input className="input max-w-md" aria-label="Search articles" placeholder="Search articles" value={q} onChange={(e) => setQ(e.target.value)} />
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      <Async q={arts}>{(list) => (
        <div className="grid gap-3 md:grid-cols-2">
          {list.filter((a) => (a.status === 'published' || mgr) && (a.title + a.body).toLowerCase().includes(q.toLowerCase())).map((a) => (
            <article key={a.id} className="card p-4">
              <div className="mb-1 flex items-center justify-between"><h2 className="font-semibold">{a.title}</h2><span className="rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{a.status}</span></div>
              <Html html={a.body} />
              <div className="mt-3 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <button className="btn-ghost" onClick={() => void run(() => repo.articleHelpful(a.id))}>Helpful{a.helpful === null ? '' : ` (${a.helpful})`}</button>
                {mgr && a.status === 'review' && <button className="btn" onClick={() => void run(() => repo.setArticleStatus(a.id, 'published'))}>Approve & publish</button>}
                {mgr && a.status === 'published' && <button className="btn-ghost" onClick={() => void run(() => repo.setArticleStatus(a.id, 'retired'))}>Retire</button>}
              </div>
            </article>
          ))}
        </div>
      )}</Async>
    </div>
  )
}
