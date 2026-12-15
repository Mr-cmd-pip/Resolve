import { useEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { columnVisibilityFeature, createColumnHelper, rowSortingFeature, tableFeatures, useTable, type ColumnVisibilityState, type SortingState } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Kanban, Plus, Search, Table2 } from 'lucide-react'
import { ago, edgeClass, Person, PriorityBadge, SlaChip, StatusBadge, statusLabel, urgency } from './bits'
import { Async, useAct, useDebounced } from './hooks'
import { Board } from './Board'
import { Modal } from './Dialog'
import { isStaffRole, PAGE_SIZES, SORT_IDS, useRepo, type Filters, type IncidentRow, type SortId, type TableConfig } from '../data/repo'
import type { Priority, Status } from '../domain/types'

const COLS: Status[] = ['new', 'assigned', 'in_progress', 'on_hold', 'resolved']
const features = tableFeatures({ rowSortingFeature, columnVisibilityFeature })
const helper = createColumnHelper<typeof features, IncidentRow>()
const NO_ROWS: IncidentRow[] = [] // stable fallback: a fresh [] each render would invalidate row models
const BUILTIN: { name: string; filters: Filters }[] = [{ name: 'All', filters: {} }, { name: 'Unassigned', filters: { unassigned: true } }, { name: 'Critical', filters: { priority: 'P1' } }, { name: 'On hold', filters: { status: 'on_hold' } }]

export function Queue({ open, mine, onNew, onAssets, initial }: { open: (id: string) => void; mine: boolean; onNew: () => void; onAssets?: () => void; initial?: Filters }) {
  const repo = useRepo()
  const staff = isStaffRole(repo.me.role)
  const [mode, setMode] = useState<'table' | 'board'>('table')
  const [f, setF] = useState<Filters>(initial ?? {})
  const [page, setPage] = useState(0)
  const { err, run } = useAct()
  const [naming, setNaming] = useState(false)
  const [viewName, setViewName] = useState('')
  const storeKey = `resolve-table-${repo.mode}-${repo.me.id}-${mine ? 'mine' : 'all'}`
  const saved0: TableConfig = useMemo(() => { try { return JSON.parse(localStorage.getItem(storeKey) ?? '') } catch { return { hidden: [] } } }, [storeKey])
  const [hidden, setHidden] = useState<string[]>(saved0.hidden ?? [])
  const [sorting, setSorting] = useState<SortingState>(saved0.sort ? [{ id: saved0.sort.id, desc: saved0.sort.desc }] : [])
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES.includes(saved0.pageSize as 25) ? saved0.pageSize! : 25)
  const sort = sorting[0] && (SORT_IDS as readonly string[]).includes(sorting[0].id) ? { id: sorting[0].id as SortId, desc: sorting[0].desc } : undefined
  const tableConfig: TableConfig = { hidden, sort, pageSize }
  useEffect(() => { localStorage.setItem(storeKey, JSON.stringify(tableConfig)) }, [storeKey, hidden, sort?.id, sort?.desc, pageSize]) // eslint-disable-line react-hooks/exhaustive-deps
  const filters = { ...f, mine: mine || undefined, text: useDebounced(f.text ?? '') || undefined }
  const size = mode === 'board' ? 100 : pageSize
  const list = useQuery({ queryKey: ['incidents', filters, page, size, sort], queryFn: () => repo.listIncidents(filters, page, size, sort), placeholderData: keepPreviousData, refetchInterval: repo.mode === 'live' ? 30_000 : false })
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => repo.groups(), enabled: staff })
  const views = useQuery({ queryKey: ['views'], queryFn: () => repo.views(), enabled: staff && !mine })
  const set = (k: keyof Filters, v: string | boolean | undefined) => { setPage(0); setF((p) => ({ ...p, [k]: v || undefined })) }
  const apply = (x: Filters, t?: TableConfig) => { setPage(0); setF(x); if (t) { setHidden(t.hidden ?? []); setSorting(t.sort ? [{ id: t.sort.id, desc: t.sort.desc }] : []); if (t.pageSize) setPageSize(t.pageSize) } }
  const ctx = useRef({ open, now: repo.now().toISOString() }); ctx.current = { open, now: repo.now().toISOString() }
  const columns = useMemo(() => helper.columns([
    helper.accessor((i) => i.number, { id: 'number', header: 'Number', enableHiding: false, cell: ({ row }) => <button className="font-mono text-blue-700 hover:underline dark:text-blue-400" onClick={() => ctx.current.open(row.original.id)}>{row.original.number}</button> }),
    helper.display({ id: 'short', header: 'Description', cell: ({ row }) => <span className="block max-w-xs truncate" title={row.original.short}>{row.original.short}</span> }),
    helper.accessor((i) => i.priority, { id: 'priority', header: 'Priority', cell: ({ row }) => <PriorityBadge p={row.original.priority} /> }),
    helper.accessor((i) => i.status, { id: 'status', header: 'Status', cell: ({ row }) => <StatusBadge s={row.original.status} /> }),
    ...(staff ? [
      helper.display({ id: 'group', header: 'Group', cell: ({ row }) => row.original.groupName || '—' }),
      helper.display({ id: 'caller', header: 'Caller', cell: ({ row }) => <Person name={row.original.callerName} /> }),
      helper.display({ id: 'assignee', header: 'Assignee', cell: ({ row }) => <Person name={row.original.assigneeName} /> }),
      helper.display({ id: 'sla', header: 'SLA', cell: ({ row }) => <span className="space-x-1">{row.original.resp && <SlaChip label="Response" sla={row.original.resp} />}{row.original.res && <SlaChip label="Resolution" sla={row.original.res} />}</span> }),
    ] : []),
    helper.accessor((i) => i.createdAt, { id: 'createdAt', header: 'Opened', cell: ({ row }) => <span className="text-slate-600 dark:text-slate-400">{ago(row.original.createdAt, ctx.current.now)}</span> }),
  ]), [staff])
  const visibility: ColumnVisibilityState = Object.fromEntries(hidden.map((h) => [h, false]))
  const table = useTable({
    features, columns, data: list.data?.rows ?? NO_ROWS, getRowId: (r) => r.id,
    manualSorting: true, enableSortingRemoval: true, enableMultiSort: false, // the server sorts; Table only tracks state
    state: { sorting, columnVisibility: visibility },
    onSortingChange: (u) => { setPage(0); setSorting((p) => (typeof u === 'function' ? u(p) : u).slice(-1)) },
    onColumnVisibilityChange: (u) => setHidden(Object.entries(typeof u === 'function' ? u(visibility) : u).filter(([, v]) => v === false).map(([k]) => k)),
  })

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{mine ? 'My tickets' : 'Incidents'}</h1>{list.data && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">{list.data.total}<span className="sr-only"> in total</span></span>}
        {mine && <div className="ml-auto flex gap-2">{onAssets && <button className="btn-ghost" onClick={onAssets}>My assets</button>}<button className="btn" onClick={onNew}><Plus size={14} />Report an issue</button></div>}
        {staff && !mine && (
          <div role="group" aria-label="View mode" className="ml-auto flex gap-1">
            <button className="btn-ghost" aria-pressed={mode === 'table'} onClick={() => { setMode('table'); setPage(0) }}><Table2 size={14} />Table</button>
            <button className="btn-ghost" aria-pressed={mode === 'board'} onClick={() => { setMode('board'); setPage(0) }}><Kanban size={14} />Board</button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="label" htmlFor="q">Search</label><div className="relative"><Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" /><input id="q" className="input pl-8" value={f.text ?? ''} onChange={(e) => set('text', e.target.value)} /></div></div>
        <div><label className="label" htmlFor="st">Status</label><select id="st" className="input" value={f.status ?? ''} onChange={(e) => set('status', e.target.value)}><option value="">Any</option>{(['new', 'assigned', 'in_progress', 'on_hold', 'resolved', 'closed', 'cancelled'] as const).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></div>
        {staff && <>
          <div><label className="label" htmlFor="pr">Priority</label><select id="pr" className="input" value={f.priority ?? ''} onChange={(e) => set('priority', e.target.value as Priority)}><option value="">Any</option>{['P1', 'P2', 'P3', 'P4', 'P5'].map((s) => <option key={s}>{s}</option>)}</select></div>
          <div><label className="label" htmlFor="gr">Group</label><select id="gr" className="input" value={f.group ?? ''} onChange={(e) => set('group', e.target.value)}><option value="">Any</option>{groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
          {!mine && <div className="flex flex-wrap gap-1">{[...BUILTIN, ...(views.data ?? [])].map((v) => <button key={v.name} className="btn-ghost" onClick={() => apply(v.filters, (v as { table?: TableConfig }).table)}>{v.name}</button>)}
            <button className="btn-ghost" onClick={() => setNaming(true)}>Save view</button></div>}
        </>}
      </div>
      {naming && <Modal title="Save this view" onClose={() => setNaming(false)}>
        <form className="space-y-3 text-sm" onSubmit={async (e) => { e.preventDefault(); if (viewName.trim() && await run(() => repo.saveView(viewName, f, tableConfig))) { setNaming(false); setViewName('') } }}>
          <p className="text-slate-600 dark:text-slate-400">Saves the current filters, sorting, columns and page size under a name.</p>
          <div><label className="label" htmlFor="vn">View name</label><input id="vn" required autoFocus maxLength={60} className="input" value={viewName} onChange={(e) => setViewName(e.target.value)} /></div>
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setNaming(false)}>Cancel</button><button className="btn">Save view</button></div>
        </form></Modal>}
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{err}</p>}
      <Async q={list}>{({ rows, total }) => (<>
        {mode === 'table' || !staff || mine ? (
          <div className="card relative overflow-x-auto">
            <div className="flex items-center justify-end gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
              <label className="text-xs text-slate-600 dark:text-slate-400" htmlFor="ps">Rows</label>
              <select id="ps" className="input w-auto py-1" value={pageSize} onChange={(e) => { setPageSize(+e.target.value); setPage(0) }}>{PAGE_SIZES.map((n) => <option key={n}>{n}</option>)}</select>
              <details className="relative">
                <summary className="btn-ghost cursor-pointer list-none"><Columns3 size={14} aria-hidden />Columns</summary>
                <fieldset className="card absolute right-0 z-10 mt-1 w-44 space-y-1 p-2 shadow-lg"><legend className="sr-only">Visible columns</legend>
                  {table.getAllLeafColumns().filter((c) => c.getCanHide()).map((c) => (
                    <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.getIsVisible()} onChange={c.getToggleVisibilityHandler()} />{String(c.columnDef.header)}</label>))}
                </fieldset>
              </details>
            </div>
            <table className="w-full">
              <caption className="sr-only">{mine ? 'Your tickets' : 'Incidents'}, {total} in total</caption>
              <thead>{table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>{hg.headers.map((h) => {
                  const dir = h.column.getIsSorted()
                  return (
                    <th key={h.id} scope="col" aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : h.column.getCanSort() ? 'none' : undefined}>
                      {h.column.getCanSort()
                        ? <button className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100" onClick={h.column.getToggleSortingHandler()}><table.FlexRender header={h} />
                            {dir === 'asc' ? <ArrowUp size={12} aria-hidden /> : dir === 'desc' ? <ArrowDown size={12} aria-hidden /> : <ArrowUpDown size={12} aria-hidden className="opacity-40" />}<span className="sr-only">, sort</span></button>
                        : <table.FlexRender header={h} />}
                    </th>)
                })}</tr>))}</thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {table.getRowModel().rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">{r.getVisibleCells().map((c, k) => <td key={c.id} className={k === 0 ? edgeClass(urgency(r.original).rank) : undefined}><table.FlexRender cell={c} /></td>)}</tr>))}
                {rows.length === 0 && <tr><td colSpan={9} className="py-10 text-center text-slate-600 dark:text-slate-400">
                  {Object.values(f).some(Boolean) ? <>No tickets match these filters. <button className="underline" onClick={() => apply({})}>Clear filters</button></>
                    : mine ? <>You haven't reported any issues yet. <button className="underline" onClick={onNew}>Report an issue</button></> : 'No tickets yet.'}</td></tr>}
              </tbody>
            </table>
            <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
              <span aria-live="polite">{total === 0 ? '0 tickets' : `${page * size + 1}–${Math.min(total, page * size + rows.length)} of ${total}`}<span className="ml-3 text-slate-600 dark:text-slate-400">Page {page + 1} of {Math.max(1, Math.ceil(total / size))}</span></span>
              <span className="flex gap-1"><button className="btn-ghost" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /></button>
                <button className="btn-ghost" aria-label="Next page" disabled={(page + 1) * size >= total} onClick={() => setPage(page + 1)}><ChevronRight size={14} /></button></span>
            </div>
          </div>
        ) : <Board rows={rows} total={total} open={open} groups={groups.data ?? []} />}
      </>)}</Async>
    </div>
  )
}
