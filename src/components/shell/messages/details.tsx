'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — conversation details (right column), exact
// Figma layout: big avatar, name, status line, "Just between
// you two" E2EE card, SHARED WITH YOU gallery, quick actions.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Bell, ChevronRight, Download, LogOut, Lock, Pencil, Printer, Search, ShieldCheck, UserMinus, UserPlus } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { api } from '@/lib/api'
import { Avatar, GroupAvatar } from '../chrome'

export default function ConversationDetails({
  onOpenVerify,
  onOpenPrivacy,
  onSearchInConversation,
}: {
  onOpenVerify: (memberIds: string[]) => void
  onOpenPrivacy: () => void
  onSearchInConversation: () => void
}) {
  const { t } = useI18n()
  const activeId = useErkama((s) => s.activeId)
  const conversations = useErkama((s) => s.conversations)
  const threads = useErkama((s) => s.threads)
  const users = useErkama((s) => s.users)
  const presence = useErkama((s) => s.presence)
  const verified = useErkama((s) => s.verified)
  const me = useErkama((s) => s.me)

  const conv = activeId ? conversations.find((c) => c.id === activeId) : undefined
  // ── GROUP ROSTER hooks (RULES OF HOOKS: every hook runs BEFORE the
  // early `!conv` return below — hook order must never differ between
  // renders, otherwise React tears the component down at runtime).
  const contacts = useErkama((s) => s.contacts)
  const loadConversations = useErkama((s) => s.loadConversations)
  const pushToast = useErkama((s) => s.pushToast)
  const [memberBusy, setMemberBusy] = React.useState<string | null>(null)
  const [addPickerOpen, setAddPickerOpen] = React.useState(false)
  const memberIdsSet = React.useMemo(
    () => new Set((conv?.members ?? []).map((m) => m.id)),
    [conv?.members],
  )
  const addableContacts = React.useMemo(
    () => contacts.filter((c) => !memberIdsSet.has(c.user.id)),
    [contacts, memberIdsSet],
  )

  const addGroupMemberLive = React.useCallback(
    async (userId: string) => {
      if (!conv || memberBusy) return
      setMemberBusy(userId)
      try {
        await api.addGroupMember(conv.id, userId)
        await loadConversations()
        pushToast('ok', t('group.addMember') + ' — OK')
        setAddPickerOpen(false)
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'ADD MEMBER FAILED')
      } finally {
        setMemberBusy(null)
      }
    },
    [conv, loadConversations, memberBusy, pushToast, t],
  )

  const kickGroupMemberLive = React.useCallback(
    async (userId: string) => {
      if (!conv || memberBusy) return
      setMemberBusy(userId)
      try {
        await api.removeGroupMember(conv.id, userId)
        await loadConversations()
        pushToast('ok', t('group.kick') + ' — OK')
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'REMOVE FAILED')
      } finally {
        setMemberBusy(null)
      }
    },
    [conv, loadConversations, memberBusy, pushToast, t],
  )

  // ── RENAME GROUP (OWNER/ADMIN — the PATCH route existed for months with
  // no live UI: group names were set once at creation and that was it). ──
  const [renameOpen, setRenameOpen] = React.useState(false)
  const [renameValue, setRenameValue] = React.useState('')
  const [renameBusy, setRenameBusy] = React.useState(false)
  React.useEffect(() => {
    setRenameOpen(false)
  }, [conv?.id])
  const renameGroupLive = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      if (!conv || renameBusy) return
      const name = renameValue.trim()
      if (!name || name.length > 48) return
      setRenameBusy(true)
      try {
        await api.patchGroup(conv.id, { name })
        await loadConversations()
        pushToast('ok', t('group.renamed'))
        setRenameOpen(false)
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'RENAME FAILED')
      } finally {
        setRenameBusy(false)
      }
    },
    [conv, renameBusy, renameValue, loadConversations, pushToast, t],
  )

  // ── LEAVE GROUP (owner leaving = disband, per the route contract). ──
  const leaveGroupLive = React.useCallback(async () => {
    if (!conv) return
    if (!window.confirm(t('group.leaveConfirm'))) return
    try {
      await api.leaveGroup(conv.id)
      await loadConversations()
      useErkama.getState().closeConversation()
      pushToast('ok', t('group.left'))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'LEAVE FAILED')
    }
  }, [conv, loadConversations, pushToast, t])

  if (!conv) {
    // A conversation is being opened (search / deep link / roster lag) —
    // show an opening skeleton, never the "pick a conversation" copy.
    if (activeId) {
      return (
        <aside
          className="ucxp-col ucxp-details-col ucxp-scroll"
          aria-label={t('shell.details')}
          aria-busy="true"
        >
          <h2 className="ucxp-details-title">{t('shell.details')}</h2>
          <div
            style={{
              marginTop: 22,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 16,
            }}
          >
            <span
              className="ucxp-avatar animate-pulse"
              style={{ width: 116, height: 116, background: 'rgba(255,255,255,0.55)' }}
            />
            <span
              className="animate-pulse"
              style={{ width: 132, height: 15, borderRadius: 8, background: 'rgba(120,130,150,0.16)' }}
            />
          </div>
        </aside>
      )
    }
    return (
      <aside className="ucxp-col ucxp-details-col ucxp-scroll" aria-label={t('shell.details')}>
        <h2 className="ucxp-details-title">{t('shell.details')}</h2>
        <p style={{ fontSize: 14, color: 'var(--muted)', marginTop: 16, lineHeight: 1.5 }}>
          {t('shell.detailsEmpty')}
        </p>
      </aside>
    )
  }

  const isGroup = conv.type === 'GROUP'
  const other = isGroup ? undefined : conv.members.find((m) => m.id !== me?.id)
  const title = isGroup ? conv.name ?? '' : other?.displayName ?? conv.name ?? ''
  const online = other ? presence[other.id] === true : false
  const isVerified = other ? !!verified[other.id] : false
  const memberIds = conv.members.filter((m) => m.id !== me?.id).map((m) => m.id)
  // GROUP ROSTER — live member management (BUGFIX: this used to exist ONLY
  // in the unmounted legacy drawer, so the live shell had no way at all to
  // add or remove group members — the "group chats don't really work" bug).
  // GOVERNANCE: real server-exposed memberRoles (OWNER/ADMIN/MEMBER) with a
  // members[0]-is-creator fallback for older DTOs. Members array order broke
  // this once the roster refreshed in a different order.
  const ownerId = isGroup ? conv.members[0]?.id ?? null : null
  const myRole = isGroup && me ? conv.memberRoles?.[me.id] : undefined
  const amGroupOwner =
    isGroup && !!me && (myRole === 'OWNER' || myRole === 'ADMIN' || (!conv.memberRoles && me.id === ownerId))

  // real shared media from the decrypted thread
  const thread = threads[conv.id]
  const mediaIds: string[] = []
  let voiceCount = 0
  for (const m of thread?.messages ?? []) {
    if (m.kind === 'IMAGE') mediaIds.push(m.id)
    if (m.kind === 'FILE') {
      try {
        const p = JSON.parse(thread.plaintext[m.id] ?? '')
        if (p?.t === 'voice') voiceCount++
      } catch {
        /* not json */
      }
    }
  }

  return (
    <aside className="ucxp-col ucxp-details-col ucxp-scroll" aria-label={t('shell.details')}>
      <h2 className="ucxp-details-title">{t('shell.details')}</h2>

      <div className="ucxp-details-hero">
        {isGroup ? (
          <GroupAvatar members={conv.members.filter((m) => m.id !== me?.id)} size={116} />
        ) : (
          <Avatar user={other} size={116} online={online} />
        )}
        <div className="ucxp-details-name">{title || t('shell.unnamedGroup')}</div>
        {isGroup ? (
          <div className="ucxp-details-bio">
            {t('shell.membersCount', { count: conv.members.length })}
          </div>
        ) : other?.bio ? (
          <div className="ucxp-details-bio">{other.bio}</div>
        ) : null}
      </div>

      <div className="ucxp-e2ee-card">
        <div className="ucxp-e2ee-card-head">
          <ShieldCheck strokeWidth={2} />
          <span className="ucxp-e2ee-card-title">
            {isGroup ? t('shell.justBetweenGroup') : t('shell.betweenYouTwo')}
          </span>
        </div>
        <p className="ucxp-e2ee-card-body">
          {isGroup ? t('shell.betweenYouTwoHintGroup') : t('shell.betweenYouTwoHint')}
        </p>
        {isVerified ? (
          <p className="ucxp-e2ee-card-body" style={{ color: 'var(--green)', fontWeight: 600 }}>
            <Lock strokeWidth={2} style={{ width: 12, height: 12, display: 'inline', verticalAlign: -1, marginRight: 4 }} />
            {t('shell.identityVerified')}
          </p>
        ) : null}
      </div>

      {mediaIds.length > 0 || voiceCount > 0 ? (
        <>
          <div className="ucxp-eyebrow is-muted ucxp-shared-label">
            {t('shell.shared')}
          </div>
          {mediaIds.length > 0 ? (
            <div className="ucxp-shared-grid">
              {mediaIds.slice(0, 4).map((id) => (
                <SharedThumb key={id} msgId={id} />
              ))}
            </div>
          ) : null}
          <div className="ucxp-shared-caption">
            {t('shell.mediaCount', { photos: mediaIds.length, voices: voiceCount })}
          </div>
        </>
      ) : null}

      {/* ── GROUP MEMBERS (live roster management) ─────────── */}
      {isGroup ? (
        <div className="ucxp-details-menu" style={{ marginBottom: 14 }}>
          <div className="ucxp-eyebrow is-muted" style={{ padding: '2px 14px 8px' }}>
            {t('shell.membersCount', { count: conv.members.length })}
          </div>
          {conv.members.map((m) => (
            <div
              key={m.id}
              className="ucxp-details-menu-item"
              style={{ cursor: 'default', justifyContent: 'flex-start', gap: 12 }}
            >
              <Avatar user={m} size={34} />
              <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14 }}>
                {m.displayName}
                {m.id === me?.id ? ' · ' + t('common.you') : ''}
              </span>
              <span
                style={{
                  fontSize: 10,
                  letterSpacing: '0.08em',
                  color:
                    (conv.memberRoles?.[m.id] ?? (m.id === ownerId ? 'OWNER' : 'MEMBER')) !== 'MEMBER'
                      ? 'var(--ink)'
                      : 'var(--faint)',
                  fontWeight:
                    (conv.memberRoles?.[m.id] ?? (m.id === ownerId ? 'OWNER' : 'MEMBER')) !== 'MEMBER'
                      ? 700
                      : 500,
                  whiteSpace: 'nowrap',
                }}
              >
                {conv.memberRoles?.[m.id] === 'ADMIN'
                  ? 'ADMIN'
                  : (conv.memberRoles?.[m.id] ?? (m.id === ownerId ? 'OWNER' : 'MEMBER')) === 'OWNER'
                    ? t('group.owner')
                    : t('group.member')}
              </span>
              {amGroupOwner && m.id !== me?.id ? (
                <button
                  type="button"
                  aria-label={`${t('group.kick')} ${m.displayName}`}
                  title={t('group.kick')}
                  disabled={memberBusy === m.id}
                  // AUDIT FIX: ADMINs were shown a kick button on the OWNER's
                  // row — the server always refuses that (403) so the UI
                  // advertised an impossible action. Kick only MEMBERs.
                  hidden={conv.memberRoles?.[m.id] === 'OWNER' || (!conv.memberRoles && m.id === ownerId)}
                  onClick={() => void kickGroupMemberLive(m.id)}
                  className="ucxp-iconbtn"
                  style={{ width: 30, height: 30 }}
                >
                  <UserMinus strokeWidth={2} style={{ width: 14, height: 14 }} />
                </button>
              ) : null}
            </div>
          ))}
          {amGroupOwner ? (
            addPickerOpen ? (
              <div style={{ padding: '6px 0 2px' }}>
                {addableContacts.length === 0 ? (
                  <p style={{ fontSize: 12, color: 'var(--muted)', padding: '4px 14px' }}>
                    {t('group.allContactsIn')}
                  </p>
                ) : (
                  addableContacts.slice(0, 10).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={memberBusy === c.user.id}
                      aria-label={`${t('group.addMember')} ${c.user.displayName}`}
                      title={t('group.addMember')}
                      onClick={() => void addGroupMemberLive(c.user.id)}
                      className="ucxp-details-menu-item"
                    >
                      <Avatar user={c.user} size={30} />
                      <span style={{ flex: 1, textAlign: 'left', fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.user.displayName}
                      </span>
                      <UserPlus strokeWidth={2} className="ucxp-chev" />
                    </button>
                  ))
                )}
                <button
                  type="button"
                  className="ucxp-details-menu-item"
                  onClick={() => setAddPickerOpen(false)}
                >
                  <span style={{ flex: 1, textAlign: 'left', fontSize: 13, color: 'var(--muted)' }}>
                    {t('common.cancel')}
                  </span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="ucxp-details-menu-item"
                onClick={() => setAddPickerOpen(true)}
              >
                <UserPlus strokeWidth={2} />
                {t('group.addMember')}
                <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
              </button>
            )
          ) : null}
        </div>
      ) : null}

      {/* ── GROUP MANAGEMENT: rename (owner/admin) + leave ─────────── */}
      {isGroup ? (
        <div className="ucxp-details-menu" style={{ marginBottom: 14 }}>
          {amGroupOwner ? (
            renameOpen ? (
              <form
                onSubmit={renameGroupLive}
                style={{ display: 'flex', gap: 6, padding: '8px 14px', alignItems: 'center' }}
              >
                <input
                  className="ucxp-input"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  maxLength={48}
                  aria-label={t('group.rename')}
                  style={{ flex: 1, minWidth: 0, height: 36 }}
                  autoFocus
                />
                <button type="submit" className="ucxp-chip is-active" disabled={renameBusy || !renameValue.trim()}>
                  {renameBusy ? t('common.loading') : t('common.save')}
                </button>
                <button
                  type="button"
                  className="ucxp-chip"
                  onClick={() => setRenameOpen(false)}
                  aria-label={t('common.cancel')}
                >
                  {t('common.cancel')}
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="ucxp-details-menu-item"
                onClick={() => {
                  setRenameValue(title)
                  setRenameOpen(true)
                }}
              >
                <Pencil strokeWidth={2} />
                {t('group.rename')}
                <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
              </button>
            )
          ) : null}
          <button type="button" className="ucxp-details-menu-item" onClick={() => void leaveGroupLive()}>
            <LogOut strokeWidth={2} />
            {t('group.leave')}
            <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
          </button>
        </div>
      ) : null}

      <div className="ucxp-details-menu">
        <button type="button" className="ucxp-details-menu-item">
          <Bell strokeWidth={2} />
          {t('shell.quickNotif')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        <button type="button" className="ucxp-details-menu-item" onClick={onSearchInConversation}>
          <Search strokeWidth={2} />
          {t('shell.quickSearch')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        <button type="button" className="ucxp-details-menu-item" onClick={onOpenPrivacy}>
          <ShieldCheck strokeWidth={2} />
          {t('shell.quickPrivacy')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        <button type="button" className="ucxp-details-menu-item" onClick={() => onOpenVerify(memberIds)}>
          <Lock strokeWidth={2} />
          {t('shell.quickVerify')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        {/* EXPORT — build a local decrypted transcript (client-side E2EE
            plaintext only) and download it as a .txt file. Nothing leaves the
            device; the server-side export surface stays retired. */}
        <button type="button" className="ucxp-details-menu-item" onClick={() => exportConversation(conv, threads[conv.id], users, me?.id)}>
          <Download strokeWidth={2} />
          {t('shell.quickExport')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        {/* PRINT — paper transcript of the decrypted thread (client-side
            only; a hidden iframe so popup blockers cannot stop it). */}
        <button
          type="button"
          className="ucxp-details-menu-item"
          onClick={() => printTranscript(conv, threads[conv.id], users, me?.id)}
        >
          <Printer strokeWidth={2} />
          {t('shell.quickPrint')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
      </div>
    </aside>
  )
}

function exportConversation(
  conv: { id: string; name: string | null; type: string; members: Array<{ displayName: string; id: string }> },
  thread: { messages: Array<{ id: string; senderId: string; kind: string; createdAt: string }>; plaintext?: Record<string, string | null> } | undefined,
  users: Record<string, { displayName?: string }>,
  myId: string | undefined,
): void {
  const name =
    conv.type === 'DIRECT'
      ? conv.members.find((m) => m.id !== myId)?.displayName ?? conv.name ?? 'chat'
      : conv.name ?? 'group'
  const lines: string[] = [
    `UCXP MESSENGER — local decrypted export (never leaves this device)`,
    `Conversation: ${name}`,
    `Exported: ${new Date().toLocaleString()}`,
    `Messages: ${thread?.messages.length ?? 0}`,
    '',
    '──────────────────────────────────────────',
  ]
  for (const m of thread?.messages ?? []) {
    if (m.kind === 'REACTION' || m.kind === 'SIGNAL' || m.kind === 'VOTE') continue
    const who = m.senderId === myId ? 'You' : (users[m.senderId]?.displayName ?? m.senderId.slice(0, 8))
    const text = thread?.plaintext?.[m.id] ?? `[${m.kind === 'IMAGE' ? 'photo' : 'encrypted'}]`
    const when = new Date(m.createdAt).toLocaleString()
    lines.push(`[${when}] ${who}: ${typeof text === 'string' ? text.replace(/\s+/g, ' ').slice(0, 400) : ''}`)
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `ucxp-export-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${Date.now()}.txt`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}

function printTranscript(
  conv: { id: string; name: string | null; type: string; members: Array<{ displayName: string; id: string }> },
  thread: { messages: Array<{ id: string; senderId: string; kind: string; createdAt: string }>; plaintext?: Record<string, string | null> } | undefined,
  users: Record<string, { displayName?: string }>,
  myId: string | undefined,
): void {
  // Escape EVERYTHING — message text is untrusted content; it must never
  // become markup in the print document.
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const name =
    conv.type === 'DIRECT'
      ? conv.members.find((m) => m.id !== myId)?.displayName ?? conv.name ?? 'chat'
      : conv.name ?? 'group'
  const rows: string[] = []
  for (const m of thread?.messages ?? []) {
    if (m.kind === 'REACTION' || m.kind === 'SIGNAL' || m.kind === 'VOTE') continue
    const who = m.senderId === myId ? 'You' : (users[m.senderId]?.displayName ?? m.senderId.slice(0, 8))
    const text = thread?.plaintext?.[m.id] ?? `[${m.kind === 'IMAGE' ? 'photo' : 'encrypted'}]`
    const when = new Date(m.createdAt).toLocaleString()
    rows.push(
      `<p><strong>${esc(String(who))}</strong> <span class="when">${esc(when)}</span><br>${esc(
        typeof text === 'string' ? text : '',
      )}</p>`,
    )
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(String(name))} — UCXP transcript</title><style>
    body{font:12.5px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;padding:26px;color:#111;background:#fff}
    h1{font-size:16px;margin:0 0 2px} .meta{color:#555;font-size:11px;margin-bottom:18px}
    p{margin:0 0 9px} .when{color:#888;font-size:10.5px}
  </style></head><body><h1>${esc(String(name))}</h1><div class="meta">UCXP Messenger — local decrypted transcript · printed ${esc(
    new Date().toLocaleString(),
  )}</div>${rows.join('')}</body></html>`
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(f)
  const doc = f.contentDocument
  if (!doc) {
    f.remove()
    return
  }
  doc.open()
  doc.write(html)
  doc.close()
  setTimeout(() => {
    try {
      f.contentWindow?.focus()
      f.contentWindow?.print()
    } finally {
      setTimeout(() => f.remove(), 5_000)
    }
  }, 80)
}

function SharedThumb({ msgId }: { msgId: string }) {
  const loadMediaUrl = useErkama((s) => s.loadMediaUrl)
  const [url, setUrl] = React.useState<string | null>(null)
  React.useEffect(() => {
    let dead = false
    void (async () => {
      const got = await loadMediaUrl(msgId)
      if (!dead) setUrl(got)
    })()
    return () => {
      dead = true
    }
  }, [msgId, loadMediaUrl])
  return (
    <span className="ucxp-shared-item">
      {url ? (
         
        <img src={url} alt="" draggable={false} />
      ) : null}
    </span>
  )
}
