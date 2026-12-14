import { useEffect, useState, type ReactNode } from 'react'
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query'

/** Runs a mutation, shows its error, and refreshes every query (also after a conflict, so the user sees the latest data). */
export function useAct() {
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try { await fn(); setErr(''); return true } catch (e) { setErr((e as Error).message); return false } finally { await qc.invalidateQueries(); setBusy(false) }
  }
  return { err, run, busy, setErr }
}
export function useDebounced<T>(v: T, ms = 300) { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms]); return d }

export function Async<T>({ q, children, skeleton = 4 }: { q: UseQueryResult<T>; children: (d: T) => ReactNode; skeleton?: number }) {
  if (q.isPending) return <div role="status" aria-label="Loading" className="space-y-2">{Array.from({ length: skeleton }, (_, k) => <div key={k} className="h-9 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />)}</div>
  if (q.isError) return <div role="alert" className="card p-4 text-sm">Could not load this. <button className="btn-ghost ml-2" onClick={() => void q.refetch()}>Retry</button></div>
  return <>{children(q.data)}</>
}
