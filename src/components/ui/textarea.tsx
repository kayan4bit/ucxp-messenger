'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'

export interface TextareaProps extends React.ComponentProps<'textarea'> {
  /** 'default' = glass field; 'composer' = transparent chat composer. */
  variant?: 'default' | 'composer'
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, variant = 'default', ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'flex w-full rounded-xl text-sm text-foreground transition-[box-shadow,border-color] duration-200 placeholder:text-muted-foreground focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'default' &&
          'min-h-20 border border-input bg-white/60 px-3.5 py-2.5 shadow-[inset_0_1px_4px_rgb(31_24_74/0.05)] backdrop-blur-xl focus-visible:border-primary/50 focus-visible:shadow-[0_0_0_3px_rgb(124_92_255/0.22)]',
        variant === 'composer' &&
          'resize-none border-0 bg-transparent px-4 py-2.5 focus-visible:shadow-none',
        className,
      )}
      {...props}
    />
  ),
)
Textarea.displayName = 'Textarea'

export { Textarea }
