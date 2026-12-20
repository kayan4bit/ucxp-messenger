'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — PRIVACY VIEW (FIGMA "Privacy" frame:
// "Your space. Your rules.").
// Every control writes to the REAL stores — client privacy prefs
// (face/metadata protection) via setPrivacyClient, account
// settings via updateSettings. Nothing here is decorative.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Lock, ShieldCheck, SlidersHorizontal, Video } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import type { UserSettings } from '@/lib/contracts'
import type { ClientPrivacyPrefs } from '@/lib/privacy/contracts'

type Section = 'overview' | 'identity' | 'photos' | 'calls' | 'notifications'

function ToggleRow({
  title,
  hint,
  checked,
  onChange,
  disabled,
}: {
  title: string
  hint: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="flex items-center gap-4 py-4">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-bold text-erk-bright">{title}</div>
        <div className="mt-1 text-[12px] leading-snug text-erk-dim">{hint}</div>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={title}
        className="data-[state=checked]:bg-erk-accent"
      />
    </div>
  )
}

export default function PrivacyView() {
  const me = useErkama((s) => s.me)
  const privacyClient = useErkama((s) => s.privacyClient)
  const setPrivacyClient = useErkama((s) => s.setPrivacyClient)
  const updateSettings = useErkama((s) => s.updateSettings)
  const { t } = useI18n()
  const [section, setSection] = React.useState<Section>('overview')

  const settings = me?.settings
  const client = privacyClient

  const patchClient = (patch: Partial<ClientPrivacyPrefs>) => void setPrivacyClient(patch)
  const patchSettings = (patch: Partial<UserSettings>) => void updateSettings(patch)

  const nav: Array<{ id: Section; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: t('shell.privOverview'), icon: <ShieldCheck size={15} strokeWidth={1.9} aria-hidden /> },
    { id: 'identity', label: t('shell.privIdentity'), icon: <Lock size={15} strokeWidth={1.9} aria-hidden /> },
    { id: 'photos', label: t('shell.privPhotos'), icon: <SlidersHorizontal size={15} strokeWidth={1.9} aria-hidden /> },
    { id: 'calls', label: t('shell.privCalls'), icon: <Video size={15} strokeWidth={1.9} aria-hidden /> },
    { id: 'notifications', label: t('shell.privNotifications'), icon: <SlidersHorizontal size={15} strokeWidth={1.9} aria-hidden /> },
  ]

  const strengthPct = Math.round((client.faceStrength / 10) * 100)

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden">
      {/* ── left nav ── */}
      <div className="hidden min-h-0 shrink-0 flex-col md:flex md:w-[248px]">
        <div className="px-5 pb-3 pt-5">
          <h1 className="text-[24px] font-extrabold tracking-tight text-erk-bright">{t('shell.privacyTitle')}</h1>
          <p className="mt-1 text-[12.5px] text-erk-dim">{t('shell.privacySub')}</p>
        </div>
        <nav className="erk-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-1" aria-label={t('shell.privacy')}>
          <div className="flex flex-col gap-1">
            {nav.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                data-active={section === item.id}
                className="shell-row !gap-3 !py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-erk/50"
              >
                <span className={section === item.id ? 'text-erk-accent' : 'text-erk-dim'} aria-hidden>
                  {item.icon}
                </span>
                <span className="truncate text-[13.5px] font-semibold">{item.label}</span>
              </button>
            ))}
          </div>
        </nav>
        <div className="shrink-0 px-4 pb-4">
          <div className="shell-card p-4">
            <div className="text-[13px] font-bold text-erk-bright">{t('shell.privateByDesign')}</div>
            <div className="mt-1 text-[11.5px] leading-snug text-erk-dim">{t('shell.privateByDesignHint')}</div>
          </div>
        </div>
      </div>

      {/* mobile section chips */}
      <div className="shell-divider hidden w-px shrink-0 md:block" aria-hidden />

      {/* ── content ── */}
      <div className="erk-scroll min-h-0 flex-1 overflow-y-auto">
        {/* mobile header */}
        <div className="px-5 pb-2 pt-5 md:hidden">
          <h1 className="text-[22px] font-extrabold tracking-tight text-erk-bright">{t('shell.privacyTitle')}</h1>
          <p className="mt-1 text-[12.5px] text-erk-dim">{t('shell.privacySub')}</p>
        </div>
        <div className="erk-scroll flex gap-1.5 overflow-x-auto px-4 pb-3 pt-1 md:hidden" role="tablist" aria-label={t('shell.privacy')}>
          {nav.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={section === item.id}
              onClick={() => setSection(item.id)}
              data-active={section === item.id}
              className="shell-chip shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-erk/50"
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mx-auto max-w-[880px] px-5 pb-10 md:px-8 md:pt-6">
          {/* eyebrow + headline */}
          <div className="shell-eyebrow mb-2">{t('shell.privEyebrow')}</div>
          <h2 className="text-[30px] font-extrabold leading-[1.12] tracking-tight text-erk-bright md:text-[38px]">
            {t('shell.privHeroTitle')}
          </h2>
          <p className="mt-2.5 text-[14px] text-erk-dim">{t('shell.privHeroSub')}</p>

          {/* ── OVERVIEW ── */}
          {section === 'overview' ? (
            <>
              <div className="mt-7 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="shell-card p-5">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-full"
                      style={{ background: 'color-mix(in srgb, var(--erk-accent-override) 12%, transparent)', color: 'var(--erk-accent-override)' }}
                      aria-hidden
                    >
                      {i === 0 ? <Lock size={16} strokeWidth={1.9} /> : <ShieldCheck size={16} strokeWidth={1.9} />}
                    </span>
                    <div className="mt-3.5 text-[14.5px] font-bold text-erk-bright">
                      {i === 0 ? t('shell.privCard1t') : i === 1 ? t('shell.privCard2t') : t('shell.privCard3t')}
                    </div>
                    <div className="mt-1.5 text-[12px] leading-snug text-erk-dim">
                      {i === 0 ? t('shell.privCard1d') : i === 1 ? t('shell.privCard2d') : t('shell.privCard3d')}
                    </div>
                  </div>
                ))}
              </div>

              {/* identity quick toggles live here too — the essentials */}
              <div className="mt-8">
                <h3 className="text-[19px] font-extrabold tracking-tight text-erk-bright">{t('shell.privMediaTitle')}</h3>
                <p className="mt-1 text-[13px] text-erk-dim">{t('shell.privMediaSub')}</p>
                <div className="shell-card mt-4 divide-y divide-erk/8 px-5">
                  <ToggleRow
                    title={t('shell.privStripMeta')}
                    hint={t('shell.privStripMetaHint')}
                    checked={client.stripMetadata}
                    onChange={(v) => patchClient({ stripMetadata: v })}
                  />
                  <ToggleRow
                    title={t('shell.privFaces')}
                    hint={t('shell.privFacesHint')}
                    checked={client.imageFaceGuard}
                    onChange={(v) => patchClient({ imageFaceGuard: v })}
                  />
                  <div className="flex items-center gap-4 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-bold text-erk-bright">{t('shell.privFaceStyle')}</div>
                    </div>
                    <div className="flex shrink-0 items-center rounded-full bg-erk/8 p-1">
                      {(['blur', 'pixelate'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => patchClient({ faceMode: mode })}
                          data-active={client.faceMode === mode}
                          className="shell-chip h-8 min-w-[92px] justify-center"
                        >
                          {mode === 'blur' ? t('shell.privBlur') : t('shell.privPixelate')}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-bold text-erk-bright">{t('shell.privIntensity')}</div>
                    </div>
                    <span className="shrink-0 text-[13px] font-bold text-erk-accent">{strengthPct}%</span>
                    <div className="w-[180px] shrink-0 max-sm:w-[120px]">
                      <Slider
                        value={[client.faceStrength]}
                        min={1}
                        max={10}
                        step={1}
                        onValueChange={(v) => patchClient({ faceStrength: v[0] ?? client.faceStrength })}
                        aria-label={t('shell.privIntensity')}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* nothing sent by surprise */}
              <div className="shell-card mt-6 flex flex-wrap items-center gap-4 p-4">
                <ShieldCheck size={18} strokeWidth={1.9} className="shrink-0 text-erk-accent" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-bold text-erk-bright">{t('shell.privSurprise')}</div>
                  <div className="mt-0.5 text-[12px] text-erk-dim">{t('shell.privSurpriseHint')}</div>
                </div>
              </div>
            </>
          ) : null}

          {/* ── MESSAGES & IDENTITY ── */}
          {section === 'identity' && settings ? (
            <div className="shell-card mt-7 divide-y divide-erk/8 px-5">
              <ToggleRow
                title={t('shell.privReceipts')}
                hint={t('shell.privReceiptsHint')}
                checked={settings.readReceipts}
                onChange={(v) => patchSettings({ readReceipts: v })}
              />
              <ToggleRow
                title={t('shell.privTyping')}
                hint={t('shell.privTypingHint')}
                checked={settings.typingIndicators}
                onChange={(v) => patchSettings({ typingIndicators: v })}
              />
              <ToggleRow
                title={t('shell.privPresence')}
                hint={t('shell.privPresenceHint')}
                checked={settings.presence}
                onChange={(v) => patchSettings({ presence: v })}
              />
              <ToggleRow
                title={t('shell.privGhost')}
                hint={t('shell.privGhostHint')}
                checked={settings.ghostMode ?? false}
                onChange={(v) => patchSettings({ ghostMode: v })}
              />
              <ToggleRow
                title={t('shell.privCurtain')}
                hint={t('shell.privCurtainHint')}
                checked={settings.privacyCurtain ?? true}
                onChange={(v) => patchSettings({ privacyCurtain: v })}
              />
              <ToggleRow
                title={t('shell.privIpShield')}
                hint={t('shell.privIpShieldHint')}
                checked={settings.ipShield}
                onChange={(v) => patchSettings({ ipShield: v })}
              />
            </div>
          ) : null}

          {/* ── PHOTOS & VIDEOS ── */}
          {section === 'photos' ? (
            <div className="shell-card mt-7 divide-y divide-erk/8 px-5">
              <ToggleRow
                title={t('shell.privVideoGuard')}
                hint={t('shell.privVideoGuardHint')}
                checked={client.videoFaceGuard}
                onChange={(v) => patchClient({ videoFaceGuard: v })}
              />
              <ToggleRow
                title={t('shell.privMetaPreview')}
                hint={t('shell.privMetaPreviewHint')}
                checked={client.metaPreview}
                onChange={(v) => patchClient({ metaPreview: v })}
              />
              <ToggleRow
                title={t('shell.privGpsWarn')}
                hint={t('shell.privGpsWarnHint')}
                checked={client.gpsWarn}
                onChange={(v) => patchClient({ gpsWarn: v })}
              />
              <ToggleRow
                title={t('shell.privPii')}
                hint={t('shell.privPiiHint')}
                checked={client.piiGuard}
                onChange={(v) => patchClient({ piiGuard: v })}
              />
              <ToggleRow
                title={t('shell.privFaces')}
                hint={t('shell.privFacesHint')}
                checked={client.imageFaceGuard}
                onChange={(v) => patchClient({ imageFaceGuard: v })}
              />
            </div>
          ) : null}

          {/* ── CALLS ── */}
          {section === 'calls' && settings ? (
            <>
              <div className="shell-card mt-7 px-5">
                <div className="flex items-center gap-4 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-bold text-erk-bright">{t('shell.privQuality')}</div>
                    <div className="mt-1 text-[12px] text-erk-dim">{t('shell.privQualityHint')}</div>
                  </div>
                  <div className="flex shrink-0 items-center rounded-full bg-erk/8 p-1">
                    {(['720p', '1080p', '2160p'] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => patchSettings({ callQuality: q })}
                        data-active={(settings.callQuality as string) === q}
                        className="shell-chip h-8 min-w-[72px] justify-center"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="shell-card mt-3.5 divide-y divide-erk/8 px-5">
                <ToggleRow
                  title={t('shell.privCallBlur')}
                  hint={t('shell.privCallBlurHint')}
                  checked={client.callFaceBlur}
                  onChange={(v) => patchClient({ callFaceBlur: v })}
                />
                <ToggleRow
                  title={t('shell.privFailClosed')}
                  hint={t('shell.privFailClosedHint')}
                  checked={client.callFailClosed}
                  onChange={(v) => patchClient({ callFailClosed: v })}
                />
              </div>
            </>
          ) : null}

          {/* ── NOTIFICATIONS ── */}
          {section === 'notifications' && settings ? (
            <div className="shell-card mt-7 divide-y divide-erk/8 px-5">
              <ToggleRow
                title={t('shell.privBgAlerts')}
                hint={t('shell.privBgAlertsHint')}
                checked={settings.backgroundAlerts}
                onChange={(v) => patchSettings({ backgroundAlerts: v })}
              />
              <ToggleRow
                title={t('shell.privReceipts')}
                hint={t('shell.privReceiptsHint')}
                checked={settings.readReceipts}
                onChange={(v) => patchSettings({ readReceipts: v })}
              />
              <ToggleRow
                title={t('shell.privTyping')}
                hint={t('shell.privTypingHint')}
                checked={settings.typingIndicators}
                onChange={(v) => patchSettings({ typingIndicators: v })}
              />
            </div>
          ) : null}

          {!settings ? (
            <div className="mt-8 text-[13px] text-erk-dim">{t('common.loading')}…</div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
