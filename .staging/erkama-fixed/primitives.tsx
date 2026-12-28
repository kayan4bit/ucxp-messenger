'use client'

// ─────────────────────────────────────────────────────────────
// UCXP Design System — Apple×Google primitives
// iOS/Material hybrid: rounded-2xl surfaces, pill buttons, SF-like
// type, #D71921 UCXP red reserved for alerts/badges/danger.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { cn } from '@/lib/utils'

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
        tone === 'dim' && 'bg-erk/8 text-erk-dim',
        tone === 'white' && 'bg-erk-invert text-erk-invert-fg',
        tone === 'red' && 'bg-erk-red text-white',
        tone === 'outline' && 'hairline text-erk',
        className,
      )}
    >
      {children}
    </span>
  )
}

type ButtonVariant = 'primary' | 'ghost' | 'danger' | 'dark'

/** Apple×Google button — pill radius, springy press, filled primary. */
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
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'font-ndot inline-flex items-center justify-center gap-2 font-semibold transition-all duration-150 select-none active:scale-[0.97]',
        'rounded-full',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100',
        size === 'sm' && 'h-8 px-3.5 text-[12px]',
        size === 'md' && 'h-10 px-5 text-[13px]',
        size === 'lg' && 'h-12 px-7 text-[15px]',
        size === 'icon' && 'h-10 w-10 text-[15px]',
        variant === 'primary' &&
          'bg-erk-invert text-erk-invert-fg shadow-sm hover:bg-erk-invert/85 active:bg-erk-invert/70',
        variant === 'ghost' &&
          'hairline bg-transparent text-erk hover:bg-erk/10 active:bg-erk/15',
        variant === 'dark' && 'bg-erk/8 text-erk hover:bg-erk/12',
        variant === 'danger' &&
          'bg-erk-red text-white shadow-sm hover:bg-erk-red/85 active:bg-erk-red/70',
        className,
      )}
      {...props}
    >
      {loading ? <DotSpinner className="mr-1" /> : null}
      {children}
    </button>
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
          'h-11 w-full rounded-xl border border-erk-line bg-erk-surface px-3.5 text-[14px] text-erk-fg placeholder:text-erk-dim',
          'transition-all focus:border-erk-dim focus:outline-none focus:ring-2 focus:ring-erk/20',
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
        checked ? 'bg-erk-invert' : 'bg-erk-line/60 hover:bg-erk-line',
      )}
    >
      <span
        className={cn(
          'absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-all duration-200',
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

/** Rounded floating card (Apple sheet style). */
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
  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnBackdrop) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, closeOnBackdrop])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-erk-bg/70 p-4 backdrop-blur-md"
      onMouseDown={() => closeOnBackdrop && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={cn(
          'erk-modal-in relative max-h-[88vh] w-full overflow-y-auto erk-scroll rounded-3xl border border-erk-line bg-erk-surface shadow-2xl',
          width,
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {title ? (
          <div className="sticky top-0 z-10 flex items-center justify-between rounded-t-3xl border-b border-erk-line bg-erk-surface/95 px-5 py-4 backdrop-blur">
            <NDotText className="text-[15px] font-bold" weight={700}>
              {title}
            </NDotText>
            <button
              onClick={onClose}
              aria-label="Close"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-erk/10 text-[14px] text-erk-dim transition-colors hover:bg-erk/20 hover:text-erk"
            >
              ✕
            </button>
          </div>
        ) : null}
        <div className="p-5">{children}</div>
      </div>
    </div>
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

/** Avatar — real profile picture (rounded-full) or accent monogram circle. */
export function ErAvatar({
  name,
  accent = '#D71921',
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
  if (avatar) {
    return (
      <img
        src={avatar}
        alt={name}
        className={cn('shrink-0 rounded-full object-cover', className)}
        style={{ width: size, height: size }}
      />
    )
  }
  const letter = (name?.trim()?.[0] ?? '?').toUpperCase()
  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-full',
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
