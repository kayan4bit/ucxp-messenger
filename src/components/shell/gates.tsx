'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — gate screens (boot · sign-in · vault unlock
// · beta gate · banned · end-of-life), rebuilt in the exact
// Figma design language: silk wallpaper, white glass card,
// Inter, blue accent. All store wiring preserved from the
// original implementation (register/login/unlockVault).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { AlertTriangle, ArrowRight, Eye, EyeOff, Lock, ShieldCheck, Sparkles } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { api, ApiError } from '@/lib/api'
import { useI18n } from '@/lib/i18n'
import { Avatar, Wallpaper, Slider, Toggle } from './chrome'
import LinkQrPanel from './link-qr'
import Link from 'next/link'
import {
  AuthAlert,
  AuthField,
  AuthShell,
  AuthSubmit,
  authInput,
  authStyles,
} from '@/components/marketing/auth-shell'

/* ═══════════════ sign-in error translation ═══════════════
 * The server speaks in loud caps (INVALID CREDENTIALS, RATE
 * LIMITED…) — translate the machine verdicts a human can act on
 * into guidance, keep everything else verbatim so real failures
 * are never hidden behind a softer message. */
function friendlyAuthError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      if (/login-ip/i.test(err.message))
        return 'Too many attempts from this network — wait 15 minutes and try again.'
      if (/register/i.test(err.message)) return 'Too many sign-ups from this network — try again in an hour.'
      return 'Too many attempts — wait a few minutes and try again.'
    }
    if (err.status === 423)
      return 'Account temporarily locked after 5 failed attempts. All sessions were shut down for safety — wait 15 minutes, then try again (or reset with your recovery phrase).'
    if (err.status === 401 || /INVALID CREDENTIALS/i.test(err.message))
      return 'Wrong username or password. Check the handle (@name) and password, or use “Forgot password” with your recovery phrase.'
    if (err.status === 403 && /CROSS-ORIGIN/i.test(err.message))
      return 'Blocked by the browser (cross-origin). Open the app directly at ucxpmessenger-67kj.zai-ai.site and try again.'
    return err.message
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}


/* ═══════════════════════ boot splash ═══════════════════════ */

export function BootSplash() {
  const { t } = useI18n()
  const bootError = useErkama((s) => s.bootError)
  const boot = useErkama((s) => s.boot)
  return (
    <div className="ucxp-boot">
      <Wallpaper />
      <div className="ucxp-boot-word">
        <span className="ucxp-boot-word-main">ucxp</span>
        <span className="ucxp-boot-word-sub">Messenger</span>
      </div>
      <div className="ucxp-boot-dots" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      {bootError ? (
        <div className="ucxp-gate-card" style={{ maxWidth: 420, padding: '22px 26px' }}>
          <p style={{ fontSize: 14, color: 'var(--red)', fontWeight: 600, textAlign: 'center' }}>
            {bootError}
          </p>
          <button
            type="button"
            className="ucxp-cta"
            style={{ marginTop: 16, width: '100%' }}
            onClick={() => {
              useErkama.setState({ bootError: null, phase: 'boot' })
              void boot()
            }}
          >
            {t('boot.retry')}
          </button>
        </div>
      ) : (
        <p className="ucxp-boot-status">{t('boot.establishing')}</p>
      )}
    </div>
  )
}

/* ═══════════════════════ sign in / register / link ═══════════════════════ */

type Mode = 'signin' | 'register' | 'link'

function useGreeting(): string {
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

export function SignIn({ notice, initialMode }: { notice?: string; initialMode?: Mode }) {
  const login = useErkama((s) => s.login)
  const register = useErkama((s) => s.register)
  const pushToast = useErkama((s) => s.pushToast)
  const liveStats = useErkama((s) => s.liveStats)
  // ── TOTP 2FA step — the password stage succeeded; the server is waiting
  // for the 6-digit authenticator code (120-second single-use loginToken).
  const totpPending = useErkama((s) => s.totpPending)
  const verifyTotpLogin = useErkama((s) => s.verifyTotpLogin)
  const { t } = useI18n()

  const [mode, setMode] = React.useState<Mode>(initialMode ?? 'signin')
  const [password, setPassword] = React.useState('')
  const [showPassword, setShowPassword] = React.useState(false)
  const [capsOn, setCapsOn] = React.useState(false)
  const [displayName, setDisplayName] = React.useState('')
  const [handle, setHandle] = React.useState('')
  const [rememberMe, setRememberMe] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [noticeDismissed, setNoticeDismissed] = React.useState(false)
  const [totpCode, setTotpCode] = React.useState('')
  const greeting = useGreeting()
  // ── ZERO-KNOWLEDGE RESET state ──
  const resetRequest = useErkama((s) => s.resetRequest)
  const resetConfirm = useErkama((s) => s.resetConfirm)
  const [resetOpen, setResetOpen] = React.useState(false)
  const [resetStep, setResetStep] = React.useState<'identify' | 'prove' | 'set'>('identify')
  const [resetPhrase, setResetPhrase] = React.useState('')
  const [resetToken, setResetToken] = React.useState('')
  const [resetWrap, setResetWrap] = React.useState<{ blob: string; salt: string } | null>(null)
  const [resetPw, setResetPw] = React.useState('')

  function switchMode(next: Mode) {
    if (busy) return
    setMode(next)
    setError(null)
  }

  function closeReset() {
    if (busy) return
    setResetOpen(false)
    setResetStep('identify')
    setResetPhrase('')
    setResetToken('')
    setResetWrap(null)
    setResetPw('')
    setError(null)
  }

  async function beginReset() {
    if (!handle.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const uname = handle.trim().toLowerCase().replace(/^@/, '')
      const st = await api.recoveryStatus(uname)
      if (!st.hasRecovery || !st.verifierSalt || !st.wrapSalt) {
        setError(t('auth.resetNoKit'))
        return
      }
      setResetOpen(true)
      setResetStep('prove')
    } catch {
      setError(t('auth.resetNoKit'))
    } finally {
      setBusy(false)
    }
  }

  async function proveReset() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await resetRequest(handle, resetPhrase)
      setResetToken(res.token)
      setResetWrap({ blob: res.wrapBlob, salt: res.wrapSalt })
      setResetStep('set')
    } catch {
      setError(t('auth.resetTokenFail'))
    } finally {
      setBusy(false)
    }
  }

  async function finishReset() {
    if (busy || !resetWrap || !resetToken) return
    if (resetPw.length < 10) {
      setError(t('auth.errorPasswordShort'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const ok = await resetConfirm(handle, resetToken, resetPhrase, resetPw, resetWrap.blob, resetWrap.salt, rememberMe)
      if (ok) {
        pushToast('ok', t('settings.passwordChanged'))
        setPassword('')
        closeReset()
      } else {
        setError(t('auth.resetConfirmFail'))
      }
    } finally {
      setBusy(false)
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setError(null)

    // ── TOTP STAGE 2 — the code step. Password already verified server-side.
    if (mode === 'signin' && totpPending) {
      const code = totpCode.trim().replace(/\s+/g, '')
      if (!/^\d{6}$/.test(code)) {
        setError(t('auth.totpInvalid'))
        return
      }
      setBusy(true)
      try {
        await verifyTotpLogin(code)
        pushToast('ok', t('auth.welcomeBack', { name: useErkama.getState().me?.displayName ?? 'UCXP' }))
        setTotpCode('')
      } catch (err) {
        setError(friendlyAuthError(err, t('auth.signInFailed')))
      } finally {
        setBusy(false)
      }
      return
    }

    const name = displayName.trim()
    let explicitHandle = ''

    if (mode === 'register') {
      if (name.length < 1 || name.length > 32) {
        setError(t('auth.errorNameLength'))
        return
      }
      const cleanHandle = handle.trim().toLowerCase().replace(/^@/, '')
      if (cleanHandle && !/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
        setError(t('auth.errorHandleInvalid'))
        return
      }
      if (password.length < 8) {
        setError(t('auth.errorPasswordShort'))
        return
      }
      explicitHandle = cleanHandle
    } else if (!handle.trim() || !password) {
      setError(t('auth.errorMissingFields'))
      return
    }

    setBusy(true)
    try {
      if (mode === 'register') {
        await register({
          displayName: name,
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
        await login({ username: handle.trim().toLowerCase().replace(/^@/, ''), password, rememberMe })
        pushToast(
          'ok',
          t('auth.welcomeBack', {
            name: useErkama.getState().me?.displayName ?? 'UCXP',
          }),
        )
      }
    } catch (err) {
      setError(friendlyAuthError(err, mode === 'register' ? t('auth.registerFailed') : t('auth.signInFailed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      kind="personal"
      title={greeting || t('brand.taglineSoft')}
      subtitle={t('gate.heroSubSoft')}
      footer={
        <>
          <Link href="/">{t('beta.backToSite')}</Link>
          <Link href="/team/signin">{t('beta.teamSignIn')}</Link>
          <Link href="/team/signup">{t('beta.teamSignUp')}</Link>
        </>
      }
    >
      <div className="ucxp-rise">
        {liveStats ? (
          <p style={{ marginTop: 4, fontSize: 13, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              aria-hidden
              style={{
                width: 8,
                height: 8,
                borderRadius: 999,
                background: liveStats.online > 0 ? 'var(--green)' : '#b6c2d2',
                flexShrink: 0,
              }}
            />
            {t('auth.liveCount', { registered: liveStats.registered, online: liveStats.online })}
          </p>
        ) : null}

        {notice && !noticeDismissed ? (
          <AuthAlert>
            {notice}
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              style={{ marginLeft: 8, fontWeight: 700, background: 'none', border: 0, color: 'inherit', cursor: 'pointer' }}
              aria-label={t('common.close')}
            >
              ×
            </button>
          </AuthAlert>
        ) : null}

        {/* mode segmented control */}
        <div className="ucxp-seg ucxp-gate-seg" style={{ marginTop: 24 }} role="tablist" aria-label={t('shell.nav')}>
          {(
            [
              ['signin', t('auth.signInTab')],
              ['register', t('auth.registerTab')],
              ['link', t('link.tab')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              className={`ucxp-seg-item ${mode === id ? 'is-active' : ''}`}
              onClick={() => switchMode(id as Mode)}
              disabled={busy}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'link' ? (
          <div style={{ marginTop: 20 }}>
            <LinkQrPanel />
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="ucxp-gate-form">
            {mode === 'signin' && totpPending ? (
              <AuthAlert tone="info">
                <div className="ucxp-gate-form" style={{ gap: 10 }}>
                  <p style={{ fontSize: 13, fontWeight: 700, letterSpacing: '0.04em' }}>{t('auth.totpTitle')}</p>
                  <p style={{ fontSize: 12.5 }}>{t('auth.totpHint')}</p>
                  <input
                    className={authInput}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    aria-label={t('auth.totpTitle')}
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoFocus
                    disabled={busy}
                    style={{ letterSpacing: '0.35em', textAlign: 'center', fontWeight: 700 }}
                  />
                </div>
              </AuthAlert>
            ) : null}

            {mode === 'register' ? (
              <>
                <AuthField label={t('auth.displayName')}>
                  <input
                    className={authInput}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t('common.yourName')}
                    maxLength={32}
                    autoComplete="nickname"
                    spellCheck={false}
                    disabled={busy}
                  />
                </AuthField>
                <AuthField label={t('auth.handleOptional')}>
                  <input
                    className={authInput}
                    value={handle}
                    onChange={(e) => setHandle(e.target.value.toLowerCase())}
                    placeholder={t('auth.handlePlaceholder')}
                    maxLength={24}
                    autoComplete="username"
                    spellCheck={false}
                    disabled={busy}
                  />
                </AuthField>
              </>
            ) : null}

            {mode === 'signin' ? (
              <AuthField label={t('auth.username')}>
                <input
                  className={authInput}
                  value={handle}
                  onChange={(e) => setHandle(e.target.value.toLowerCase())}
                  placeholder={t('auth.handlePlaceholder')}
                  maxLength={24}
                  autoComplete="username"
                  spellCheck={false}
                  disabled={busy || totpPending}
                />
              </AuthField>
            ) : null}

            <AuthField label={t('auth.password')}>
              <div style={{ position: 'relative' }}>
                <input
                  className={authInput}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  disabled={busy || totpPending}
                  style={{ paddingRight: 44 }}
                  onKeyUp={(e) => setCapsOn(e.getModifierState?.('CapsLock') ?? false)}
                  onBlur={() => setCapsOn(false)}
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((v) => !v)}
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 0,
                    padding: 6,
                    cursor: 'pointer',
                    color: 'var(--muted, #8a94a6)',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  {showPassword ? <EyeOff strokeWidth={1.8} style={{ width: 17, height: 17 }} /> : <Eye strokeWidth={1.8} style={{ width: 17, height: 17 }} />}
                </button>
              </div>
              {capsOn ? (
                <p style={{ margin: '6px 2px 0', fontSize: 12, fontWeight: 600, color: '#b8860b' }}>
                  Caps Lock is on
                </p>
              ) : null}
            </AuthField>

            <div
              className="ucxp-gate-row"
              style={{ display: 'flex', alignItems: 'center', gap: 12, paddingTop: 2 }}
            >
              <span className="ucxp-gate-toggle-sm">
                <Toggle
                  on={rememberMe}
                  onChange={setRememberMe}
                  label={t('auth.rememberMe')}
                />
              </span>
              <div>
                <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                  {t('auth.rememberMe')}
                </p>
                <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 1 }}>
                  {t('auth.rememberMeHint')}
                </p>
              </div>
            </div>

            {mode === 'signin' && !resetOpen && !totpPending ? (
              <button
                type="button"
                onClick={() => void beginReset()}
                disabled={busy || !handle.trim()}
                className="ucxp-gate-foot"
                style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0, textDecoration: 'underline', textUnderlineOffset: 2 }}
              >
                {t('auth.forgot')}
              </button>
            ) : null}

            {resetOpen && !totpPending ? (
              <AuthAlert>
                <div className="ucxp-gate-form" style={{ gap: 10 }}>
                  <p style={{ fontSize: 13, fontWeight: 700 }}>{t('auth.resetTitle')}</p>
                  <p style={{ fontSize: 12.5 }}>{t('auth.resetIntro')}</p>
                  {resetStep === 'prove' ? (
                    <>
                      <textarea
                        className={authInput}
                        rows={4}
                        style={{ resize: 'vertical' }}
                        value={resetPhrase}
                        onChange={(e) => setResetPhrase(e.target.value)}
                        placeholder={t('auth.resetPhrase')}
                        aria-label={t('auth.resetPhrase')}
                        spellCheck={false}
                        disabled={busy}
                      />
                      <button
                        type="button"
                        className="ucxp-chip is-active"
                        disabled={busy || resetPhrase.trim().split(/\s+/).length < 12}
                        onClick={() => void proveReset()}
                      >
                        {t('auth.resetStep').toUpperCase()}
                      </button>
                    </>
                  ) : resetStep === 'set' ? (
                    <>
                      <input
                        className={authInput}
                        type="password"
                        value={resetPw}
                        onChange={(e) => setResetPw(e.target.value)}
                        placeholder={t('settings.recoveryNewPassword')}
                        aria-label={t('settings.recoveryNewPassword')}
                        autoComplete="new-password"
                        minLength={10}
                        maxLength={128}
                        disabled={busy}
                      />
                      <button
                        type="button"
                        className="ucxp-chip is-active"
                        disabled={busy || resetPw.length < 10}
                        onClick={() => void finishReset()}
                      >
                        {t('auth.resetSet').toUpperCase()}
                      </button>
                    </>
                  ) : null}
                  <button type="button" onClick={closeReset} disabled={busy} className="ucxp-gate-foot" style={{ background: 'none', border: 0, cursor: 'pointer' }}>
                    {t('common.back')}
                  </button>
                </div>
              </AuthAlert>
            ) : null}

            {error && !resetOpen ? <AuthAlert>{error}</AuthAlert> : null}

            <AuthSubmit busy={busy}>
              {busy
                ? totpPending
                  ? t('auth.authenticating')
                  : mode === 'register'
                    ? t('auth.generatingKeypair')
                    : t('auth.authenticating')
                : totpPending
                  ? t('auth.totpVerify')
                  : mode === 'register'
                    ? t('auth.registerSubmit')
                    : t('auth.signInSubmit')}
            </AuthSubmit>

            <p className="ucxp-gate-foot">
              <ShieldCheck
                strokeWidth={1.8}
                style={{ width: 14, height: 14, display: 'inline', verticalAlign: -2, marginRight: 5, color: 'var(--green)' }}
              />
              {t('auth.noServerPlaintextSoft')}
            </p>
          </form>
        )}

      </div>
    </AuthShell>
  )
}

/* ═══════════════════════ vault unlock ═══════════════════════ */

export function VaultUnlock() {
  const me = useErkama((s) => s.me)
  const pendingUnlock = useErkama((s) => s.pendingUnlock)
  const unlockVault = useErkama((s) => s.unlockVault)
  const logout = useErkama((s) => s.logout)
  const { t } = useI18n()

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
    } catch {
      setError(t('vault.wrongPassword'))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      kind="personal"
      title={t('vault.lockedTitleSoft')}
      subtitle={sealed ? t('vault.descriptionSoft') : t('vault.noBlob')}
      footer={
        <>
          <Link href="/">{t('beta.backToSite')}</Link>
          <Link href="/team/signin">{t('beta.teamSignIn')}</Link>
        </>
      }
    >
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 15, marginTop: 18 }}>
          <Avatar user={me} size={54} />
          <div style={{ minWidth: 0 }}>
            <p style={{ fontSize: 14, fontWeight: 700, color: '#18232f' }} className="truncate">
              {me?.displayName}
              {me?.username ? ` · @${me.username}` : ''}
            </p>
            <p style={{ fontSize: 12.5, color: '#667284', marginTop: 2 }}>Unlock to read history</p>
          </div>
        </div>

        {sealed ? (
          <form onSubmit={onSubmit} noValidate className="mt-5 space-y-4">
            <AuthField label={t('vault.password')}>
              <input
                className={authInput}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="current-password"
                autoFocus
                disabled={busy}
              />
            </AuthField>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Toggle
                on={rememberKeys}
                onChange={setRememberKeys}
                label={t('vault.rememberKeys')}
              />
              <div>
                <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                  {t('vault.rememberKeys')}
                </p>
                <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 1 }}>
                  {t('vault.rememberKeysHint')}
                </p>
              </div>
            </div>

            {error ? <AuthAlert>{error}</AuthAlert> : null}

            <AuthSubmit busy={busy || !password}>
              {busy ? t('vault.derivingKey') : t('vault.unseal')}
            </AuthSubmit>

            <button
              type="button"
              onClick={() => void logout()}
              style={{
                background: 'none',
                border: 0,
                cursor: 'pointer',
                font: 'inherit',
                fontSize: 14,
                color: 'var(--muted)',
                textAlign: 'center',
                padding: 4,
              }}
            >
              {t('vault.signOutInstead')}
            </button>
          </form>
        ) : null}
      </div>
    </AuthShell>
  )
}

/* ═══════════════════════ beta gate ═══════════════════════ */

const GATE_BULLET_KEYS = [
  'beta.bulletE2EE',
  'beta.bulletPasswords',
  'beta.bulletTrackers',
  'beta.bulletBugs',
]

export function BetaGate({
  onAccept,
  onOpenTerms,
  onOpenPrivacy,
}: {
  onAccept: () => void
  onOpenTerms?: () => void
  onOpenPrivacy?: () => void
}) {
  const { t } = useI18n()
  const [accepted, setAccepted] = React.useState(false)

  return (
    <AuthShell
      kind="personal"
      title={
        <>
          {t('gate.heroLine1')} {t('gate.heroLine2')}
        </>
      }
      subtitle={t('gate.heroSubSoft')}
      footer={
        <>
          <Link href="/">{t('beta.backToSite')}</Link>
          <Link href="/team/signin">{t('beta.teamSignIn')}</Link>
          <Link href="/team/signup">{t('beta.teamSignUp')}</Link>
        </>
      }
    >
      <ul className="mt-5 divide-y divide-black/8 rounded-2xl bg-[#f7f9fc] px-4 ring-1 ring-black/5">
        {GATE_BULLET_KEYS.map((k) => (
          <li key={k} className="flex items-start gap-3 py-3">
            <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#0078fc]" />
            <p className="text-[13px] leading-relaxed text-[#3c445e]">{t(k)}</p>
          </li>
        ))}
      </ul>

      {/* clicking the label toggles too (the switch handles its own clicks) */}
      <div className="mt-5 flex items-center gap-3 select-none">
        <Toggle on={accepted} onChange={setAccepted} label={t('beta.acceptance')} />
        <span
          onClick={() => setAccepted((v) => !v)}
          className="cursor-pointer text-[13.5px] font-semibold text-[#18232f]"
        >
          {t('beta.acceptance')}
        </span>
      </div>

      <button
        type="button"
        className={`${authStyles.submit} mt-4`}
        disabled={!accepted}
        onClick={onAccept}
      >
        <Sparkles strokeWidth={2} />
        {t('beta.enter')}
      </button>

      {onOpenTerms || onOpenPrivacy ? (
        <div className="mt-3 flex justify-center gap-5">
          {onOpenTerms ? (
            <button
              type="button"
              onClick={onOpenTerms}
              className="cursor-pointer border-0 bg-transparent text-[12.5px] font-bold text-[#0078fc]"
            >
              {t('beta.readTerms')}
            </button>
          ) : null}
          {onOpenPrivacy ? (
            <button
              type="button"
              onClick={onOpenPrivacy}
              className="cursor-pointer border-0 bg-transparent text-[12.5px] font-bold text-[#0078fc]"
            >
              {t('beta.readPrivacy')}
            </button>
          ) : null}
        </div>
      ) : null}
    </AuthShell>
  )
}

/* ═══════════════════════ banned ═══════════════════════ */

export function BannedScreen() {
  const bannedReason = useErkama((s) => s.bannedReason)
  const logout = useErkama((s) => s.logout)
  const { t } = useI18n()
  return (
    <main className="ucxp-gate">
      <Wallpaper />
      <div className="ucxp-gate-card ucxp-rise" style={{ maxWidth: 440 }}>
        <span
          style={{
            width: 52,
            height: 52,
            borderRadius: 16,
            background: 'rgba(228, 72, 84, 0.1)',
            color: 'var(--red)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AlertTriangle strokeWidth={2} style={{ width: 25, height: 25 }} />
        </span>
        <h1 className="ucxp-gate-title">{t('banned.title')}</h1>
        {bannedReason ? (
          <div className="ucxp-gate-note is-error" role="alert">
            <strong style={{ display: 'block', marginBottom: 3 }}>{t('banned.reason')}</strong>
            {bannedReason}
          </div>
        ) : null}
        <p className="ucxp-gate-sub">{t('banned.support')}</p>
        <button type="button" className="ucxp-cta" onClick={() => void logout()} style={{ marginTop: 20 }}>
          {t('banned.logout')}
        </button>
        {/* Without these two links a team user who lands on /chat has no
            route to the workspace login, and nobody can get back to the site. */}
        <div
          style={{
            display: 'flex',
            gap: 18,
            justifyContent: 'center',
            alignItems: 'center',
            marginTop: 18,
            paddingTop: 15,
            borderTop: '1px solid var(--divider)',
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          <Link href="/" style={{ color: 'var(--muted)' }}>
            {t('beta.backToSite')}
          </Link>
          <Link href="/team/signin" style={{ color: 'var(--blue)' }}>
            {t('beta.teamSignIn')}
          </Link>
        </div>

        <p className="ucxp-maker">{t('brand.creditsSoft')}</p>
      </div>
    </main>
  )
}
