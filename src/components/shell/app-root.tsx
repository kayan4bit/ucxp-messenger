'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — application root.
// Phases: boot → (beta-gate | auth | unlock | banned) → app
// App: top bar (wordmark · pill nav · avatar) + one glass
// panel per view (Messages / Calls / Privacy) + footer strip.
// Global overlays: calls, search, settings, security, QR.
// Shared by /chat (messenger) and /settings (settings page,
// which mounts the same shell with the settings sheet open).
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useErkama } from '@/lib/store'
import { primeNotifications, restoreCustomRingtone } from '@/lib/sound'
import { I18nProvider, useI18n } from '@/lib/i18n'
import { registerSW } from '@/lib/pwa'
import { applyTheme } from '@/lib/themes'
import { ensurePushSubscription, listenForNotifyOpen, onSwResubscribe } from '@/lib/notify'
import {
  BetaGate,
  BannedScreen,
  BootSplash,
  SignIn,
  VaultUnlock,
} from '@/components/shell/gates'
import { WalkByGuardLayer } from '@/components/ucxp/walk-by-guard'
import { ImageLightbox } from '@/components/ucxp/lightbox'
import { useLightbox } from '@/lib/lightbox-store'
import { OfflineBanner, ShortcutsOverlay } from '@/components/ucxp/chrome-extras'
import { SelfHealBoundary, healLocalCorruption } from '@/components/ucxp/self-healer'
import type { Command } from '@/components/ucxp/command-palette'
import { Footer, TabBar, TopBar, Wallpaper, type ShellView } from '@/components/shell/chrome'
import MessagesView from '@/components/shell/messages/view'
import {
  ErToasts,
  GlyphOverlay,
  NotificationBanner,
  NotificationCenter,
  ScreenShield,
} from '@/components/shell/live-overlays'
import { useCall } from '@/lib/calls'

// ── ON-DEMAND UI CHUNKS (v4 performance) ─────────────────────
// Optional screens and modals are separate chunks. Sign-in and the
// first messenger paint no longer parse QR scanners, legal text,
// the theme picker, security consoles, call UI or the chat pane.
// Every chunk loads the first time its screen or dialog opens.
const CallsView = dynamic(() => import('@/components/shell/calls'), { ssr: false })
const PrivacyView = dynamic(() => import('@/components/shell/privacy'), { ssr: false })
const CallTakeover = dynamic(() => import('@/components/shell/call-takeover'), { ssr: false })
const ActiveCallBar = dynamic(
  () => import('@/components/shell/call-takeover').then((m) => m.ActiveCallBar),
  { ssr: false },
)
const SearchModal = dynamic(() => import('@/components/shell/search'), { ssr: false })
const SettingsSheet = dynamic(() => import('@/components/shell/settings'), { ssr: false })
const CommandPalette = dynamic(
  () => import('@/components/ucxp/command-palette').then((m) => m.CommandPalette),
  { ssr: false },
)
const NewChatModal = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.NewChatModal),
  { ssr: false },
)
const VerifyModal = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.VerifyModal),
  { ssr: false },
)
const ContactQrPanel = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.ContactQrPanel),
  { ssr: false },
)
const ContactScanner = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.ContactScanner),
  { ssr: false },
)
const LinkScanner = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.LinkScanner),
  { ssr: false },
)
const TermsModal = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.TermsModal),
  { ssr: false },
)
const PrivacyModal = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.PrivacyModal),
  { ssr: false },
)
const FinalGoodbyeOverlay = dynamic(
  () => import('@/components/shell/overlays').then((m) => m.FinalGoodbyeOverlay),
  { ssr: false },
)
const OwnerConsole = dynamic(
  () => import('@/components/shell/security').then((m) => m.OwnerConsole),
  { ssr: false },
)
const SecurityMonitor = dynamic(
  () => import('@/components/shell/security').then((m) => m.SecurityMonitor),
  { ssr: false },
)
const KeyShield = dynamic(
  () => import('@/components/shell/security').then((m) => m.KeyShield),
  { ssr: false },
)
const CipherScope = dynamic(
  () => import('@/components/shell/security').then((m) => m.CipherScope),
  { ssr: false },
)

const BETA_KEY = 'ucxp.beta-accepted'

// ── END OF LIFE (owner-ordered sunset block) ──────────────────
// When NEXT_PUBLIC_UCXP_EOL=1, the whole application is replaced
// by the EOL screen. Unset or '0' restores the app.
const SUNSET_EOL = process.env.NEXT_PUBLIC_UCXP_EOL === '1'

function ChatApp({ initialSettingsOpen = false }: { initialSettingsOpen?: boolean }) {
  const { t } = useI18n()
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen)
  const [ownerConsoleOpen, setOwnerConsoleOpen] = useState(false)
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchSeed, setSearchSeed] = useState('')
  const [verifyUserIds, setVerifyUserIds] = useState<string[] | null>(null)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [monitorOpen, setMonitorOpen] = useState(false)
  const [keyShieldOpen, setKeyShieldOpen] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [view, setView] = useState<ShellView>('messages')
  const [callMinimized, setCallMinimized] = useState(false)
  const [contactAddPayload, setContactAddPayload] = useState<string | null>(null)
  const [pairPayload, setPairPayload] = useState<string | null>(null)
  const [myQrOpen, setMyQrOpen] = useState(false)
  const [contactScanOpen, setContactScanOpen] = useState(false)
  const [linkScanOpen, setLinkScanOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)

  const me = useErkama((s) => s.me)
  const realtimeOk = useErkama((s) => s.realtimeOk)
  const cipherScopeEnabled = me?.settings.cipherScope ?? true
  const callPhase = useCall((s) => s.phase)
  const callActive = callPhase === 'live' || callPhase === 'ringing-out'

  // ── CALL VISIBILITY GUARANTEE ── a started call ALWAYS surfaces: the
  // fullscreen CallTakeover owns ringing + live UI from anywhere; the
  // floating ActiveCallBar covers the minimized state (chat while
  // calling). Reset the minimize flag when a call ends so the next
  // call opens fullscreen again.
  useEffect(() => {
    return useCall.subscribe((s, prev) => {
      if (s.phase === prev.phase) return
      if (s.phase === 'ringing-out' || s.phase === 'ringing-in' || s.phase === 'live') {
        setCallMinimized(false)
      }
    })
  }, [])

  // ── PANIC LOCK HOTKEY (Ctrl/Cmd + Shift + L) ── instantly re-seals the
  // vault and wipes every in-memory secret. Screen-safe: works even when a
  // modal owns focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
        e.preventDefault()
        void useErkama.getState().lockNow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ── PANIC LOCK idle auto-reseal ── after N idle minutes (settings) the
  // vault seals itself: pointer/key/scroll/touch activity resets the timer.
  const autoLockMinutes = me?.settings.autoLockMinutes ?? 0
  useEffect(() => {
    if (autoLockMinutes <= 0) return
    let last = Date.now()
    const bump = () => {
      last = Date.now()
    }
    const evs = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'visibilitychange'] as const
    for (const e of evs) window.addEventListener(e, bump, { passive: true })
    const timer = setInterval(() => {
      if (Date.now() - last >= autoLockMinutes * 60_000) {
        last = Date.now()
        void useErkama.getState().lockNow()
      }
    }, 15_000)
    return () => {
      for (const e of evs) window.removeEventListener(e, bump)
      clearInterval(timer)
    }
  }, [autoLockMinutes])

  // ── CONTACT QR / PAIRING deep links (`?add=` / `?pair=`) ──
  useEffect(() => {
    let done = false
    const consume = () => {
      if (done) return true
      const params = new URLSearchParams(window.location.search)
      const add = params.get('add')
      const pair = params.get('pair')
      if (!add && !pair) return false
      done = true
      const url = new URL(window.location.href)
      url.searchParams.delete('add')
      url.searchParams.delete('pair')
      window.history.replaceState(null, '', url.pathname + url.search)
      if (add) setContactAddPayload(add)
      if (pair) setPairPayload(pair)
      return true
    }
    consume()
    window.addEventListener('popstate', consume)
    return () => window.removeEventListener('popstate', consume)
  }, [])

  // ── COMMAND PALETTE hotkey (Ctrl/Cmd + K) — the all-in-one launcher. ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ── THE COMMAND ROSTER — every major action reachable from one place ──
  const commands: Command[] = useMemo(() => {
    const cmds: Command[] = [
      { id: 'new-chat', label: 'New conversation', hint: 'chat', keywords: 'new chat message compose dm start', run: () => setNewChatOpen(true) },
      { id: 'view-messages', label: 'Go to Messages', hint: 'view', keywords: 'messages inbox chat', run: () => setView('messages') },
      { id: 'view-calls', label: 'Go to Calls', hint: 'view', keywords: 'calls phone dial voice', run: () => setView('calls') },
      { id: 'view-privacy', label: 'Go to Privacy', hint: 'view', keywords: 'privacy dashboard security', run: () => setView('privacy') },
      { id: 'settings', label: 'Open Settings', hint: 'sheet', keywords: 'settings prefs preferences theme sound', run: () => setSettingsOpen(true) },
      { id: 'search', label: 'Search messages', hint: 'find', keywords: 'search find messages history', run: () => { setSearchSeed(''); setSearchOpen(true) } },
      { id: 'panic-lock', label: 'Panic lock now', hint: 'Ctrl+Shift+L', keywords: 'lock panic vault seal now secure', run: () => void useErkama.getState().lockNow() },
      { id: 'heal-local', label: 'Heal local cache', hint: 'repair', keywords: 'heal repair cache corrupt local storage self', run: () => {
        const removed = healLocalCorruption()
        window.alert(removed.length > 0 ? `Repaired ${removed.length} corrupt cache entries: ${removed.join(', ')}` : 'Local cache already healthy — nothing to repair.')
      } },
      { id: 'my-qr', label: 'Show my QR code', hint: 'contact', keywords: 'qr code invite contact share', run: () => setMyQrOpen(true) },
      { id: 'scan-qr', label: 'Scan a QR code', hint: 'camera', keywords: 'scan qr camera contact add', run: () => setContactScanOpen(true) },
      { id: 'link-device', label: 'Link a device', hint: 'pair', keywords: 'link device pair sync new', run: () => setLinkScanOpen(true) },
      { id: 'terms', label: 'Read the Terms of Service', hint: 'legal', keywords: 'terms tos legal rules', run: () => setTermsOpen(true) },
      { id: 'privacy-doc', label: 'Read the Privacy Policy', hint: 'legal', keywords: 'privacy policy legal data', run: () => setPrivacyOpen(true) },
      { id: 'shortcuts', label: 'Keyboard shortcuts', hint: '?', keywords: 'shortcuts keys help hotkeys', run: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' })) },
    ]
    if (me?.isOwner) {
      cmds.push(
        { id: 'owner-console', label: 'Owner console', hint: 'admin', keywords: 'owner console admin ban audit moderation', run: () => setOwnerConsoleOpen(true) },
      )
    }
    cmds.push({ id: 'logout', label: 'Log out', hint: 'session', keywords: 'logout exit signout quit', danger: true, run: () => void useErkama.getState().logout() })
    return cmds
  }, [me?.isOwner])

  const openMonitor = useCallback(() => {
    setSettingsOpen(false)
    setMonitorOpen(true)
  }, [])

  const openKeyShield = useCallback(() => {
    setMonitorOpen(false)
    setSettingsOpen(false)
    setKeyShieldOpen(true)
  }, [])

  const handleDeleted = useCallback(() => {
    setKeyShieldOpen(false)
    setSettingsOpen(false)
    setMonitorOpen(false)
    void useErkama.getState().logout()
    try {
      window.localStorage.removeItem(BETA_KEY)
    } catch {
      /* ignore */
    }
  }, [])

  // ── FOOTER STATUS — the quiet, single source of truth (UI audit #1/#2:
  // three contradictory banners screamed at once; the footer now shows a
  // calm dot + trust line, the top OfflineBanner owns the alert state). ──
  const footerLeft =
    view === 'messages' ? (
      <>
        <span className={`ucxp-live-dot${realtimeOk ? '' : ' is-down'}`} aria-hidden />
        {t('shell.footerE2ee')}
      </>
    ) : (
      <>
        {t('shell.footerPrivacy')}
      </>
    )

  return (
    <div
      className="ucxp-root"
      data-reduced-motion={me?.settings.reducedMotion === true ? 'true' : 'false'}
      data-compact={me?.settings.compactChats === true ? 'true' : 'false'}
      style={
        me?.settings.uiZoom && me.settings.uiZoom !== '100'
          ? { zoom: parseInt(me.settings.uiZoom, 10) / 100 }
          : undefined
      }
    >
      <Wallpaper />

      <TopBar
        view={view}
        onView={setView}
        me={me}
        onAvatar={() => setSettingsOpen(true)}
      />

      <main className="ucxp-panel">
        {/* SELF-HEAL BOUNDARY — a crashed view repairs itself instead of
            white-screening the whole app (escalating ladder: retry render →
            purge corrupt caches → rebuild state from server → reload). */}
        <SelfHealBoundary label="This view">
        {view === 'messages' ? (
          <MessagesView
            onNewChat={() => setNewChatOpen(true)}
            onOpenVerify={setVerifyUserIds}
            onOpenSearch={() => {
              setSearchSeed('')
              setSearchOpen(true)
            }}
            onOpenPrivacy={() => setView('privacy')}
          />
        ) : view === 'calls' ? (
          <CallsView onNewChat={() => setNewChatOpen(true)} />
        ) : (
          <PrivacyView onBackToMessages={() => setView('messages')} />
        )}
        </SelfHealBoundary>
      </main>

      <Footer left={footerLeft} onBrand={() => setTermsOpen(true)} />
      <TabBar view={view} onView={setView} />

      {/* the call UI — fullscreen takeover while a call is ringing or live,
          floating bar once the user minimizes it (chat while calling) */}
      {callPhase !== 'idle' && !callMinimized ? (
        <CallTakeover onMinimize={() => setCallMinimized(true)} />
      ) : null}
      {callActive && callMinimized ? <ActiveCallBar onExpand={() => setCallMinimized(false)} /> : null}

      <NotificationBanner />
      {paletteOpen ? (
        <CommandPalette open onClose={() => setPaletteOpen(false)} commands={commands} />
      ) : null}
      <ScreenShield />
      <WalkByGuardLayer />
      <ImageLightboxMount />
      <OfflineBanner />
      <ShortcutsOverlay />

      {cipherScopeEnabled && scopeOpen ? (
        <CipherScope open onClose={() => setScopeOpen(false)} />
      ) : null}
      {settingsOpen ? (
      <SettingsSheet
        open
        onClose={() => setSettingsOpen(false)}
        onVerifyUser={(userId) => {
          setSettingsOpen(false)
          setVerifyUserIds([userId])
        }}
        onOpenMonitor={openMonitor}
        onOpenKeyShield={openKeyShield}
        onOpenOwnerConsole={() => {
          setSettingsOpen(false)
          setOwnerConsoleOpen(true)
        }}
        onOpenTerms={() => {
          setSettingsOpen(false)
          setTermsOpen(true)
        }}
        onOpenPrivacyDoc={() => {
          setSettingsOpen(false)
          setPrivacyOpen(true)
        }}
        onOpenMyQr={() => {
          setSettingsOpen(false)
          setMyQrOpen(true)
        }}
        onOpenContactScan={() => {
          setSettingsOpen(false)
          setContactScanOpen(true)
        }}
        onOpenLinkScan={() => {
          setSettingsOpen(false)
          setLinkScanOpen(true)
        }}
        onOpenSearch={() => {
          setSettingsOpen(false)
          setSearchSeed('')
          setSearchOpen(true)
        }}
      />
      ) : null}
      {myQrOpen ? <ContactQrPanel onClose={() => setMyQrOpen(false)} /> : null}
      {contactScanOpen ? <ContactScanner onClose={() => setContactScanOpen(false)} /> : null}
      {linkScanOpen ? <LinkScanner onClose={() => setLinkScanOpen(false)} /> : null}
      {!linkScanOpen && pairPayload ? (
        <LinkScanner initialPayload={pairPayload} onClose={() => setPairPayload(null)} />
      ) : null}
      {newChatOpen ? <NewChatModal open onClose={() => setNewChatOpen(false)} /> : null}
      {contactAddPayload ? (
        <ContactScanner
          initialPayload={contactAddPayload}
          onClose={() => setContactAddPayload(null)}
        />
      ) : null}
      {ownerConsoleOpen ? <OwnerConsole open onClose={() => setOwnerConsoleOpen(false)} /> : null}
      {verifyUserIds ? (
        <VerifyModal
          open
          userIds={verifyUserIds}
          onClose={() => setVerifyUserIds(null)}
        />
      ) : null}
      {searchOpen ? (
        <SearchModal open onClose={() => setSearchOpen(false)} initialQuery={searchSeed} />
      ) : null}
      <GlyphOverlay />
      <ErToasts />
      <NotificationCenter />

      {monitorOpen ? (
        <SecurityMonitor
          open
          onClose={() => setMonitorOpen(false)}
          onOpenKeyShield={openKeyShield}
        />
      ) : null}
      {keyShieldOpen ? (
        <KeyShield open onClose={() => setKeyShieldOpen(false)} onDeleted={handleDeleted} />
      ) : null}

      {termsOpen ? (
        <TermsModal
          open
          onClose={() => setTermsOpen(false)}
          onOpenPrivacyDoc={() => {
            setTermsOpen(false)
            setPrivacyOpen(true)
          }}
        />
      ) : null}
      {privacyOpen ? (
        <PrivacyModal
          open
          onClose={() => setPrivacyOpen(false)}
          onOpenTerms={() => {
            setPrivacyOpen(false)
            setTermsOpen(true)
          }}
        />
      ) : null}
    </div>
  )
}

function ImageLightboxMount() {
  const data = useLightbox((s) => s.data)
  const close = useLightbox((s) => s.close)
  return <ImageLightbox data={data} onClose={close} />
}

export function AppRoot({ initialSettingsOpen = false }: { initialSettingsOpen?: boolean }) {
  useEffect(() => {
    registerSW()
  }, [])
  return (
    <I18nProvider>
      <App initialSettingsOpen={initialSettingsOpen} />
    </I18nProvider>
  )
}

function App({ initialSettingsOpen = false }: { initialSettingsOpen?: boolean }) {
  const phase = useErkama((s) => s.phase)
  const boot = useErkama((s) => s.boot)
  const me = useErkama((s) => s.me)
  const conversations = useErkama((s) => s.conversations)
  const refreshLiveStats = useErkama((s) => s.refreshLiveStats)
  const { t } = useI18n()
  const [betaAccepted, setBetaAccepted] = useState<boolean | null>(null)
  const [gateTermsOpen, setGateTermsOpen] = useState(false)
  const [gatePrivacyOpen, setGatePrivacyOpen] = useState(false)
  const [hadSession, setHadSession] = useState(false)

  useEffect(() => {
    void boot()
  }, [boot])

  useEffect(() => {
    void refreshLiveStats()
    const tmr = setInterval(() => void refreshLiveStats(), 30_000)
    return () => clearInterval(tmr)
  }, [refreshLiveStats])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      try {
        setBetaAccepted(window.localStorage.getItem(BETA_KEY) === 'v2')
      } catch {
        setBetaAccepted(false)
      }
      try {
        const hasVaultMarker =
          !!window.localStorage.getItem('erkama.vault') ||
          !!window.localStorage.getItem('erkama.vault.enc')
        if (hasVaultMarker) setHadSession(true)
      } catch {
        /* private mode */
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Prime desktop notifications once signed in.
  useEffect(() => {
    if (phase === 'app' && me?.settings.backgroundAlerts) {
      void primeNotifications()
    }
  }, [phase, me?.settings.backgroundAlerts])

  // ── TAB TITLE UNREAD BADGE ── the browser tab shows "(n) UCXP" while
  // chats are unread, and resets when everything is read. Purely local.
  useEffect(() => {
    if (phase !== 'app') {
      document.title = 'UCXP'
      return
    }
    const unread = conversations.reduce((n, c) => n + (c.unread > 0 ? 1 : 0), 0)
    document.title = unread > 0 ? `(${unread}) UCXP` : 'UCXP'
  }, [phase, conversations])

  // Notification tap routing (SW postMessage → open conversation).
  useEffect(() => {
    const off = listenForNotifyOpen((conversationId) => {
      if (!conversationId) return
      const erk = useErkama.getState()
      if (erk.phase !== 'app') return
      if (!erk.conversations.some((c) => c.id === conversationId)) return
      void erk.openConversation(conversationId)
    })
    onSwResubscribe(() => {
      const erk = useErkama.getState()
      if (erk.phase === 'app' && erk.sessionToken) {
        void ensurePushSubscription(erk.sessionToken)
      }
    })
    return off
  }, [])

  // Web push retry on first gesture.
  useEffect(() => {
    if (phase !== 'app') return
    const onGesture = () => {
      const erk = useErkama.getState()
      if (erk.phase === 'app' && erk.sessionToken) {
        void ensurePushSubscription(erk.sessionToken)
      }
    }
    window.addEventListener('pointerdown', onGesture, { once: true })
    window.addEventListener('keydown', onGesture, { once: true })
    return () => {
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
    }
  }, [phase])

  // Push deep link `?conv=<id>`.
  useEffect(() => {
    if (phase !== 'app') return
    let attempts = 0
    const consume = () => {
      const params = new URLSearchParams(window.location.search)
      const convId = params.get('conv')
      if (!convId) return true
      const erk = useErkama.getState()
      if (erk.conversations.length === 0 && attempts < 10) {
        attempts++
        return false
      }
      const url = new URL(window.location.href)
      url.searchParams.delete('conv')
      window.history.replaceState(null, '', url.pathname + url.search)
      if (erk.conversations.some((c) => c.id === convId)) {
        void erk.openConversation(convId)
      }
      return true
    }
    if (consume()) return
    const timer = setInterval(() => {
      if (consume()) clearInterval(timer)
    }, 400)
    return () => clearInterval(timer)
  }, [phase])

  useEffect(() => {
    void restoreCustomRingtone()
  }, [])

  // ── THEME ENGINE server sync ── the device-local theme restores
  // pre-paint via the head script; once the account loads, the
  // server-persisted themeId takes over (cross-device restore).
  useEffect(() => {
    const id = me?.settings.themeId
    if (!id) return
    if (document.documentElement.dataset.theme === id) return
    applyTheme(id)
  }, [me?.settings.themeId])

  if (SUNSET_EOL) return <FinalGoodbyeOverlay />

  if (phase === 'boot' || betaAccepted === null) return <BootSplash />

  // BUGFIX ("signed-in user bounced back to the terms screen on reload"):
  // the gate used to run BEFORE the session phase, so anyone with a valid
  // remembered session but no local beta flag (cleared storage, another
  // browser profile, registered via the public sign-up form) was kicked out
  // of the app on every reload. Registration already requires accepting the
  // terms, so an authenticated session never sees the gate again.
  if (!betaAccepted && phase === 'auth') {
    return (
      <>
        <BetaGate
          onAccept={() => {
            try {
              window.localStorage.setItem(BETA_KEY, 'v2')
            } catch {
              /* ignore */
            }
            setBetaAccepted(true)
          }}
          onOpenTerms={() => setGateTermsOpen(true)}
          onOpenPrivacy={() => setGatePrivacyOpen(true)}
        />
        {gateTermsOpen ? (
          <TermsModal
            open
            onClose={() => setGateTermsOpen(false)}
            onOpenPrivacyDoc={() => {
              setGateTermsOpen(false)
              setGatePrivacyOpen(true)
            }}
          />
        ) : null}
        {gatePrivacyOpen ? (
          <PrivacyModal
            open
            onClose={() => setGatePrivacyOpen(false)}
            onOpenTerms={() => {
              setGatePrivacyOpen(false)
              setGateTermsOpen(true)
            }}
          />
        ) : null}
      </>
    )
  }

  return phase === 'auth' ? (
    // C3-F7: the stale-session banner finally carries its text — the old
    // `hadSession ? undefined : undefined` could never show anything.
    <SignIn notice={hadSession ? t('gate.staleSessionNotice') : undefined} />
  ) : phase === 'unlock' ? (
    <VaultUnlock />
  ) : phase === 'banned' ? (
    <BannedScreen />
  ) : (
    <ChatApp initialSettingsOpen={initialSettingsOpen} />
  )
}
