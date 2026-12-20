'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Celestia auth window.
// A floating macOS-style window with traffic lights over the
// aurora field. Username-only accounts (no emails anywhere).
// ─────────────────────────────────────────────────────────────

import { useState } from 'react'
import { motion } from 'framer-motion'
import { useApp } from '@/lib/wire/store'

const ERROR_COPY: Record<string, string> = {
  'USERNAME TAKEN': 'That username is already claimed — try another.',
  'INVALID CREDENTIALS': 'Wrong username or password.',
  'RATE LIMITED': 'Too many attempts — wait a moment and retry.',
  WEAK_PASSWORD: 'Password must be at least 8 characters.',
  'BAD USERNAME': 'Use 3-24 lowercase letters, numbers or underscores.',
}

export function AuthWindow() {
  const login = useApp(s => s.login)
  const register = useApp(s => s.register)
  const actionError = useApp(s => s.actionError)
  const stats = useApp(s => s.stats)

  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [busy, setBusy] = useState(false)

  const friendly = actionError ? (ERROR_COPY[actionError] ?? actionError) : null

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      if (mode === 'login') await login(username, password)
      else await register(username, password, displayName.trim() || username)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background px-4 py-10">
      {/* aurora field */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="animate-aurora-drift absolute -top-40 -left-32 size-[560px] rounded-full bg-[#c9b8ff]/45 blur-[130px]" />
        <div className="animate-aurora-drift absolute top-1/4 -right-40 size-[520px] rounded-full bg-[#ffcfe0]/45 blur-[130px] [animation-delay:-10s]" />
        <div className="animate-aurora-drift absolute -bottom-40 left-1/4 size-[480px] rounded-full bg-[#ffe6bd]/40 blur-[130px] [animation-delay:-20s]" />
      </div>

      <motion.div
        initial={{ y: 24, opacity: 0, scale: 0.97 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full max-w-[400px]"
      >
        {/* window chrome */}
        <div className="overflow-hidden rounded-2xl border border-white/50 bg-white/60 shadow-[0_30px_80px_-20px_rgba(120,90,200,0.35)] backdrop-blur-2xl">
          {/* titlebar */}
          <div className="relative flex h-11 items-center gap-2 border-b border-white/40 bg-white/40 px-4">
            <span className="size-3 rounded-full bg-[#ff5f57] shadow-inner" aria-hidden />
            <span className="size-3 rounded-full bg-[#febc2e] shadow-inner" aria-hidden />
            <span className="size-3 rounded-full bg-[#28c840] shadow-inner" aria-hidden />
            <span className="absolute left-1/2 -translate-x-1/2 text-[11px] font-semibold tracking-[0.18em] text-foreground/50">
              UCXP MESSENGER
            </span>
          </div>

          <div className="px-8 py-8">
            {/* brand */}
            <div className="mb-7 flex flex-col items-center gap-3">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-linear-to-br from-[#b7a5ff] via-[#cfb6ff] to-[#ffb6d5] shadow-[0_12px_30px_-8px_rgba(150,120,255,0.6)]">
                <svg viewBox="0 0 48 48" className="size-7" aria-hidden>
                  <path
                    d="M10 12c6 10 10 14 14 24M38 12c-6 10-10 14-14 24"
                    stroke="white"
                    strokeWidth="5"
                    strokeLinecap="round"
                    fill="none"
                  />
                </svg>
              </div>
              <div className="text-center">
                <h1 className="text-lg font-semibold text-foreground">UCXP MESSENGER</h1>
                <p className="mt-1 text-xs text-foreground/50">
                  End-to-end encrypted · powered by Wire&rsquo;s engine
                </p>
              </div>
            </div>

            <form onSubmit={submit} className="flex flex-col gap-3">
              {mode === 'register' && (
                <input
                  aria-label="Display name"
                  placeholder="Display name"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  className="h-11 rounded-xl border border-foreground/10 bg-white/70 px-4 text-sm text-foreground placeholder:text-foreground/35 focus:border-[#b7a5ff] focus:outline-none focus:ring-2 focus:ring-[#b7a5ff]/30"
                />
              )}
              <input
                aria-label="Username"
                placeholder="Username"
                value={username}
                autoCapitalize="none"
                autoComplete="username"
                spellCheck={false}
                onChange={e => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                className="h-11 rounded-xl border border-foreground/10 bg-white/70 px-4 text-sm text-foreground placeholder:text-foreground/35 focus:border-[#b7a5ff] focus:outline-none focus:ring-2 focus:ring-[#b7a5ff]/30"
              />
              <input
                aria-label="Password"
                placeholder="Password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="h-11 rounded-xl border border-foreground/10 bg-white/70 px-4 text-sm text-foreground placeholder:text-foreground/35 focus:border-[#b7a5ff] focus:outline-none focus:ring-2 focus:ring-[#b7a5ff]/30"
              />

              {friendly && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-600">
                  {friendly}
                </p>
              )}

              <button
                type="submit"
                disabled={busy || !username.trim() || !password.trim()}
                className="mt-1 flex h-11 items-center justify-center rounded-xl bg-linear-to-r from-[#a58bff] to-[#c99be0] text-sm font-semibold text-white shadow-[0_8px_20px_-6px_rgba(150,120,255,0.7)] transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-50"
              >
                {busy ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                setMode(m => (m === 'login' ? 'register' : 'login'))
                useApp.getState().setActionError(null)
              }}
              className="mt-5 w-full text-center text-xs font-medium text-foreground/50 transition-colors hover:text-foreground/80"
            >
              {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}
            </button>
          </div>
        </div>

        {stats && (
          <p className="mt-4 text-center text-[11px] tracking-wide text-foreground/35">
            {stats.registered} members · {stats.online} online · {stats.messages} encrypted messages
          </p>
        )}
      </motion.div>
    </div>
  )
}
