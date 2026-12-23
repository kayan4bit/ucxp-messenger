'use client'

// ─────────────────────────────────────────────────────────────
// Shared authentication shell for every door into the product:
// the consumer gate (/chat), team sign-in and team sign-up.
// It carries the same visual language as the marketing site so a
// visitor never feels they changed product at the login step.
// ─────────────────────────────────────────────────────────────

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowRight, Building2, KeyRound, ShieldCheck, Users } from 'lucide-react'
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
      'Keys are generated on this device and never leave it. The server only ever stores ciphertext, your handle and a password hash.',
    points: [
      ['End-to-end encrypted', 'Messages are sealed before they leave the browser.'],
      ['Redeploy-proof', 'Accounts and history live in the encrypted file vault, mirrored to Postgres — a redeploy erases nothing.'],
      ['Isolated by design', 'Personal and team identities never share a folder.'],
    ],
    mockBubble: 'Ciphertext only, always.',
    mockChip: '0 plaintext',
  },
  team: {
    label: 'Teams',
    title: 'Your workspace, your manager, your rules.',
    lead:
      'Team workspaces are a separate identity universe. Members sign in as username@team and are provisioned by one manager.',
    points: [
      ['username@team handles', 'One door for personal accounts, one for workspaces.'],
      ['Single-manager control', 'Only the manager provisions, resets and removes.'],
      ['Strict isolation', 'No cross-reads between teams or personal accounts.'],
    ],
    mockBubble: 'alex@acme — provisioned by one manager.',
    mockChip: '1 MANAGER',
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

          <h1 className={s.asideTitle}>{copy.title}</h1>
          <p className={s.asideLead}>{copy.lead}</p>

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
    <button type="submit" className={`${s.submit} ${kind === 'team' ? s.submitTeam : ''}`} disabled={busy}>
      {children}
      <ArrowRight strokeWidth={2.2} />
    </button>
  )
}

export function AuthAlert({ children }: { children: ReactNode }) {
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
