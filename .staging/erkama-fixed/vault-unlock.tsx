'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Vault unlock (SSSS-style key restore).
// Shown when the session cookie is valid but this device has no
// local vault: the sealed blob is unpacked client-side with the
// account password (PBKDF2-SHA256 · 310K · AES-256-GCM).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Lock } from 'lucide-react'
import { useErkama } from '@/lib/store'
import {
  DotRule,
  DotSwitch,
  ErkBadge,
  ErkButton,
  ErkInput,
  NDotText,
} from '@/components/ucxp/primitives'

export default function VaultUnlock() {
  const me = useErkama((s) => s.me)
  const pendingUnlock = useErkama((s) => s.pendingUnlock)
  const unlockVault = useErkama((s) => s.unlockVault)
  const logout = useErkama((s) => s.logout)

  const [password, setPassword] = React.useState('')
  const [rememberKeys, setRememberKeys] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const sealed = pendingUnlock !== null

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !password || !sealed) return
    setError(null)
    setBusy(true)
    try {
      await unlockVault({ password, rememberMe: rememberKeys })
      // Store flips phase → 'app' on success; nothing to do here.
    } catch {
      // unpackVault throws (OperationError) on wrong password / tampered blob.
      setError('SEALED BLOB REJECTED — WRONG PASSWORD')
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="dot-grid-bg flex min-h-dvh flex-col bg-erk-bg text-erk-fg">
      {/* top strip */}
      <header className="hairline-b flex items-center justify-between px-4 py-2.5 sm:px-6">
        <NDotText className="text-[9px] tracking-[0.22em] text-erk-dim" weight={400}>
          [SYS::ERKAMA_v1.0]
        </NDotText>
        <NDotText
          className="erk-blink text-[9px] tracking-[0.22em] text-erk-dim"
          weight={400}
        >
          [VAULT::SEALED]
        </NDotText>
      </header>

      {/* center */}
      <section className="relative flex flex-1 items-center justify-center px-4 py-10">
        <div className="relative w-full max-w-sm">
          {/* decorative glyph strips */}
          <span
            aria-hidden
            className="erk-blink pointer-events-none absolute -left-12 top-1/2 hidden h-24 w-[2px] -translate-y-1/2 bg-erk-glyph/60 shadow-[0_0_12px_var(--erk-shadow)] lg:block"
          />
          <span
            aria-hidden
            style={{ animationDelay: '0.55s' }}
            className="erk-blink pointer-events-none absolute -right-12 top-1/2 hidden h-24 w-[2px] -translate-y-1/2 bg-erk-glyph/60 shadow-[0_0_12px_var(--erk-shadow)] lg:block"
          />

          <div className="erk-fade-up border border-erk-line bg-erk-surface p-6">
            {/* title */}
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-erk-line bg-erk/5 text-erk">
                <Lock className="h-4 w-4" strokeWidth={1.5} />
              </span>
              <div className="min-w-0">
                <NDotText as="h1" weight={900} className="text-xl tracking-[0.2em] text-erk-bright">
                  VAULT LOCKED
                </NDotText>
                {me?.email ? (
                  <ErkBadge tone="outline" className="mt-1 max-w-[230px] truncate">
                    {me.email}
                  </ErkBadge>
                ) : (
                  <ErkBadge tone="red" className="mt-1">
                    IDENTITY UNKNOWN
                  </ErkBadge>
                )}
              </div>
            </div>

            <p className="mt-4 text-[12px] leading-relaxed text-erk-dim">
              Your encryption keys live in the encrypted vault sealed with your password.
              Enter it to restore your identity on this device.
            </p>

            <DotRule className="my-4" />

            <form onSubmit={onSubmit} noValidate className="space-y-4">
              <ErkInput
                label="VAULT PASSWORD"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="current-password"
                autoFocus
                disabled={busy || !sealed}
              />

              {/* remember keys */}
              <div className="flex items-start gap-3">
                <DotSwitch
                  checked={rememberKeys}
                  onChange={setRememberKeys}
                  disabled={busy}
                  label="Remember keys on this device"
                />
                <div>
                  <NDotText
                    className="block text-[10px] tracking-[0.18em] text-erk"
                    weight={700}
                  >
                    REMEMBER KEYS ON THIS DEVICE
                  </NDotText>
                  <p className="mt-0.5 text-[11px] leading-snug text-erk-dim">
                    Sealed into the local device vault · skip this screen next time
                  </p>
                </div>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="font-ndot border-l-2 border-erk-red bg-erk-red/10 px-3 py-2 text-[11px] tracking-[0.08em] text-erk-red"
                >
                  {error}
                </div>
              ) : null}

              {!sealed ? (
                <div className="font-ndot text-[10px] tracking-[0.14em] text-erk-dim">
                  NO SEALED BLOB IN SESSION — SIGN OUT AND SIGN IN AGAIN
                </div>
              ) : null}

              <ErkButton
                type="submit"
                variant="primary"
                size="lg"
                loading={busy}
                disabled={busy || !sealed || password.length === 0}
                className="w-full"
              >
                {busy ? 'DERIVING KEY [PBKDF2·310K]…' : 'UNSEAL VAULT'}
              </ErkButton>

              <ErkButton
                type="button"
                variant="ghost"
                size="md"
                onClick={() => void logout()}
                disabled={busy}
                className="w-full"
              >
                SIGN OUT INSTEAD
              </ErkButton>
            </form>
          </div>

          <p className="mt-4 text-center text-[10px] leading-relaxed text-erk-dim">
            PBKDF2-SHA256 · 310,000 ITERATIONS · AES-256-GCM — UNSEALING HAPPENS LOCALLY
          </p>
        </div>
      </section>

      {/* footer */}
      <footer className="hairline-t px-4 py-4 text-center">
        <NDotText className="block text-[10px] tracking-[0.14em] text-erk-dim" weight={400}>
          MADE BY THE UCXP PROJECT × GHOST PROJECT — KAYAN ERKAMA
        </NDotText>
        <NDotText className="mt-1 block text-[10px] tracking-[0.14em] text-erk-dim/60" weight={400}>
          OLED // NOTHING OS INSPIRED
        </NDotText>
      </footer>
    </main>
  )
}
