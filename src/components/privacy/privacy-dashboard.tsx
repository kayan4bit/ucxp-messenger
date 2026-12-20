'use client'

// ─────────────────────────────────────────────────────────────
// PRIVACY CENTER — the central dashboard (Part 3).
//
// Every control here is REAL: server-enforced gates hit live
// routes, client prefs drive the on-device pipelines, the engine
// health check actually boots MediaPipe, the permission dashboard
// queries navigator.permissions, and the feature matrix comes
// from the honest registry (nothing is claimed that is not
// enforced).
// ─────────────────────────────────────────────────────────────

import React from 'react'
import { ErModal, ErkButton, NDotText, DotSwitch, DotSpinner, ErkBadge, DotRule } from '@/components/ucxp/primitives'
import { useI18n } from '@/lib/i18n'
import { useErkama } from '@/lib/store'
import {
  PRIVACY_FEATURES,
  CATEGORY_LABELS,
  countByStatus,
  type FeatureCategory,
  type FeatureStatus,
  type PrivacyFeatureEntry,
} from '@/lib/privacy/registry'
import { faceEngineState, getFaceDetector } from '@/lib/privacy/face-engine'
import type { Audience } from '@/lib/privacy/contracts'
import type { SecurityEventDTO } from '@/lib/contracts'

const DASHBOARD_SECTIONS: { id: string; labelKey: string; category: FeatureCategory | 'core' }[] = [
  { id: 'overview', labelKey: 'priv.sec.overview', category: 'core' },
  { id: 'pictures', labelKey: 'priv.sec.pictures', category: 'faces-images' },
  { id: 'video', labelKey: 'priv.sec.video', category: 'video' },
  { id: 'calls', labelKey: 'priv.sec.calls', category: 'live-calls' },
  { id: 'identity', labelKey: 'priv.sec.identity', category: 'account-identity' },
  { id: 'messaging', labelKey: 'priv.sec.messaging', category: 'messaging' },
  { id: 'metadata', labelKey: 'priv.sec.metadata', category: 'media-metadata' },
  { id: 'location', labelKey: 'priv.sec.location', category: 'location' },
  { id: 'files', labelKey: 'priv.sec.files', category: 'files' },
  { id: 'ai', labelKey: 'priv.sec.ai', category: 'ai-data' },
  { id: 'security', labelKey: 'priv.sec.security', category: 'account-security' },
  { id: 'social', labelKey: 'priv.sec.social', category: 'social' },
  { id: 'device', labelKey: 'priv.sec.device', category: 'device' },
  { id: 'controls', labelKey: 'priv.sec.controls', category: 'controls' },
]

const STATUS_STYLE: Record<FeatureStatus, string> = {
  on: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
  managed: 'bg-erk/10 text-erk-bright border-erk/40',
  partial: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
  unavailable: 'bg-erk-red/15 text-erk-red border-erk-red/40',
  planned: 'bg-erk-line/30 text-erk-dim border-erk-line',
}

function StatusChip({ status }: { status: FeatureStatus }) {
  return (
    <span className={`inline-block rounded border px-1.5 py-[1px] font-mono text-[8px] uppercase tracking-wider ${STATUS_STYLE[status]}`}>
      {status}
    </span>
  )
}

/** One toggle row (server-enforced or client pref). */
function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string
  description?: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[12px] font-semibold text-erk-bright">{title}</p>
        {description ? <p className="mt-0.5 text-[11px] leading-snug text-erk-dim">{description}</p> : null}
      </div>
      <DotSwitch checked={checked} onChange={onChange} label={title} />
    </div>
  )
}

function AudienceRow({
  title,
  description,
  value,
  onChange,
}: {
  title: string
  description?: string
  value: Audience
  onChange: (v: Audience) => void
}) {
  return (
    <div className="px-3 py-2.5">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <p className="text-[12px] font-semibold text-erk-bright">{title}</p>
        {description ? <p className="text-[10px] text-erk-dim">{description}</p> : null}
      </div>
      <div className="flex overflow-hidden rounded border border-erk-line/60">
        {(['EVERYONE', 'CONTACTS', 'NOBODY'] as Audience[]).map((a) => (
          <button
            key={a}
            onClick={() => onChange(a)}
            className={`flex-1 px-2 py-1.5 font-mono text-[9px] uppercase tracking-wider transition-colors ${
              value === a ? 'bg-erk-invert text-erk-bg' : 'text-erk-dim hover:bg-erk-line/20'
            }`}
          >
            {a}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Feature matrix rows for one category. */
function FeatureList({ entries }: { entries: PrivacyFeatureEntry[] }) {
  const { t } = useI18n()
  return (
    <div className="max-h-96 space-y-1 overflow-y-auto pr-1 erk-scroll">
      {entries.map((f) => (
        <div key={f.id} className="rounded border border-erk-line/40 bg-erk-bg/40 px-3 py-2">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11.5px] font-medium leading-snug text-erk-bright">{f.title}</p>
            <StatusChip status={f.status} />
          </div>
          <p className="mt-0.5 text-[10px] leading-snug text-erk-dim">
            <span className="text-erk/80">{t('priv.enforcedBy')}:</span> {f.how}
          </p>
        </div>
      ))}
    </div>
  )
}

export function PrivacyCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const privacyServer = useErkama((s) => s.privacyServer)
  const privacyClient = useErkama((s) => s.privacyClient)
  const setPrivacyServer = useErkama((s) => s.setPrivacyServer)
  const setPrivacyClient = useErkama((s) => s.setPrivacyClient)
  const blockedIds = useErkama((s) => s.blockedIds)
  const users = useErkama((s) => s.users)
  const unblockUser = useErkama((s) => s.unblockUser)
  const [section, setSection] = React.useState('overview')
  const [engineState, setEngineState] = React.useState<string>('idle')
  const [engineBusy, setEngineBusy] = React.useState(false)
  const [permissions, setPermissions] = React.useState<Record<string, string>>({})
  const [events, setEvents] = React.useState<SecurityEventDTO[] | null>(null)
  const [totpBusy, setTotpBusy] = React.useState(false)
  const [totpSecret, setTotpSecret] = React.useState<{ secret: string; otpauth: string } | null>(null)
  const [totpCode, setTotpCode] = React.useState('')
  const [totpEnabled, setTotpEnabled] = React.useState<boolean | null>(null)
  const [totpPassword, setTotpPassword] = React.useState('')

  // ── engine health check (boots the real detector) ──
  const runHealthCheck = async () => {
    setEngineBusy(true)
    try {
      await getFaceDetector()
      setEngineState(faceEngineState().state)
    } catch {
      setEngineState(faceEngineState().state)
    } finally {
      setEngineBusy(false)
    }
  }
  React.useEffect(() => {
    if (open) setEngineState(faceEngineState().state)
  }, [open])

  // ── permission dashboard (real navigator.permissions) ──
  React.useEffect(() => {
    if (!open || section !== 'device') return
    const names = ['camera', 'microphone', 'notifications', 'geolocation', 'clipboard-read']
    const run = async () => {
      const out: Record<string, string> = {}
      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        for (const n of names) {
          try {
            const st = await navigator.permissions.query({ name: n as PermissionName })
            out[n] = st.state
          } catch {
            out[n] = 'unqueryable'
          }
        }
      }
      setPermissions(out)
    }
    void run()
  }, [open, section])

  // ── activity history (server security events) ──
  React.useEffect(() => {
    if (!open || section !== 'controls') return
    void (async () => {
      try {
        const res = await fetch('/api/security/events?limit=40', {
          headers: { Authorization: `Bearer ${useErkama.getState().sessionToken}` },
        })
        const data = (await res.json()) as { events?: SecurityEventDTO[] }
        setEvents(data.events ?? [])
      } catch {
        setEvents([])
      }
    })()
  }, [open, section])

  // ── TOTP state ──
  React.useEffect(() => {
    if (!open || section !== 'security') return
    void (async () => {
      try {
        const res = await fetch('/api/auth/totp', {
          headers: { Authorization: `Bearer ${useErkama.getState().sessionToken}` },
        })
        const data = (await res.json()) as { enabled: boolean }
        setTotpEnabled(data.enabled)
      } catch {
        setTotpEnabled(null)
      }
    })()
  }, [open, section])

  const totpSetup = async () => {
    setTotpBusy(true)
    try {
      const res = await fetch('/api/auth/totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${useErkama.getState().sessionToken}` },
        body: JSON.stringify({ action: 'setup' }),
      })
      const data = (await res.json()) as { secret: string; otpauth: string }
      setTotpSecret(data)
    } catch {
      setTotpSecret(null)
    } finally {
      setTotpBusy(false)
    }
  }

  const totpEnable = async () => {
    if (!totpCode) return
    setTotpBusy(true)
    try {
      const res = await fetch('/api/auth/totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${useErkama.getState().sessionToken}` },
        body: JSON.stringify({ action: 'enable', code: totpCode }),
      })
      if (res.ok) {
        setTotpEnabled(true)
        setTotpSecret(null)
        setTotpCode('')
      }
    } finally {
      setTotpBusy(false)
    }
  }

  const totpDisable = async () => {
    if (!totpPassword) return
    setTotpBusy(true)
    try {
      const res = await fetch('/api/auth/totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${useErkama.getState().sessionToken}` },
        body: JSON.stringify({ action: 'disable', password: totpPassword, code: totpCode }),
      })
      if (res.ok) {
        setTotpEnabled(false)
        setTotpPassword('')
        setTotpCode('')
      }
    } finally {
      setTotpBusy(false)
    }
  }

  // ── presets ──
  const applyPreset = (level: 'standard' | 'high' | 'max') => {
    if (level === 'standard') {
      void setPrivacyServer({
        searchVisible: true,
        showOnline: true,
        showLastSeen: true,
        showAvatar: true,
        whoCanMessage: 'EVERYONE',
        whoCanCall: 'EVERYONE',
        whoCanInvite: 'EVERYONE',
      })
    } else if (level === 'high') {
      void setPrivacyServer({
        searchVisible: true,
        showOnline: false,
        showLastSeen: false,
        showAvatar: true,
        whoCanMessage: 'CONTACTS',
        whoCanCall: 'CONTACTS',
        whoCanInvite: 'CONTACTS',
      })
    } else {
      void setPrivacyServer({
        searchVisible: false,
        showOnline: false,
        showLastSeen: false,
        showAvatar: false,
        whoCanMessage: 'CONTACTS',
        whoCanCall: 'CONTACTS',
        whoCanInvite: 'NOBODY',
      })
    }
    void setPrivacyClient({
      imageFaceGuard: level !== 'standard' ? true : true,
      autoBlurAll: true,
      stripMetadata: true,
      piiGuard: true,
      videoFaceGuard: true,
      callFaceBlur: level === 'max',
      callFailClosed: true,
      gpsWarn: true,
    })
  }

  const counts = countByStatus()
  const entries = PRIVACY_FEATURES
  const byCategory = (cat: FeatureCategory) => entries.filter((e) => e.category === cat)
  const activeSection = DASHBOARD_SECTIONS.find((s) => s.id === section)

  return (
    <ErModal open={open} onClose={onClose} title={t('priv.title')} width="max-w-3xl">
      <div className="flex gap-3">
        {/* section rail */}
        <nav className="hidden w-44 shrink-0 space-y-0.5 sm:block" aria-label={t('priv.title')}>
          {DASHBOARD_SECTIONS.map((s) => (
            <button
              key={s.id}
              onClick={() => setSection(s.id)}
              className={`block w-full rounded px-3 py-2 text-left font-mono text-[10px] uppercase tracking-wider transition-colors ${
                section === s.id ? 'bg-erk-invert text-erk-bg' : 'text-erk-dim hover:bg-erk-line/20 hover:text-erk-bright'
              }`}
            >
              {t(s.labelKey)}
            </button>
          ))}
        </nav>

        {/* content */}
        <div className="min-w-0 flex-1">
          {/* mobile section select */}
          <select
            value={section}
            onChange={(e) => setSection(e.target.value)}
            className="mb-3 w-full rounded border border-erk-line/60 bg-erk-surface px-2 py-2 font-mono text-[10px] uppercase text-erk-bright sm:hidden"
            aria-label={t('priv.title')}
          >
            {DASHBOARD_SECTIONS.map((s) => (
              <option key={s.id} value={s.id}>
                {t(s.labelKey)}
              </option>
            ))}
          </select>

          <div className="max-h-[60vh] overflow-y-auto pr-1 erk-scroll" role="tabpanel">
            {/* ── OVERVIEW ── */}
            {section === 'overview' ? (
              <div className="space-y-3">
                {/* engine health */}
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-2 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.engineHealth')}
                  </NDotText>
                  <div className="flex items-center gap-2">
                    {engineBusy ? (
                      <DotSpinner className="text-erk" />
                    ) : null}
                    <span className={`font-mono text-[11px] uppercase ${engineState === 'ready' ? 'text-emerald-400' : engineState === 'failed' || engineState === 'unsupported' ? 'text-erk-red' : 'text-amber-300'}`}>
                      {`FACE ENGINE: ${engineState.toUpperCase()}`}
                    </span>
                    <ErkButton size="sm" variant="ghost" onClick={() => void runHealthCheck()} disabled={engineBusy}>
                      {t('priv.runCheck')}
                    </ErkButton>
                  </div>
                  <p className="mt-1 text-[10px] text-erk-dim">{t('priv.engineExpl')}</p>
                </div>

                {/* honest status counts */}
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-2 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.coverage')}
                  </NDotText>
                  <div className="flex flex-wrap gap-2">
                    {(Object.entries(counts) as [FeatureStatus, number][]).map(([st, n]) => (
                      <span key={st} className="flex items-center gap-1.5">
                        <StatusChip status={st} />
                        <span className="font-mono text-[11px] text-erk-bright">{n}</span>
                      </span>
                    ))}
                    <span className="ml-auto font-mono text-[11px] text-erk-dim">{`${entries.length} ${t('priv.total')}`}</span>
                  </div>
                  <p className="mt-1.5 text-[10px] leading-snug text-erk-dim">{t('priv.coverageExpl')}</p>
                </div>

                {/* presets */}
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-2 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.presets')}
                  </NDotText>
                  <div className="flex flex-wrap gap-2">
                    <ErkButton size="sm" variant="ghost" onClick={() => applyPreset('standard')}>
                      {t('priv.presetStandard')}
                    </ErkButton>
                    <ErkButton size="sm" variant="ghost" onClick={() => applyPreset('high')}>
                      {t('priv.presetHigh')}
                    </ErkButton>
                    <ErkButton size="sm" variant="primary" onClick={() => applyPreset('max')}>
                      {t('priv.presetMax')}
                    </ErkButton>
                  </div>
                  <p className="mt-1.5 text-[10px] text-erk-dim">{t('priv.presetsExpl')}</p>
                </div>

                {/* quick gates */}
                {privacyServer ? (
                  <div className="rounded border border-erk-line/50 bg-erk-bg/50">
                    <div className="px-3 pt-3">
                      <NDotText className="text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                        {t('priv.quickGates')}
                      </NDotText>
                    </div>
                    <ToggleRow
                      title={t('priv.searchVisible')}
                      description={t('priv.searchVisibleDesc')}
                      checked={privacyServer.searchVisible}
                      onChange={(v) => void setPrivacyServer({ searchVisible: v })}
                    />
                    <DotRule className="mx-3" />
                    <ToggleRow
                      title={t('priv.showOnline')}
                      checked={privacyServer.showOnline}
                      onChange={(v) => void setPrivacyServer({ showOnline: v })}
                    />
                    <DotRule className="mx-3" />
                    <ToggleRow
                      title={t('priv.showLastSeen')}
                      checked={privacyServer.showLastSeen}
                      onChange={(v) => void setPrivacyServer({ showLastSeen: v })}
                    />
                    <DotRule className="mx-3" />
                    <ToggleRow
                      title={t('priv.showAvatar')}
                      checked={privacyServer.showAvatar}
                      onChange={(v) => void setPrivacyServer({ showAvatar: v })}
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2 p-3 text-[11px] text-erk-dim">
                    <DotSpinner className="text-erk" /> {t('priv.loading')}
                  </div>
                )}
              </div>
            ) : null}

            {/* ── PICTURES (client prefs + features) ── */}
            {section === 'pictures' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50">
                  <ToggleRow
                    title={t('priv.faceGuard')}
                    description={t('priv.faceGuardDesc')}
                    checked={privacyClient.imageFaceGuard}
                    onChange={(v) => void setPrivacyClient({ imageFaceGuard: v })}
                  />
                  <DotRule className="mx-3" />
                  <ToggleRow
                    title={t('priv.autoBlurAll')}
                    checked={privacyClient.autoBlurAll}
                    onChange={(v) => void setPrivacyClient({ autoBlurAll: v })}
                  />
                  <DotRule className="mx-3" />
                  <ToggleRow
                    title={t('priv.stripMetadata')}
                    description={t('priv.stripMetadataDesc')}
                    checked={privacyClient.stripMetadata}
                    onChange={(v) => void setPrivacyClient({ stripMetadata: v })}
                  />
                  <DotRule className="mx-3" />
                  <ToggleRow
                    title={t('priv.gpsWarn')}
                    checked={privacyClient.gpsWarn}
                    onChange={(v) => void setPrivacyClient({ gpsWarn: v })}
                  />
                </div>
                <FeatureList entries={byCategory('faces-images')} />
              </div>
            ) : null}

            {/* ── VIDEO ── */}
            {section === 'video' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50">
                  <ToggleRow
                    title={t('priv.videoGuard')}
                    description={t('priv.videoGuardDesc')}
                    checked={privacyClient.videoFaceGuard}
                    onChange={(v) => void setPrivacyClient({ videoFaceGuard: v })}
                  />
                </div>
                <FeatureList entries={byCategory('video')} />
              </div>
            ) : null}

            {/* ── LIVE CALLS ── */}
            {section === 'calls' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50">
                  <ToggleRow
                    title={t('priv.callBlur')}
                    description={t('priv.callBlurDesc')}
                    checked={privacyClient.callFaceBlur}
                    onChange={(v) => void setPrivacyClient({ callFaceBlur: v })}
                  />
                  <DotRule className="mx-3" />
                  <ToggleRow
                    title={t('priv.callFailClosed')}
                    description={t('priv.callFailClosedDesc')}
                    checked={privacyClient.callFailClosed}
                    onChange={(v) => void setPrivacyClient({ callFailClosed: v })}
                  />
                </div>
                <FeatureList entries={byCategory('live-calls')} />
              </div>
            ) : null}

            {/* ── IDENTITY (server gates) ── */}
            {section === 'identity' && privacyServer ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50">
                  <ToggleRow title={t('priv.searchVisible')} description={t('priv.searchVisibleDesc')} checked={privacyServer.searchVisible} onChange={(v) => void setPrivacyServer({ searchVisible: v })} />
                  <DotRule className="mx-3" />
                  <ToggleRow title={t('priv.showOnline')} checked={privacyServer.showOnline} onChange={(v) => void setPrivacyServer({ showOnline: v })} />
                  <DotRule className="mx-3" />
                  <ToggleRow title={t('priv.showLastSeen')} checked={privacyServer.showLastSeen} onChange={(v) => void setPrivacyServer({ showLastSeen: v })} />
                  <DotRule className="mx-3" />
                  <ToggleRow title={t('priv.showAvatar')} checked={privacyServer.showAvatar} onChange={(v) => void setPrivacyServer({ showAvatar: v })} />
                </div>
                <FeatureList entries={byCategory('account-identity')} />
              </div>
            ) : null}
            {section === 'identity' && !privacyServer ? <p className="p-3 text-[11px] text-erk-dim">{t('priv.loading')}</p> : null}

            {/* ── MESSAGING ── */}
            {section === 'messaging' ? (
              <div className="space-y-3">
                {privacyServer ? (
                  <div className="rounded border border-erk-line/50 bg-erk-bg/50">
                    <AudienceRow title={t('priv.whoCanMessage')} value={privacyServer.whoCanMessage} onChange={(v) => void setPrivacyServer({ whoCanMessage: v })} />
                    <DotRule className="mx-3" />
                    <AudienceRow title={t('priv.whoCanCall')} value={privacyServer.whoCanCall} onChange={(v) => void setPrivacyServer({ whoCanCall: v })} />
                    <DotRule className="mx-3" />
                    <AudienceRow title={t('priv.whoCanInvite')} value={privacyServer.whoCanInvite} onChange={(v) => void setPrivacyServer({ whoCanInvite: v })} />
                  </div>
                ) : null}
                {/* blocked users */}
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-2 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.blocked')} ({blockedIds.length})
                  </NDotText>
                  {blockedIds.length === 0 ? (
                    <p className="text-[11px] text-erk-dim">{t('priv.noBlocks')}</p>
                  ) : (
                    <div className="space-y-1.5">
                      {blockedIds.map((id) => (
                        <div key={id} className="flex items-center justify-between gap-2">
                          <span className="truncate text-[11.5px] text-erk-bright">
                            {users[id]?.displayName ?? id.slice(0, 12)}
                          </span>
                          <ErkButton size="sm" variant="ghost" onClick={() => void unblockUser(id)}>
                            {t('priv.unblock')}
                          </ErkButton>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <FeatureList entries={byCategory('messaging')} />
              </div>
            ) : null}

            {/* ── METADATA ── */}
            {section === 'metadata' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50">
                  <ToggleRow title={t('priv.stripMetadata')} description={t('priv.stripMetadataDesc')} checked={privacyClient.stripMetadata} onChange={(v) => void setPrivacyClient({ stripMetadata: v })} />
                  <DotRule className="mx-3" />
                  <ToggleRow title={t('priv.gpsWarn')} checked={privacyClient.gpsWarn} onChange={(v) => void setPrivacyClient({ gpsWarn: v })} />
                </div>
                <FeatureList entries={byCategory('media-metadata')} />
              </div>
            ) : null}

            {/* ── generic categories ── */}
            {section === 'location' ? <FeatureList entries={byCategory('location')} /> : null}
            {section === 'files' ? <FeatureList entries={byCategory('files')} /> : null}

            {/* ── AI & DATA ── */}
            {section === 'ai' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-1 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.aiTitle')}
                  </NDotText>
                  <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-erk-dim">
                    <li>{t('priv.aiOnDevice')}</li>
                    <li>{t('priv.aiNoTraining')}</li>
                    <li>{t('priv.aiNoBiometrics')}</li>
                    <li>{t('priv.aiOptional')}</li>
                  </ul>
                </div>
                <FeatureList entries={byCategory('ai-data')} />
              </div>
            ) : null}

            {/* ── ACCOUNT SECURITY (TOTP setup lives here) ── */}
            {section === 'security' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-1 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.twoFactor')}
                  </NDotText>
                  {totpEnabled === null ? (
                    <p className="text-[11px] text-erk-dim">{t('priv.loading')}</p>
                  ) : totpEnabled ? (
                    <div className="space-y-2">
                      <p className="text-[11px] text-emerald-400">{t('priv.totpOn')}</p>
                      <input
                        type="password"
                        value={totpPassword}
                        onChange={(e) => setTotpPassword(e.target.value)}
                        placeholder={t('priv.password')}
                        className="w-full rounded border border-erk-line/60 bg-erk-bg px-2 py-1.5 text-[12px] text-erk-bright"
                      />
                      <input
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="000000"
                        inputMode="numeric"
                        className="w-full rounded border border-erk-line/60 bg-erk-bg px-2 py-1.5 font-mono text-[12px] text-erk-bright"
                      />
                      <ErkButton size="sm" variant="danger" onClick={() => void totpDisable()} loading={totpBusy}>
                        {t('priv.totpDisable')}
                      </ErkButton>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {!totpSecret ? (
                        <>
                          <p className="text-[11px] text-erk-dim">{t('priv.totpOff')}</p>
                          <ErkButton size="sm" variant="primary" onClick={() => void totpSetup()} loading={totpBusy}>
                            {t('priv.totpSetup')}
                          </ErkButton>
                        </>
                      ) : (
                        <>
                          <p className="text-[11px] text-erk-bright">{t('priv.totpScan')}</p>
                          <div className="rounded border border-erk-line/40 bg-erk-bg p-2 font-mono text-[10px] break-all text-erk-bright">
                            {totpSecret.secret}
                          </div>
                          <input
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="000000"
                            inputMode="numeric"
                            className="w-full rounded border border-erk-line/60 bg-erk-bg px-2 py-1.5 font-mono text-[12px] text-erk-bright"
                          />
                          <ErkButton size="sm" variant="primary" onClick={() => void totpEnable()} loading={totpBusy}>
                            {t('priv.totpConfirm')}
                          </ErkButton>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <FeatureList entries={byCategory('account-security')} />
              </div>
            ) : null}

            {section === 'social' ? <FeatureList entries={byCategory('social')} /> : null}

            {/* ── DEVICE PERMISSIONS ── */}
            {section === 'device' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-2 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.permissions')}
                  </NDotText>
                  {Object.keys(permissions).length === 0 ? (
                    <p className="text-[11px] text-erk-dim">{t('priv.loading')}</p>
                  ) : (
                    <div className="space-y-1">
                      {Object.entries(permissions).map(([name, state]) => (
                        <div key={name} className="flex items-center justify-between text-[11.5px]">
                          <span className="text-erk-bright">{name}</span>
                          <span
                            className={`font-mono text-[10px] uppercase ${
                              state === 'granted' ? 'text-emerald-400' : state === 'denied' ? 'text-erk-red' : 'text-erk-dim'
                            }`}
                          >
                            {state}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mt-1.5 text-[10px] text-erk-dim">{t('priv.permissionsExpl')}</p>
                </div>
                <FeatureList entries={byCategory('device')} />
              </div>
            ) : null}

            {/* ── CONTROLS + ACTIVITY ── */}
            {section === 'controls' ? (
              <div className="space-y-3">
                <div className="rounded border border-erk-line/50 bg-erk-bg/50 p-3">
                  <NDotText className="mb-2 block text-[10px] uppercase tracking-wider text-erk-dim" weight={700}>
                    {t('priv.activity')}
                  </NDotText>
                  {events === null ? (
                    <p className="text-[11px] text-erk-dim">{t('priv.loading')}</p>
                  ) : events.length === 0 ? (
                    <p className="text-[11px] text-erk-dim">{t('priv.noActivity')}</p>
                  ) : (
                    <div className="max-h-40 space-y-0.5 overflow-y-auto pr-1 erk-scroll font-mono text-[10px]">
                      {events.map((e) => (
                        <div key={e.id} className="flex items-baseline gap-2">
                          <span className="shrink-0 text-erk-dim">{new Date(e.createdAt).toLocaleString()}</span>
                          <span className="text-erk-bright">{e.kind}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <FeatureList entries={byCategory('controls')} />
              </div>
            ) : null}

            {/* footer note */}
            {activeSection && activeSection.category !== 'core' ? (
              <p className="mt-3 text-center font-mono text-[9px] uppercase tracking-wider text-erk-dim/70">
                {CATEGORY_LABELS[activeSection.category as FeatureCategory]} · {t('priv.registryNote')}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </ErModal>
  )
}
