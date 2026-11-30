'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Privacy view, exact Figma layout:
// sidebar (Privacy center nav) + main hero ("Your space. Your
// rules."), 3 feature cards, Media protection settings card
// (toggles · Blur/Pixelate segmented · intensity slider) and
// the "Nothing sent by surprise." banner. Every control writes
// the real stores (setPrivacyClient / updateSettings).
// Extra sections (Messages & identity, Calls, Notifications)
// hold the remaining live settings in the same design.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import {
  Bell,
  Lock,
  MessageCircle,
  Phone,
  ShieldCheck,
  Video,
  ArrowLeft,
} from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { Segmented, Slider, Toggle } from './chrome'

type Section = 'overview' | 'identity' | 'media' | 'calls' | 'notifications'

// ── PRIVACY HARDENING SCORE ──────────────────────────────────
// NEW: a live audit of every protection guarding this account.
// Ten checks, all read from the real client store — no server
// round-trip, nothing leaves the device. Each item that is off
// shows a one-tap "Enable" fix that writes the same setters the
// rest of this panel uses.
function PrivacyScore() {
  const { t } = useI18n()
  const privacyClient = useErkama((s) => s.privacyClient)
  const setPrivacyClient = useErkama((s) => s.setPrivacyClient)
  const me = useErkama((s) => s.me)
  const updateSettings = useErkama((s) => s.updateSettings)
  const settings = me?.settings

  const setS = (patch: Parameters<typeof updateSettings>[0]) => void updateSettings(patch)

  const items: Array<{ id: string; label: string; on: boolean; fix?: () => void }> = [
    {
      id: 'e2ee',
      label: t('shell.privScoreE2ee'),
      // The vault is sealed on-device; messages are always AES-GCM sealed
      // before they ever leave the client. Signed in ⇒ active.
      on: !!me,
    },
    {
      id: 'meta',
      label: t('shell.privScoreMeta'),
      on: privacyClient.stripMetadata,
      fix: () => void setPrivacyClient({ stripMetadata: true }),
    },
    {
      id: 'faces',
      label: t('shell.privScoreFaces'),
      on: privacyClient.imageFaceGuard,
      fix: () => void setPrivacyClient({ imageFaceGuard: true }),
    },
    {
      id: 'pii',
      label: t('shell.privScorePii'),
      on: privacyClient.piiGuard,
      fix: () => void setPrivacyClient({ piiGuard: true }),
    },
    {
      id: 'gps',
      label: t('shell.privScoreGps'),
      on: privacyClient.gpsWarn,
      fix: () => void setPrivacyClient({ gpsWarn: true }),
    },
    {
      id: 'preview',
      label: t('shell.privScorePreview'),
      on: privacyClient.metaPreview,
      fix: () => void setPrivacyClient({ metaPreview: true }),
    },
    {
      id: 'callblur',
      label: t('shell.privScoreCallBlur'),
      on: privacyClient.callFaceBlur,
      fix: () => void setPrivacyClient({ callFaceBlur: true }),
    },
    {
      id: 'ip',
      label: t('shell.privScoreIp'),
      on: settings?.ipShield ?? true,
      fix: () => setS({ ipShield: true }),
    },
    {
      id: 'ghost',
      label: t('shell.privScoreGhost'),
      on: !!(settings?.ghostMode || settings?.presence === false),
      fix: () => setS({ ghostMode: true }),
    },
    {
      id: 'lock',
      label: t('shell.privScoreLock'),
      on: (settings?.autoLockMinutes ?? 0) > 0,
      fix: () => setS({ autoLockMinutes: 5 }),
    },
  ]

  const enabled = items.filter((it) => it.on).length
  const pct = Math.round((enabled / items.length) * 100)

  return (
    <div className="ucxp-priv-card" style={{ gridColumn: '1 / -1', alignItems: 'stretch' }}>
      <ShieldCheck strokeWidth={2} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="ucxp-priv-card-title">
          {t('shell.privScoreTitle')}
          <span
            aria-label={`${pct}%`}
            style={{
              marginLeft: 10,
              fontVariantNumeric: 'tabular-nums',
              fontSize: 13,
              fontWeight: 700,
              color: pct === 100 ? 'var(--ucxp-ok, #0e9f6e)' : pct >= 70 ? '#b8860b' : '#d71921',
            }}
          >
            {pct}%
          </span>
        </div>
        <div className="ucxp-priv-card-body">{t('shell.privScoreSub')}</div>
        {/* progress bar — pure CSS, no extra deps */}
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          style={{
            marginTop: 10,
            height: 6,
            width: '100%',
            maxWidth: 420,
            background: 'rgba(0,0,0,0.08)',
            borderRadius: 999,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: '100%',
              width: `${pct}%`,
              background: pct === 100 ? 'var(--ucxp-ok, #0e9f6e)' : '#d71921',
              borderRadius: 999,
              transition: 'width 240ms ease',
            }}
          />
        </div>
        {/* checklist chips */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          {items.map((it) => (
            <span
              key={it.id}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                lineHeight: 1,
                padding: '6px 10px',
                borderRadius: 999,
                border: '1px solid rgba(0,0,0,0.10)',
                background: it.on ? 'rgba(14,159,110,0.08)' : 'rgba(215,25,33,0.06)',
                color: 'inherit',
              }}
            >
              <span
                aria-hidden
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: it.on ? 'var(--ucxp-ok, #0e9f6e)' : '#d71921',
                  flexShrink: 0,
                }}
              />
              {it.label}
              {!it.on && it.fix ? (
                <button
                  type="button"
                  className="ucxp-ghost-pill"
                  style={{ padding: '3px 8px', fontSize: 11, marginLeft: 2 }}
                  onClick={it.fix}
                >
                  {t('shell.privScoreFix')}
                </button>
              ) : null}
            </span>
          ))}
        </div>
        {pct === 100 ? (
          <div style={{ marginTop: 10, fontSize: 12, fontWeight: 600, color: 'var(--ucxp-ok, #0e9f6e)' }}>
            {t('shell.privScoreDone')}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export default function PrivacyView({ onBackToMessages }: { onBackToMessages: () => void }) {
  const { t } = useI18n()
  const [section, setSection] = React.useState<Section>('overview')

  const privacyClient = useErkama((s) => s.privacyClient)
  const setPrivacyClient = useErkama((s) => s.setPrivacyClient)
  const me = useErkama((s) => s.me)
  const updateSettings = useErkama((s) => s.updateSettings)
  const settings = me?.settings

  const setS = (patch: Parameters<typeof updateSettings>[0]) => void updateSettings(patch)

  const navItems: Array<{ id: Section; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: t('shell.privOverview'), icon: <ShieldCheck strokeWidth={2} /> },
    { id: 'identity', label: t('shell.privIdentity'), icon: <MessageCircle strokeWidth={2} /> },
    { id: 'media', label: t('shell.privPhotos'), icon: <Video strokeWidth={2} /> },
    { id: 'calls', label: t('shell.privCalls'), icon: <Phone strokeWidth={2} /> },
    { id: 'notifications', label: t('shell.privNotifications'), icon: <Bell strokeWidth={2} /> },
  ]

  return (
    <>
      <div className="ucxp-sep" />
      <div className="ucxp-col ucxp-priv-side ucxp-scroll">
        <h1 className="ucxp-priv-side-title">{t('shell.privacyTitle')}</h1>
        <p className="ucxp-priv-side-sub">{t('shell.privacySub')}</p>
        <nav className="ucxp-priv-nav" aria-label={t('shell.privacyTitle')}>
          {navItems.map((it) => (
            <button
              key={it.id}
              type="button"
              className={`ucxp-priv-nav-item ${section === it.id ? 'is-active' : ''}`}
              onClick={() => setSection(it.id)}
              aria-current={section === it.id ? 'true' : undefined}
            >
              {it.icon}
              {it.label}
            </button>
          ))}
        </nav>
        <div className="ucxp-priv-side-card">
          <Lock strokeWidth={2} />
          <div>
            <div className="ucxp-priv-side-card-title">{t('shell.privateByDesign')}</div>
            <div className="ucxp-priv-side-card-body">{t('shell.privateByDesignHint')}</div>
          </div>
        </div>
      </div>

      <div className="ucxp-col ucxp-priv-main ucxp-scroll">
        {section === 'overview' ? (
          <>
            <div className="ucxp-eyebrow">{t('shell.privEyebrow')}</div>
            <h1 className="ucxp-priv-h1">{t('shell.privHeroTitle')}</h1>
            <p className="ucxp-priv-h1sub">{t('shell.privHeroSub')}</p>

            <PrivacyScore />

            <div className="ucxp-priv-cards">
              <div className="ucxp-priv-card">
                <Lock strokeWidth={2} />
                <div className="ucxp-priv-card-title">{t('shell.privCard1t')}</div>
                <div className="ucxp-priv-card-body">{t('shell.privCard1d')}</div>
              </div>
              <div className="ucxp-priv-card">
                <ShieldCheck strokeWidth={2} />
                <div className="ucxp-priv-card-title">{t('shell.privCard2t')}</div>
                <div className="ucxp-priv-card-body">{t('shell.privCard2d')}</div>
              </div>
              <div className="ucxp-priv-card">
                <ShieldCheck strokeWidth={2} />
                <div className="ucxp-priv-card-title">{t('shell.privCard3t')}</div>
                <div className="ucxp-priv-card-body">{t('shell.privCard3d')}</div>
              </div>
            </div>

            <h2 className="ucxp-priv-h2">{t('shell.privMediaTitle')}</h2>
            <p className="ucxp-priv-h2sub">{t('shell.privMediaSub')}</p>

            <div className="ucxp-priv-settings">
              <div className="ucxp-set-row">
                <div className="ucxp-set-row-main">
                  <div className="ucxp-set-row-title">{t('shell.privStripMeta')}</div>
                  <div className="ucxp-set-row-sub">{t('shell.privStripMetaHint')}</div>
                </div>
                <Toggle
                  on={privacyClient.stripMetadata}
                  onChange={(v) => void setPrivacyClient({ stripMetadata: v })}
                  label={t('shell.privStripMeta')}
                />
              </div>
              <div className="ucxp-set-row">
                <div className="ucxp-set-row-main">
                  <div className="ucxp-set-row-title">{t('shell.privFaces')}</div>
                  <div className="ucxp-set-row-sub">{t('shell.privFacesHint')}</div>
                </div>
                <Toggle
                  on={privacyClient.imageFaceGuard}
                  onChange={(v) => void setPrivacyClient({ imageFaceGuard: v })}
                  label={t('shell.privFaces')}
                />
              </div>
              <div className="ucxp-set-row">
                <div className="ucxp-set-row-main">
                  <div className="ucxp-set-row-title">{t('shell.privFaceStyle')}</div>
                  <div className="ucxp-set-row-sub">{t('shell.privFaceStyleHint')}</div>
                </div>
                <Segmented
                  value={privacyClient.faceMode === 'solid' ? 'pixelate' : privacyClient.faceMode}
                  options={[
                    { id: 'blur' as const, label: t('shell.privBlur') },
                    { id: 'pixelate' as const, label: t('shell.privPixelate') },
                  ]}
                  onChange={(v) => void setPrivacyClient({ faceMode: v })}
                  ariaLabel={t('shell.privFaceStyle')}
                />
              </div>
              <div className="ucxp-set-row">
                <div className="ucxp-set-row-main">
                  <div className="ucxp-set-row-title">{t('shell.privIntensity')}</div>
                  <div className="ucxp-set-row-sub">{t('shell.privIntensityHint')}</div>
                </div>
                <div className="ucxp-set-row-ctl">
                  <div className="ucxp-slider-wrap">
                    <span className="ucxp-slider-val">
                      {privacyClient.faceStrength * 10}%
                    </span>
                    <Slider
                      value={privacyClient.faceStrength}
                      min={1}
                      max={10}
                      onChange={(v) => void setPrivacyClient({ faceStrength: v })}
                      ariaLabel={t('shell.privIntensity')}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="ucxp-priv-banner">
              <div className="ucxp-priv-banner-main">
                <ShieldCheck strokeWidth={2.1} />
                <div>
                  <div className="ucxp-priv-banner-title">{t('shell.privSurprise')}</div>
                  <div className="ucxp-priv-banner-body">{t('shell.privSurpriseHint')}</div>
                </div>
              </div>
              <button type="button" className="ucxp-ghost-pill" onClick={onBackToMessages}>
                <MessageCircle strokeWidth={2.1} />
                {t('shell.privBackToMessages')}
              </button>
            </div>
          </>
        ) : section === 'identity' ? (
          <>
            <div className="ucxp-eyebrow">{t('shell.privIdentity')}</div>
            <h1 className="ucxp-priv-h1" style={{ fontSize: 34 }}>
              {t('shell.privIdentityTitle')}
            </h1>
            <p className="ucxp-priv-h1sub">{t('shell.privIdentitySub')}</p>
            <div className="ucxp-priv-settings">
              <SetRow
                title={t('shell.privReceipts')}
                sub={t('shell.privReceiptsHint')}
                on={settings?.readReceipts ?? true}
                onChange={(v) => setS({ readReceipts: v })}
              />
              <SetRow
                title={t('shell.privTyping')}
                sub={t('shell.privTypingHint')}
                on={settings?.typingIndicators ?? true}
                onChange={(v) => setS({ typingIndicators: v })}
              />
              <SetRow
                title={t('shell.privPresence')}
                sub={t('shell.privPresenceHint')}
                on={settings?.presence ?? true}
                onChange={(v) => setS({ presence: v })}
              />
              <SetRow
                title={t('shell.privGhost')}
                sub={t('shell.privGhostHint')}
                on={settings?.ghostMode ?? false}
                onChange={(v) => setS({ ghostMode: v })}
              />
              <SetRow
                title={t('shell.privCurtain')}
                sub={t('shell.privCurtainHint')}
                on={settings?.privacyCurtain ?? true}
                onChange={(v) => setS({ privacyCurtain: v })}
              />
            </div>
          </>
        ) : section === 'media' ? (
          <>
            <div className="ucxp-eyebrow">{t('shell.privPhotos')}</div>
            <h1 className="ucxp-priv-h1" style={{ fontSize: 34 }}>
              {t('shell.privMediaAdvancedTitle')}
            </h1>
            <p className="ucxp-priv-h1sub">{t('shell.privMediaSub')}</p>
            <div className="ucxp-priv-settings">
              <SetRow
                title={t('shell.privAutoBlur')}
                sub={t('shell.privAutoBlurHint')}
                on={privacyClient.autoBlurAll}
                onChange={(v) => void setPrivacyClient({ autoBlurAll: v })}
              />
              <SetRow
                title={t('shell.privVideoGuard')}
                sub={t('shell.privVideoGuardHint')}
                on={privacyClient.videoFaceGuard}
                onChange={(v) => void setPrivacyClient({ videoFaceGuard: v })}
              />
              <SetRow
                title={t('shell.privMetaPreview')}
                sub={t('shell.privMetaPreviewHint')}
                on={privacyClient.metaPreview}
                onChange={(v) => void setPrivacyClient({ metaPreview: v })}
              />
              <SetRow
                title={t('shell.privPii')}
                sub={t('shell.privPiiHint')}
                on={privacyClient.piiGuard}
                onChange={(v) => void setPrivacyClient({ piiGuard: v })}
              />
              <SetRow
                title={t('shell.privGpsWarn')}
                sub={t('shell.privGpsWarnHint')}
                on={privacyClient.gpsWarn}
                onChange={(v) => void setPrivacyClient({ gpsWarn: v })}
              />
            </div>
          </>
        ) : section === 'calls' ? (
          <>
            <div className="ucxp-eyebrow">{t('shell.privCalls')}</div>
            <h1 className="ucxp-priv-h1" style={{ fontSize: 34 }}>
              {t('shell.privCallsTitle')}
            </h1>
            <p className="ucxp-priv-h1sub">{t('shell.privCallsSub')}</p>
            <div className="ucxp-priv-settings">
              <div className="ucxp-set-row">
                <div className="ucxp-set-row-main">
                  <div className="ucxp-set-row-title">{t('shell.privQuality')}</div>
                  <div className="ucxp-set-row-sub">{t('shell.privQualityHint')}</div>
                </div>
                <Segmented
                  value={settings?.callQuality ?? '1080p'}
                  options={[
                    { id: '720p' as const, label: '720p' },
                    { id: '1080p' as const, label: '1080p' },
                    { id: '2160p' as const, label: '2160p' },
                  ]}
                  onChange={(v) => setS({ callQuality: v })}
                  ariaLabel={t('shell.privQuality')}
                />
              </div>
              <SetRow
                title={t('shell.privCallBlur')}
                sub={t('shell.privCallBlurHint')}
                on={privacyClient.callFaceBlur}
                onChange={(v) => void setPrivacyClient({ callFaceBlur: v })}
              />
              <SetRow
                title={t('shell.privIpShield')}
                sub={t('shell.privIpShieldHint')}
                on={settings?.ipShield ?? true}
                onChange={(v) => setS({ ipShield: v })}
              />
              <SetRow
                title={t('shell.privFailClosed')}
                sub={t('shell.privFailClosedHint')}
                on={privacyClient.callFailClosed}
                onChange={(v) => void setPrivacyClient({ callFailClosed: v })}
              />
            </div>
          </>
        ) : (
          <>
            <div className="ucxp-eyebrow">{t('shell.privNotifications')}</div>
            <h1 className="ucxp-priv-h1" style={{ fontSize: 34 }}>
              {t('shell.privNotifTitle')}
            </h1>
            <p className="ucxp-priv-h1sub">{t('shell.privNotifSub')}</p>
            <div className="ucxp-priv-settings">
              <SetRow
                title={t('shell.privBgAlerts')}
                sub={t('shell.privBgAlertsHint')}
                on={settings?.backgroundAlerts ?? true}
                onChange={(v) => setS({ backgroundAlerts: v })}
              />
              <SetRow
                title={t('settings.glyphPulses')}
                sub={t('settings.glyphPulsesHint')}
                on={settings?.glyphPulses ?? true}
                onChange={(v) => setS({ glyphPulses: v })}
              />
            </div>
          </>
        )}
      </div>
    </>
  )
}

function SetRow({
  title,
  sub,
  on,
  onChange,
}: {
  title: string
  sub: string
  on: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="ucxp-set-row">
      <div className="ucxp-set-row-main">
        <div className="ucxp-set-row-title">{title}</div>
        <div className="ucxp-set-row-sub">{sub}</div>
      </div>
      <Toggle on={on} onChange={onChange} label={title} />
    </div>
  )
}

export { ArrowLeft }
