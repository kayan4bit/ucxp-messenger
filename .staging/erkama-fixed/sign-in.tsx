'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — Sign in / Create account gate
// (the hero screen). Register generates the ECDH/ECDSA identity
// keypair locally (inside the store) — plaintext keys never leave
// this device unencrypted; only the sealed vault blob reaches the
// server. Sign-in accepts the public @username OR the private email.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Moon, ShieldCheck, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useErkama } from '@/lib/store'
import {
  DotSwitch,
  ErkBadge,
  ErkButton,
  ErkInput,
  NDotText,
} from '@/components/ucxp/primitives'

type Mode = 'signin' | 'register'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** 7×7 dot-matrix glyph — a blocky "E." with one Nothing-red accent dot. */
const GLYPH_ROWS: readonly string[] = [
  '1111111',
  '1000000',
  '1000000',
  '1111100',
  '1000000',
  '1000000',
  '1111112',
]

function DotMatrixLogo() {
  const cells = GLYPH_ROWS.flatMap((row, r) =>
    row.split('').map((ch, c) => ({ id: `${r}:${c}`, on: ch === '1', red: ch === '2' })),
  )
  return (
    <div
      role="img"
      aria-label="ERKAMA glyph"
      className="grid grid-cols-7 gap-[3px] drop-shadow-[0_0_10px_var(--erk-shadow)]"
    >
      {cells.map((cell) => (
        <span
          key={cell.id}
          className={
            cell.red
              ? 'h-[3px] w-[3px] bg-erk-red shadow-[0_0_6px_rgba(215,25,33,0.9)]'
              : cell.on
                ? 'h-[3px] w-[3px] bg-erk-glyph'
                : 'h-[3px] w-[3px] bg-erk/15'
          }
        />
      ))}
    </div>
  )
}

/** Light/dark switch — Nothing OS square hairline button. */
function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = React.useState(false)
  React.useEffect(() => setMounted(true), [])

  // Render a placeholder until mounted to avoid a hydration mismatch.
  if (!mounted) {
    return <span aria-hidden className="hairline block h-8 w-8" />
  }

  const isDark = resolvedTheme === 'dark'
  return (
    <button
      type="button"
      aria-label="Toggle theme"
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      className="hairline grid h-8 w-8 place-items-center text-erk-dim transition-colors hover:text-erk"
    >
      {isDark ? (
        <Sun className="h-4 w-4" strokeWidth={1.5} />
      ) : (
        <Moon className="h-4 w-4" strokeWidth={1.5} />
      )}
    </button>
  )
}

function useGreeting(): string {
  // Mounted-guard: compute after hydration so SSR/CSR markup matches.
  const [greeting, setGreeting] = React.useState('')
  React.useEffect(() => {
    const h = new Date().getHours()
    setGreeting(
      h >= 5 && h <= 11
        ? 'GOOD MORNING'
        : h >= 12 && h <= 17
          ? 'GOOD AFTERNOON'
          : h >= 18 && h <= 22
            ? 'GOOD EVENING'
            : 'LATE SHIFT DETECTED',
    )
  }, [])
  return greeting
}

export default function SignIn() {
  const login = useErkama((s) => s.login)
  const register = useErkama((s) => s.register)
  const pushToast = useErkama((s) => s.pushToast)

  const [mode, setMode] = React.useState<Mode>('signin')
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [displayName, setDisplayName] = React.useState('')
  const [rememberMe, setRememberMe] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const greeting = useGreeting()

  function switchMode(next: Mode) {
    if (busy) return
    setMode(next)
    setError(null)
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setError(null)

    const mail = email.trim().toLowerCase()
    const name = displayName.trim()

    if (mode === 'register') {
      if (name.length < 1 || name.length > 32) {
        setError('DISPLAY NAME MUST BE 1–32 CHARACTERS')
        return
      }
      // EMAIL IS OPTIONAL — username-only accounts are first-class.
      if (mail && !EMAIL_RE.test(mail)) {
        setError('OPTIONAL EMAIL MUST BE VALID — OR LEAVE IT EMPTY')
        return
      }
      if (password.length < 8) {
        setError('PASSWORD MUST BE AT LEAST 8 CHARACTERS')
        return
      }
    } else if (!mail || !password) {
      setError('ENTER USERNAME / EMAIL AND PASSWORD')
      return
    }

    setBusy(true)
    try {
      if (mode === 'register') {
        // Keypair generation + vault sealing happen inside the store.
        await register({ displayName: name, email: mail || undefined, password, rememberMe })
        pushToast('ok', 'IDENTITY FORGED — WELCOME TO THE GRID')
      } else {
        await login({ email: mail, password, rememberMe })
        pushToast('ok', `WELCOME BACK, ${(useErkama.getState().me?.displayName ?? 'USER').toUpperCase()}`)
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : mode === 'register'
            ? 'REGISTRATION FAILED'
            : 'SIGN IN FAILED',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="dot-grid-bg flex min-h-dvh flex-col bg-erk-bg text-erk-fg">
      {/* top strip */}
      <header className="hairline-b flex items-center justify-between px-4 py-2.5 sm:px-6">
        <NDotText className="text-[9px] tracking-[0.22em] text-erk-dim" weight={400}>
          [SYS::UCXP_v2.0_BETA]
        </NDotText>
        <div className="flex items-center gap-3">
          <NDotText
            className="erk-blink text-[9px] tracking-[0.22em] text-erk-dim"
            weight={400}
          >
            [E2EE::ACTIVE]
          </NDotText>
          <ThemeToggle />
        </div>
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

          {/* logo */}
          <div className="erk-fade-up flex flex-col items-center">
            <DotMatrixLogo />
            <NDotText
              as="h1"
              weight={900}
              className="mt-5 text-4xl tracking-[0.35em] text-erk-bright"
            >
              UCXP
            </NDotText>
            <p className="mt-2 text-center text-xs text-erk-dim">
              {greeting ? `${greeting} · ZERO-TRUST · END-TO-END ENCRYPTED MESSENGER` : 'ZERO-TRUST · END-TO-END ENCRYPTED MESSENGER'}
            </p>
            <p className="mt-1 text-center font-ndot text-[9px] tracking-[0.2em] text-erk-dim/70">
              UCXP MESSENGER BY KAYAN ERKAMA
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
              <ErkBadge tone="dim">OLM::X3DH</ErkBadge>
              <ErkBadge tone="dim">MEGOLM::RATCHET</ErkBadge>
              <ErkBadge tone="dim">SAS::EMOJI</ErkBadge>
              <ErkBadge tone="red">WRTC::E2EE_CALLS</ErkBadge>
            </div>
          </div>

          {/* auth card */}
          <div className="erk-fade-up mt-7 border border-erk-line bg-erk-surface p-6">
            {/* mode tabs */}
            <div className="grid grid-cols-2 border border-erk-line">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                disabled={busy}
                className={
                  'font-ndot h-9 text-[10px] tracking-[0.16em] transition-colors disabled:cursor-not-allowed ' +
                  (mode === 'signin'
                    ? 'bg-erk-invert text-erk-invert-fg'
                    : 'text-erk-dim hover:bg-erk/5 hover:text-erk')
                }
              >
                SIGN IN
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                disabled={busy}
                className={
                  'font-ndot h-9 border-l border-erk-line text-[10px] tracking-[0.16em] transition-colors disabled:cursor-not-allowed ' +
                  (mode === 'register'
                    ? 'bg-erk-invert text-erk-invert-fg'
                    : 'text-erk-dim hover:bg-erk/5 hover:text-erk')
                }
              >
                CREATE ACCOUNT
              </button>
            </div>

            <form onSubmit={onSubmit} noValidate className="mt-5 space-y-4">
              {mode === 'register' ? (
                <ErkInput
                  label="DISPLAY NAME"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="KAYAN"
                  maxLength={32}
                  autoComplete="nickname"
                  spellCheck={false}
                  disabled={busy}
                />
              ) : null}

              <ErkInput
                label={mode === 'register' ? 'EMAIL — OPTIONAL · PRIVATE SIGN-IN ALIAS' : 'USERNAME OR EMAIL'}
                type={mode === 'register' ? 'text' : 'text'}
                inputMode={mode === 'register' ? 'email' : undefined}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'register' ? 'OPTIONAL — SIGN IN WITH YOUR @HANDLE' : '@handle or you@private.mail'}
                autoComplete={mode === 'register' ? 'email' : 'username'}
                spellCheck={false}
                disabled={busy}
              />

              <ErkInput
                label="PASSWORD"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                disabled={busy}
              />

              {/* remember me */}
              <div className="flex items-start gap-3 pt-1">
                <DotSwitch
                  checked={rememberMe}
                  onChange={setRememberMe}
                  disabled={busy}
                  label="Remember me on this device"
                />
                <div>
                  <NDotText
                    className="block text-[10px] tracking-[0.18em] text-erk"
                    weight={700}
                  >
                    REMEMBER ME ON THIS DEVICE
                  </NDotText>
                  <p className="mt-0.5 text-[11px] leading-snug text-erk-dim">
                    Keys sealed in device vault · 30-day session
                  </p>
                </div>
              </div>

              <p className="text-[10px] leading-snug text-erk-dim">
                Forgotten passwords CANNOT be recovered — the E2EE vault is
                sealed by it. No resets, ever. ZERO ACCESS without your
                password: not for us, not for anyone.
              </p>

              {error ? (
                <div
                  role="alert"
                  className="font-ndot border-l-2 border-erk-red bg-erk-red/10 px-3 py-2 text-[11px] tracking-[0.08em] text-erk-red"
                >
                  {error}
                </div>
              ) : null}

              <ErkButton
                type="submit"
                variant="primary"
                size="lg"
                loading={busy}
                disabled={busy}
                className="w-full"
              >
                {busy
                  ? mode === 'register'
                    ? 'GENERATING KEYPAIR…'
                    : 'AUTHENTICATING…'
                  : mode === 'register'
                    ? 'GENERATE IDENTITY & ENTER'
                    : 'ENTER THE GRID'}
              </ErkButton>
            </form>
          </div>

          <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[10px] leading-relaxed text-erk-dim">
            <ShieldCheck className="h-3 w-3 shrink-0" strokeWidth={1.5} />
            <span>NO SERVER-SIDE PLAINTEXT · KEYS NEVER LEAVE YOUR DEVICE UNENCRYPTED</span>
          </p>
          <p className="mt-2 text-center text-[10px] leading-relaxed text-erk-dim/80">
            ACCOUNTS ARE PERMANENT — EVERY REGISTRATION SENDS A DATABASE SIGNAL, SO YOUR
            USERNAME, PASSWORD AND KEYS SURVIVE UPDATES AND REMOVALS. BUILT FOR WHOLE SCHOOLS.
          </p>
        </div>
      </section>

      {/* footer */}
      <footer className="hairline-t px-4 py-4 text-center">
        <NDotText className="block text-[10px] tracking-[0.14em] text-erk-dim" weight={400}>
          MADE BY THE UCXP PROJECT × GHOST PROJECT — KAYAN ERKAMA
        </NDotText>
        <NDotText className="mt-1 block text-[10px] tracking-[0.14em] text-erk-dim/60" weight={400}>
          BETA — USE AT OWN RISK · OLED · NOTHING OS INSPIRED
        </NDotText>
      </footer>
    </main>
  )
}
