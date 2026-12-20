'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — ROOT error boundary. Replaces the ENTIRE
// document (own <html>/<body>); globals.css is not guaranteed
// here, so every style is inline. var(--erk-red) falls back to
// the Nothing red when the token sheet never loaded.
// ─────────────────────────────────────────────────────────────

const RED = 'var(--erk-red, #D71921)'
const FONT = "'Inter', -apple-system, 'Segoe UI', system-ui, sans-serif"

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const reload = () => window.location.reload()
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#0B0B0C', color: '#ffffff', fontFamily: FONT }}>
        <div
          style={{
            minHeight: '100dvh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 24,
            padding: 24,
            textAlign: 'center',
          }}
        >
          <span style={{ fontSize: 9, letterSpacing: '0.3em', color: 'rgba(255,255,255,0.4)' }}>
            [SYS::FAULT::ROOT]
          </span>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 900, letterSpacing: '0.3em' }}>
            SOMETHING BROKE
          </h1>
          <pre
            style={{
              maxWidth: 640,
              overflowX: 'auto',
              margin: 0,
              border: '1px solid rgba(215,25,33,0.4)',
              background: '#140708',
              color: RED,
              padding: '12px 16px',
              textAlign: 'left',
              fontSize: 11,
              lineHeight: 1.6,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              whiteSpace: 'pre-wrap',
            }}
          >
            {error?.message || 'UNKNOWN RUNTIME FAULT'}
          </pre>
          <div style={{ display: 'flex', gap: 12 }}>
            <button
              type="button"
              onClick={reload}
              style={{ fontSize: 9, letterSpacing: '0.25em', padding: '8px 16px', cursor: 'pointer', background: 'transparent', border: '1px solid rgba(255,255,255,0.3)', color: 'rgba(255,255,255,0.8)', fontFamily: FONT }}
            >
              RELOAD
            </button>
            <button
              type="button"
              onClick={reload}
              style={{ fontSize: 9, letterSpacing: '0.25em', padding: '8px 16px', cursor: 'pointer', background: 'transparent', border: `1px solid ${RED}`, color: RED, fontFamily: FONT }}
            >
              TRY AGAIN
            </button>
          </div>
        </div>
      </body>
    </html>
  )
}
