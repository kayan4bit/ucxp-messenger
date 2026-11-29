'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — Sign in / Create account gate
// (the hero screen, in the owner's design language: editorial
// greeting on flowing silk, white glass auth card, accent CTA).
// Register generates the ECDH/ECDSA identity keypair locally
// (inside the store) — plaintext keys never leave this device
// unencrypted; only the sealed vault blob reaches the server.
// Sign-in accepts the public @username OR the private email.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { LockKeyhole, MessagesSquare, ShieldCheck, Video, X } from 'lucide-react'
import { motion } from 'framer-motion'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import {
  DotSwitch,
  ErkButton,
  ErkInput,
} from '@/components/ucxp/primitives'
import LinkQrPanel from '@/components/ucxp/link-qr-panel'
import { AmbientBackground, Sheen, useSpecular } from '@/components/glass/glass'
import { SilkGlassTopBar } from '@/components/ucxp/auth-chrome'

type Mode = 'signin' | 'register' | 'link'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function useGreeting(): string {
  // Mounted-guard: compute after hydration so SSR/CSR markup matches.
  const { t } = useI18n()
  const [greeting, setGreeting] = React.useState('')
  React.useEffect(() => {
    const h = new Date().getHours()
    setGreeting(
      h >= 5 && h <= 11
        ? t('auth.morning')
        : h >= 12 && h <= 17
          ? t('auth.afternoon')
          : h >= 18 && h <= 22
            ? t('auth.evening')
            : t('auth.lateShift'),
    )
  }, [t])
  return greeting
}

/** Liquid Glass auth card — floating translucent panel with cursor-
 *  reactive specular light and a spring entrance. */
function GlassAuthCard({ children }: { children: React.ReactNode }) {
  const spec = useSpecular()
  return (
    <motion.div
      initial={{ opacity: 0, y: 22, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 300, damping: 26 }}
      className="lg-panel mt-7 p-5 sm:p-6"
      {...spec}
    >
      <Sheen />
      <div className="relative z-[1]">{children}</div>
    </motion.div>
  )
}

export default function SignIn({ notice }: { notice?: string }) {
  const login = useErkama((s) => s.login)
  const register = useErkama((s) => s.register)
  const pushToast = useErkama((s) => s.pushToast)
  const { t } = useI18n()
  // C3-F7 — dismissible stale-session banner (text supplied by the shell).
  const [noticeDismissed, setNoticeDismissed] = React.useState(false)

  const [mode, setMode] = React.useState<Mode>('signin')
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [displayName, setDisplayName] = React.useState('')
  const [handle, setHandle] = React.useState('')
  const [rememberMe, setRememberMe] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const greeting = useGreeting()
  const liveStats = useErkama((s) => s.liveStats)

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
    let explicitHandle = ''

    if (mode === 'register') {
      if (name.length < 1 || name.length > 32) {
        setError(t('auth.errorNameLength'))
        return
      }
      // PUBLIC HANDLE — optional but EXPLICIT: the user sees and types the
      // exact @handle they will sign in with (auto-slug truncation burned
      // real users before — an explicit field ends the guessing).
      const cleanHandle = handle.trim().toLowerCase().replace(/^@/, '')
      if (cleanHandle && !/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
        setError(t('auth.errorHandleInvalid'))
        return
      }
      // EMAIL IS OPTIONAL — username-only accounts are first-class.
      if (mail && !EMAIL_RE.test(mail)) {
        setError(t('auth.errorEmailInvalid'))
        return
      }
      if (password.length < 8) {
        setError(t('auth.errorPasswordShort'))
        return
      }
      explicitHandle = cleanHandle
    } else if (!mail || !password) {
      setError(t('auth.errorMissingFields'))
      return
    }

    setBusy(true)
    try {
      if (mode === 'register') {
        // Keypair generation + vault sealing happen inside the store.
        await register({
          displayName: name,
          email: mail || undefined,
          username: explicitHandle || undefined,
          password,
          rememberMe,
        })
        const assigned = useErkama.getState().me?.username
        pushToast(
          'ok',
          assigned
            ? t('auth.identityForgedHandle', { handle: assigned })
            : t('auth.identityForged'),
        )
      } else {
        await login({ email: mail, password, rememberMe })
        pushToast(
          'ok',
          t('auth.welcomeBack', {
            name: (useErkama.getState().me?.displayName ?? 'USER').toUpperCase(),
          }),
        )
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : mode === 'register'
            ? t('auth.registerFailed')
            : t('auth.signInFailed'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden bg-erk-bg text-erk-fg">
      {/* SILK + LIQUID GLASS — ambient depth behind the auth surface */}
      <AmbientBackground />

      <SilkGlassTopBar />

      {/* center */}
      <section className="relative z-[1] flex flex-1 items-center justify-center px-4 py-8 sm:px-6">
        <div className="relative w-full max-w-md">
          {/* editorial greeting — the owner's Figma voice */}
          <div className="erk-fade-up text-center">
            <p className="lg-hero-eyebrow">{t('gate.heroEyebrow')}</p>
            <h1 className="lg-hero-title-sm mt-3.5" style={{ textTransform: 'capitalize' }}>
              {greeting || t('brand.tagline')}
            </h1>
            <p className="lg-hero-title-sm mt-1 text-erk-fg">
              {t('gate.heroLine2')}
            </p>
            {liveStats ? (
              <div className="mt-4 flex items-center justify-center">
                <span className="lg-chip inline-flex items-center gap-2 rounded-full px-3.5 py-1.5">
                  <span
                    aria-hidden
                    className={`erk-blink inline-block h-1.5 w-1.5 rounded-full ${
                      liveStats.online > 0 ? 'bg-erk-ok' : 'bg-erk-dim/50'
                    }`}
                  />
                  <span className="text-[10px] font-semibold tracking-[0.14em] text-erk-dim">
                    {t('auth.liveCount', {
                      registered: liveStats.registered,
                      online: liveStats.online,
                    })}
                  </span>
                </span>
              </div>
            ) : null}
          </div>

          {/* C3-F7 — stale-session notice: shown when the device still holds
              a vault marker but boot landed on auth (session expired 401). */}
          {notice && !noticeDismissed ? (
            <div
              role="alert"
              className="erk-fade-up mt-5 flex items-start justify-between gap-3 rounded-2xl border border-erk-red/40 bg-erk-red/10 px-4 py-3"
            >
              <p className="text-[12px] font-medium leading-relaxed text-erk-red">{notice}</p>
              <button
                type="button"
                onClick={() => setNoticeDismissed(true)}
                aria-label="Dismiss session notice"
                title="Dismiss"
                className="shrink-0 text-erk-dim transition-colors hover:text-erk"
              >
                <X size={14} />
              </button>
            </div>
          ) : null}

          {/* auth card — floating Liquid Glass panel */}
          <GlassAuthCard>
            {/* mode tabs — glass segmented control with spring pill */}
            <div className="lg-segment grid grid-cols-3 rounded-full p-1">
              {([
                ['signin', t('auth.signInTab')],
                ['register', t('auth.registerTab')],
                ['link', t('link.tab')],
              ] as const).map(([id, label]) => mode === id ? (
                <button
                  key={id}
                  type="button"
                  onClick={() => switchMode(id as Mode)}
                  disabled={busy}
                  className="relative h-9 rounded-full text-[11px] font-semibold text-erk-bright disabled:cursor-not-allowed"
                >
                  <motion.span
                    layoutId="lg-auth-pill"
                    className="lg-segment-pill absolute inset-0 rounded-full"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                  <span className="relative z-[1]">{label}</span>
                </button>
              ) : (
                <button
                  key={id}
                  type="button"
                  onClick={() => switchMode(id as Mode)}
                  disabled={busy}
                  className="h-9 rounded-full text-[11px] font-semibold text-erk/70 transition-colors hover:text-erk disabled:cursor-not-allowed"
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === 'link' ? (
              <div className="mt-5">
                <LinkQrPanel />
              </div>
            ) : (
            <form onSubmit={onSubmit} noValidate className="mt-5 space-y-4">
              {mode === 'register' ? (
                <ErkInput
                  label={t('auth.displayName')}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="KAYAN"
                  maxLength={32}
                  autoComplete="nickname"
                  spellCheck={false}
                  disabled={busy}
                />
              ) : null}

              {mode === 'register' ? (
                <ErkInput
                  label={t('auth.handleOptional')}
                  type="text"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value.toLowerCase())}
                  placeholder={t('auth.handlePlaceholder')}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={24}
                  disabled={busy}
                />
              ) : null}

              <ErkInput
                label={mode === 'register' ? t('auth.emailOptional') : t('auth.usernameOrEmail')}
                type="text"
                inputMode={mode === 'register' ? 'email' : undefined}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={
                  mode === 'register' ? t('auth.emailOptionalPlaceholder') : t('auth.identifierPlaceholder')
                }
                autoComplete={mode === 'register' ? 'email' : 'username'}
                spellCheck={false}
                disabled={busy}
              />

              <ErkInput
                label={t('auth.password')}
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
                  label={t('auth.rememberMe')}
                />
                <div>
                  <span className="block text-[12px] font-medium text-erk">
                    {t('auth.rememberMe')}
                  </span>
                  <p className="mt-0.5 text-[11px] leading-snug text-erk-dim">
                    {t('auth.rememberMeHint')}
                  </p>
                </div>
              </div>

              <p className="text-[11px] leading-snug text-erk-dim">{t('auth.zeroAccessWarning')}</p>

              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border-l-2 border-erk-red bg-erk-red/10 px-3.5 py-2.5 text-[12px] font-medium leading-relaxed text-erk-red"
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
                className="lg-cta h-12 w-full py-4 text-[13px] font-bold tracking-[0.1em]"
              >
                {busy
                  ? mode === 'register'
                    ? t('auth.generatingKeypair')
                    : t('auth.authenticating')
                  : mode === 'register'
                    ? t('auth.registerSubmit')
                    : t('auth.signInSubmit')}
              </ErkButton>
            </form>
            )}
          </GlassAuthCard>

          {/* feature trio — the Figma trust row */}
          <div className="erk-fade-up mt-5 grid grid-cols-3 gap-2.5">
            {([
              [MessagesSquare, t('brand.tagline')],
              [LockKeyhole, t('auth.noServerPlaintext')],
              [Video, t('auth.betaFooter')],
            ] as const).map(([Icon, label], i) => (
              <div
                key={i}
                className="lg-chip flex flex-col items-center gap-1.5 rounded-2xl px-2 py-3 text-center"
                title={label}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-erk-accent" strokeWidth={1.6} />
                <span className="line-clamp-2 text-[9px] font-medium leading-tight text-erk-dim">
                  {label}
                </span>
              </div>
            ))}
          </div>

          <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] leading-relaxed text-erk-dim">
            <ShieldCheck className="h-3 w-3 shrink-0" strokeWidth={1.5} />
            <span>{t('auth.noServerPlaintext')}</span>
          </p>
          <p className="mt-2 text-center text-[10px] leading-relaxed text-erk-dim/80">
            {t('auth.accountsPermanent')}
          </p>
        </div>
      </section>

      {/* footer */}
      <footer className="relative z-[1] px-4 py-4 text-center">
        <p className="text-[9px] tracking-[0.18em] text-erk-dim">{t('brand.credits')}</p>
        <p className="mt-1 text-[9px] tracking-[0.14em] text-erk-dim/60">
          {t('auth.betaFooter')}
        </p>
      </footer>
    </main>
  )
}
