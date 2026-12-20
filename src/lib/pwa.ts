// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — PWA registration helper.
//
// Plain browser-side module (no React, no 'use client' needed — every
// access is SSR-guarded). Imported from the client app root and from
// the post-auth bootstrap path:
//
//   import { registerSW, ensurePersistentStorage, SW_SUPPORTED } from '@/lib/pwa'
//   registerSW()                    // once, at app mount
//   ensurePersistentStorage()       // once, after login (auth gesture)
//
// The service worker itself (public/sw.js) is SAFE-BY-DEFAULT: it only
// network-first-caches same-origin static assets and passes /api/**,
// socket.io, non-GET and cross-origin straight through.
// ─────────────────────────────────────────────────────────────

const SW_URL = '/sw.js'
const SW_SCOPE = '/'
const PERSIST_LOGGED_KEY = 'ucxp.storagePersistLogged'

/** True when this browser exposes Service Workers (client only). */
export const SW_SUPPORTED: boolean =
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator

let registered = false

function doRegister(): void {
  navigator.serviceWorker
    .register(SW_URL, { scope: SW_SCOPE })
    .then(() => {
      console.debug('[UCXP PWA] service worker registered')
    })
    .catch(() => {
      /* SW registration failed (insecure context / policy) — silent */
    })
}

/**
 * Register the service worker (never competes with first-paint bandwidth
 * where possible) and request persistent storage so the local vault /
 * IndexedDB / SW cache survive storage pressure. Failures are swallowed
 * silently — the PWA is an enhancement, never a dependency.
 *
 * RACE FIX: previously registration ONLY ran inside a `load` event
 * listener. On slow/mobile connections Next.js hydration often completes
 * AFTER the window load event has already fired, so the listener was
 * attached too late and the SW (and therefore every Web Push capability)
 * silently never registered for the whole session. We now register
 * immediately when the document is already fully loaded.
 */
export function registerSW(): void {
  if (typeof window === 'undefined') return
  if (registered) return
  registered = true

  if (SW_SUPPORTED) {
    if (document.readyState === 'complete') {
      doRegister()
    } else {
      window.addEventListener('load', doRegister, { once: true })
    }
  }

  // Opportunistic persistent-storage request at boot.
  void ensurePersistentStorage()
}

/**
 * Ask the browser to mark our origin's storage as persistent (eviction
 * exempt). Resolves false when unsupported/declined. Safe to call
 * repeatedly; the outcome is logged exactly once per browser.
 */
export async function ensurePersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false
  const storage = (navigator as Navigator & { storage?: StorageManager }).storage
  if (!storage || typeof storage.persist !== 'function') return false
  try {
    const persisted = await storage.persist()
    let alreadyLogged = false
    try {
      alreadyLogged = sessionStorage.getItem(PERSIST_LOGGED_KEY) === '1'
      if (!alreadyLogged && persisted) sessionStorage.setItem(PERSIST_LOGGED_KEY, '1')
    } catch {
      /* private mode — sessionStorage unavailable */
    }
    if (!alreadyLogged) {
       
      console.debug(`[UCXP PWA] persistent storage: ${persisted ? 'GRANTED' : 'not granted'}`)
    }
    return persisted
  } catch {
    return false
  }
}
