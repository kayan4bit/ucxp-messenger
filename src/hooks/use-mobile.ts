import * as React from "react"

const MOBILE_BREAKPOINT = 768

function query(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null
  return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
}

/**
 * Subscribes to the viewport breakpoint instead of pushing state from inside an
 * effect: the server render and the first client render agree (false), then the
 * store corrects it, so there is no cascading re-render on mount.
 */
export function useIsMobile() {
  const subscribe = React.useCallback((onChange: () => void) => {
    const mql = query()
    if (!mql) return () => {}
    mql.addEventListener("change", onChange)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  const getSnapshot = React.useCallback(() => {
    const mql = query()
    if (mql) return mql.matches
    return typeof window !== "undefined" ? window.innerWidth < MOBILE_BREAKPOINT : false
  }, [])

  return React.useSyncExternalStore(subscribe, getSnapshot, () => false)
}
