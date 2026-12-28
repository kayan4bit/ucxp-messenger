'use client'

// ─────────────────────────────────────────────────────────────
// UCXP NATIVE BRIDGE — Android APK shell hooks.
//
// The Android WebView shell (scripts/apk + android/) injects a
// `window.UcxpNative` JavascriptInterface. Through it the web app can
// drive the NATIVE call experience:
//
//   incomingCall(name, kind) → full-screen-intent notification with the
//     real ring sound. Lights the screen and shows over the lock screen
//     even when the phone is locked or the display is off.
//   callStarted()  → foreground "call in progress" service + wake lock:
//     mic/camera and audio keep running when the screen goes dark
//     mid-call.
//   callEnded()    → clears the service, wake lock and any call
//     notification.
//
// EVERY function is a safe no-op in a normal browser — guard with
// optional chaining and try/catch so nothing here can break a call.
// ─────────────────────────────────────────────────────────────

interface UcxpNativeBridge {
  incomingCall?: (displayName: string, kind: string) => void
  callStarted?: () => void
  callEnded?: () => void
  notification?: (title: string, body: string) => void
}

function bridge(): UcxpNativeBridge | null {
  if (typeof window === 'undefined') return null
  const n = (window as unknown as { UcxpNative?: UcxpNativeBridge }).UcxpNative
  return n ?? null
}

/** True when running inside the Android APK shell. */
export function isNativeShell(): boolean {
  return bridge() !== null
}

/**
 * Incoming call — fire the native full-screen-intent call alert
 * (screen wakes, call screen shows over the lock screen, real ring plays).
 * Call when the ringing-in phase starts; the shell handles permission state.
 */
export function nativeIncomingCall(displayName: string, kind: string): void {
  try {
    bridge()?.incomingCall?.(String(displayName ?? ''), String(kind ?? 'audio'))
  } catch {
    // native bridge is best-effort
  }
}

/** Call went live — start the foreground call service + wake locks. */
export function nativeCallStarted(): void {
  try {
    bridge()?.callStarted?.()
  } catch {
    // native bridge is best-effort
  }
}

/** Call over — stop the foreground service, clear call notifications. */
export function nativeCallEnded(): void {
  try {
    bridge()?.callEnded?.()
  } catch {
    // native bridge is best-effort
  }
}

/** Generic native notification (used for message alerts when web pushes are unavailable). */
export function nativeNotification(title: string, body: string): void {
  try {
    bridge()?.notification?.(String(title ?? ''), String(body ?? ''))
  } catch {
    // native bridge is best-effort
  }
}
