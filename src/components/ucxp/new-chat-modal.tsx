'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — New channel modal.
// Two surfaces:
//  * PEOPLE — @username search, DIRECT channels, GROUP selection.
//  * COMMUNITIES — the public secure-chat directory: discover,
//    join by 6-char code, or create a new community.
// The body is mount-keyed: selection state resets on each open.
// ─────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { Check, Globe2, Hash, MessageSquare, UserPlus, Users } from 'lucide-react'
import { api } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import type { CommunityDTO, PublicUser } from '@/lib/contracts'
import {
  ErAvatar,
  ErkBadge,
  ErkButton,
  ErkInput,
  ErModal,
  NDotText,
} from '@/components/ucxp/primitives'

export default function NewChatModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <ErModal open={open} onClose={onClose} width="max-w-md" title={t('newchat.title')}>
      {open ? <NewChatBody onClose={onClose} /> : null}
    </ErModal>
  )
}

function NewChatBody({ onClose }: { onClose: () => void }) {
  const createDirect = useErkama((s) => s.createDirect)
  const createGroup = useErkama((s) => s.createGroup)
  const createCommunityAction = useErkama((s) => s.createCommunity)
  const loadConversations = useErkama((s) => s.loadConversations)
  const pushToast = useErkama((s) => s.pushToast)
  const contacts = useErkama((s) => s.contacts)
  const addContact = useErkama((s) => s.addContact)
  const { t } = useI18n()

  const [tab, setTab] = useState<'people' | 'communities'>('people')
  const [mode, setMode] = useState<'search' | 'group'>('search')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PublicUser[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [groupName, setGroupName] = useState('')
  const [busy, setBusy] = useState(false)
  const [busyDirect, setBusyDirect] = useState<string | null>(null)

  // ── Community directory state ──
  const [communities, setCommunities] = useState<CommunityDTO[] | null>(null)
  const [communitiesLoading, setCommunitiesLoading] = useState(false)
  const [joinCode, setJoinCode] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [communityName, setCommunityName] = useState('')
  const [communityTopic, setCommunityTopic] = useState('')
  const [createBusy, setCreateBusy] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  // Set after a successful creation — the panel then shows the 6-char
  // join code (persistent, copyable) instead of closing instantly: the
  // creator needs to actually SEE the code to share it.
  const [createdCode, setCreatedCode] = useState<string | null>(null)

  // Initial load (latest users) + 300ms debounced search from 2 chars.
  // Loading is flipped eagerly in the input handler; effects only settle it.
  useEffect(() => {
    let cancelled = false
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      api
        .searchUsers('')
        .then((u) => {
          if (!cancelled) setResults(u)
        })
        .catch(() => {
          if (!cancelled) setResults([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
      return () => {
        cancelled = true
      }
    }
    const t = setTimeout(() => {
      api
        .searchUsers(trimmed)
        .then((u) => {
          if (!cancelled) setResults(u)
        })
        .catch(() => {
          if (!cancelled) setResults([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [query])

  // Community directory load (search passthrough).
  useEffect(() => {
    if (tab !== 'communities') return
    let cancelled = false
    setCommunitiesLoading(true)
    const t = setTimeout(() => {
      api
        .community(query.trim() || undefined)
        .then((list) => {
          if (!cancelled) setCommunities(list)
        })
        .catch(() => {
          if (!cancelled) setCommunities([])
        })
        .finally(() => {
          if (!cancelled) setCommunitiesLoading(false)
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [tab, query])

  const onQueryChange = (v: string) => {
    setQuery(v)
    setLoading(true)
  }

  const toggleSelect = (id: string) => {
    setMode('group')
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const startDirect = async (id: string) => {
    setBusyDirect(id)
    const cid = await createDirect(id)
    setBusyDirect(null)
    if (cid) onClose()
  }
  const create = async () => {
    const name = groupName.trim()
    if (!name || selected.size === 0) return
    setBusy(true)
    const cid = await createGroup(name, Array.from(selected))
    setBusy(false)
    if (cid) onClose()
  }

  const joinByCode = async () => {
    const code = joinCode.trim().toUpperCase()
    if (code.length < 4) return
    setJoinBusy(true)
    try {
      await api.joinCommunity(code)
      await loadConversations()
      pushToast('ok', t('toast.communityJoined'))
      onClose()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('newchat.joinFailed'))
    } finally {
      setJoinBusy(false)
    }
  }

  const createCommunity = async () => {
    const name = communityName.trim()
    if (!name) return
    setCreateBusy(true)
    try {
      // The store action does the full founder flow in one shot: create the
      // public conversation, bootstrap the Megolm room key (generate + wrap +
      // persist), refresh the list and open the channel.
      const community = await createCommunityAction(name, communityTopic.trim())
      if (community) {
        setCreatedCode(community.joinCode)
        pushToast('ok', t('toast.communityCreated', { code: community.joinCode }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'CREATE FAILED')
    } finally {
      setCreateBusy(false)
    }
  }

  return (
    <div>
      {/* surface tabs — segmented iOS control */}
      <div className="mb-3 flex gap-1 rounded-full bg-erk/8 p-1">
        <button
          type="button"
          onClick={() => setTab('people')}
          className={`h-9 flex-1 rounded-full text-[13px] font-semibold transition-colors ${
            tab === 'people' ? 'bg-erk-surface text-erk-bright shadow-sm' : 'text-erk-dim hover:text-erk'
          }`}
        >
          {t('newchat.people')}
        </button>
        <button
          type="button"
          onClick={() => setTab('communities')}
          className={`h-9 flex-1 rounded-full text-[13px] font-semibold transition-colors ${
            tab === 'communities' ? 'bg-erk-surface text-erk-bright shadow-sm' : 'text-erk-dim hover:text-erk'
          }`}
        >
          {t('newchat.communities')}
        </button>
      </div>

      <ErkInput
        placeholder={
          tab === 'people'
            ? t('newchat.searchPeople')
            : t('newchat.searchCommunities')
        }
        value={tab === 'people' ? query : joinCode || query}
        onChange={(e) => {
          const v = e.target.value
          if (tab === 'communities' && /^[A-Z0-9]{0,6}$/i.test(v) && v.length <= 6 && v === v.toUpperCase()) {
            // Looks like a join code being typed — route to the code field.
            setJoinCode(v.toUpperCase())
            setQuery('')
          } else {
            setJoinCode('')
            onQueryChange(v)
          }
        }}
        autoFocus
      />

      {tab === 'communities' && joinCode.trim().length >= 4 ? (
        <div className="mt-3 flex items-center gap-2">
          <ErkBadge tone="dim">
            <Hash className="mr-1 inline h-3 w-3" />
            {joinCode}
          </ErkBadge>
          <ErkButton
            size="sm"
            variant="primary"
            loading={joinBusy}
            onClick={() => void joinByCode()}
          >
            {t('newchat.joinByCode')}
          </ErkButton>
        </div>
      ) : null}

      <div className="mt-3">
        {tab === 'people' ? (
          loading ? (
            <div className="py-8 text-center">
              <span className="text-[13px] font-semibold text-erk-dim">{t('newchat.searching')}</span>
            </div>
          ) : results.length === 0 ? (
            <p className="py-8 text-center text-[13px] font-semibold text-erk-dim">
              {t('newchat.noUsers')}
            </p>
          ) : (
            <div className="max-h-[340px] divide-y divide-erk-line/60 overflow-y-auto erk-scroll rounded-2xl border border-erk-line">
              {results.map((u) => {
                const isSelected = selected.has(u.id)
                const isContact = contacts.some((c) => c.targetUserId === u.id)
                return (
                  <div
                    key={u.id}
                    className={`flex items-center gap-3 px-3 py-2.5 transition-colors ${
                      isSelected ? 'bg-erk/10' : 'hover:bg-erk/6'
                    }`}
                  >
                    {isSelected ? <Check className="h-4 w-4 shrink-0 text-erk-red" /> : null}
                    <ErAvatar name={u.displayName} accent={u.accent} avatar={u.avatar} size={38} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold text-erk">{u.displayName}</p>
                      <p className="truncate text-[12px] text-erk-dim">
                        {u.username ? `@${u.username}` : t('newchat.noHandle')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <ErkButton
                        size="sm"
                        variant={isContact ? 'dark' : 'ghost'}
                        onClick={() => void addContact(u.id)}
                        aria-label={(isContact ? t('newchat.saved') : t('newchat.contact')) + ' ' + u.displayName}
                        title={isContact ? t('newchat.saved') : t('newchat.contact')}
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        {isContact ? t('newchat.saved') : t('newchat.contact')}
                      </ErkButton>
                      <ErkButton
                        size="sm"
                        variant="ghost"
                        loading={busyDirect === u.id}
                        onClick={() => void startDirect(u.id)}
                        aria-label={'Open direct chat with ' + u.displayName}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        {t('newchat.chat')}
                      </ErkButton>
                      <ErkButton
                        size="sm"
                        variant="ghost"
                        onClick={() => toggleSelect(u.id)}
                        aria-label={(isSelected ? 'Remove ' : 'Add ') + u.displayName + ' to group'}
                      >
                        <Users className="h-3.5 w-3.5" />
                        {t('newchat.groupPlus')}
                      </ErkButton>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        ) : (
          // ── Community directory ──
          <div>
            {communitiesLoading || communities === null ? (
              <div className="py-8 text-center">
                <span className="text-[13px] font-semibold text-erk-dim">{t('newchat.loadingCommunities')}</span>
              </div>
            ) : communities.length === 0 ? (
              <p className="py-8 text-center text-[13px] font-semibold text-erk-dim">
                {t('newchat.noCommunities')}
              </p>
            ) : (
              <div className="hairline max-h-[340px] divide-y divide-erk-line/60 overflow-y-auto erk-scroll rounded-2xl">
                {communities.map((c) => (
                  <div key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-erk/8">
                      <Globe2 className="h-4.5 w-4.5 text-erk" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold text-erk">{c.name}</p>
                      <p className="truncate text-[12px] text-erk-dim">
                        {t('newchat.memberCount', { count: c.memberCount })}
                        {c.topic ? ` · ${c.topic}` : ''}
                      </p>
                    </div>
                    {c.isMember ? (
                      <ErkBadge tone="white">{t('group.member')}</ErkBadge>
                    ) : (
                      <ErkButton
                        size="sm"
                        variant="ghost"
                        loading={joinBusy}
                        onClick={() => {
                          setJoinCode(c.joinCode)
                          void (async () => {
                            setJoinBusy(true)
                            try {
                              await api.joinCommunity(c.joinCode)
                              await loadConversations()
                              pushToast('ok', t('newchat.joinedToast', { name: c.name }))
                              onClose()
                            } catch (err) {
                              pushToast('error', err instanceof Error ? err.message : t('newchat.joinFailed'))
                            } finally {
                              setJoinBusy(false)
                            }
                          })()
                        }}
                        aria-label={'Join community ' + c.name}
                      >
                        {t('newchat.join')}
                      </ErkButton>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* create community — success state pins the join code so it can
                actually be shared (it is never shown anywhere else in the UI) */}
            {createOpen ? (
              createdCode ? (
                <div className="mt-3 space-y-3 rounded-2xl border border-erk-line bg-erk/6 p-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-bold text-erk-bright">
                      {t('newchat.communityLive', { name: communityName.trim() || t('newchat.title') })}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-erk-dim">{t('newchat.joinCode')}</span>
                    <span className="rounded-lg border border-erk-line bg-erk-surface px-2.5 py-1 text-[14px] font-bold tracking-[0.25em] text-erk-bright">
                      {createdCode}
                    </span>
                    <ErkButton
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        void navigator.clipboard?.writeText(createdCode).catch(() => {})
                        pushToast('ok', t('toast.joinCodeCopied'))
                      }}
                    >
                      {t('common.copy')}
                    </ErkButton>
                  </div>
                  <div className="flex items-center gap-2">
                    <ErkButton size="sm" variant="primary" onClick={onClose}>
                      {t('common.done')}
                    </ErkButton>
                  </div>
                </div>
              ) : (
              <div className="mt-3 space-y-2 rounded-2xl border border-erk-line p-3">
                <ErkInput
                  placeholder={t('newchat.communityName')}
                  value={communityName}
                  maxLength={64}
                  onChange={(e) => setCommunityName(e.target.value)}
                />
                <ErkInput
                  placeholder={t('newchat.topicOptional')}
                  value={communityTopic}
                  maxLength={160}
                  onChange={(e) => setCommunityTopic(e.target.value)}
                />
                <div className="flex items-center gap-2">
                  <ErkButton
                    variant="primary"
                    size="sm"
                    loading={createBusy}
                    disabled={!communityName.trim()}
                    onClick={() => void createCommunity()}
                  >
                    {t('newchat.createCommunity')}
                  </ErkButton>
                  <ErkButton size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
                    {t('common.cancel')}
                  </ErkButton>
                </div>
              </div>
              )
            ) : (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="mt-3 w-full rounded-2xl border border-dashed border-erk-line py-2.5 text-[12px] font-semibold text-erk-dim transition-colors hover:border-erk-dim hover:text-erk"
              >
                {t('newchat.foundCommunity')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* sticky group creation bar (people tab) — private groups by default */}
      {tab === 'people' && selected.size > 0 ? (
        <div className="sticky bottom-0 -mx-5 -mb-5 mt-4 border-t border-erk-line bg-erk-surface px-5 py-3">
          <div className="flex items-center gap-2">
            <NDotText className="shrink-0 text-[12px] font-semibold text-erk">
              {t('newchat.selectedCount', { count: selected.size })}
            </NDotText>
            {mode === 'group' ? (
              <>
                <div className="min-w-0 flex-1">
                  <ErkInput
                    placeholder={t('group.name')}
                    value={groupName}
                    maxLength={64}
                    onChange={(e) => setGroupName(e.target.value)}
                  />
                </div>
                <ErkButton
                  variant="danger"
                  size="sm"
                  className="shrink-0"
                  loading={busy}
                  disabled={!groupName.trim()}
                  onClick={() => void create()}
                >
                  {t('newchat.createPrivateGroup')}
                </ErkButton>
              </>
            ) : null}
          </div>
          <p className="mt-1.5 text-[10.5px] text-erk-dim">
            {t('newchat.privateGroupHint')}
          </p>
        </div>
      ) : null}
    </div>
  )
}
