'use client'

// ─────────────────────────────────────────────────────────────
// UCXP Design System — Liquid Glass primitives.
// Apple Liquid Glass × visionOS: translucent materials, cursor-
// reactive specular light, elastic spring press physics. APIs are
// UNCHANGED from the previous Apple×Google generation — every
// consumer (modals, settings, privacy center, chat, calls) picks
// up the glass language without a single logic change.
// #D71921 UCXP red stays reserved for alerts/badges/danger.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { Sheen, useSpecular } from '@/components/glass/glass'

/** Label / heading text (titles, headers, badges, timestamps, metadata). */
export function NDotText({
  children,
  className,
  as: Tag = 'span',
  weight = 600,
}: {
  children: React.ReactNode
  className?: string
  as?: 'span' | 'div' | 'h1' | 'h2' | 'h3' | 'h4' | 'p' | 'header'
  weight?: 400 | 500 | 600 | 700 | 800 | 900
}) {
  return (
    <Tag className={cn('font-ndot', className)} style={{ fontWeight: weight }}>
      {children}
    </Tag>
  )
}

/** Soft rounded metadata chip, e.g. [E2EE], [VERIFIED], [TTL: 30S]. */
export function ErkBadge({
  children,
  tone = 'dim',
  className,
}: {
  children: React.ReactNode
  tone?: 'dim' | 'white' | 'red' | 'outline'
  className?: string
}) {
  return (
    <span
      className={cn(
        'font-ndot inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-[2px] text-[10px] leading-[15px] font-semibold',
        tone === 'dim' && 'lg-chip text-erk-dim',
        tone === 'white' && 'bg-erk-invert text-erk-invert-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]',
        tone === 'red' && 'bg-erk-red text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]',
        tone === 'outline' && 'hairline text-erk',
        className,
      )}
    >
      {children}
    </span>
  )
}

type ButtonVariant = 'primary' | 'ghost' | 'danger' | 'dark'

/** Liquid Glass button — translucent material, cursor-reactive
 *  specular highlight, elastic spring press. Magnetic attraction
 *  (cursor proximity lean) is a MagneticButton feature; ErkButton
 *  stays lean because it renders hundreds of times per screen. */
export const ErkButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: ButtonVariant
    size?: 'sm' | 'md' | 'lg' | 'icon'
    loading?: boolean
  }
>(function ErkButton(
  { className, variant = 'ghost', size = 'md', loading, children, disabled, ...props },
  ref,
) {
  const spec = useSpecular()
  return (
    <motion.button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'font-ndot relative inline-flex items-center justify-center gap-2 overflow-hidden font-semibold select-none',
        'rounded-full',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-erk/60',
        'disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' && 'h-8 px-3.5 text-[12px]',
        size === 'md' && 'h-10 px-5 text-[13px]',
        size === 'lg' && 'h-12 px-7 text-[15px]',
        size === 'icon' && 'h-10 w-10 text-[15px]',
        variant === 'primary' && 'lg-glass-btn lg-glass-solid text-erk-invert-fg',
        variant === 'ghost' && 'lg-glass-btn text-erk',
        variant === 'dark' && 'lg-glass-btn text-erk',
        variant === 'danger' && 'lg-glass-btn lg-glass-danger text-white',
        className,
      )}
      whileTap={disabled || loading ? undefined : { scale: 0.94 }}
      whileHover={disabled || loading ? undefined : { scale: 1.02 }}
      transition={{ type: 'spring', stiffness: 480, damping: 26 }}
      {...spec}
      {...(props as React.ComponentProps<typeof motion.button>)}
    >
      <Sheen />
      <span className="relative z-[1] inline-flex items-center justify-center gap-2">
        {loading ? <DotSpinner className="mr-1" /> : null}
        {children}
      </span>
    </motion.button>
  )
})

/** Rounded input with floating label. */
export function ErkInput({
  label,
  className,
  containerClassName,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string
  containerClassName?: string
}) {
  return (
    <label className={cn('block', containerClassName)}>
      {label ? (
        <NDotText className="mb-1.5 block text-[11px] font-semibold text-erk-dim">
          {label}
        </NDotText>
      ) : null}
      <input
        className={cn(
          'lg-field h-11 w-full rounded-2xl border-0 px-3.5 text-[14px] text-erk-fg placeholder:text-erk-dim',
          'transition-all focus:outline-none',
          className,
        )}
        {...props}
      />
    </label>
  )
}

/** iOS-style rounded pill toggle. */
export function DotSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  label?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-[26px] w-[46px] rounded-full transition-colors duration-200 disabled:opacity-40',
        'shadow-[inset_0_1px_2px_rgba(0,0,0,0.3),inset_0_0_0_1px_color-mix(in_srgb,var(--erk-fg)_12%,transparent)]',
        checked
          ? 'bg-erk-invert'
          : 'bg-[color-mix(in_srgb,var(--erk-fg)_15%,transparent)] backdrop-blur-md hover:bg-[color-mix(in_srgb,var(--erk-fg)_22%,transparent)]',
      )}
    >
      <span
        className={cn(
          'absolute top-[3px] h-5 w-5 rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.85)]',
          'transition-[left] duration-300 [transition-timing-function:cubic-bezier(0.22,1.4,0.36,1)]',
          checked ? 'left-[23px]' : 'left-[3px] bg-erk-dim',
        )}
      />
    </button>
  )
}

/** Settings row: ndot label + description + control. */
export function ErkSettingRow({
  title,
  description,
  children,
  tone,
}: {
  title: string
  description?: string
  children?: React.ReactNode
  tone?: 'red'
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div className="min-w-0">
        <NDotText
          className={cn('block text-[11px]', tone === 'red' ? 'text-erk-red' : 'text-erk-bright')}
          weight={700}
        >
          {title}
        </NDotText>
        {description ? (
          <p className="mt-1 text-[12px] leading-snug text-erk-dim">{description}</p>
        ) : null}
      </div>
      {children ? <div className="shrink-0">{children}</div> : null}
    </div>
  )
}

/** Rounded floating card (Apple sheet style).
 *  AUDIT C3 — ACCESSIBLE FOCUS MANAGEMENT: the modal now moves focus into
 *  itself on open, traps Tab inside while open (no more Tab escaping into
 *  background content behind the backdrop) and restores focus to the
 *  trigger on close. One primitive fixes keyboard access for the settings
 *  sheet, verify/legal/QR dialogs and every other ErModal consumer. */
export function ErModal({
  open,
  onClose,
  title,
  children,
  width = 'max-w-md',
  closeOnBackdrop = true,
}: {
  open: boolean
  onClose: () => void
  title?: string
  children: React.ReactNode
  width?: string
  closeOnBackdrop?: boolean
}) {
  const cardRef = React.useRef<HTMLDivElement | null>(null)
  const restoreRef = React.useRef<HTMLElement | null>(null)
  // BUG SWEEP R3-F12: onClose/closeOnBackdrop ride in refs. The old effect
  // deps `[open, onClose, closeOnBackdrop]` re-ran the whole focus effect on
  // every parent re-render (consumers pass inline arrows) — re-capturing
  // document.activeElement, which by then is an element INSIDE the card, as
  // the restore target and re-firing first-focus mid-session.
  const onCloseRef = React.useRef(onClose)
  const backdropRef = React.useRef(closeOnBackdrop)
  React.useEffect(() => {
    onCloseRef.current = onClose
    backdropRef.current = closeOnBackdrop
  })
  // Liquid Glass: cursor-reactive specular on the card (hook must run
  // unconditionally — the early return happens after all hooks).
  const spec = useSpecular()

  React.useEffect(() => {
    if (!open) return
    // Remember the trigger, focus the first focusable inside the card.
    restoreRef.current = document.activeElement as HTMLElement | null
    const card = cardRef.current
    const focusables = card
      ? Array.from(
          card.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
          ),
        )
      : []
    const first = focusables.find((el) => el.offsetParent !== null)
    first?.focus({ preventScroll: true })

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && backdropRef.current) {
        onCloseRef.current()
        return
      }
      // Tab trap — cycle within the card.
      if (e.key === 'Tab' && card) {
        const items = Array.from(
          card.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null)
        if (items.length === 0) return
        const firstEl = items[0]
        const lastEl = items[items.length - 1]
        const active = document.activeElement
        if (e.shiftKey && (active === firstEl || !card.contains(active))) {
          e.preventDefault()
          lastEl.focus()
        } else if (!e.shiftKey && (active === lastEl || !card.contains(active))) {
          e.preventDefault()
          firstEl.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      // Restore focus to where the user came from.
      restoreRef.current?.focus?.({ preventScroll: true })
      restoreRef.current = null
    }
  }, [open])

  if (!open) return null
  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[90] flex items-center justify-center bg-erk-bg/70 p-4 backdrop-blur-md"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.22 }}
        onMouseDown={() => closeOnBackdrop && onClose()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <motion.div
          ref={cardRef}
          className={cn(
            'lg-panel relative max-h-[88vh] w-full overflow-y-auto erk-scroll',
            width,
          )}
          initial={{ opacity: 0, scale: 0.93, y: 18 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          onMouseDown={(e) => e.stopPropagation()}
          {...spec}
        >
          <Sheen />
          {title ? (
            <div className="sticky top-0 z-10 flex items-center justify-between rounded-t-3xl border-b border-erk-line bg-[color-mix(in_srgb,var(--erk-bg)_62%,transparent)] px-5 py-4 backdrop-blur-xl">
              <NDotText className="text-[15px] font-bold" weight={700}>
                {title}
              </NDotText>
              <button
                onClick={onClose}
                aria-label="Close"
                className="lg-glass-btn flex h-8 w-8 items-center justify-center rounded-full text-[14px] text-erk-dim hover:text-erk"
              >
                ✕
              </button>
            </div>
          ) : null}
          <div className="relative z-[1] p-5">{children}</div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}

/** Dot-matrix spinner. */
export function DotSpinner({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-[3px]', className)} aria-label="Loading">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="erk-blink inline-block h-[3px] w-[3px] bg-current"
          style={{ animationDelay: `${i * 0.18}s` }}
        />
      ))}
    </span>
  )
}

/** Avatar — real profile picture (rounded-full) or accent monogram circle.
 *  A broken/failing image URL falls back to the monogram (C4-F19). */
export function ErAvatar({
  name,
  accent = 'var(--erk-red)',
  avatar,
  size = 38,
  className,
}: {
  name: string
  accent?: string
  avatar?: string | null
  size?: number
  className?: string
}) {
  // Broken-image fallback: track load errors, reset when the src changes.
  const [imgFailed, setImgFailed] = React.useState(false)
  React.useEffect(() => {
    setImgFailed(false)
  }, [avatar])
  if (avatar && !imgFailed) {
    return (
      <span
        className={cn(
          'relative inline-block shrink-0 overflow-hidden rounded-full ring-1 ring-white/15 shadow-[0_3px_12px_rgba(0,0,0,0.35)]',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <img
          src={avatar}
          alt={name}
          onError={() => setImgFailed(true)}
          className="h-full w-full rounded-full object-cover"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle_at_32%_26%,rgba(255,255,255,0.32),transparent_52%)]"
        />
      </span>
    )
  }
  const letter = (name?.trim()?.[0] ?? '?').toUpperCase()
  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-white/15 shadow-[0_3px_12px_rgba(0,0,0,0.35)]',
        className,
      )}
      style={{
        width: size,
        height: size,
        background: `linear-gradient(135deg, color-mix(in srgb, ${accent} 82%, #ffffff 18%), color-mix(in srgb, ${accent} 55%, #000000 45%))`,
      }}
      aria-hidden
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_32%_26%,rgba(255,255,255,0.38),transparent_55%)]"
      />
      <span
        className="relative font-ndot font-bold text-white"
        style={{ fontSize: Math.max(11, Math.round(size * 0.38)) }}
      >
        {letter}
      </span>
    </div>
  )
}

/** Dotted separator. */
export function DotRule({ className }: { className?: string }) {
  return <div className={cn('dot-rule w-full', className)} aria-hidden />
}

/** Section header inside panels. */
export function ErkSectionTitle({
  children,
  right,
}: {
  children: React.ReactNode
  right?: React.ReactNode
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <NDotText className="text-[10px] tracking-[0.28em] text-erk-dim" weight={700}>
        {children}
      </NDotText>
      {right}
    </div>
  )
}
