import { Component, type ReactNode } from 'react'

/** Last line of defence: a render error shows a recoverable screen instead of a blank page. Details go to the console only (no data in the UI). */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: unknown) { console.error('Unhandled UI error', error) }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">The page hit an unexpected error. Your tickets are safe; nothing was lost.</p>
        <button className="btn mt-4" onClick={() => location.reload()}>Reload the app</button>
      </main>
    )
  }
}
