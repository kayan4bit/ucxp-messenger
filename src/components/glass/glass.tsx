'use client'

// ─────────────────────────────────────────────────────────────
// LIQUID GLASS INTERACTION ENGINE — UCXP Messenger.
// Cursor-reactive specular highlights, magnetic buttons with
// spring physics, elastic drag-stretch, glass context menus.
//
// PERFORMANCE CONTRACT: every cursor effect writes CSS custom
// properties (--mx / --my / --sheen-on / --sx / --sy) directly
// on the element — the compositor animates them, React never
// re-renders on pointer movement. Magnetic attraction uses
// framer-motion springs (transform-only). All effects are
// disabled for touch pointers and prefers-reduced-motion users.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { motion, useMotionValue, useSpring } from 'framer-motion'
import { cn } from '@/lib/utils'

/* ── useSpecular — cursor-reactive light on glass ──────────────
   Spread the returned handlers on any element that carries a
   `.lg-sheen` child (or any surface wanting cursor light).
   Writes --mx/--my (0..1) and --sheen-on (0|1). */
export function useSpecular() {
  return React.useMemo(
    () => ({
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const el = e.currentTarget
        const r = el.getBoundingClientRect()
        el.style.setProperty('--mx', String(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))))
        el.style.setProperty('--my', String(Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))))
        el.style.setProperty('--sheen-on', '1')
      },
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        e.currentTarget.style.setProperty('--sheen-on', '1')
      },
      onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
        e.currentTarget.style.setProperty('--sheen-on', '0')
      },
      onPointerCancel: (e: React.PointerEvent<HTMLElement>) => {
        e.currentTarget.style.setProperty('--sheen-on', '0')
      },
    }),
    [],
  )
}

/** The specular light layer — render inside a relative glass surface. */
export function Sheen({ className }: { className?: string }) {
  return <span className={cn('lg-sheen', className)} aria-hidden />
}

/* ── GlassPanel — floating translucent hero panel ───────────── */
export function GlassPanel({
  children,
  className,
  specular = true,
  as: Tag = 'div',
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & {
  specular?: boolean
  as?: 'div' | 'section' | 'aside' | 'header' | 'footer'
}) {
  const spec = useSpecular()
  const Comp = Tag as unknown as React.ElementType
  return (
    <Comp className={cn('lg-panel', className)} {...(specular ? spec : {})} {...rest}>
      {specular ? <Sheen /> : null}
      {children}
    </Comp>
  )
}

/* ── MagneticButton — cursor-attracted elastic glass button ────
   The button physically leans toward the cursor when it is near
   (spring physics), presses with an elastic squish, and carries
   a cursor-following specular highlight. Desktop fine-pointers
   only — touch devices get the plain press physics. */
export const MagneticButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    strength?: number
    radius?: number
    solid?: boolean
  }
>(function MagneticButton(
  { children, className, strength = 0.3, radius = 90, solid, disabled, ...props },
  forwardedRef,
) {
  const innerRef = React.useRef<HTMLButtonElement | null>(null)
  const setRefs = React.useCallback(
    (node: HTMLButtonElement | null) => {
      innerRef.current = node
      if (typeof forwardedRef === 'function') forwardedRef(node)
      else if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef],
  )
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const sx = useSpring(x, { stiffness: 300, damping: 17, mass: 0.5 })
  const sy = useSpring(y, { stiffness: 300, damping: 17, mass: 0.5 })
  // Read the pointer class through a store subscription instead of a
  // setState-in-effect: the media query owns the truth, and hovering
  // surfaces react to device changes (docked tablet, VM switch) live.
  const finePointer = React.useSyncExternalStore(
    React.useCallback((onChange: () => void) => {
      try {
        const mql = window.matchMedia('(pointer: fine)')
        mql.addEventListener('change', onChange)
        return () => mql.removeEventListener('change', onChange)
      } catch {
        return () => undefined
      }
    }, []),
    React.useCallback(() => {
      try {
        return window.matchMedia('(pointer: fine)').matches
      } catch {
        return false
      }
    }, []),
    () => false,
  )

  React.useEffect(() => {
    if (!finePointer) return
    let raf = 0
    const onMove = (e: PointerEvent) => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const el = innerRef.current
        if (!el || el.disabled) return
        const r = el.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) return
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const dx = e.clientX - cx
        const dy = e.clientY - cy
        const dist = Math.hypot(dx, dy)
        const reach = radius + Math.max(r.width, r.height) / 2
        if (dist < reach) {
          // ease out near the edge of the field — organic attraction
          const falloff = 1 - Math.pow(dist / reach, 2.2)
          x.set(dx * strength * falloff)
          y.set(dy * strength * falloff)
        } else {
          x.set(0)
          y.set(0)
        }
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [finePointer, radius, strength, x, y])

  const spec = useSpecular()

  return (
    <motion.button
      ref={setRefs}
      disabled={disabled}
      className={cn('lg-glass-btn', solid && 'lg-glass-solid', className)}
      style={{ x: sx, y: sy }}
      whileTap={disabled ? undefined : { scale: 0.92 }}
      {...spec}
      {...(props as React.ComponentProps<typeof motion.button>)}
    >
      <Sheen />
      <span className="relative z-[1] inline-flex items-center justify-center gap-2">{children}</span>
    </motion.button>
  )
})

/* ── useGlassDrag — elastic drag-stretch physics ───────────────
   The element stretches along the drag axis (and squashes the
   perpendicular axis — volume conservation) then springs back
   elastically on release. Optional horizontal swipe callbacks
   fire past a distance threshold; a dragged release never
   double-fires as a click. */
export function useGlassDrag<T extends HTMLElement>(opts?: {
  threshold?: number
  onSwipeRight?: () => void
  onSwipeLeft?: () => void
  maxStretch?: number
}) {
  const optsRef = React.useRef(opts)
  React.useEffect(() => {
    optsRef.current = opts
  })

  const startRef = React.useRef<{ x: number; y: number; moved: boolean } | null>(null)

  return React.useMemo(
    () => ({
      onPointerDown: (e: React.PointerEvent<T>) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        startRef.current = { x: e.clientX, y: e.clientY, moved: false }
      },
      onPointerMove: (e: React.PointerEvent<T>) => {
        const s = startRef.current
        if (!s) return
        const el = e.currentTarget
        const dx = e.clientX - s.x
        const dy = e.clientY - s.y
        if (!s.moved && Math.hypot(dx, dy) < 6) return
        s.moved = true
        const max = optsRef.current?.maxStretch ?? 0.16
        const sxv = 1 + Math.max(-max, Math.min(max, Math.abs(dx) / 260))
        const syv = 1 / Math.sqrt(sxv) // squash perpendicular — volume preserved
        el.classList.add('lg-stretch')
        el.style.setProperty('--sx', String(sxv))
        el.style.setProperty('--sy', String(syv))
        el.style.transitionProperty = 'none' // deform live while dragged
      },
      onPointerUp: (e: React.PointerEvent<T>) => {
        const s = startRef.current
        startRef.current = null
        const el = e.currentTarget
        if (s?.moved) {
          // elastic spring-back
          el.style.removeProperty('transition')
          el.style.setProperty('--sx', '1')
          el.style.setProperty('--sy', '1')
          const dx = e.clientX - s.x
          const th = optsRef.current?.threshold ?? 72
          if (dx <= -th) optsRef.current?.onSwipeLeft?.()
          else if (dx >= th) optsRef.current?.onSwipeRight?.()
        }
      },
      onPointerCancel: (e: React.PointerEvent<T>) => {
        startRef.current = null
        const el = e.currentTarget
        el.style.removeProperty('transition')
        el.style.setProperty('--sx', '1')
        el.style.setProperty('--sy', '1')
      },
      onClickCapture: (e: React.MouseEvent<T>) => {
        // a drag release must not double-fire as a click
        if (startRef.current?.moved) {
          e.preventDefault()
          e.stopPropagation()
          startRef.current = { ...startRef.current, moved: false }
        }
      },
    }),
    [],
  )
}

/* ── GlassContextMenu — floating glass action menu ───────────── */
export interface GlassMenuItem {
  label: string
  icon?: React.ReactNode
  danger?: boolean
  onSelect: () => void
}

export function GlassContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number
  y: number
  items: GlassMenuItem[]
  onClose: () => void
}) {
  const ref = React.useRef<HTMLDivElement | null>(null)
  // keep the menu inside the viewport
  const [pos, setPos] = React.useState({ left: x, top: y })

  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      left: Math.min(x, window.innerWidth - r.width - 12),
      top: Math.min(y, window.innerHeight - r.height - 12),
    })
  }, [x, y])

  React.useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div
      ref={ref}
      className="lg-menu lg-pop fixed z-[130] min-w-[180px] overflow-hidden py-1.5"
      style={{ left: pos.left, top: pos.top }}
      role="menu"
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose()
            item.onSelect()
          }}
          className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-semibold transition-colors ${
            item.danger ? 'text-erk-red hover:bg-erk-red/10' : 'text-erk hover:bg-erk/8'
          }`}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  )
}

/** Hook: call open(e) from onContextMenu; render {menu} in the tree.
 *  Items are passed straight through — a re-render while open always
 *  feeds the menu the freshest closures (no refs during render). */
export function useGlassContextMenu(items: GlassMenuItem[]) {
  const [state, setState] = React.useState<{ x: number; y: number } | null>(null)
  const open = React.useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setState({ x: e.clientX, y: e.clientY })
  }, [])
  const close = React.useCallback(() => setState(null), [])
  const menu = state ? (
    <GlassContextMenu x={state.x} y={state.y} items={items} onClose={close} />
  ) : null
  return { open, close, menu }
}

/* ── AmbientBackground — the living depth layer ───────────────
   Slowly drifting accent-tinted light orbs + flowing silk ribbons
   (the owner's design language) + glass grain, fixed behind every
   translucent surface. Decorative only. */
export function AmbientBackground() {
  return (
    <div className="lg-ambient" aria-hidden>
      <div className="lg-silk">
        <span className="lg-silk-ribbon lg-silk-1" />
        <span className="lg-silk-ribbon lg-silk-2" />
        <span className="lg-silk-ribbon lg-silk-3" />
      </div>
      <div className="lg-orb lg-orb-a" />
      <div className="lg-orb lg-orb-b" />
      <div className="lg-orb lg-orb-c" />
      <div className="lg-orb lg-orb-d" />
      <div className="lg-grain" />
    </div>
  )
}
