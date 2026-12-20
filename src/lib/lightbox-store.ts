'use client'

// Tiny zustand slice so ANY depth of the component tree (bubbles,
// galleries, avatars) can request the fullscreen image preview
// without prop drilling. Rendered once in ChatApp (page.tsx).

import { create } from 'zustand'
import type { LightboxData } from '@/components/ucxp/lightbox'

interface LightboxStore {
  data: LightboxData | null
  open: (d: LightboxData) => void
  close: () => void
}

export const useLightbox = create<LightboxStore>((set) => ({
  data: null,
  open: (d) => set({ data: d }),
  close: () => set({ data: null }),
}))
