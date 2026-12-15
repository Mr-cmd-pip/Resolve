import { useMemo, useState } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent, type DragStartEvent, type KeyboardCoordinateGetter } from '@dnd-kit/core'
import { GripVertical } from 'lucide-react'
import { clsx } from 'clsx'
import { PriorityBadge, SlaChip, statusLabel } from './bits'
import { Modal } from './Dialog'
import { useAct } from './hooks'
import { BOARD_COLUMNS, dropTargets, needsFor, type Need } from '../domain/board'
import { useRepo, type Change, type IncidentRow } from '../data/repo'
import type { Status } from '../domain/types'

const label = (s: string) => statusLabel(s as Status)

/** Arrow keys jump to the next *allowed* column (disabled columns are skipped) instead of the default 25px nudge. */
const columnJump: KeyboardCoordinateGetter = (event, { context: { active, droppableRects, droppableContainers, collisionRect } }) => {
  const dir = event.code === 'ArrowRight' ? 1 : event.code === 'ArrowLeft' ? -1 : 0
  if (!dir || !active || !collisionRect) return undefined
  event.preventDefault()
  const here = collisionRect.left + collisionRect.width / 2
  let best: { x: number; y: number } | undefined, gap = Infinity
  for (const c of droppableContainers.getEnabled()) {
    const r = droppableRects.get(c.id); if (!r) continue
    const mid = r.left + r.width / 2
    if ((mid - here) * dir > 1 && Math.abs(mid - here) < gap) { gap = Math.abs(mid - here); best = { x: mid - collisionRect.width / 2, y: r.top + 8 } }
  }
  return best
}

/** Kanban with lifecycle enforcement: invalid columns are not drop targets, moves that need data open a form, and every card has a keyboard-friendly "Move to" list. */
export function Board({ rows, total, open, groups }: { rows: IncidentRow[]; total: number; open: (id: string) => void; groups: { id: string; name: string }[] }) {
  const repo = useRepo()
  const { err, run, busy, setErr } = useAct()
  const [active, setActive] = useState<IncidentRow | null>(null)
  const [pending, setPending] = useState<{ row: IncidentRow; to: Status } | null>(null)
  const [said, setSaid] = useState('')
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: columnJump }))
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows])
  const num = (id: unknown) => byId.get(String(id))?.number ?? 'ticket'
  const allowed = active ? dropTargets(active.status) : []

  const apply = async (row: IncidentRow, to: Status, extra: Partial<Change> = {}) => {
    const ok = await run(() => repo.updateIncident(row.id, { to, expectedVersion: row.version, ...extra }))
    if (ok) setSaid(`${row.number} moved to ${label(to)}`)
    return ok
  }
  const move = (row: IncidentRow, to: Status) => {
    setSaid('')
    if (!dropTargets(row.status).includes(to)) return // defence in depth: the UI never offers it
    if (needsFor(to, !!row.groupId).length) { setErr(''); setPending({ row, to }) } else void apply(row, to)
  }
  const onEnd = (e: DragEndEvent) => { const row = byId.get(String(e.active.id)); setActive(null); if (row && e.over) move(row, e.over.id as Status) }
  const onStart = (e: DragStartEvent) => setActive(byId.get(String(e.active.id)) ?? null)
  const announcements: Announcements = {
    onDragStart: ({ active: a }) => `Picked up ${num(a.id)}. It can move to: ${dropTargets(byId.get(String(a.id))!.status).map(label).join(', ') || 'nowhere'}.`,
    onDragOver: ({ active: a, over }) => (over ? `${num(a.id)} is over ${label(String(over.id))}.` : `${num(a.id)} is not over a column.`),
    onDragEnd: ({ active: a, over }) => (over ? `${num(a.id)} dropped on ${label(String(over.id))}.` : `${num(a.id)} was not moved.`),
    onDragCancel: ({ active: a }) => `Move of ${num(a.id)} cancelled.`,
  }

  return (<>
    {total > rows.length && <p role="note" className="text-sm text-slate-600 dark:text-slate-400">Board shows the newest {rows.length} of {total}; filter to narrow.</p>}
    <p className="text-xs text-slate-600 dark:text-slate-400">Drag a card by its handle, or use the “Move to” list on each card. Only moves the lifecycle allows are offered.</p>
    <div role="status" aria-live="polite" className="sr-only">{said}</div>
    {err && !pending && <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{err}</p>}
    <DndContext sensors={sensors} onDragStart={onStart} onDragEnd={onEnd} onDragCancel={() => setActive(null)} accessibility={{ announcements, screenReaderInstructions: { draggable: 'To pick up a ticket press space. Use the arrow keys to choose a column, space to drop, escape to cancel.' } }}>
      <div className="relative flex gap-3 overflow-x-auto pb-2 md:grid md:grid-cols-5 md:overflow-visible">
        {BOARD_COLUMNS.map((c) => (
          <Column key={c} status={c} dragging={!!active} valid={allowed.includes(c)} count={rows.filter((i) => i.status === c).length}>
            {rows.filter((i) => i.status === c).map((i) => <Card key={i.id} row={i} open={open} onMove={move} />)}
          </Column>
        ))}
      </div>
    </DndContext>
    {pending && <TransitionDialog {...pending} groups={groups} busy={busy} error={err} onClose={() => { setPending(null); setErr('') }}
      onSubmit={async (extra) => { if (await apply(pending.row, pending.to, extra)) setPending(null) }} />}
  </>)
}

function Column({ status, dragging, valid, count, children }: { status: Status; dragging: boolean; valid: boolean; count: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status, disabled: dragging && !valid })
  return (
    <section ref={setNodeRef} aria-label={label(status)} className={clsx('card min-w-60 shrink-0 p-2 transition-colors md:min-w-0',
      dragging && valid && 'ring-2 ring-blue-500/60', dragging && !valid && 'opacity-50', isOver && valid && 'bg-blue-50 dark:bg-blue-950/40')}>
      <h2 className="mb-2 flex items-center justify-between px-1 text-xs font-semibold text-slate-600 dark:text-slate-400"><span>{label(status)}</span><span>{count}</span></h2>
      {dragging && !valid && <p className="px-1 pb-2 text-xs text-slate-600 dark:text-slate-400">Not allowed</p>}
      <ul className="min-h-12 space-y-2">{children}</ul>
    </section>
  )
}

function Card({ row, open, onMove }: { row: IncidentRow; open: (id: string) => void; onMove: (r: IncidentRow, to: Status) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: row.id })
  const targets = dropTargets(row.status)
  return (
    <li ref={setNodeRef} style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      className={clsx('rounded-md border border-slate-200 bg-white p-2 text-sm dark:border-slate-700 dark:bg-slate-900', isDragging && 'relative z-10 shadow-lg ring-2 ring-blue-500')}>
      <div className="flex items-start gap-1">
        <button type="button" aria-label={`Drag ${row.number}`} className="-ml-1 mt-0.5 shrink-0 cursor-grab touch-none rounded p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800" {...attributes} {...listeners}><GripVertical size={14} aria-hidden /></button>
        <button type="button" onClick={() => open(row.id)} className="min-w-0 flex-1 text-left hover:underline">
          <span className="mb-1 flex items-center justify-between gap-2"><span className="font-mono text-xs">{row.number}</span><PriorityBadge p={row.priority} /></span>
          <span className="line-clamp-2">{row.short}</span>
        </button>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-slate-600 dark:text-slate-400"><span>{row.assigneeName}</span>{row.res && <SlaChip label="Resolution" sla={row.res} />}</div>
      {targets.length > 0 && (
        <label className="mt-2 block text-xs text-slate-600 dark:text-slate-400">
          <select className="input py-1 text-xs" value="" aria-label={`Move ${row.number} to`} onChange={(e) => { if (e.target.value) onMove(row, e.target.value as Status) }}>
            <option value="">Move to…</option>{targets.map((t) => <option key={t} value={t}>{label(t)}</option>)}
          </select>
        </label>
      )}
    </li>
  )
}

function TransitionDialog({ row, to, groups, busy, error, onSubmit, onClose }: { row: IncidentRow; to: Status; groups: { id: string; name: string }[]; busy: boolean; error: string; onSubmit: (c: Partial<Change>) => void; onClose: () => void }) {
  const needs = needsFor(to, !!row.groupId)
  const [v, setV] = useState({ groupId: '', holdReason: '', resolutionCode: '', resolutionNotes: '' })
  const has = (n: Need) => needs.includes(n)
  return (
    <Modal title={`Move ${row.number} to ${label(to)}`} onClose={onClose}>
      <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); onSubmit({ ...(has('group') && { groupId: v.groupId }), ...(has('holdReason') && { holdReason: v.holdReason }), ...(has('resolution') && { resolutionCode: v.resolutionCode, resolutionNotes: v.resolutionNotes }) }) }}>
        <p className="text-slate-600 dark:text-slate-400">{row.short}</p>
        {has('group') && <div><label className="label" htmlFor="b-grp">Group *</label>
          <select id="b-grp" required autoFocus className="input" value={v.groupId} onChange={(e) => setV({ ...v, groupId: e.target.value })}><option value="">Choose…</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>}
        {has('holdReason') && <div><label className="label" htmlFor="b-hold">Hold reason *</label><input id="b-hold" required autoFocus className="input" value={v.holdReason} onChange={(e) => setV({ ...v, holdReason: e.target.value })} /></div>}
        {has('resolution') && <>
          <div><label className="label" htmlFor="b-code">Resolution code *</label>
            <select id="b-code" required autoFocus className="input" value={v.resolutionCode} onChange={(e) => setV({ ...v, resolutionCode: e.target.value })}><option value="">Choose…</option><option>fixed</option><option>workaround</option><option>no_fault_found</option><option>user_error</option></select></div>
          <div><label className="label" htmlFor="b-notes">Resolution notes * (at least 10 characters)</label><textarea id="b-notes" required minLength={10} rows={3} className="input" value={v.resolutionNotes} onChange={(e) => setV({ ...v, resolutionNotes: e.target.value })} /></div></>}
        {error && <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Move ticket'}</button></div>
      </form>
    </Modal>
  )
}
