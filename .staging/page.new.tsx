'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — application shell.
// Phases: boot → (beta-gate | auth | unlock) → app
// App layout: [sidebar 340px | chat pane] on desktop,
// single-pane navigation on mobile, persistent status footer.
// Global overlays: calls, security monitor, key shield, legal,
// cipher scope, notifications.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react'
import { useErkama } from '@/lib/store'
import { applyTheme } from '@/lib/themes'
import { primeNotifications, restoreCustomRingtone } from '@/lib/sound'
import { DotSpinner, NDotText } from '@/components/erkama/primitives'
import SignIn from '@/components/erkama/sign-in'
import VaultUnlock from '@/components/erkama/vault-unlock'
import ChatSidebar from '@/components/erkama/chat-sidebar'
import ChatPane from '@/components/erkama/chat-pane'
import CipherScope from '@/components/erkama/cipher-scope'
import SettingsSheet from '@/components/erkama/settings-sheet'
import VerifyModal from '@/components/erkama/verify-modal'
import NewChatModal from '@/components/erkama/new-chat-modal'
import GlyphOverlay from '@/components/erkama/glyph-overlay'
import ErToasts from '@/components/erkama/toasts'
import NotificationCenter from '@/components/erkama/notification-center'
import { BetaGate } from '@/components/erkama/beta-gate'
import { TermsModal, PrivacyModal } from '@/components/erkama/legal'
import CallOverlay from '@/components/erkama/call-overlay'
import CallDock from '@/components/erkama/call-dock'
import { SecurityMonitor } from '@/components/erkama/security-monitor'
import { KeyShield } from '@/components/erkama/key-shield'
import BannedScreen from '@/components/erkarma/banned-screen'
import { ScreenShield } from '@/components/erkarma/screen-shield'
import { I18nProvider, useI18n } from '@/lib/i18n'
import { registerSW } from '@/lib/pwa'

const BETA_KEY = 'ucxp.beta-accepted'

function DotMatrixLogo({ size = 8, cell = 5, accent = true }: { size?: number; cell?: number; accent?: boolean }) {
  return (
    <div
      className="grid gap-[3px]"
      style={{ gridTemplateColumns: `repeat(${size}, ${cell}px)` }}
      aria-hidden
    >
      {Array.from({ length: size * size }).map((_, i) => {
        const r = Math.floor(i / size)
        const c = i % size
        const on = c === 0 || c === 1 || (r === 0 || r === Math.floor(size / 2) || r === size - 1) === (c < size - 1)
        const filled = c <= 1 ? true : c <= size - 2 ? r === 0 || r === Math.floor(size / 2) || r === size - 1 : false
        const isAccent = accent && filled && r === Math.floor(size / 2) && c === size - 2
        return (
          <span
            key={i}
            className="rounded-[1px]"
            style={{
              width: cell,
              height: cell,
              background: isAccent ? '#D71921' : filled && on ? '#FFFFFF' : 'transparent',
              opacity: filled ? (isAccent ? 1 : 0.92) : 0.08,
              boxShadow: isAccent ? '0 0 6px rgba(215,25,33,0.9)' : undefined,
            }}
          />
        )
      })}
    </div>
  )
}

function BootSplash() {
  const { t } = useI18n()
  const bootError = useErkama((s) => s.bootError)
  const boot = useErkama((s) => s.boot)
  return (
    <div className="dot-grid-bg flex min-h-dvh flex-col items-center justify-center gap-6 bg-black">
      <DotMatrixLogo size={9} cell={6} />
      <NDotText className="text-2xl tracking-[0.4em] text-white" weight={900}>
        UCXP
      </NDotText>
      <div className="flex items-center gap-3">
        <DotSpinner className="text-white/70" />
        <NDotText className="text-[10px] tracking-[0.3em] text-white/40" weight={600}>
          {t('boot.establishing')}
        </NDotText>
      {bootError ? (
        <div className="erk-fade-up flex flex-col items-center gap-3 border border-erk-red/40 bg-[#140708] px-5 py-3">
          <NDotText className="text-[10px] tracking-[0.2em] text-erk-red" weight={600}>
            {bootError}
          </NDotText>
          <button
            type="button"
            onClick={() => {
              useErkama.setState({ bootError: null, phase: 'boot' })
              void boot()
            }}
            className="font-ndot border border-white/30 px-4 py-2 text-[9px] tracking-[0.25em] text-white/80 transition-colors hover:border-white/60 hover:text-white"
          >
            RETRY CONNECTION
          </button>
        </div>
      ) : null}
      </div>
    </div>
  )
}

function StatusFooter({
  onOpenMonitor,
  onOpenLegal,
}: {
  onOpenMonitor: () => void
  onOpenLegal: () => void
}) {
  const realtimeOk = useErkama((s) => s.realtimeOk)
  const activeId = useErkama((s) => s.activeId)
  return (
    <footer className="hairline-t flex h-9 shrink-0 items-center justify-between gap-3 bg-erk-bg px-3 text-erk-dim md:px-4">
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <button
          onClick={onOpenMonitor}
          className="font-ndot shrink-0 text-[8.5px] tracking-[0.18em] text-erk-dim transition-colors hover:text-erk-fg"
          title="SECURITY MONITOR — BREACH INTEL + AUTO-LOCKDOWN"
        >
          [E2EE::AES-256-GCM]
        </button>
        <span className="font-ndot hidden shrink-0 text-[8.5px] tracking-[0.18em] sm:inline">
          [X3DH::P-256]
        </span>
        <span className="font-ndot hidden shrink-0 text-[8.5px] tracking-[0.18em] md:inline">
          [OLM_MEGOLM]
        </span>
        <span className="font-ndot hidden shrink-0 text-[8.5px] tracking-[0.18em] lg:inline">
          [WRTC::DTLS-SRTP]
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          onClick={onOpenLegal}
          className="font-ndot text-[8.5px] tracking-[0.18em] text-erk-dim transition-colors hover:text-erk-fg"
          title="TERMS + PRIVACY"
        >
          [LEGAL::BETA]
        </button>
        <span className="font-ndot text-[8.5px] tracking-[0.18em] text-erk-dim">
          MADE BY THE UCXP PROJECT × GHOST PROJECT — KAYAN ERKAMA
        </span>
        <span className="hidden h-3 w-px bg-erk-line sm:block" aria-hidden />
        <span
          className={`font-ndot hidden text-[8.5px] tracking-[0.18em] sm:inline ${realtimeOk ? 'text-erk-fg' : 'text-erk-red erk-blink'}`}
        >
          {activeId ? (realtimeOk ? '[RT::LIVE]' : '[RT::RELINKING]') : realtimeOk ? '[RT::ONLINE]' : '[RT::OFFLINE]'}
        </span>
      </div>
    </footer>
  )
}

function ChatApp() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [verifyUserIds, setVerifyUserIds] = useState<string[] | null>(null)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [monitorOpen, setMonitorOpen] = useState(false)
  const [keyShieldOpen, setKeyShieldOpen] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(false)

  const activeId = useErkama((s) => s.activeId)
  const closeConversation = useErkama((s) => s.closeConversation)
  const cipherScopeEnabled = useErkama((s) => s.me?.settings.cipherScope ?? true)

  // Mobile detection for call UI compactness.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const apply = () => setIsMobile(mq.matches)
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [])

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
    // Account annihilation — hard reset to the auth surface.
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

  return (
    <div className="flex h-dvh flex-col bg-erk-bg">
      <main className="flex min-h-0 flex-1">
        {/* Channel sidebar — hidden on mobile while a chat is open */}
        <div
          className={`min-h-0 w-full shrink-0 md:w-[340px] ${activeId ? 'hidden md:flex' : 'flex'} flex-col`}
        >
          <ChatSidebar
            onNewChat={() => setNewChatOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </div>

        {/* Chat surface */}
        <div className={`min-h-0 min-w-0 flex-1 ${activeId ? 'flex' : 'hidden md:flex'} flex-col`}>
          <ChatPane
            onBack={() => closeConversation()}
            onOpenVerify={(ids) => {
              setVerifyUserIds(ids)
            }}
            scopeOpen={scopeOpen}
            onToggleScope={() => setScopeOpen((v) => !v)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </div>
      </main>

      <StatusFooter onOpenMonitor={openMonitor} onOpenLegal={() => setTermsOpen(true)} />

      {/* Privacy curtain + screenshot deterrence (toggle: settings.privacyCurtain) */}
      <ScreenShield />

      {/* Global overlays */}
      {cipherScopeEnabled && (
        <CipherScope open={scopeOpen} onClose={() => setScopeOpen(false)} />
      )}
      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onVerifyUser={(userId) => {
          setSettingsOpen(false)
          setVerifyUserIds([userId])
        }}
        onOpenMonitor={openMonitor}
        onOpenKeyShield={openKeyShield}
        onOpenTerms={() => {
          setSettingsOpen(false)
          setTermsOpen(true)
        }}
        onOpenPrivacy={() => {
          setSettingsOpen(false)
          setPrivacyOpen(true)
        }}
      />
      <NewChatModal open={newChatOpen} onClose={() => setNewChatOpen(false)} />
      <VerifyModal
        open={!!verifyUserIds}
        userIds={verifyUserIds ?? []}
        onClose={() => setVerifyUserIds(null)}
      />
      <GlyphOverlay />
      <ErToasts />
      <NotificationCenter />

      {/* Security + key management */}
      <SecurityMonitor
        open={monitorOpen}
        onClose={() => setMonitorOpen(false)}
        onOpenKeyShield={openKeyShield}
      />
      <KeyShield
        open={keyShieldOpen}
        onClose={() => setKeyShieldOpen(false)}
        onDeleted={handleDeleted}
      />

      {/* Legal surfaces */}
      <TermsModal
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        onOpenPrivacy={() => {
          setTermsOpen(false)
          setPrivacyOpen(true)
        }}
      />
      <PrivacyModal
        open={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
        onOpenTerms={() => {
          setPrivacyOpen(false)
          setTermsOpen(true)
        }}
      />

      {/* Calls — WebRTC mesh (always dark, above everything but legal) */}
      <CallOverlay compact={isMobile} />
      <CallDock compact={isMobile} />
    </div>
  )
}

export default function Home() {
  // PWA / APK readiness: register the safe service worker (static-only
  // cache; /api and /socket.io are never intercepted) + persistent storage.
  useEffect(() => {
    registerSW()
  }, [])
  return (
    <I18nProvider>
      <App />
    </I18nProvider>
  )
}

function App() {
  const phase = useErkama((s) => s.phase)
  const boot = useErkama((s) => s.boot)
  const me = useErkama((s) => s.me)
  const themeId = useErkama((s) => s.me?.settings.themeId)
  const [betaAccepted, setBetaAccepted] = useState<boolean | null>(null)

  useEffect(() => {
    void boot()
  }, [boot])

  // First-run beta gate — acceptance persisted locally.
  // (Deferred microtask so SSR and client markup match.)
  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      try {
        setBetaAccepted(window.localStorage.getItem(BETA_KEY) === 'v2')
      } catch {
        setBetaAccepted(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Live theme engine — apply the user's persisted skin (40 registry).
  useEffect(() => {
    if (themeId) applyTheme(themeId)
  }, [themeId])

  // Prime desktop notifications once signed in (permission prompt).
  useEffect(() => {
    if (phase === 'app' && me?.settings.backgroundAlerts) {
      void primeNotifications()
    }
  }, [phase, me?.settings.backgroundAlerts])

  // Restore the device-local custom ringtone (Web Audio decode) at boot.
  useEffect(() => {
    void restoreCustomRingtone()
  }, [])

  if (phase === 'boot' || betaAccepted === null) return <BootSplash />

  if (!betaAccepted) {
    return (
      <BetaGate
        onAccept={() => {
          try {
            window.localStorage.setItem(BETA_KEY, 'v2')
          } catch {
            /* ignore */
          }
          setBetaAccepted(true)
        }}
      />
    )
  }

  if (phase === 'auth') return <SignIn />
  if (phase === 'unlock') return <VaultUnlock />
  if (phase === 'banned') return <BannedScreen />
  return <ChatApp />
}
