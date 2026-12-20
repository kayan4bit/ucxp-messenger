'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Toast stack.
// Bottom-centered dot-matrix status blips. Click to dismiss.
// ok → white square, info → dim square, error → Nothing Red.
// ─────────────────────────────────────────────────────────────

import { useErkama } from '@/lib/store'

export default function ErToasts() {
  const toasts = useErkama((s) => s.toasts)
  const dismissToast = useErkama((s) => s.dismissToast)

  // AUDIT C4-F12: errors must interrupt (assertive), not whisper (polite);
  // ok/info stay polite. The stack keeps its click-to-dismiss behavior.
  const hasError = toasts.some((t) => t.kind === 'error')

  return (
    <div
      className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] left-1/2 z-[95] flex w-full max-w-sm -translate-x-1/2 flex-col items-center gap-2 px-4"
      role="status"
      aria-live={hasError ? 'assertive' : 'polite'}
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismissToast(t.id)}
          aria-label={'Dismiss: ' + t.text}
          className="erk-fade-up flex w-full items-center gap-3 border border-erk-line bg-erk-surface px-4 py-2.5 text-left transition-colors hover:bg-erk/10"
        >
          <span
            className={
              'h-[3px] w-[3px] shrink-0 ' +
              (t.kind === 'ok'
                ? 'bg-erk-bright'
                : t.kind === 'error'
                  ? 'bg-erk-red'
                  : 'bg-erk-dim')
            }
          />
          <span
            className={
              'font-ndot text-[10px] uppercase tracking-[0.14em] ' +
              (t.kind === 'error' ? 'text-erk-red' : 'text-erk')
            }
          >
            {t.text}
          </span>
        </button>
      ))}
    </div>
  )
}
