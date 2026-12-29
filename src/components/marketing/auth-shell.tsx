'use client'

// ─────────────────────────────────────────────────────────────
// Shared authentication shell for every door into the product:
// the consumer gate (/chat), team sign-in and team sign-up.
// It carries the same visual language as the marketing site so a
// visitor never feels they changed product at the login step.
// ─────────────────────────────────────────────────────────────

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowRight, Building2, KeyRound, Loader2, ShieldCheck, Users } from 'lucide-react'
import s from './auth.module.css'

export type AuthKind = 'personal' | 'team'

const COPY: Record<
  AuthKind,
  {
    label: string
    title: string
    lead: string
    points: Array<[string, string]>
    mockBubble: string
    mockChip: string
  }
> = {
  personal: {
    label: 'Messenger',
    title: 'Your conversations stay yours.',
    lead:
      'This is the PERSONAL door. Your keys are generated on this device and never leave it; the server only ever stores ciphertext, your handle and a password hash.',
    points: [
      ['End-to-end encrypted', 'Messages are sealed before they leave the browser. Only you and the person you write to can read them.'],
      ['Redeploy-proof', 'Accounts and history live in the encrypted file vault, mirrored to Postgres — a redeploy erases nothing.'],
      ['Isolated by design', 'A personal account can never read a team workspace, and a team account can never read your personal chats.'],
    ],
    mockBubble: 'Ciphertext only, always.',
    mockChip: '0 plaintext',
  },
  team: {
    label: 'Teams',
    title: 'Your workspace, your manager, your rules.',
    lead:
      'This is the WORKSPACE door. Team workspaces are a separate identity universe: members sign in as username@team, are provisioned by one manager, and share one end-to-end encrypted channel key.',
    points: [
      ['End-to-end encrypted too', 'Every channel is sealed with a workspace key that only members hold. Removing a member rotates the key.'],
      ['username@team handles', 'A team account is not a personal account — different password, different chats, different door.'],
      ['Single-manager control', 'The manager provisions members and controls key epochs — but can never read what members wrote.'],
    ],
    mockBubble: 'alex@acme — sealed with the workspace key.',
    mockChip: 'E2EE · 1 MANAGER',
  },
}

export function AuthShell({
  kind,
  title,
  subtitle,
  children,
  footer,
  backHref = '/',
  backLabel = 'Back to ucxp',
}: {
  kind: AuthKind
  title: ReactNode
  subtitle?: ReactNode
  children: ReactNode
  footer?: ReactNode
  backHref?: string
  backLabel?: string
}) {
  const copy = COPY[kind]
  const icons = [ShieldCheck, KeyRound, Users]
  const isTeam = kind === 'team'

  return (
    <main className={s.page} data-kind={kind}>
      <div className={s.grain} aria-hidden />
      <div className={s.shell}>
        <aside className={isTeam ? `${s.aside} ${s.asideTeam}` : s.aside}>
          {isTeam ? (
            <span className={s.badgeTeam}>
              <Building2 width={13} height={13} strokeWidth={2.1} aria-hidden />
              WORKSPACE DOOR — NOT A PERSONAL ACCOUNT
            </span>
          ) : null}
          <Link href="/" className={s.brand} aria-label="UCXP home">
            <span className={s.mark} aria-hidden>
              u
            </span>
            <span className={s.wordmark}>ucxp.</span>
            <span className={s.brandTag}>{copy.label}</span>
          </Link>

          <h1 className={`${s.asideTitle} erk-grad-text`}>{copy.title}</h1>
          <p className={s.asideLead}>{copy.lead}</p>
          <p className={s.doorNote} data-kind={kind}>
            {isTeam ? (
              <>
                Looking for your <strong>personal</strong> chats? Use the{' '}
                <Link href="/chat" className={s.doorLink}>
                  personal door
                </Link>
                . A team password never works there and a personal password never works here.
              </>
            ) : (
              <>
                Looking for a <strong>team workspace</strong> (username@team)? Use the{' '}
                <Link href="/team/signin" className={s.doorLink}>
                  workspace door
                </Link>
                . Both doors are end-to-end encrypted; they never share keys, passwords or chats.
              </>
            )}
          </p>

          <ul className={s.points}>
            {copy.points.map(([name, desc], i) => {
              const Icon = icons[i] ?? ShieldCheck
              return (
                <li key={name} className={s.point}>
                  <span className={s.pointIcon} aria-hidden>
                    <Icon strokeWidth={1.9} />
                  </span>
                  <span>
                    <span className={s.pointName}>{name}</span>
                    <span className={s.pointDesc}>{desc}</span>
                  </span>
                </li>
              )
            })}
          </ul>

          <div className={s.mockWrap} aria-hidden>
            <div className={s.mockCard}>
              <span className={s.mockRow}>
                <span className={s.mockDot} />
                <span className={s.mockLine} />
                <span className={s.mockTag}>E2E</span>
              </span>
              <span className={s.mockRow}>
                <span className={s.mockDotAlt} />
                <span className={s.mockLineShort} />
              </span>
              <span className={s.mockBubble}>{copy.mockBubble}</span>
            </div>
            <span className={s.mockChip}>{copy.mockChip}</span>
          </div>

          <p className={s.credit}>UCXP PROJECT × GHOST PROJECT — Kayan Erkama</p>
        </aside>

        <section className={s.card}>
          <Link href={backHref} className={s.back}>
            ← {backLabel}
          </Link>
          <h2 className={s.cardTitle}>{title}</h2>
          {subtitle ? <p className={s.cardSub}>{subtitle}</p> : null}
          {children}
          {footer ? <div className={s.cardFooter}>{footer}</div> : null}
        </section>
      </div>
    </main>
  )
}

export function AuthField({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className={s.field}>
      <span className={s.fieldLabel}>{label}</span>
      {children}
      {hint ? <span className={s.fieldHint}>{hint}</span> : null}
    </label>
  )
}

export const authInput = s.input

export function AuthSubmit({
  kind = 'personal',
  busy,
  children,
}: {
  kind?: AuthKind
  busy?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="submit"
      className={`${s.submit} ${kind === 'team' ? s.submitTeam : ''} erk-sheen erk-focus-glow`}
      disabled={busy}
      aria-busy={busy || undefined}
      style={busy ? { minWidth: 172 } : undefined}
    >
      {busy ? <Loader2 className="animate-spin" strokeWidth={2.4} style={{ width: 15, height: 15 }} aria-hidden /> : null}
      {children}
      <ArrowRight strokeWidth={2.2} />
    </button>
  )
}

export function AuthAlert({
  children,
  tone = 'error',
}: {
  children: ReactNode
  tone?: 'error' | 'info'
}) {
  if (tone === 'info') {
    return (
      <p
        role="status"
        className={s.alert}
        style={{
          background: 'color-mix(in srgb, var(--blue) 10%, transparent)',
          borderColor: 'color-mix(in srgb, var(--blue) 35%, transparent)',
        }}
      >
        {children}
      </p>
    )
  }
  return (
    <p role="alert" className={s.alert}>
      {children}
    </p>
  )
}

export function AuthNote({ children }: { children: ReactNode }) {
  return <p className={s.note}>{children}</p>
}

export { s as authStyles }
