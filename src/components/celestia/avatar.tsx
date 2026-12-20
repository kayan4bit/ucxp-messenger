'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Celestia user avatar.
// Renders the profile picture when set (data URL, public like
// Wire's profile assets) and falls back to the deterministic
// accent gradient + initials.
// ─────────────────────────────────────────────────────────────

import { convAccent, initialsOf } from './helpers'

export interface AvatarUser {
  id: string
  displayName?: string | null
  username?: string | null
  picture?: string | null
}

interface UserAvatarProps {
  user: AvatarUser | null | undefined
  /** Initials fallback label (defaults to displayName/username). */
  name?: string | null
  className?: string
}

export function UserAvatar({ user, name, className = 'size-10' }: UserAvatarProps) {
  const label = name ?? user?.displayName ?? user?.username ?? ''
  if (user?.picture) {
    return (
       
      <img
        src={user.picture}
        alt={`${label} profile picture`}
        className={`${className} shrink-0 rounded-full object-cover`}
        draggable={false}
      />
    )
  }
  return (
    <div
      aria-hidden
      className={`${className} flex shrink-0 items-center justify-center rounded-full font-bold text-white ${convAccent(user?.id ?? 'x')}`}
    >
      {initialsOf(label)}
    </div>
  )
}
