import { useState } from 'react'
import { Html } from './bits'
import { feedback, isStaff, setArticleStatus, useDB, type User } from '../data/store'

export function Knowledge({ user }: { user: User }) {
  const db = useDB()
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const mgr = user.role === 'knowledge_manager' || user.role === 'admin'
  const list = db.articles.filter((a) => (a.status === 'published' || mgr) && (a.title + a.body).toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Knowledge base</h1>
      <input className="input max-w-md" aria-label="Search articles" placeholder="Search articles" value={q} onChange={(e) => setQ(e.target.value)} />
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((a) => (
          <article key={a.id} className="card p-4">
            <div className="mb-1 flex items-center justify-between"><h2 className="font-semibold">{a.title}</h2><span className="rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{a.status}</span></div>
            <Html html={a.body} />
            <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
              <button className="btn-ghost" onClick={() => feedback(a.id)}>Helpful ({a.helpful})</button>
              {mgr && a.status === 'review' && <button className="btn" onClick={() => { try { setArticleStatus(user, a.id, 'published') } catch (e) { setErr((e as Error).message) } }}>Approve & publish</button>}
              {mgr && a.status === 'published' && <button className="btn-ghost" onClick={() => setArticleStatus(user, a.id, 'retired')}>Retire</button>}
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
