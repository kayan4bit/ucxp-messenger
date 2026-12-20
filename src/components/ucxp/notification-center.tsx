'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — heads-up notification banners.
// WhatsApp-style in-app banners: avatar + sender + live decrypted
// preview, click → opens the conversation. Lives ONLY on the
// receiving device (decryption is client-side).
//
// Cross-browser note (Chromium + Gecko/Firefox, desktop + mobile):
// when system-notification permission is still 'default', a one-tap
// enable chip is offered here — always inside a real user gesture,
// which is the only path both engines reliably accept.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { BellRing, MessageSquare, Phone, X } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { notificationPermission, notificationsSupported, requestNotificationPermission } from '@/lib/notify'
import { ErAvatar } from './primitives'

function EnableSystemNotifications() {
  const { t } = useI18n()
  const [state, setState] = React.useState<'idle' | 'busy' | 'granted' | 'denied'>('idle')

  // Sync with reality on mount (permission may already be granted).
  React.useEffect(() => {
    if (!notificationsSupported()) setState('denied')
    else if (Notification.permission === 'granted') setState('granted')
  }, [])

  if (state === 'granted' || state === 'denied') return null

  const ask = async () => {
    setState('busy')
    const result = await requestNotificationPermission()
    setState(result === 'granted' ? 'granted' : 'denied')
  }

  // Only shown while permission === 'default' — a real user gesture,
  // the one path Firefox and Chromium both honour for prompts.
  return (
    <button
      type="button"
      onClick={() => void ask()}
      disabled={state === 'busy'}
      className="erk-fade-up pointer-events-auto flex w-full items-center gap-3 rounded-2xl border border-erk-line bg-erk-surface/95 p-3 text-left shadow-xl backdrop-blur-xl transition-colors hover:bg-erk/10"
      role="button"
      aria-label={t('notif.enableSystem')}
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-erk/10 text-erk">
        <BellRing size={18} strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-bold text-erk-bright">{t('notif.enableSystem')}</span>
        <span className="mt-0.5 block text-[12px] leading-snug text-erk-dim">
          {t('notif.enableHint')}
        </span>
      </span>
    </button>
  )
}

export default function NotificationCenter() {
  const notifications = useErkama((s) => s.notifications)
  const openConversation = useErkama((s) => s.openConversation)
  const dismissNotification = useErkama((s) => s.dismissNotification)
  const { t } = useI18n()
  const [canAskPermission, setCanAskPermission] = React.useState(false)

  React.useEffect(() => {
    try {
      setCanAskPermission(notificationsSupported() && Notification.permission === 'default')
    } catch {
      setCanAskPermission(false)
    }
  }, [notifications.length])

  if (notifications.length === 0 && !canAskPermission) return null

  return (
    <div
      className="pointer-events-none fixed right-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[97] flex w-[min(340px,calc(100vw-24px))] flex-col gap-2"
      role="region"
      aria-label="Notifications"
    >
      {notifications.map((n) => (
        <div
          key={n.id}
          className="erk-fade-up pointer-events-auto flex w-full items-center gap-3 rounded-2xl border border-erk-line bg-erk-surface/95 p-3 shadow-xl backdrop-blur-xl"
          role="alert"
        >
          <button
            type="button"
            onClick={() => {
              if (n.conversationId) void openConversation(n.conversationId)
              dismissNotification(n.id)
            }}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
            aria-label={`Open message from ${n.title}`}
          >
            <span className="shrink-0">
              <ErAvatar name={n.title} accent={n.accent} avatar={n.avatar} size={40} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[13.5px] font-bold text-erk-bright">{n.title}</span>
                <span className="shrink-0 text-erk-dim">
                  {n.kind === 'call' ? <Phone size={12} /> : <MessageSquare size={12} />}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[12.5px] text-erk-dim">{n.body}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => dismissNotification(n.id)}
            aria-label={t('notif.dismiss')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {canAskPermission ? <EnableSystemNotifications /> : null}
    </div>
  )
}
