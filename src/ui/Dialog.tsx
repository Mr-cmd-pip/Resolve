import { useEffect, useId, useRef, type ReactNode } from 'react'

// Safari/WebKit does not focus a button when it is clicked, so document.activeElement is <body> when a dialog opens.
// Remember the last clicked control as the fallback place to return focus to.
let lastClicked: HTMLElement | null = null
if (typeof document !== 'undefined') document.addEventListener('click', (e) => { lastClicked = (e.target as Element).closest<HTMLElement>('button, a, select, input, [tabindex]') }, true)

/** Modal on the native <dialog>: focus is trapped, Escape closes, the page behind is inert, and focus returns to the opener. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const opener = useRef<HTMLElement | null>(lastClicked?.isConnected ? lastClicked : (document.activeElement as HTMLElement | null)) // a click (mouse or Enter/Space) is the most reliable record of the opener // captured at first render: later, focus is inside the dialog
  useEffect(() => {
    ref.current?.showModal()
    return () => { ref.current?.close(); const o = opener.current; setTimeout(() => { if (o?.isConnected) o.focus() }, 0) } // after the dialog is gone: WebKit re-fixes focus when a modal is removed
  }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }} onMouseDown={(e) => { if (e.target === ref.current) onClose() }}
      className="m-auto w-[min(32rem,92vw)] rounded-lg border border-slate-200 bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-900/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <h2 id={id} className="mb-3 text-base font-semibold">{title}</h2>
      {children}
    </dialog>
  )
}

export function ConfirmModal({ title, children, confirmLabel, dismissLabel = 'Cancel', danger, busy, error, onConfirm, onClose }: {
  title: string; children: ReactNode; confirmLabel: string; dismissLabel?: string; danger?: boolean; busy?: boolean; error?: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-3 text-sm">
        {children}
        {error && <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>{dismissLabel}</button>
          <button type="button" className={danger ? 'btn !bg-red-700 hover:!bg-red-800' : 'btn'} disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </Modal>
  )
}
