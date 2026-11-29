// Global type augmentations for Web APIs whose TS lib definitions lag
// behind the shipped browser surface (audit F-11 — replaces disabling
// build-time type checking wholesale).
//
// `renotify` is part of the Notifications API standard: when a
// notification carries a `tag`, renotify:true makes the device alert
// (sound/vibrate) again even if a notification with the same tag is
// already showing. Supported in Chromium, Safari and Firefox.
export {}
declare global {
  interface NotificationOptions {
    renotify?: boolean
    vibrate?: number | number[]
  }
}
