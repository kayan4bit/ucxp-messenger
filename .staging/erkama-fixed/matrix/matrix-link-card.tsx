'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Matrix link card + status badge
// Link an EXISTING Matrix account (any homeserver) or REGISTER a
// fresh one on homeservers with open registration. The bridge on
// :3006 performs the real m.login.password flow and owns the
// access token; the browser only ever receives the bridgeToken.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { NDotText, ErkButton, ErkInput, DotSpinner } from '@/components/ucxp/primitives'
import { useMatrixStore } from '@/lib/matrix-store'
import { ShieldCheck } from 'lucide-react'

// ── MatrixStatusBadge — tiny ndot pill for the sync state ────
export function MatrixStatusBadge({ syncState }: { syncState?: string | null }) {
  const storeState = useMatrixStore((s) => s.status?.syncState ?? null)
  const state = syncState !== undefined ? syncState : storeState

  let label = 'OFFLINE'
  let cls = 'border border-erk-line bg-erk-surface text-erk-dim'
  let pulse = false
  if (state === 'syncing') {
    label = 'SYNCING'
    cls = 'border border-erk-line bg-erk-raised text-erk'
    pulse = true
  } else if (state === 'error') {
    label = 'SYNC ERROR'
    cls = 'bg-erk-red text-white border border-transparent'
  } else if (state === 'stopped' || state === null || state === 'initial') {
    label = 'INIT'
    cls = 'border border-erk-line bg-erk-surface text-erk-dim'
  } else {
    // healthy / live
    label = 'LIVE'
    cls = 'bg-erk-invert text-erk-invert-fg border border-transparent'
  }

  return (
    <span
      className={`font-ndot inline-flex items-center gap-1.5 whitespace-nowrap px-1.5 py-[1px] text-[9px] leading-[14px] tracking-[0.12em] ${cls}`}
      role="status"
      aria-label={`Matrix sync state: ${label}`}
    >
      {pulse ? <span className="erk-blink inline-block h-[5px] w-[5px] bg-current" /> : null}
      {label}
    </span>
  )
}

// ── MatrixLinkCard — connect a real Matrix account ───────────
export function MatrixLinkCard() {
  const link = useMatrixStore((s) => s.link)
  const busy = useMatrixStore((s) => s.busy)
  const error = useMatrixStore((s) => s.error)
  const clearError = useMatrixStore((s) => s.clearError)

  const [tab, setTab] = React.useState<'link' | 'register'>('link')
  const [homeserver, setHomeserver] = React.useState('https://matrix.org')
  const [customServer, setCustomServer] = React.useState(false)
  const [username, setUsername] = React.useState('')
  const [password, setPassword] = React.useState('')

  const isRegister = tab === 'register'

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    clearError()
    await link({
      homeserverUrl: customServer ? homeserver : 'https://matrix.org',
      username: username.trim(),
      password,
    })
    setPassword('')
  }

  return (
    <div className="hairline bg-erk-surface p-4 erk-fade-up sm:p-6" data-testid="matrix-link-card">
      <div className="mb-1 flex items-center justify-between gap-2">
        <NDotText className="text-[11px] tracking-[0.28em] text-erk-dim" weight={700}>
          [FEDERATION::MATRIX]
        </NDotText>
        <ShieldCheck size={14} className="text-erk-dim" aria-hidden />
      </div>
      <NDotText as="h3" className="text-[16px] text-erk-bright" weight={900}>
        {isRegister ? 'CREATE MATRIX ACCOUNT' : 'LINK MATRIX ACCOUNT'}
      </NDotText>
      <p className="mt-1 text-[12px] leading-snug text-erk-dim">
        {isRegister
          ? 'REGISTER A FRESH IDENTITY ON A HOMESERVER WITH OPEN REGISTRATION.'
          : 'SIGN IN WITH A REAL MATRIX ID. OLM/MEGOLM KEYS STAY IN THE BRIDGE.'}
      </p>

      {/* tab switch */}
      <div className="mt-4 flex" role="tablist" aria-label="Matrix link mode">
        {(['link', 'register'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => {
              setTab(t)
              clearError()
            }}
            className={`font-ndot h-8 flex-1 border border-transparent text-[10px] tracking-[0.18em] transition-colors ${
              tab === t
                ? 'border-erk-line bg-erk-raised text-erk-bright'
                : 'text-erk-dim hover:text-erk'
            }`}
          >
            {t === 'link' ? 'LINK EXISTING' : 'CREATE NEW ACCOUNT'}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="mt-4 space-y-3">
        {/* homeserver quick-pick */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCustomServer(false)}
            className={`font-ndot h-6 px-2 text-[9px] tracking-[0.14em] hairline transition-colors ${
              !customServer ? 'bg-erk-invert text-erk-invert-fg' : 'text-erk-dim hover:text-erk'
            }`}
          >
            MATRIX.ORG
          </button>
          <button
            type="button"
            onClick={() => setCustomServer(true)}
            className={`font-ndot h-6 px-2 text-[9px] tracking-[0.14em] hairline transition-colors ${
              customServer ? 'bg-erk-invert text-erk-invert-fg' : 'text-erk-dim hover:text-erk'
            }`}
          >
            CUSTOM
          </button>
        </div>
        {customServer ? (
          <ErkInput
            label="[HOMESERVER URL]"
            value={homeserver}
            onChange={(e) => setHomeserver(e.target.value)}
            placeholder="https://matrix.example.org"
            autoComplete="url"
            spellCheck={false}
          />
        ) : null}

        <ErkInput
          label="[MATRIX USERNAME]"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="kayan or @kayan:matrix.org"
          autoComplete="username"
          spellCheck={false}
          required
        />
        <ErkInput
          label="[PASSWORD]"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••••"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          required
        />

        {error ? (
          <div className="hairline bg-erk-surface px-3 py-2" role="alert">
            <span className="font-ndot text-[10px] tracking-[0.14em] text-erk-red">{error}</span>
          </div>
        ) : null}

        <ErkButton
          type="submit"
          variant="primary"
          size="md"
          className="w-full"
          loading={busy}
          disabled={busy || !username.trim() || !password}
        >
          {isRegister ? 'REGISTER' : 'CONNECT'}
        </ErkButton>

        {busy ? (
          <div className="flex items-center justify-center gap-2 text-erk-dim">
            <DotSpinner />
            <span className="font-ndot text-[9px] tracking-[0.2em]">NEGOTIATING WITH HOMESERVER…</span>
          </div>
        ) : null}
      </form>
    </div>
  )
}
