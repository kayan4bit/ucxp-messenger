'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        // glass input, h-10, rounded-xl, violet focus ring
        'flex h-10 w-full rounded-xl border border-input bg-white/60 px-3.5 py-2 text-sm text-foreground shadow-[inset_0_1px_4px_rgb(31_24_74/0.05)] backdrop-blur-xl transition-[border-color,box-shadow] duration-200 placeholder:text-muted-foreground focus-visible:border-primary/50 focus-visible:shadow-[0_0_0_3px_rgb(124_92_255/0.22)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive/60',
        className,
      )}
      {...props}
    />
  ),
)
Input.displayName = 'Input'

export { Input }
