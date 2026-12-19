'use client'

import * as React from 'react'
import * as AvatarPrimitive from '@radix-ui/react-avatar'
import { cn } from '@/lib/utils'
import { convAccent, initialsOf } from '@/components/ucxp/helpers'

export interface AvatarProps extends React.ComponentProps<typeof AvatarPrimitive.Root> {
  /** Id hashed to a pastel accent (violet / rose / amber / mint / teal). */
  userId?: string
  /** Display name used for the fallback initials. */
  name?: string | null
  /** Optional image source (most avatars here are initials-only). */
  src?: string
}

const Avatar = React.forwardRef<HTMLDivElement, AvatarProps>(
  ({ className, userId, name, src, ...props }, ref) => (
    <AvatarPrimitive.Root
      ref={ref}
      className={cn('relative flex shrink-0 overflow-hidden rounded-full', className)}
      {...props}
    >
      {src ? (
        <AvatarPrimitive.Image
          src={src}
          alt={name ?? 'avatar'}
          className="aspect-square h-full w-full object-cover"
        />
      ) : null}
      <AvatarPrimitive.Fallback
        delayMs={src ? 400 : 0}
        className={cn(
          'flex h-full w-full select-none items-center justify-center text-[#453a8f]',
          userId ? convAccent(userId) : 'bg-linear-to-br from-[#e3e0f5] to-[#c9c4ea]',
        )}
      >
        <span className="text-[0.7em] font-semibold tracking-wide">{initialsOf(name)}</span>
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  ),
)
Avatar.displayName = 'Avatar'

export { Avatar }
