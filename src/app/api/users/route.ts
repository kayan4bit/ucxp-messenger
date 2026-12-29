import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  toPublicUser,
  toSettings,
  errorResponse,
  validateAvatarDataUrl,
  assertBoundedBody,
  checkRate,
  isOwnerUsername,
  logSecurityEvent,
  USER_PUBLIC_SELECT,
} from '@/lib/auth'
import {
  ProfilePatchBody,
  PublicUser,
  UserSettings,
  parseSettings,
  DEFAULT_SETTINGS,
} from '@/lib/contracts'
import { signalAccount } from '@/lib/account-durability'
import { writeUserFile } from '@/lib/entity-store'
import { filterSearchable, applyViewerPrivacyBatch } from '@/lib/privacy-server'
import { db } from '@/lib/db'

const ACCENT_RE = /^#[0-9a-fA-F]{6}$/
const USERNAME_RE = /^[a-z0-9_]{3,24}$/
const CALL_QUALITIES = new Set(['720p', '1080p', '2160p'])

// ── GET /api/users?q= — directory search by USERNAME or display name.
// PRIVACY: emails are never searched, never returned — the wire carries
// @usernames only, so identities can't be enumerated from leaked dumps.
// FIX: the previous implementation fetched a `take: 200` superset through
// Prisma `contains` before JS-filtering — older users were unreachable and
// the "case-variant superset" it promised was never actually fetched. The
// search now scans the ENTIRE directory via raw SQL (LOWER() + LIKE, both
// wildcards neutralized above) and ranks results:
//   exact @handle → handle prefix → display-name prefix → substring.
// ──
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit 6-a #19): bounded, wildcard-safe, throttled search —
    // SQLite `contains` maps to LIKE, so an unescaped %/_ (or an unbounded
    // query) sweeps the whole directory in one request.
    if (!checkRate(`users-q:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    const q = (req.nextUrl.searchParams.get('q')?.trim() ?? '').slice(0, 64)

    const needle = q.toLowerCase().replace(/^@/, '')
    const PAGE = 50

    if (needle) {
      // LIKE-pattern safety: wildcards are ESCAPED (backslash + ESCAPE '\\'),
      // NOT replaced — the old code swapped '_' for a space, which silently
      // made every underscore username (a-z0-9_ is the legal handle alphabet!)
      // unsearchable. Prisma binds `like` as a parameter; the escape char is
      // declared in the SQL text below, so injection stays impossible.
      const like = `%${needle.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
      const rows = await db.$queryRaw<
        Array<{
          id: string
          username: string | null
          displayName: string
          accent: string | null
          avatar: string | null
          bio: string | null
          createdAt: Date
          // KEY TRANSPARENCY COLUMNS — toPublicUser serializes these, and
          // the contact-QR verify flow compares the SERVER copy against
          // the QR-carried key. Omitting them made every scanned QR read
          // a keyless server copy → "SERVER KEY ≠ QR KEY" on EVERY add
          // (regression from the 6-a #19 raw-SELECT hardening).
          publicIdentityKey: string
          signingPublicKey: string
          lastSeenAt: Date | null
          settings: string | null
          // BUG SWEEP R2-F6: without these columns toPublicUser saw
          // status === undefined and serialized EVERY banned account as
          // 'ACTIVE' in search results (the non-search branch is fine —
          // its findMany selects the full row).
          status: string | null
          bannedReason: string | null
        }>
      >`
        SELECT "id", "username", "displayName", "accent", "avatar", "bio", "createdAt",
               "publicIdentityKey", "signingPublicKey", "lastSeenAt", "settings",
               "status", "bannedReason"
        FROM "User"
        WHERE "id" <> ${me.id}
          AND (
            ("username" IS NOT NULL AND LOWER("username") LIKE ${like} ESCAPE '\\')
            OR LOWER("displayName") LIKE ${like} ESCAPE '\\'
          )
        ORDER BY "createdAt" DESC
        LIMIT 256
      `
      const ranked = rows
        .map((u) => ({
          // SQLite $queryRaw hands DATETIME columns back as strings in some
          // builds — normalize BEFORE toPublicUser calls .toISOString().
          ...u,
          createdAt: new Date(u.createdAt as unknown as string | Date),
          lastSeenAt: u.lastSeenAt ? new Date(u.lastSeenAt as unknown as string | Date) : null,
        }))
        .map((u) => {
          const un = (u.username ?? '').toLowerCase()
          const dn = u.displayName.toLowerCase()
          let score = 3
          if (un === needle) score = 0
          else if (un.startsWith(needle)) score = 1
          else if (dn.startsWith(needle)) score = 2
          return { u, score }
        })
        .sort((a, b) => a.score - b.score)
        .slice(0, PAGE * 2)
        .map(({ u }) => u)
      // ── PRIVACY: hide search-opt-outs + blocked pairs, then strip
      // hidden avatar/last-seen for non-entitled viewers (batched).
      const visible = await filterSearchable(me.id, ranked as never)
      const entitled = await applyViewerPrivacyBatch(me.id, visible as never)
      return NextResponse.json<PublicUser[]>(
        entitled.slice(0, PAGE).map((u) => toPublicUser(u as never)),
      )
    }

    const latest = await db.user.findMany({
      where: { id: { not: me.id } },
      orderBy: { createdAt: 'desc' },
      take: PAGE * 2,
      // AUD-PERF MEDIUM: the default directory listing pulled FULL User rows
      // (vaultBlob, keyBackupBlob, recoveryWrapBlob, duress hashes…) for 100
      // strangers, then threw all of it away in toPublicUser. The public
      // select is the same 14 small columns the search branch already uses.
      select: USER_PUBLIC_SELECT,
    })
    // ── PRIVACY: same gates for the default (no-query) listing.
    const visible = await filterSearchable(me.id, latest)
    const entitled = await applyViewerPrivacyBatch(me.id, visible)
    return NextResponse.json<PublicUser[]>(entitled.slice(0, PAGE).map((u) => toPublicUser(u)))
  } catch (err) {
    return errorResponse(err)
  }
}

// ── PATCH /api/users — update own profile ─────────────────────
export async function PATCH(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit wave 3): profile/settings PATCH was the only mutating
    // route without a rate limit — every call does user.update + awaited
    // ledger sync + a disk-mirror write (up to 768KB bodies). Throttle to
    // match the other mutating routes.
    if (!checkRate(`profile:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    // SECURITY (audit M-3): profile PATCH can carry a ≤400KB avatar — 600KB bound.
    assertBoundedBody(req, 786_432)
    const body = (await req.json().catch(() => null)) as ProfilePatchBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const data: {
      displayName?: string
      bio?: string | null
      accent?: string
      username?: string
      avatar?: string | null
      settings?: string | null
    } = {}

    if (body.displayName !== undefined) {
      const dn = String(body.displayName).trim()
      if (dn.length < 1 || dn.length > 32) {
        throw new HttpError(400, 'INVALID DISPLAY NAME (1..32)')
      }
      data.displayName = dn
    }

    if (body.bio !== undefined) {
      if (body.bio === null) {
        data.bio = null
      } else {
        const bio = String(body.bio).trim()
        if (bio.length > 240) throw new HttpError(400, 'BIO TOO LONG (MAX 240)')
        data.bio = bio === '' ? null : bio
      }
    }

    if (body.accent !== undefined) {
      const accent = String(body.accent)
      if (!ACCENT_RE.test(accent)) throw new HttpError(400, 'INVALID ACCENT (#RRGGBB)')
      data.accent = accent
    }

    // ── PROFILE PICTURE (public data-URL image, ≤ 400 KB) ──
    if (body.avatar !== undefined) {
      if (body.avatar === null || body.avatar === '') {
        data.avatar = null
      } else {
        const av = String(body.avatar)
        const avErr = validateAvatarDataUrl(av)
        if (avErr) throw new HttpError(400, avErr)
        if (av.length > 400_000) {
          throw new HttpError(400, 'AVATAR TOO LARGE (MAX 400 KB)')
        }
        data.avatar = av
      }
    }

    if (body.username !== undefined) {
      let handle = String(body.username).trim().toLowerCase()
      if (handle.startsWith('@')) handle = handle.slice(1)
      if (handle === '') throw new HttpError(400, 'USERNAME CANNOT BE EMPTY')
      if (!USERNAME_RE.test(handle)) throw new HttpError(400, 'INVALID USERNAME (3..24: a-z 0-9 _)')
      // AUD-SEC HIGH — owner-handle reservation: isOwnerUser() gates every
      // owner surface purely on the username, and the register route already
      // reserves these handles — but the RENAME path checked only "not taken
      // by another user". Any authenticated user could rename into a free
      // owner alias (ucxp / ucxpofficial) and instantly gain the owner
      // console, unban powers, team purge and ban immunity. Renames are now
      // under the same reservation, and audited.
      if (isOwnerUsername(handle) && handle !== me.username) {
        throw new HttpError(409, 'USERNAME RESERVED')
      }
      if (handle !== me.username) {
        const clash = await db.user.findFirst({
          where: { username: handle, id: { not: me.id } },
        })
        if (clash) throw new HttpError(409, 'USERNAME TAKEN')
        logSecurityEvent(me.id, 'USERNAME_CHANGED', `→ @${handle}`)
      }
      data.username = handle
    }

    if (body.settings !== undefined) {
      if (!body.settings || typeof body.settings !== 'object' || Array.isArray(body.settings)) {
        throw new HttpError(400, 'INVALID SETTINGS')
      }
      const base = parseSettings(me.settings)
      const s = body.settings as Partial<UserSettings>
      // Partial merge over current settings, whitelisted keys only.
      const merged: UserSettings = {
        theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : base.theme,
        themeId:
          typeof s.themeId === 'string' && s.themeId.length <= 32 ? s.themeId : base.themeId,
        ringtone: typeof s.ringtone === 'string' && s.ringtone.length <= 32 ? s.ringtone : base.ringtone,
        notificationSound:
          typeof s.notificationSound === 'string' && s.notificationSound.length <= 32
            ? s.notificationSound
            : base.notificationSound,
        backgroundAlerts:
          typeof s.backgroundAlerts === 'boolean' ? s.backgroundAlerts : base.backgroundAlerts,
        ipShield: typeof s.ipShield === 'boolean' ? s.ipShield : base.ipShield,
        callQuality:
          typeof s.callQuality === 'string' && CALL_QUALITIES.has(s.callQuality)
            ? s.callQuality
            : base.callQuality,
        readReceipts: typeof s.readReceipts === 'boolean' ? s.readReceipts : base.readReceipts,
        typingIndicators:
          typeof s.typingIndicators === 'boolean' ? s.typingIndicators : base.typingIndicators,
        presence: typeof s.presence === 'boolean' ? s.presence : base.presence,
        glyphPulses: typeof s.glyphPulses === 'boolean' ? s.glyphPulses : base.glyphPulses,
        defaultTtl:
          typeof s.defaultTtl === 'number' && Number.isFinite(s.defaultTtl) && s.defaultTtl >= 0
            ? Math.floor(s.defaultTtl)
            : base.defaultTtl,
        cipherScope: typeof s.cipherScope === 'boolean' ? s.cipherScope : base.cipherScope,
        privacyCurtain:
          typeof s.privacyCurtain === 'boolean' ? s.privacyCurtain : base.privacyCurtain,
        ghostMode: typeof s.ghostMode === 'boolean' ? s.ghostMode : base.ghostMode,
        autoLockMinutes:
          typeof s.autoLockMinutes === 'number' &&
          Number.isFinite(s.autoLockMinutes) &&
          s.autoLockMinutes >= 0
            ? Math.floor(s.autoLockMinutes)
            : (base.autoLockMinutes ?? 0),
        notifPrivacy:
          s.notifPrivacy === 'full' || s.notifPrivacy === 'sender' || s.notifPrivacy === 'stealth'
            ? s.notifPrivacy
            : (base.notifPrivacy ?? 'full'),
        // BUGFIX ("walk-by guard switch turns itself off"): walkByGuard and
        // uiZoom were absent from this whitelist — the merged settings object
        // dropped them, so the server response reverted the toggle the client
        // had optimistically applied. Both keys now round-trip like the rest.
        walkByGuard:
          typeof s.walkByGuard === 'boolean' ? s.walkByGuard : (base.walkByGuard ?? false),
        uiZoom:
          s.uiZoom === '90' || s.uiZoom === '100' || s.uiZoom === '110'
            ? s.uiZoom
            : (base.uiZoom ?? '100'),
        sendWithEnter:
          typeof s.sendWithEnter === 'boolean' ? s.sendWithEnter : (base.sendWithEnter ?? true),
        reducedMotion:
          typeof s.reducedMotion === 'boolean' ? s.reducedMotion : (base.reducedMotion ?? false),
        compactChats:
          typeof s.compactChats === 'boolean' ? s.compactChats : (base.compactChats ?? false),
        markdown: typeof s.markdown === 'boolean' ? s.markdown : (base.markdown ?? true),
        fontScale:
          s.fontScale === 's' || s.fontScale === 'm' || s.fontScale === 'l' || s.fontScale === 'xl'
            ? s.fontScale
            : (base.fontScale ?? 'm'),
        clock24: typeof s.clock24 === 'boolean' ? s.clock24 : (base.clock24 ?? false),
        spellcheck: typeof s.spellcheck === 'boolean' ? s.spellcheck : (base.spellcheck ?? true),
      }
      if (
        JSON.stringify(merged) === JSON.stringify(base) ||
        (me.settings === null && JSON.stringify(merged) === JSON.stringify(DEFAULT_SETTINGS))
      ) {
        data.settings = me.settings // unchanged — keep the null sentinel if it was null
      } else {
        data.settings = JSON.stringify(merged)
      }
    }

    const updated = await db.user.update({ where: { id: me.id }, data })

    // Identity mutated (profile / username / settings) — keep the durability
    // ledger in sync (throttled internally) so restores are always current.
    // AWAITED so the entity-store mirror (writeUserFile, version 3) is
    // deterministically the LAST writer of db/accounts/<id>.json.
    await signalAccount(updated, 'SYNC')
    // ENTITY-STORE mirror — the full user row on disk (tier 1).
    await writeUserFile(me.id)

    return NextResponse.json({
      user: { ...toPublicUser(updated), settings: toSettings(updated) },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
