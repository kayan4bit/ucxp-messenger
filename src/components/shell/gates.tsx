'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — gate screens (boot · sign-in · vault unlock
// · beta gate · banned · end-of-life), rebuilt in the exact
// Figma design language: silk wallpaper, white glass card,
// Inter, blue accent. All store wiring preserved from the
// original implementation (register/login/unlockVault).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { AlertTriangle, ArrowRight, Lock, ShieldCheck, Sparkles } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { Avatar, Wallpaper, Slider, Toggle } from './chrome'
import LinkQrPanel from './link-qr'
import Link from 'next/link'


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

export function SignIn({ notice }: { notice?: string }) {
  const login = useErkama((s) => s.login)
  const register = useErkama((s) => s.register)
  const pushToast = useErkama((s) => s.pushToast)
  const liveStats = useErkama((s) => s.liveStats)
  const { t } = useI18n()

  const [mode, setMode] = React.useState<Mode>('signin')
  const [password, setPassword] = React.useState('')
  const [displayName, setDisplayName] = React.useState('')
  const [handle, setHandle] = React.useState('')
  const [rememberMe, setRememberMe] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [noticeDismissed, setNoticeDismissed] = React.useState(false)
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
    <main className="ucxp-gate">
      <Wallpaper />
      <div className="ucxp-gate-card ucxp-rise">
        <div className="ucxp-gate-brand">
          <span className="ucxp-wordmark-main" style={{ fontSize: 28 }}>
            ucxp
          </span>
          <span className="ucxp-wordmark-sub">Messenger</span>
        </div>

        <h1 className="ucxp-gate-title">{greeting || t('brand.taglineSoft')}</h1>
        <p className="ucxp-gate-sub">{t('gate.heroSubSoft')}</p>

        {liveStats ? (
          <p style={{ marginTop: 14, fontSize: 13, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 8 }}>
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
          <div className="ucxp-gate-note is-error" role="alert" style={{ marginTop: 16 }}>
            {notice}
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              style={{ marginLeft: 8, fontWeight: 700, background: 'none', border: 0, color: 'inherit', cursor: 'pointer' }}
              aria-label={t('common.close')}
            >
              ×
            </button>
          </div>
        ) : null}

        {/* mode segmented control */}
        <div className="ucxp-seg" style={{ marginTop: 24 }} role="tablist" aria-label={t('shell.nav')}>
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
            {mode === 'register' ? (
              <>
                <label className="ucxp-field">
                  <span className="ucxp-field-label">{t('auth.displayName')}</span>
                  <input
                    className="ucxp-input"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t('common.yourName')}
                    maxLength={32}
                    autoComplete="nickname"
                    spellCheck={false}
                    disabled={busy}
                  />
                </label>
                <label className="ucxp-field">
                  <span className="ucxp-field-label">{t('auth.handleOptional')}</span>
                  <input
                    className="ucxp-input"
                    value={handle}
                    onChange={(e) => setHandle(e.target.value.toLowerCase())}
                    placeholder={t('auth.handlePlaceholder')}
                    maxLength={24}
                    autoComplete="username"
                    spellCheck={false}
                    disabled={busy}
                  />
                </label>
              </>
            ) : null}

            {mode === 'signin' ? (
              <label className="ucxp-field">
                <span className="ucxp-field-label">{t('auth.username')}</span>
                <input
                  className="ucxp-input"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value.toLowerCase())}
                  placeholder={t('auth.handlePlaceholder')}
                  maxLength={24}
                  autoComplete="username"
                  spellCheck={false}
                  disabled={busy}
                />
              </label>
            ) : null}

            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('auth.password')}</span>
              <input
                className="ucxp-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                disabled={busy}
              />
            </label>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingTop: 2 }}>
              <Toggle
                on={rememberMe}
                onChange={setRememberMe}
                label={t('auth.rememberMe')}
              />
              <div>
                <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                  {t('auth.rememberMe')}
                </p>
                <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 1 }}>
                  {t('auth.rememberMeHint')}
                </p>
              </div>
            </div>

            {error ? (
              <div className="ucxp-gate-note is-error" role="alert">
                {error}
              </div>
            ) : null}

            <button type="submit" className="ucxp-cta" disabled={busy} style={{ marginTop: 4 }}>
              {busy
                ? mode === 'register'
                  ? t('auth.generatingKeypair')
                  : t('auth.authenticating')
                : mode === 'register'
                  ? t('auth.registerSubmit')
                  : t('auth.signInSubmit')}
              <ArrowRight strokeWidth={2.2} />
            </button>

            <p className="ucxp-gate-foot">
              <ShieldCheck
                strokeWidth={1.8}
                style={{ width: 14, height: 14, display: 'inline', verticalAlign: -2, marginRight: 5, color: 'var(--green)' }}
              />
              {t('auth.noServerPlaintextSoft')}
            </p>
          </form>
        )}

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
    <main className="ucxp-gate">
      <Wallpaper />
      <div className="ucxp-gate-card ucxp-rise">
        <div className="ucxp-gate-brand">
          <span className="ucxp-wordmark-main" style={{ fontSize: 28 }}>
            ucxp
          </span>
          <span className="ucxp-wordmark-sub">Messenger</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 15, marginTop: 24 }}>
          <Avatar user={me} size={54} />
          <div style={{ minWidth: 0 }}>
            <h1 className="ucxp-gate-title" style={{ marginTop: 0, fontSize: 24 }}>
              {t('vault.lockedTitleSoft')}
            </h1>
            <p style={{ fontSize: 14, color: 'var(--muted)', marginTop: 3 }} className="truncate">
              {me?.displayName}
              {me?.username ? ` · @${me.username}` : ''}
            </p>
          </div>
        </div>

        <p className="ucxp-gate-sub">{sealed ? t('vault.descriptionSoft') : t('vault.noBlob')}</p>

        {sealed ? (
          <form onSubmit={onSubmit} noValidate className="ucxp-gate-form">
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('vault.password')}</span>
              <input
                className="ucxp-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="current-password"
                autoFocus
                disabled={busy}
              />
            </label>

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

            {error ? (
              <div className="ucxp-gate-note is-error" role="alert">
                {error}
              </div>
            ) : null}

            <button type="submit" className="ucxp-cta" disabled={busy || !password}>
              {busy ? t('vault.derivingKey') : t('vault.unseal')}
              <Lock strokeWidth={2.1} />
            </button>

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
    <main className="ucxp-gate">
      <Wallpaper />
      <div className="ucxp-gate-card ucxp-rise" style={{ maxWidth: 520 }}>
        <div className="ucxp-gate-brand">
          <span className="ucxp-wordmark-main" style={{ fontSize: 28 }}>
            ucxp
          </span>
          <span className="ucxp-wordmark-sub">Messenger</span>
        </div>

        <h1 className="ucxp-gate-title">
          {t('gate.heroLine1')}
          <br />
          {t('gate.heroLine2')}
        </h1>
        <p className="ucxp-gate-sub">{t('gate.heroSubSoft')}</p>

        <div className="ucxp-gate-list">
          {GATE_BULLET_KEYS.map((k, i) => (
            <div
              key={k}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                padding: '13px 0',
                borderBottom:
                  i === GATE_BULLET_KEYS.length - 1 ? 'none' : '1px solid var(--divider)',
              }}
            >
              <span
                aria-hidden
                style={{
                  marginTop: 7.5,
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: 'var(--blue)',
                  flexShrink: 0,
                }}
              />
              <p style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--body)', margin: 0 }}>
                {t(k)}
              </p>
            </div>
          ))}
        </div>

        {/* acceptance — clicking the label toggles too (the switch itself
            handles its own clicks — no double-toggle) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            marginTop: 20,
            userSelect: 'none',
          }}
        >
          <Toggle on={accepted} onChange={setAccepted} label={t('beta.acceptance')} />
          <span
            onClick={() => setAccepted((v) => !v)}
            style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', cursor: 'pointer' }}
          >
            {t('beta.acceptance')}
          </span>
        </div>

        <button
          type="button"
          className="ucxp-cta"
          disabled={!accepted}
          onClick={onAccept}
          style={{ marginTop: 18 }}
        >
          <Sparkles strokeWidth={2} />
          {t('beta.enter')}
        </button>

        {onOpenTerms || onOpenPrivacy ? (
          <div style={{ display: 'flex', gap: 18, justifyContent: 'center', marginTop: 14 }}>
            {onOpenTerms ? (
              <button
                type="button"
                onClick={onOpenTerms}
                style={{
                  background: 'none',
                  border: 0,
                  cursor: 'pointer',
                  font: 'inherit',
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: 'var(--blue)',
                }}
              >
                {t('beta.readTerms')}
              </button>
            ) : null}
            {onOpenPrivacy ? (
              <button
                type="button"
                onClick={onOpenPrivacy}
                style={{
                  background: 'none',
                  border: 0,
                  cursor: 'pointer',
                  font: 'inherit',
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: 'var(--blue)',
                }}
              >
                {t('beta.readPrivacy')}
              </button>
            ) : null}
          </div>
        ) : null}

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
