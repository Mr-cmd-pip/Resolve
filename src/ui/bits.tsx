import { clsx } from 'clsx'
import { Circle, CircleCheck, CirclePause, CircleDot, CircleX, Flag, Lock, UserRound, LifeBuoy } from 'lucide-react'
import DOMPurify from 'dompurify'
import type { Priority, Status } from '../domain/types'
import type { SlaState } from '../domain/sla'

const STATUS: Record<Status, [string, string, typeof Circle]> = {
  new: ['New', 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300', Circle],
  assigned: ['Assigned', 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300', UserRound],
  in_progress: ['In progress', 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300', CircleDot],
  on_hold: ['On hold', 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300', CirclePause],
  resolved: ['Resolved', 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300', CircleCheck],
  closed: ['Closed', 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300', Lock],
  cancelled: ['Cancelled', 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400', CircleX],
}
// Icon + text, never color alone.
export const statusLabel = (s: Status) => STATUS[s][0]
export const StatusBadge = ({ s }: { s: Status }) => {
  const [label, cls, Icon] = STATUS[s]
  return <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', cls)}><Icon size={12} aria-hidden />{label}</span>
}
const PCLS: Record<Priority, string> = { P1: 'bg-red-600 text-white', P2: 'bg-orange-700 text-white', P3: 'bg-amber-300 text-amber-950', P4: 'bg-slate-300 text-slate-900', P5: 'bg-slate-200 text-slate-700' }
/** Chart colours for the same five priorities. */
export const PCOLOR: Record<Priority, string> = { P1: '#dc2626', P2: '#c2410c', P3: '#d4a017', P4: '#64748b', P5: '#a3b1ad' }
export const PriorityBadge = ({ p }: { p: Priority }) => <span title={`Priority ${p}`} className={clsx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-bold', PCLS[p])}><Flag size={11} aria-hidden fill="currentColor" />{p}</span>
const TONES = ['bg-teal-100 text-teal-900', 'bg-sky-100 text-sky-900', 'bg-violet-100 text-violet-900', 'bg-amber-100 text-amber-900', 'bg-rose-100 text-rose-900', 'bg-emerald-100 text-emerald-900']
/** Initials in a coloured circle; the colour comes from the name, so a person keeps theirs. The name is always written next to it. */
export function Avatar({ name }: { name: string }) {
  const h = [...name].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7)
  return <span aria-hidden className={clsx('inline-grid size-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold', TONES[h % TONES.length])}>{name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
}
export const Person = ({ name }: { name: string }) => !name || name === '—' ? <span className="text-slate-600 dark:text-slate-400">—</span> : <span className="inline-flex items-center gap-2 whitespace-nowrap"><Avatar name={name} />{name}</span>

const slaState = (sla: SlaState) => sla.stopped ? (sla.breached ? 'Breached' : 'Met') : sla.breached ? 'Breached' : !sla.running ? 'Paused' : sla.pctUsed >= 0.75 ? 'At risk' : 'On track'
/** How close a ticket is to missing its SLA: 2 breached, 1 at risk, 0 fine. The worse of its two clocks; the share of time used breaks ties. */
export function urgency(i: { resp?: SlaState; res?: SlaState }): { rank: 0 | 1 | 2; used: number } {
  const s = [i.resp, i.res].filter((x): x is SlaState => !!x && !x.stopped).map((x) => ({ st: slaState(x), used: x.pctUsed }))
  const rank = s.some((x) => x.st === 'Breached') ? 2 : s.some((x) => x.st === 'At risk') ? 1 : 0
  return { rank, used: Math.max(0, ...s.map((x) => x.used)) }
}
/** The coloured edge on the left of a row. The SLA chip still says it in words; the colour is only a second cue. */
export const edgeClass = (rank: 0 | 1 | 2) => rank === 2 ? 'border-l-[4px] border-l-red-600' : rank === 1 ? 'border-l-[4px] border-l-amber-500' : 'border-l-[4px] border-l-transparent'
export function SlaChip({ sla, label }: { sla: SlaState; label: string }) {
  const state = slaState(sla)
  const cls = state === 'Breached' ? 'text-red-700 bg-red-50 dark:bg-red-950 dark:text-red-300' : state === 'At risk' ? 'text-amber-800 bg-amber-50 dark:bg-amber-950 dark:text-amber-300' : 'text-slate-700 bg-slate-100 dark:bg-slate-800 dark:text-slate-300'
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs', cls)} title={sla.dueAt ? `Due ${sla.dueAt.toUTCString()}` : ''}>
      <b>{label}</b> {state}<span className="sr-only"> {Math.round(sla.pctUsed * 100)}% used</span>
      <span aria-hidden className="ml-0.5 h-1 w-3 overflow-hidden rounded bg-slate-300 dark:bg-slate-600"><span className="block h-full bg-current" style={{ width: `${Math.min(100, sla.pctUsed * 100)}%` }} /></span>
    </span>
  )
}
// Rich text is sanitised on every render path.
export const Html = ({ html }: { html: string }) => <div className="prose-sm" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html, { USE_PROFILES: { html: true } }) }} />
export const ago = (iso: string, now: string) => { const h = (Date.parse(now) - Date.parse(iso)) / 3600000; return h < 1 ? `${Math.max(1, Math.round(h * 60))}m ago` : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago` }

export const Logo = ({ className }: { className?: string }) => (
  <h1 className={clsx('flex items-center gap-2 text-2xl font-semibold', className)}><LifeBuoy className="text-blue-600" aria-hidden /> Resolve</h1>
)

/** "2026-12-14" -> "Dec 14, 2026" (read as UTC so the day never shifts); `short` drops the year for chart axes. */
export const fmtDay = (iso: string, short = false) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(short ? {} : { year: 'numeric' }), timeZone: 'UTC' })
